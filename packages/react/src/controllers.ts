import type {
    BarRange,
    ChartAccessSettings,
    CrosshairMark,
    ItemHover,
    PaneIndex,
    PanedViewportEvents,
    PaneResize,
    UnixSeconds,
    Unsubscribe,
    ViewportBehavior
} from '@tapeplot/core';
import type { CanvasViewportHandle, ChartBinding, ChartTheme } from '@tapeplot/web';
import { ChartEventHub } from './controllerEvents';
import {
    axisSource,
    connectAxis,
    documentOrder,
    fullAccess,
    fullBehavior,
    insertsElement,
    sameAxisSource,
    SourceBinding,
    type AxisSource,
    type ChartSettings,
    type Crosshair,
    type EditorSource,
    type ItemPlace,
    type PaneBox,
    type PanePoint
} from './controllerModel';
import type { FeedRunner } from './feeds';
import type { PaneController } from './paneController';
import { atomically, sameContent } from './util';

export {
    SourceBinding,
    type ChartSettings,
    type Crosshair,
    type EditorSource,
    type ElementRef,
    type ItemKind,
    type PaneBox,
    type PanePoint,
    type PaneSettings
} from './controllerModel';
export { ItemController, PaneController } from './paneController';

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

/** An `<EditorPane>` on a chart, and which of the editor's panes it is over now, if any: the main one, one below, or none. */
interface EditorPaneEntry {
    readonly pane: PaneController;
    over: 'main' | 'lower' | null;
}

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
    private readonly events = new ChartEventHub({
        settings: () => this.props,
        paneAt: (index) => this.paneAt(index),
        onPaneResize: (resize) => this.resized(resize)
    });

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
        return this.events.crosshair;
    }

    /** The item with an id under the pointer; null when there is none, and while nothing asks for items. */
    get hoveredItem(): ItemHover | null {
        return this.events.hoveredItem;
    }

    /** The crosshair the chart last drew, from its pointer, its keyboard or a linked chart; null when it shows none. */
    get crosshairMark(): CrosshairMark | null {
        return this.events.crosshairMark;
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
        this.events.syncDemand();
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
            observer: new MutationObserver((records) => {
                // A move is a removal and an insertion; text changing, as in a legend, never moves anything.
                if (records.some(insertsElement)) this.run(() => this.syncOrder());
            })
        };
        this.live = live;
        atomically(
            () => {
                this.events.attach(viewport);
                live.axis.set(axisSource(props));
                // After the bars, so the view the editor holds is shown at once.
                this.bindEditor(live);
                if (this.main) this.attachPane(this.main);
                for (const pane of documentOrder(this.registered)) this.attachPane(pane);
                live.observer.observe(layer, { childList: true, subtree: true });
            },
            () => this.detach()
        );
        this.events.notifyLayout();
    }

    /** Lets go of the viewport, which the caller is about to destroy. Nothing is removed from it first. */
    detach(): void {
        const live = this.live;
        if (!live) return;
        this.live = null;
        live.observer.disconnect();
        this.events.detach();
        live.axis.dispose();
        this.main?.release();
        for (const pane of live.panes) pane.release();
        for (const entry of this.editorPanes) {
            if (entry.over) entry.pane.release();
            entry.over = null;
        }
        live.binding?.chart.release();
        this.events.notifyLayout();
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
        return this.events.on(event, handler);
    }

    /** Subscribes to every change of what the hooks read: each frame drawn, and a viewport made or let go. */
    onLayout(listener: () => void): Unsubscribe {
        return this.events.onLayout(listener);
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
            this.events.notifyLayout();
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
}
