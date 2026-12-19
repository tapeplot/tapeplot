import {
    DEFAULT_BEHAVIOR,
    type Bar,
    type BarRange,
    type ChartAccessSettings,
    type ChartEditor,
    type CrosshairMark,
    type ItemClick,
    type ItemHover,
    type PaneIndex,
    type PanedViewportEvents,
    type PaneResize,
    type PointerEvent,
    type PriceScaleMode,
    type PriceScaleOptions,
    type SeriesHandle,
    type UnixSeconds,
    type Unsubscribe,
    type ViewportBehavior
} from '@tapeplot/core';
import { DEFAULT_CHART_ACCESS, changeBehavior, changeChartAccess } from '@tapeplot/core/internal';
import type { bindChart, CanvasViewportHandle, ChartBinding, ChartColors, ChartTheme } from '@tapeplot/web';
import { BarFeed, TimeFeed, type FeedRunner } from './feeds';
import { atomically, sameContent } from './util';

/*
 * The bindings keep a tree of plain objects beside React's: one chart controller, a pane controller for
 * each pane component and an item controller for each series, level and scene. Components register their
 * controller with the one above in a layout effect, and the chart attaches the whole tree to a viewport
 * once it has one. React runs a parent's effects after its children's, so registering and attaching are
 * kept apart: a series registers before its pane is on the chart, and is added when the pane is.
 *
 * Because the tree outlives any one viewport, a viewport made again (a creation-time prop changed, or
 * Strict Mode remounted the chart) is filled from the tree without a single child effect running again.
 */

/** Where an item is drawn while its chart has a viewport. Shared by a pane and everything in it. */
interface ItemPlace {
    readonly viewport: CanvasViewportHandle;
    /** The pane's index now. It changes as panes above it are added, removed or moved, so it is read each time. */
    pane(): PaneIndex;
    /** Runs a change that began outside React, such as a feed update, so that its error reaches the chart's error boundary. */
    readonly run: FeedRunner;
}

/** An item while it is on a chart, as its kind added it. */
interface ItemAttachment<TProps> {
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
interface Placed {
    /** How the item is named in errors, such as `<LineSeries>`. */
    readonly name: string;
    element(): Element | null;
}

/** What a pane needs of the items in it, whatever their props. */
interface PaneItem extends Placed {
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

/** One series, level or scene component's link to the chart. */
export class ItemController<TProps> implements PaneItem {
    readonly name: string;
    readonly unique: boolean;
    private readonly kind: ItemKind<TProps>;
    private readonly marker: ElementRef<Element> | null;
    private props: { value: TProps } | null = null;
    private attachment: ItemAttachment<TProps> | null = null;

    /**
     * @param marker An element the component renders, whose place on the page gives the item's place in
     *   its pane's drawing order; null for an item whose order does not matter.
     */
    constructor(name: string, kind: ItemKind<TProps>, marker: ElementRef<Element> | null, unique = false) {
        this.name = name;
        this.kind = kind;
        this.marker = marker;
        this.unique = unique;
    }

    get series(): SeriesHandle<unknown> | null {
        return this.attachment?.series ?? null;
    }

    element(): Element | null {
        return this.marker?.current ?? null;
    }

    /** Takes the latest props, applying what changed when the item is on a chart. */
    update(props: TProps): void {
        this.props = { value: props };
        this.attachment?.update(props);
    }

    attach(place: ItemPlace): void {
        if (this.attachment) throw new Error(`${this.name} is already on a chart`);
        if (!this.props) throw new Error(`${this.name} was put on a chart before it had props`);
        this.attachment = this.kind(place, this.props.value);
    }

    release(): void {
        const attachment = this.attachment;
        this.attachment = null;
        attachment?.release();
    }

