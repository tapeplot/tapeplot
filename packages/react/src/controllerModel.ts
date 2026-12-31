import {
    DEFAULT_BEHAVIOR,
    type Bar,
    type BarRange,
    type ChartAccessSettings,
    type ChartEditor,
    type ItemClick,
    type PaneIndex,
    type PointerEvent,
    type PriceScaleMode,
    type PriceScaleOptions,
    type SeriesHandle,
    type UnixSeconds,
    type Unsubscribe,
    type ViewportBehavior
} from '@tapeplot/core';
import { DEFAULT_CHART_ACCESS, changeBehavior, changeChartAccess } from '@tapeplot/core/internal';
import type { bindChart, CanvasViewportHandle, ChartColors, ChartTheme } from '@tapeplot/web';
import { BarFeed, TimeFeed, type FeedRunner } from './feeds';

/** Where an item is drawn while its chart has a viewport. Shared by a pane and everything in it. */
export interface ItemPlace {
    readonly viewport: CanvasViewportHandle;
    /** The pane's index now. It changes as panes above it are added, removed or moved, so it is read each time. */
    pane(): PaneIndex;
    /** Runs a change that began outside React, such as a feed update, so that its error reaches the chart's error boundary. */
    readonly run: FeedRunner;
}

/** An item while it is on a chart, as its kind added it. */
export interface ItemAttachment<TProps> {
    /** The series handle, which the pane orders; null for an item that is not a series. */
    readonly series: SeriesHandle<unknown> | null;
    /** Applies whatever changed since the props it was added with or last updated with. */
    update(props: TProps): void;
    /** Stops following any feed. Called whenever the item leaves the chart, before `remove` when there is one. */
    release(): void;
    /** Takes the item off its pane, which is staying. */
    remove(): void;
}

/** How one kind of item (a line series, a level, a scene) is added to a pane. */
export type ItemKind<TProps> = (place: ItemPlace, props: TProps) => ItemAttachment<TProps>;

/** Something whose place among its siblings follows its element's place on the page. */
export interface Placed {
    /** How the item is named in errors, such as `<LineSeries>`. */
    readonly name: string;
    element(): Element | null;
}

/** What a pane needs of the items in it, whatever their props. */
export interface PaneItem extends Placed {
    /** Whether a pane can hold only one item of this name. */
    readonly unique: boolean;
    readonly series: SeriesHandle<unknown> | null;
    attach(place: ItemPlace): void;
    release(): void;
    remove(): void;
}

/** A ref to an element, as React fills it in. */
export interface ElementRef<T extends Element> {
    readonly current: T | null;
}

/** A pane's props that the bindings apply to the viewport. */
export interface PaneSettings {
    /**
     * Height relative to the other panes. Applied when it changes, so a value passed back from `onWeightChange` keeps the
     * user's choice.
     */
    weight?: number;
    /**
     * A fixed height in CSS pixels, which the pane keeps while the weighted panes share the rest; null
     * lays it out by weight again. Applied when it changes, like `weight`.
     */
    height?: number | null;
    /** Price scale options, applied when their content changes. Pass back what `onScaleChange` reports to keep the user's choice. */
    scale?: Partial<PriceScaleOptions>;
    /**
     * The user changed this pane's price scale: dragged or wheeled its axis, dragged a fixed pane, or double clicked the axis.
     * `drawnMode` is the mode the pane is drawn in, which is `linear` where `options.mode` cannot be drawn, such as log
     * while the pane holds a value at or below zero (see `PriceScaleOptions.mode`).
     */
    onScaleChange?: (options: PriceScaleOptions, drawnMode: PriceScaleMode) => void;
    /** The user dragged a separator next to this pane, changing its weight. */
    onWeightChange?: (weight: number) => void;
    /** The user dragged a separator next to this pane, changing its fixed height. Pass it back as `height` to keep the user's choice. */
    onHeightChange?: (height: number | null) => void;
}

/** Where the crosshair is: the bar it is on, and the pointer's place in the pane under it. */
export interface Crosshair {
    /** The bar the crosshair's line is on: the bar under the pointer, rounded to a whole bar. */
    index: number;
    /** The open time of that bar; extrapolated beyond the last bar. */
    time: UnixSeconds;
    /** The pane under the pointer, by index; compare with `usePaneIndex`. */
    pane: PaneIndex;
    /** The price under the pointer on that pane's scale; null while the pane has no scale. */
    price: number | null;
    /** The pointer's position in the pane, in CSS pixels. */
    x: number;
    y: number;
}

/** Where a pane is on the chart, in CSS pixels from the chart's top left corner. */
export interface PaneBox {
    top: number;
    width: number;
    height: number;
}

/** A time and price as a position in a pane, in CSS pixels from the pane's top left corner. */
export interface PanePoint {
    x: number;
    y: number;
    /** Whether the point is inside the pane, edges included. */
    inView: boolean;
}

