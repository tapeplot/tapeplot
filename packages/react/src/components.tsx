import type {
    AreaStyle,
    Bar,
    BarRange,
    ChartEditor,
    HistogramStyle,
    ItemClick,
    LevelLine,
    LineSeriesStyle,
    PointerEvent,
    RangeStyle,
    Scene,
    TimedRange,
    TimedValue,
    UnixSeconds
} from '@tapeplot/core';
import {
    AXIS_FONT_FAMILY,
    bindChart,
    createCanvasViewport,
    type CanvasViewportHandle,
    type CanvasViewportOptions,
    type ChartColors
} from '@tapeplot/web';
import { use, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import {
    useNoEditor,
    ChartContext,
    ChartLookContext,
    EditorContext,
    LinkContext,
    PaneContext,
    useChartController,
    usePaneController
} from './context';
import {
    ChartController,
    ItemController,
    PaneController,
    type EditorSource,
    type ElementRef,
    type ItemKind,
    type PaneSettings
} from './controllers';
import type { BarFeed, RangeFeed, RangeValues, TimeFeed, ValueFeed } from './feeds';
import { usePaneBox } from './hooks';
import { areaKind, histogramKind, levelKind, lineKind, rangeKind, sceneKind, type SeriesItemProps } from './items';
import { atomically, sameContent } from './util';

/**
 * The options `createCanvasViewport` takes, less the container, which the chart renders itself.
 *
 * `theme`, `behavior` and `access` are applied in place. Every other option can only be set when a viewport is made, so changing
 * one makes the viewport again: the panes, series and data are put back from the components and their
 * feeds, but the view and anything the user changed that the host does not hold in props (a dragged
 * scale, a dragged separator) start over. The options are compared by content, so writing them inline
 * is fine, except `sessions.calendar`, which is compared by identity: keep it in a constant or a memo.
 */
export interface ChartProps extends Omit<CanvasViewportOptions, 'container'> {
    /** The bars, applied in place: an array, set whole whenever its identity changes, or a `BarFeed` for live data. */
    bars?: readonly Bar[] | BarFeed;
    /**
     * For a chart without bars: the times of its slots, one each, in ascending order. Applied in place like
     * `bars`, as an array or a `TimeFeed`; give `bars` or `times`, not both. `mergeTimes` makes one list
     * from several sets of time-stamped points.
     */
    times?: readonly UnixSeconds[] | TimeFeed;
    onVisibleRangeChange?: (range: BarRange) => void;
    /** The pointer moved over a pane, or left the chart (null). */
    onPointerMove?: (event: PointerEvent | null) => void;
    onClick?: (event: PointerEvent) => void;
    /**
     * A click in a pane, or on a level line's tag, with the id of the scene item or level line under it, or
     * null for none. While it is set, the chart looks for the item under the pointer as it moves.
     */
    onItemClick?: (event: ItemClick) => void;
    /** Receives the viewport, for anything the components do not cover, and null when it goes. */
    viewportRef?: Ref<CanvasViewportHandle | null>;
    /**
     * Makes the viewport; defaults to `createCanvasViewport`. Tests pass a fake here. Changing it makes
     * the viewport again, so pass a stable function.
     */
    createViewport?: (options: CanvasViewportOptions) => CanvasViewportHandle;
    className?: string;
    /** Styles for the chart's outer element. Give it a size; the chart fills it and follows it. */
    style?: CSSProperties;
    /** Panes, and any HTML to draw over the chart. */
    children?: ReactNode;
}

const ROOT: CSSProperties = { position: 'relative' };
const FILL: CSSProperties = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** The layer the host's HTML goes in. It lets the pointer through to the chart; give buttons `pointer-events: auto`. */
const LAYER: CSSProperties = { ...FILL, pointerEvents: 'none' };

/**
 * A chart with one viewport for its whole life, made again only when a creation-time option changes.
 * Put a `<MainPane>` and any `<Pane>`s inside it, in the order they are to be stacked.
 */
export function Chart(props: ChartProps): ReactNode {
    return <ChartHost {...props} source={null} />;
}

/** The props of `EditorChart`: those of `Chart`, and the editor it draws. */
export interface EditorChartProps extends ChartProps {
    /**
     * What the chart shows: its panes, studies, drawings and view. The chart follows every change of it, and what a person
     * does on the chart goes to it. One editor draws one chart at a time; another editor replaces everything in place.
     */
    editor: ChartEditor;
    /** Colors for some of the layout's color names, as six-digit hex, in place of the theme's. Compared by content. */
    colors?: ChartColors;
}

/**
 * A chart drawn from a `ChartEditor` instead of from pane and series components. It takes every prop of `Chart`, which
 * still gives the bars and the theme. Inside it go `<EditorPane>`s for what the host draws over the editor's panes,
 * `<DrawingTools>`, and any HTML; panes and series do not, since the editor holds them.
 */
export function EditorChart({ editor, colors, ...props }: EditorChartProps): ReactNode {
    return <ChartHost {...props} source={{ editor, colors, bind: bindChart }} />;
}

function ChartHost(props: ChartProps & { source: EditorSource | null }): ReactNode {
    const {
        source,
        theme,
        bars,
        times,
        behavior,
        access,
        onVisibleRangeChange,
        onPointerMove,
        onClick,
        onItemClick,
        viewportRef,
        createViewport = createCanvasViewport,
        className,
        style,
        children,
        ...creation
    } = props;
    const [chart] = useState(() => new ChartController());
    // An error raised outside React, by a feed update or a reordered component, is thrown here so the nearest error boundary sees it.
    const [failure, setFailure] = useState<{ error: unknown } | null>(null);
    const host = useRef<HTMLDivElement>(null);
    const layer = useRef<HTMLDivElement>(null);
    const group = use(LinkContext);
    const options = useContentStable(creation);

    useLayoutEffect(() => {
        chart.update(
            { theme, bars, times, behavior, access, editor: source, onVisibleRangeChange, onPointerMove, onClick, onItemClick },
            (error) => setFailure({ error })
        );
    });
    useLayoutEffect(() => {
        const container = host.current;
        const overlay = layer.current;
        if (!container || !overlay) throw new Error('The chart has no element to draw into');
        const viewport = createViewport({ ...options, container, theme: chart.theme, behavior: chart.behavior, access: chart.access });
        const leaveGroup = atomically(
            () => {
                chart.attach(viewport, overlay);
                return group?.add(viewport) ?? null;
            },
            () => {
                chart.detach();
                viewport.destroy();
            }
        );
        return () => {
            // A linked chart leaves the link before its viewport is destroyed.
            leaveGroup?.();
            chart.detach();
            viewport.destroy();
        };
    }, [chart, createViewport, options, group]);
    // The ref is null before the viewport is made, so the handle it holds is typed to allow that.
    useImperativeHandle<CanvasViewportHandle | null, CanvasViewportHandle | null>(viewportRef, () => chart.viewport, [
        chart,
        createViewport,
        options,
        group
    ]);

    const { fontFamily = AXIS_FONT_FAMILY, timeZone, barIntervalSeconds } = options;
    const look = useMemo(() => ({ theme, fontFamily, timeZone, barIntervalSeconds }), [theme, fontFamily, timeZone, barIntervalSeconds]);

    if (failure) throw failure.error;
    return (
        <div className={className} style={style ? { ...ROOT, ...style } : ROOT}>
            <div ref={host} style={FILL} />
            <div ref={layer} style={LAYER}>
                <ChartContext value={chart}>
                    <ChartLookContext value={look}>
                        <EditorContext value={source?.editor ?? null}>{children}</EditorContext>
                    </ChartLookContext>
                </ChartContext>
            </div>
        </div>
    );
}

/**
 * The value from the latest render, or the one before it while their content is the same, so an object
 * written inline does not count as a change. Updating state during render is how React adjusts state
 * to new props without an extra commit.
 */
function useContentStable<T>(value: T): T {
    const [stable, setStable] = useState(value);
    if (stable === value || sameContent(stable, value)) return stable;
    setStable(value);
    return value;
}

/** The props of `MainPane`: its pane settings, applied in place, and what it draws. */
export interface MainPaneProps extends PaneSettings {
    /** Series, levels, a scene, and any HTML to draw over the pane, placed from its top left corner. */
    children?: ReactNode;
}

/** A pane below the main pane takes a weight, a fixed height, or both (the weight then applies once the height is set to null). */
export type PaneProps = MainPaneProps & {
    /** A stable id, unique among lower panes, to draw here and restore drawings when the pane returns. */
    id?: string;
} & ({ weight: number } | { height: number; weight?: number });

const BOX: CSSProperties = { position: 'absolute', left: 0 };
const HIDDEN: CSSProperties = { display: 'none' };

/**
 * The main pane: the one with the bars, always at the top. Its weight and scale apply in place; when it
 * unmounts its series, levels and scene go, and the pane stays with its bars.
 */
export function MainPane(props: MainPaneProps): ReactNode {
    return usePane(true, props);
}

/**
 * A pane below the main pane. Panes are stacked in the order their components are on the page, whatever
 * order they mount in, and a pane that unmounts takes everything in it.
 */
export function Pane(props: PaneProps): ReactNode {
    // A new id denotes a different pane, even in the same place in a chart.
    return <LowerPane key={props.id} {...props} />;
}

function LowerPane(props: PaneProps): ReactNode {
    return usePane(false, props, props.id);
}

function usePane(
    main: boolean,
    { weight, height, scale, onScaleChange, onWeightChange, onHeightChange, children }: MainPaneProps,
    drawingId?: string
): ReactNode {
    const name = main ? '<MainPane>' : '<Pane>';
    useNoEditor(name, 'its editor holds the panes; use <EditorPane> to draw over one');
    const chart = useChartController(name);
    const box = useRef<HTMLDivElement>(null);
    const [pane] = useState(() => new PaneController(main, box, null, drawingId));
    useLayoutEffect(() => {
        pane.update({ weight, height, scale, onScaleChange, onWeightChange, onHeightChange });
    });
    useLayoutEffect(() => chart.registerPane(pane), [chart, pane]);
    return (
        <PaneOverlay chart={chart} pane={pane} box={box}>
            {children}
        </PaneOverlay>
    );
}

/**
 * The box a pane's component renders. It lies over the pane, so HTML inside it is placed from the pane's corner. It is
 * also how the pane's place among its siblings is known: by where this element is on the page.
 */
function PaneOverlay({
    chart,
    pane,
    box,
    children
}: {
    chart: ChartController;
    pane: PaneController;
    box: Ref<HTMLDivElement>;
    children: ReactNode;
}): ReactNode {
    const layout = usePaneBox(chart, pane);
    return (
        <div ref={box} style={layout ? { ...BOX, top: layout.top, width: layout.width, height: layout.height } : HIDDEN}>
            <PaneContext value={pane}>{children}</PaneContext>
        </div>
    );
}

/** The props of `EditorPane`: which pane it is over, and what it draws there. */
export interface EditorPaneProps {
    /** The id of a pane of the editor's layout. While the layout has no such pane, nothing is drawn. */
    id: string;
    /** Levels, a scene, and any HTML to draw over the pane, placed from its top left corner. */
    children?: ReactNode;
}

/**
 * What a host draws over one pane of an `<EditorChart>`, whatever place the pane has in the layout now: levels, a scene
 * and HTML. It adds no pane, and nothing in it is part of the editor's layout.
 */
export function EditorPane({ id, children }: EditorPaneProps): ReactNode {
    if (!use(EditorContext)) throw new Error('<EditorPane> must be inside an <EditorChart>');
    // Keyed by the pane, so another id is another overlay.
    return (
        <EditorPaneOverlay key={id} id={id}>
            {children}
        </EditorPaneOverlay>
    );
}

function EditorPaneOverlay({ id, children }: EditorPaneProps): ReactNode {
    const chart = useChartController('<EditorPane>');
    const box = useRef<HTMLDivElement>(null);
    const [pane] = useState(() => new PaneController(false, box, id));
    useLayoutEffect(() => chart.registerEditorPane(pane), [chart, pane]);
    return (
        <PaneOverlay chart={chart} pane={pane} box={box}>
            {children}
        </PaneOverlay>
    );
}

/**
 * Adds an item to the pane it is in for as long as the component is mounted, and applies its props as
 * they change. Every series, level and scene component goes through this.
 */
function useChartItem<TProps>(
    name: string,
    kind: ItemKind<TProps>,
    props: TProps,
    marker: ElementRef<Element> | null,
    unique = false
): void {
    const pane = usePaneController(name);
    const [item] = useState(() => new ItemController(name, kind, marker, unique));
    useLayoutEffect(() => {
        item.update(props);
    });
    useLayoutEffect(() => pane.register(item), [pane, item]);
}

/** A series' component: its marker element gives its place in its pane's drawing order. */
function useSeries<TStyle, TData>(name: string, kind: ItemKind<SeriesItemProps<TStyle, TData>>, style: TStyle, data: TData): ReactNode {
    useNoEditor(name, "its editor holds the series; add a study to the editor's layout");
    const marker = useRef<HTMLTemplateElement>(null);
    useChartItem(name, kind, { style, data }, marker);
    return <template ref={marker} />;
}

/** One value per bar from `values` (an array or a `ValueFeed`), or time-stamped `points`. */
export type ValueSource = { values: ArrayLike<number> | ValueFeed; points?: never } | { points: readonly TimedValue[]; values?: never };

/** Both lines of values from `values` (a pair of arrays or a `RangeFeed`), or time-stamped `points`. */
export type RangeSource = { values: RangeValues | RangeFeed; points?: never } | { points: readonly TimedRange[]; values?: never };

/**
 * The props of `LineSeries`: its values and its style. The style is compared by content and applied in place, so it may
 * be written inline.
 */
export type LineSeriesProps = ValueSource & { style: LineSeriesStyle };
/** The props of `AreaSeries`: its values and its style, compared by content and applied in place. */
export type AreaSeriesProps = ValueSource & { style: AreaStyle };
/** The props of `HistogramSeries`: its values and its style, compared by content and applied in place. */
export type HistogramSeriesProps = ValueSource & { style: HistogramStyle };
/** The props of `RangeSeries`: its two lines of values and its style, compared by content and applied in place. */
export type RangeSeriesProps = RangeSource & { style: RangeStyle };

/**
 * A line through one value per bar, in the pane it is in. Series in a pane are drawn in the order their components are
 * on the page, first at the bottom; a value that is NaN leaves a gap.
 */
export function LineSeries({ style, values, points }: LineSeriesProps): ReactNode {
    return useSeries('<LineSeries>', lineKind, style, { values, points });
}

/** A line through one value per bar with the area under it filled, in the pane it is in, drawn in page order. */
export function AreaSeries({ style, values, points }: AreaSeriesProps): ReactNode {
    return useSeries('<AreaSeries>', areaKind, style, { values, points });
}

/** A bar for each value, such as volume, in the pane it is in, drawn in page order. */
export function HistogramSeries({ style, values, points }: HistogramSeriesProps): ReactNode {
    return useSeries('<HistogramSeries>', histogramKind, style, { values, points });
}

/** Two lines of values per bar with the band between them filled, such as Bollinger bands, drawn in page order. */
export function RangeSeries({ style, values, points }: RangeSeriesProps): ReactNode {
    return useSeries('<RangeSeries>', rangeKind, style, { values, points });
}

/** The props of `Level`: the level line it draws (`LevelLine`). */
export type LevelProps = LevelLine;

/** A horizontal line at one price, across the pane or between two times. Its props are compared by content and applied in place. */
export function Level(props: LevelProps): ReactNode {
    useChartItem('<Level>', levelKind, props, null);
    return null;
}

/** The props of `PaneScene`: the scene it draws. */
export interface PaneSceneProps {
    /** Compared by identity: build it with `buildScene` in a memo. Null draws nothing. */
    scene: Scene | null;
}

/** What Tapeplot draws over the pane's bars and series: markers, ribbons, bands. A pane holds one. */
export function PaneScene({ scene }: PaneSceneProps): ReactNode {
    useChartItem('<PaneScene>', sceneKind, scene, null, true);
    return null;
}