    remove(): void {
        const attachment = this.attachment;
        if (!attachment) return;
        this.attachment = null;
        attachment.release();
        attachment.remove();
    }
}

/** A pane's props that the bindings apply to the viewport. */
export interface PaneSettings {
    /** Height relative to the other panes. Applied when it changes, so a value passed back from `onWeightChange` keeps the user's choice. */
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

/** One pane component's link to the chart. */
export class PaneController implements Placed {
    readonly main: boolean;
    /** The id of the editor's pane this is drawn over, for an `<EditorPane>`; null for a pane the component itself adds. */
    readonly id: string | null;
    /** Stable drawing identity for a component-owned lower pane. */
    readonly drawingId: string | undefined;
    private readonly box: ElementRef<HTMLElement>;
    private props: PaneSettings = {};
    private items: PaneItem[] = [];
    /** Where the pane is while it is on a viewport; null otherwise. */
    private place: ItemPlace | null = null;
    /** The host's values last applied to the viewport, so unchanged props are not applied again. */
    private applied: { weight: number | undefined; height: number | null | undefined; scale: Partial<PriceScaleOptions> | undefined } = {
        weight: undefined,
        height: undefined,
        scale: undefined
    };
    /** The pane's weight and fixed height as the host or the user last set them; tell which panes a separator drag changed. */
    knownWeight = 0;
    knownHeight: number | null = null;

    constructor(main: boolean, box: ElementRef<HTMLElement>, id: string | null = null, drawingId?: string) {
        this.main = main;
        this.box = box;
        this.id = id;
        this.drawingId = drawingId;
    }

    get name(): string {
        if (this.id !== null) return '<EditorPane>';
        return this.main ? '<MainPane>' : '<Pane>';
    }

    get settings(): PaneSettings {
        return this.props;
    }

    element(): Element | null {
        return this.box.current;
    }

    /** The weight a new pane is added with: its own, or 1 for a pane of fixed height, which then needs none. */
    newPaneWeight(): number {
        const { weight, height } = this.props;
        if (weight !== undefined) return weight;
        if (height !== undefined && height !== null) return 1;
        throw new Error('A <Pane> needs a weight, its height relative to the other panes, or a fixed height');
    }

    update(props: PaneSettings): void {
        this.props = props;
        this.applyProps();
    }

    register(item: PaneItem): Unsubscribe {
        if (item.unique && this.items.some((other) => other.name === item.name)) {
            throw new Error(`A pane holds one ${item.name}; this ${this.name} has two`);
        }
        this.items.push(item);
        const place = this.place;
        if (place) {
            atomically(
                () => {
                    item.attach(place);
                    this.syncSeriesOrder();
                },
                () => this.unregister(item)
            );
        }
        return () => this.unregister(item);
    }

    /**
     * Puts the pane's props and items on a viewport. The chart has already added the pane.
     * @param weight The pane's weight in the viewport now.
     * @param height The pane's fixed height in the viewport now.
     */
    attach(place: ItemPlace, weight: number, height: number | null): void {
        if (this.place) throw new Error(`${this.name} is already on a chart`);
        this.place = place;
        // A new pane was added with the host's weight; the main pane's weight is the viewport's own until the host sets one.
        this.applied = { weight: this.main ? undefined : weight, height: undefined, scale: undefined };
        this.knownWeight = weight;
        this.knownHeight = height;
        this.applyProps();
        for (const item of this.items) item.attach(place);
        this.syncSeriesOrder();
    }

    /** Leaves the viewport without touching it: it is being destroyed, or is about to remove this pane whole. */
    release(): void {
        this.place = null;
        for (const item of this.items) item.release();
    }

    /** Takes every item off a pane that stays on the chart. */
    clear(): void {
        if (!this.place) return;
        this.place = null;
        for (const item of this.items) item.remove();
    }

    /** Draws the pane's series in the order their components are on the page. */
    syncSeriesOrder(): void {
        const place = this.place;
        if (!place) return;
        const series = this.items.filter((item) => item.series !== null);
        const wanted = documentOrder(series);
        if (wanted.every((item, position) => item === series[position])) return;
        place.viewport.setSeriesOrder(place.pane(), wanted.map(seriesOf));
        this.items = [...this.items.filter((item) => item.series === null), ...wanted];
    }