/** The chart's props that the bindings apply in place. */
export interface ChartSettings {
    theme: ChartTheme;
    bars: readonly Bar[] | BarFeed | undefined;
    times: readonly UnixSeconds[] | TimeFeed | undefined;
    behavior: Partial<ViewportBehavior> | undefined;
    access: Partial<ChartAccessSettings> | undefined;
    /** What an `<EditorChart>` draws its panes and drawings from; null for a `<Chart>`, whose components do. */
    editor: EditorSource | null;
    onVisibleRangeChange?: (range: BarRange) => void;
    onPointerMove?: (event: PointerEvent | null) => void;
    onClick?: (event: PointerEvent) => void;
    onItemClick?: (event: ItemClick) => void;
}

/** An editor, and the host's shades of its layout's named colors. */
export interface EditorSource {
    readonly editor: ChartEditor;
    readonly colors: ChartColors | undefined;
    /** Passed in by `<EditorChart>`, so that an app with only `<Chart>`s does not bundle it. */
    readonly bind: typeof bindChart;
}

export function crosshairOf(viewport: CanvasViewportHandle, event: PointerEvent): Crosshair {
    const index = Math.round(event.index);
    const time = viewport.indexToTime(index);
    if (time === null) throw new Error(`The chart reported the pointer at bar ${event.index} but has no bars`);
    return { index, time, pane: event.pane, price: event.price, x: event.x, y: event.y };
}

/** Where the chart's time axis comes from: the bars (none at all reads as no bars yet) or the times. */
export type AxisSource = { kind: 'bars'; bars: ChartSettings['bars'] } | { kind: 'times'; times: readonly UnixSeconds[] | TimeFeed };

export function axisSource({ bars, times }: ChartSettings): AxisSource {
    if (times === undefined) return { kind: 'bars', bars };
    if (bars !== undefined) throw new Error('A <Chart> takes its time axis from bars or from times, not both');
    return { kind: 'times', times };
}

export const sameAxisSource = (a: AxisSource, b: AxisSource): boolean =>
    a.kind === 'bars' ? b.kind === 'bars' && a.bars === b.bars : b.kind === 'times' && a.times === b.times;

export function connectAxis(viewport: CanvasViewportHandle, source: AxisSource, run: FeedRunner): Unsubscribe | null {
    if (source.kind === 'times') {
        const { times } = source;
        if (times instanceof TimeFeed) return times.connect(viewport, run);
        viewport.setTimes(times);
        return null;
    }
    const { bars } = source;
    if (bars instanceof BarFeed) return bars.connect(viewport, run);
    viewport.setBars(bars ?? []);
    return null;
}

/** Every accessibility setting: the defaults with the host's changes, so a setting the host stops giving goes back to its default. */
export function fullAccess(changes: Partial<ChartAccessSettings> | undefined): ChartAccessSettings {
    return changeChartAccess(DEFAULT_CHART_ACCESS, changes ?? {});
}

/** Every behavior switch: the defaults with the host's changes, so a switch the host stops setting goes back to its default. */
export function fullBehavior(changes: Partial<ViewportBehavior> | undefined): ViewportBehavior {
    return changeBehavior(DEFAULT_BEHAVIOR, changes ?? {});
}

/**
 * Keeps one target fed from one source: an array is set once, a feed is followed until the source
 * changes. A source the same as the current one, by `same`, is left alone, so a parent re-rendering
 * with the same data costs a comparison and nothing else.
 */
export class SourceBinding<TTarget, TSource> {
    private readonly target: TTarget;
    private readonly connect: (target: TTarget, source: TSource, run: FeedRunner) => Unsubscribe | null;
    private readonly same: (a: TSource, b: TSource) => boolean;
    private readonly run: FeedRunner;
    private bound: { source: TSource; release: Unsubscribe | null } | null = null;

    constructor(
        target: TTarget,
        connect: (target: TTarget, source: TSource, run: FeedRunner) => Unsubscribe | null,
        same: (a: TSource, b: TSource) => boolean,
        run: FeedRunner
    ) {
        this.target = target;
        this.connect = connect;
        this.same = same;
        this.run = run;
    }

    set(source: TSource): void {
        if (this.bound && this.same(this.bound.source, source)) return;
        this.dispose();
        this.bound = { source, release: this.connect(this.target, source, this.run) };
    }

    dispose(): void {
        this.bound?.release?.();
        this.bound = null;
    }
}

/** `Node.DOCUMENT_POSITION_FOLLOWING` and `Node.ELEMENT_NODE`, named here so nothing reads the `Node` global outside a browser. */
const FOLLOWING = 4;
const ELEMENT_NODE = 1;

export function insertsElement(record: MutationRecord): boolean {
    return Array.from(record.addedNodes).some((node) => node.nodeType === ELEMENT_NODE);
}

/** The items in the order their elements are on the page. */
export function documentOrder<T extends Placed>(items: readonly T[]): T[] {
    const elementOf = (item: T): Element => {
        const element = item.element();
        if (!element) throw new Error(`${item.name} has no element on the page to take its order from`);
        return element;
    };
    return [...items].sort((a, b) => {
        const first = elementOf(a);
        const second = elementOf(b);
        if (first === second) return 0;
        return first.compareDocumentPosition(second) & FOLLOWING ? -1 : 1;
    });
}