    private unregister(item: PaneItem): void {
        const at = this.items.indexOf(item);
        if (at < 0) return;
        this.items.splice(at, 1);
        if (this.place) item.remove();
    }

    /**
     * Applies a weight or scale the host changed. Only a change counts, so a user's drag stands until the
     * host sets something new; and a new value the pane already has, such as the user's own change passed
     * back from `onScaleChange`, is not applied again.
     */
    private applyProps(): void {
        const place = this.place;
        if (!place) return;
        const { weight, height, scale } = this.props;
        const { applied } = this;
        if (weight !== undefined && weight !== applied.weight) {
            applied.weight = weight;
            if (weight !== this.knownWeight) place.viewport.setPaneWeight(place.pane(), weight);
            this.knownWeight = weight;
        }
        if (height !== undefined && height !== applied.height) {
            applied.height = height;
            if (height !== this.knownHeight) place.viewport.setPaneHeight(place.pane(), height);
            this.knownHeight = height;
        }
        if (scale !== undefined && !sameContent(scale, applied.scale)) {
            applied.scale = scale;
            const pane = place.pane();
            if (!includes(place.viewport.priceScaleOptions(pane), scale)) place.viewport.setPriceScale(pane, scale);
        }
    }
}

/** Whether every option `part` names has the same value in `whole`. */
function includes(whole: PriceScaleOptions, part: Partial<PriceScaleOptions>): boolean {
    return (Object.keys(part) as (keyof PriceScaleOptions)[]).every((key) => sameContent(whole[key], part[key]));
}

function seriesOf(item: PaneItem): SeriesHandle<unknown> {
    if (!item.series) throw new Error(`${item.name} is not on the chart`);
    return item.series;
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

/** An `<EditorPane>` on a chart, and which of the editor's panes it is over now, if any: the main one, one below, or none. */
interface EditorPaneEntry {
    readonly pane: PaneController;
    over: 'main' | 'lower' | null;
}

type Listeners = { [K in keyof PanedViewportEvents]: Set<(payload: PanedViewportEvents[K]) => void> };

/** Everything that exists only while the chart has a viewport. */
interface Live {
    readonly viewport: CanvasViewportHandle;
    /** The panes below the main pane, top to bottom, as the viewport has them. */
    readonly panes: PaneController[];
    /** Feeds the time axis from the bars or the times, whichever the host gave. */
    readonly axis: SourceBinding<CanvasViewportHandle, AxisSource>;
    theme: ChartTheme;
    /** What draws the host's editor on the viewport; null for a chart without one. */
    binding: { readonly source: EditorSource; readonly chart: ChartBinding } | null;
    /** The behavior last applied, in full. */
    behavior: ViewportBehavior;
    /** The accessibility settings last applied, in full. */
    access: ChartAccessSettings;
    readonly subscriptions: Unsubscribe[];
    /** The viewport's item events, held only while something wants them, since the viewport hit tests only while they are heard. */
    itemSubscriptions: Unsubscribe[] | null;
    /** The viewport's crosshair changes, held only while something listens for them. */
    crosshairSubscription: Unsubscribe | null;
    /** The viewport's reports of the price axis width it needs, held only while something listens for them. */
    axisWidthSubscription: Unsubscribe | null;
    /** Notices components moved on the page, as a keyed list reordered by the host does, and orders the panes and series to match. */
    readonly observer: MutationObserver;
}

/** The chart component's link to its viewport, and the source of everything the hooks read. */
export class ChartController {
    private props: ChartSettings | null = null;
    private report: (error: unknown) => void = (error) => {
        throw error;
    };
    private main: PaneController | null = null;
    /** The panes below the main pane, in the order their components registered. */
    private readonly registered: PaneController[] = [];
    private readonly editorPanes: EditorPaneEntry[] = [];
    private live: Live | null = null;
    private crosshairNow: Crosshair | null = null;
    private hoveredNow: ItemHover | null = null;
    private crosshairMarkNow: CrosshairMark | null = null;
    private readonly listeners: Listeners = {
        visibleRangeChange: new Set(),
        pointerMove: new Set(),
        click: new Set(),
        priceScaleChange: new Set(),
        paneResize: new Set(),
        draw: new Set(),
        neededPriceAxisWidthChange: new Set(),
        itemHover: new Set(),
        itemClick: new Set(),
        crosshairChange: new Set()
    };
    /** Told whenever what the hooks read may have changed: each frame, and when the viewport comes or goes. */
    private readonly layoutListeners = new Set<() => void>();

    /**
     * Runs a change that began outside React: a feed update or a change to the page. React's error
     * boundaries see errors thrown while rendering and in effects, not these, so an error is handed to
     * the chart component, which throws it while rendering. This is the only place the bindings catch.
     */
    readonly run: FeedRunner = (change) => {
        try {
            change();
        } catch (error) {
            this.report(error);
        }
    };

    get viewport(): CanvasViewportHandle | null {
        return this.live?.viewport ?? null;
    }

    get crosshair(): Crosshair | null {
        return this.crosshairNow;
    }

    /** The item with an id under the pointer; null when there is none, and while nothing asks for items. */
    get hoveredItem(): ItemHover | null {
        return this.hoveredNow;
    }

    /** The crosshair the chart last drew, from its pointer, its keyboard or a linked chart; null when it shows none. */
    get crosshairMark(): CrosshairMark | null {
        return this.crosshairMarkNow;
    }

    get theme(): ChartTheme {
        return this.settings().theme;
    }

    /** Takes the latest props and the way to reach the error boundary, applying what changed when there is a viewport. */
    update(props: ChartSettings, report: (error: unknown) => void): void {
        this.props = props;
        this.report = report;
        const live = this.live;
        if (!live) return;
        live.axis.set(axisSource(props));
        const { binding } = live;
        if (binding && binding.source.editor === props.editor?.editor) {
            if (!sameContent(live.theme, props.theme) || !sameContent(binding.source.colors, props.editor.colors)) {
                binding.chart.setTheme(props.theme, props.editor.colors);
                live.binding = { source: props.editor, chart: binding.chart };
            }
        } else {
            if (!sameContent(live.theme, props.theme)) live.viewport.setTheme(props.theme);
            this.unbindEditor(live);
            this.bindEditor(live);
        }
        live.theme = props.theme;
        const behavior = fullBehavior(props.behavior);
        // The editor owns the bar style while bound. Restore the latest prop when the editor lets go.
        if (!sameContent(live.behavior, behavior) || (binding && !live.binding)) {
            live.viewport.setBehavior(live.binding ? { ...behavior, barStyle: live.viewport.behavior().barStyle } : behavior);
            live.behavior = behavior;
        }
        const access = fullAccess(props.access);
        if (!sameContent(live.access, access)) {
            live.viewport.setAccess(access);
            live.access = access;
        }
        this.syncDemand();
    }

    /** The accessibility settings a new viewport is made with: the defaults with the host's changes. */
    get access(): ChartAccessSettings {
        return fullAccess(this.settings().access);
    }

    /** The behavior a new viewport is made with: every switch, with the host's changes to the defaults. */
    get behavior(): ViewportBehavior {
        return fullBehavior(this.settings().behavior);
    }

    /**
     * Fills a new viewport from the tree: bars, then the main pane, then the other panes in page order.
     * @param layer The element the pane components render into, watched for reordered components.
     */
    attach(viewport: CanvasViewportHandle, layer: Element): void {
        if (this.live) throw new Error('This chart already has a viewport');
        const props = this.settings();
        const live: Live = {
            viewport,
            panes: [],
            axis: new SourceBinding(viewport, connectAxis, sameAxisSource, this.run),
            theme: props.theme,
            binding: null,
            behavior: fullBehavior(props.behavior),
            access: fullAccess(props.access),
            subscriptions: [],
            itemSubscriptions: null,
            crosshairSubscription: null,
            axisWidthSubscription: null,
            observer: new MutationObserver((records) => {
                // A move is a removal and an insertion; text changing, as in a legend, never moves anything.
                if (records.some(insertsElement)) this.run(() => this.syncOrder());
            })
        };
        this.live = live;
        atomically(
            () => {
                live.subscriptions.push(...this.forwardEvents(viewport));
                this.syncDemand();
                live.axis.set(axisSource(props));
                // After the bars, so the view the editor holds is shown at once.
                this.bindEditor(live);
                if (this.main) this.attachPane(this.main);
                for (const pane of documentOrder(this.registered)) this.attachPane(pane);
                live.observer.observe(layer, { childList: true, subtree: true });
            },
            () => this.detach()
        );
        this.notifyLayout();
    }

    /** Lets go of the viewport, which the caller is about to destroy. Nothing is removed from it first. */
    detach(): void {
        const live = this.live;
        if (!live) return;
        this.live = null;
        live.observer.disconnect();
        for (const unsubscribe of live.subscriptions) unsubscribe();
        for (const unsubscribe of live.itemSubscriptions ?? []) unsubscribe();
        live.crosshairSubscription?.();
        live.axisWidthSubscription?.();
        live.axis.dispose();
        this.main?.release();
        for (const pane of live.panes) pane.release();
        for (const entry of this.editorPanes) {
            if (entry.over) entry.pane.release();
            entry.over = null;
        }
        live.binding?.chart.release();
        this.crosshairNow = null;
        this.hoveredNow = null;
        this.crosshairMarkNow = null;
        this.notifyLayout();
    }

    /** Puts an `<EditorPane>` over the editor's pane with its id, whenever the editor has one. */
    registerEditorPane(pane: PaneController): Unsubscribe {
        const entry: EditorPaneEntry = { pane, over: null };
        this.editorPanes.push(entry);
        const unregister = (): void => {
            const at = this.editorPanes.indexOf(entry);
            if (at < 0) return;
            this.editorPanes.splice(at, 1);
            if (entry.over) pane.clear();
        };
        if (this.live) atomically(() => this.syncEditorPanes(), unregister);
        return unregister;
    }

    registerPane(pane: PaneController): Unsubscribe {
        if (pane.main) {
            if (this.main) throw new Error('A chart has one <MainPane>; this chart has two');
            this.main = pane;
        } else {
            this.registered.push(pane);
        }
        if (this.live) {
            atomically(
                () => {
                    this.attachPane(pane);
                    this.syncPaneOrder();
                },
                () => this.unregisterPane(pane)
            );
        }
        return () => this.unregisterPane(pane);
    }

    /** Subscribes to one of the viewport's events, across every viewport the chart has from now on. */
    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        handlers.add(handler);
        if (ON_DEMAND.has(event)) this.syncDemand();
        return () => {
            handlers.delete(handler);
            if (ON_DEMAND.has(event)) this.syncDemand();
        };
    }

    /** Subscribes to every change of what the hooks read: each frame drawn, and a viewport made or let go. */
    onLayout(listener: () => void): Unsubscribe {
        this.layoutListeners.add(listener);
        return () => {
            this.layoutListeners.delete(listener);
        };
    }

    visibleRange(): BarRange | null {
        return this.live?.viewport.visibleRange() ?? null;
    }

    /** The pane's index in the viewport, or null while it is not on one. */
    paneIndex(pane: PaneController): PaneIndex | null {
        const live = this.live;
        if (!live) return null;
        if (pane.id !== null) return live.binding?.chart.paneIndex(pane.id) ?? null;
        if (pane.main) return this.main === pane ? 0 : null;
        const position = live.panes.indexOf(pane);
        return position < 0 ? null : position + 1;
    }

    /** Where the pane is on the chart; null while it is not on a viewport. */
    paneBox(pane: PaneController): PaneBox | null {
        const viewport = this.viewport;
        const index = this.paneIndex(pane);
        if (!viewport || index === null) return null;
        const { width, height } = viewport.coordinates(index).size();
        return { top: viewport.paneTop(index), width, height };
    }

    /** A time and price as a position in the pane; null while the pane has no layout, no bars or no price scale. */
    panePoint(pane: PaneController, time: UnixSeconds, price: number): PanePoint | null {
        const viewport = this.viewport;
        const index = this.paneIndex(pane);
        if (!viewport || index === null) return null;
        const at = viewport.timeToIndex(time);
        if (at === null) return null;
        const coordinates = viewport.coordinates(index);
        const x = coordinates.indexToX(at);
        const y = coordinates.priceToY(price);
        if (x === null || y === null) return null;
        const { width, height } = coordinates.size();
        return { x, y, inView: x >= 0 && x <= width && y >= 0 && y <= height };
    }

    private settings(): ChartSettings {
        if (!this.props) throw new Error('The chart was used before its props were set');
        return this.props;
    }

    private requireLive(): Live {
        if (!this.live) throw new Error('The chart has no viewport');
        return this.live;
    }

    private bindEditor(live: Live): void {
        const { theme, editor: source } = this.settings();
        if (!source) return;
        const chart = source.bind(live.viewport, source.editor, { theme, colors: source.colors });
        live.binding = { source, chart };
        chart.onPanesChange(() => {
            this.syncEditorPanes();
            this.notifyLayout();
        });
        this.syncEditorPanes();
    }

    /** Takes an editor off a viewport that stays, with what the `<EditorPane>`s drew on its panes. */
    private unbindEditor(live: Live): void {
        const { binding } = live;
        if (!binding) return;
        for (const entry of this.editorPanes) {
            if (entry.over) entry.pane.clear();
            entry.over = null;
        }
        live.binding = null;
        binding.chart.release();
    }

    /** Puts what each `<EditorPane>` holds on the pane its id names now, and lets go of what went with a pane that is gone. */
    private syncEditorPanes(): void {
        const { viewport, binding } = this.requireLive();
        if (!binding) throw new Error('The chart has no editor');
        for (const entry of this.editorPanes) {
            const { pane } = entry;
            const index = this.paneIndex(pane);
            const over = index === null ? null : index === 0 ? 'main' : 'lower';
            if (over === entry.over) continue;
            // The main pane stays when a layout gives it another id; a pane below went with everything in it.
            if (entry.over === 'main') pane.clear();
            else if (entry.over === 'lower') pane.release();
            entry.over = over;
            if (index === null) continue;
            // The main pane by its place: what was drawn on it is taken off it after the id has moved to another pane.
            const at = over === 'main' ? () => 0 : () => this.indexOf(pane);
            pane.attach({ viewport, pane: at, run: this.run }, viewport.paneWeights()[index]!, viewport.fixedPaneHeights()[index]!);
        }
    }

    private attachPane(pane: PaneController): void {
        const live = this.requireLive();
        const { viewport } = live;
        const place: ItemPlace = { viewport, pane: () => this.indexOf(pane), run: this.run };
        if (pane.main) {
            pane.attach(place, viewport.paneWeights()[0]!, viewport.fixedPaneHeights()[0]!);
            return;
        }
        const weight = pane.newPaneWeight();
        viewport.addPane(weight, pane.drawingId);
        live.panes.push(pane);
        pane.attach(place, weight, null);
    }

    private unregisterPane(pane: PaneController): void {
        if (pane.main) {
            if (this.main !== pane) return;
            this.main = null;
            pane.clear();
            return;
        }
        const at = this.registered.indexOf(pane);
        if (at < 0) return;
        this.registered.splice(at, 1);
        const live = this.live;
        const position = live ? live.panes.indexOf(pane) : -1;
        if (!live || position < 0) return;
        pane.release();
        live.viewport.removePane(position + 1);
        live.panes.splice(position, 1);
    }

    private indexOf(pane: PaneController): PaneIndex {
        const index = this.paneIndex(pane);
        if (index === null) throw new Error(`This ${pane.name} is not on the chart`);
        return index;
    }

    /** Moves panes so the viewport has them in the order their components are on the page. */
    private syncPaneOrder(): void {
        const live = this.live;
        if (!live) return;
        for (const [position, pane] of documentOrder(live.panes).entries()) {
            const from = live.panes.indexOf(pane);
            if (from === position) continue;
            live.viewport.movePane(from + 1, position + 1);
            live.panes.splice(from, 1);
            live.panes.splice(position, 0, pane);
        }
    }

    private syncOrder(): void {
        const live = this.live;
        if (!live) return;
        this.syncPaneOrder();
        this.main?.syncSeriesOrder();
        for (const pane of live.panes) pane.syncSeriesOrder();
    }

    private paneAt(index: PaneIndex): PaneController | null {
        if (index === 0) return this.main;
        return this.live?.panes[index - 1] ?? null;
    }

    /** Tells each pane whose weight or fixed height a separator drag changed. */
    private resized({ weights, heights }: PaneResize): void {
        const panes = [this.main, ...(this.live?.panes ?? [])];
        for (const pane of panes) {
            const index = pane ? this.paneIndex(pane) : null;
            if (!pane || index === null) continue;
            const weight = weights[index];
            const height = heights[index];
            if (weight !== undefined && weight !== pane.knownWeight) {
                pane.knownWeight = weight;
                pane.settings.onWeightChange?.(weight);
            }
            if (height !== undefined && height !== pane.knownHeight) {
                pane.knownHeight = height;
                pane.settings.onHeightChange?.(height);
            }
        }
    }

    private forwardEvents(viewport: CanvasViewportHandle): Unsubscribe[] {
        return [
            viewport.on('visibleRangeChange', (range) => {
                this.props?.onVisibleRangeChange?.(range);
                this.emit('visibleRangeChange', range);
            }),
            viewport.on('pointerMove', (event) => {
                this.crosshairNow = event && crosshairOf(viewport, event);
                this.props?.onPointerMove?.(event);
                this.emit('pointerMove', event);
            }),
            viewport.on('click', (event) => {
                this.props?.onClick?.(event);
                this.emit('click', event);
            }),
            viewport.on('priceScaleChange', (change) => {
                this.paneAt(change.pane)?.settings.onScaleChange?.(change.options, change.drawnMode);
                this.emit('priceScaleChange', change);
            }),
            viewport.on('paneResize', (resize) => {
                this.resized(resize);
                this.emit('paneResize', resize);
            }),
            viewport.on('draw', (summary) => {
                this.emit('draw', summary);
                this.notifyLayout();
            })
        ];
    }

    /** Holds the viewport's events that cost something to report, or are rarely wanted, only while they are wanted. */
    private syncDemand(): void {
        const live = this.live;
        if (!live) return;
        this.syncItemEvents(live);
        this.syncAxisWidthEvents(live);
        const wanted = this.listeners.crosshairChange.size > 0;
        if (wanted === (live.crosshairSubscription !== null)) return;
        if (!wanted) {
            live.crosshairSubscription?.();
            live.crosshairSubscription = null;
            this.crosshairMarkNow = null;
            return;
        }
        // The mark on screen now, since the viewport reports only changes.
        this.crosshairMarkNow = live.viewport.crosshairMark();
        live.crosshairSubscription = live.viewport.on('crosshairChange', (mark) => {
            this.crosshairMarkNow = mark;
            this.emit('crosshairChange', mark);
        });
    }

    /** Holds the viewport's reports of the axis width it needs while a listener wants them; they are rarely wanted. */
    private syncAxisWidthEvents(live: Live): void {
        const wanted = this.listeners.neededPriceAxisWidthChange.size > 0;
        if (wanted === (live.axisWidthSubscription !== null)) return;
        if (!wanted) {
            live.axisWidthSubscription?.();
            live.axisWidthSubscription = null;
            return;
        }
        live.axisWidthSubscription = live.viewport.on('neededPriceAxisWidthChange', (width) =>
            this.emit('neededPriceAxisWidthChange', width)
        );
    }

    /**
     * Holds the viewport's item events while a hook, a listener or the `onItemClick` prop wants them, and lets
     * go of them otherwise, so a chart nobody asks about items for does no hit testing as the pointer moves.
     */
    private syncItemEvents(live: Live): void {
        const wanted = this.listeners.itemHover.size > 0 || this.listeners.itemClick.size > 0 || this.props?.onItemClick !== undefined;
        if (wanted === (live.itemSubscriptions !== null)) return;
        if (!wanted) {
            for (const unsubscribe of live.itemSubscriptions ?? []) unsubscribe();
            live.itemSubscriptions = null;
            if (this.hoveredNow) {
                this.hoveredNow = null;
                this.emit('itemHover', null);
            }
            return;
        }
        const { viewport } = live;
        live.itemSubscriptions = [
            viewport.on('itemHover', (hover) => {
                this.hoveredNow = hover;
                this.emit('itemHover', hover);
            }),
            viewport.on('itemClick', (click) => {
                this.props?.onItemClick?.(click);
                this.emit('itemClick', click);
            })
        ];
    }

    private emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        for (const handler of handlers) handler(payload);
    }

    private notifyLayout(): void {
        for (const listener of this.layoutListeners) listener();
    }
}

/** The viewport's events the controller holds only while something wants them. */
const ON_DEMAND: ReadonlySet<keyof PanedViewportEvents> = new Set([
    'itemHover',
    'itemClick',
    'crosshairChange',
    'neededPriceAxisWidthChange'
]);

function crosshairOf(viewport: CanvasViewportHandle, event: PointerEvent): Crosshair {
    const index = Math.round(event.index);
    const time = viewport.indexToTime(index);
    if (time === null) throw new Error(`The chart reported the pointer at bar ${event.index} but has no bars`);
    return { index, time, pane: event.pane, price: event.price, x: event.x, y: event.y };
}

/** Where the chart's time axis comes from: the bars (none at all reads as no bars yet) or the times. */
type AxisSource = { kind: 'bars'; bars: ChartSettings['bars'] } | { kind: 'times'; times: readonly UnixSeconds[] | TimeFeed };

function axisSource({ bars, times }: ChartSettings): AxisSource {
    if (times === undefined) return { kind: 'bars', bars };
    if (bars !== undefined) throw new Error('A <Chart> takes its time axis from bars or from times, not both');
    return { kind: 'times', times };
}

const sameAxisSource = (a: AxisSource, b: AxisSource): boolean =>
    a.kind === 'bars' ? b.kind === 'bars' && a.bars === b.bars : b.kind === 'times' && a.times === b.times;

function connectAxis(viewport: CanvasViewportHandle, source: AxisSource, run: FeedRunner): Unsubscribe | null {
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
function fullAccess(changes: Partial<ChartAccessSettings> | undefined): ChartAccessSettings {
    return changeChartAccess(DEFAULT_CHART_ACCESS, changes ?? {});
}

/** Every behavior switch: the defaults with the host's changes, so a switch the host stops setting goes back to its default. */
function fullBehavior(changes: Partial<ViewportBehavior> | undefined): ViewportBehavior {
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

function insertsElement(record: MutationRecord): boolean {
    return Array.from(record.addedNodes).some((node) => node.nodeType === ELEMENT_NODE);
}

/** The items in the order their elements are on the page. */
function documentOrder<T extends Placed>(items: readonly T[]): T[] {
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
