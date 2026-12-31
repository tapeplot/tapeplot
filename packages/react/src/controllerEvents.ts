import type { CrosshairMark, ItemHover, PaneIndex, PanedViewportEvents, PaneResize, Unsubscribe } from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';
import { crosshairOf, type ChartSettings, type Crosshair } from './controllerModel';
import type { PaneController } from './paneController';

type Listeners = { [K in keyof PanedViewportEvents]: Set<(payload: PanedViewportEvents[K]) => void> };

/** The viewport's events the controller holds only while something wants them. */
const ON_DEMAND: ReadonlySet<keyof PanedViewportEvents> = new Set([
    'itemHover',
    'itemClick',
    'crosshairChange',
    'neededPriceAxisWidthChange'
]);

/** Viewport event hooks that `ChartEventHub` queries on its owning `ChartController`. */
export interface ChartEventHost {
    settings(): ChartSettings | null;
    paneAt(index: PaneIndex): PaneController | null;
    onPaneResize(resize: PaneResize): void;
}

/**
 * Event forwarding and on-demand subscription manager for `ChartController`. Holds listener sets across viewport
 * replacements and subscribes to expensive viewport events only while someone listens for them.
 */
export class ChartEventHub {
    private readonly host: ChartEventHost;
    private viewport: CanvasViewportHandle | null = null;
    private subscriptions: Unsubscribe[] = [];
    /** The viewport's item events, held only while something wants them, since the viewport hit tests only while they are heard. */
    private itemSubscriptions: Unsubscribe[] | null = null;
    /** The viewport's crosshair changes, held only while something listens for them. */
    private crosshairSubscription: Unsubscribe | null = null;
    /** The viewport's reports of the price axis width it needs, held only while something listens for them. */
    private axisWidthSubscription: Unsubscribe | null = null;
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

    constructor(host: ChartEventHost) {
        this.host = host;
    }

    get crosshair(): Crosshair | null {
        return this.crosshairNow;
    }

    get hoveredItem(): ItemHover | null {
        return this.hoveredNow;
    }

    get crosshairMark(): CrosshairMark | null {
        return this.crosshairMarkNow;
    }

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        handlers.add(handler);
        if (ON_DEMAND.has(event)) this.syncDemand();
        return () => {
            handlers.delete(handler);
            if (ON_DEMAND.has(event)) this.syncDemand();
        };
    }

    onLayout(listener: () => void): Unsubscribe {
        this.layoutListeners.add(listener);
        return () => {
            this.layoutListeners.delete(listener);
        };
    }

    attach(viewport: CanvasViewportHandle): void {
        this.viewport = viewport;
        this.subscriptions = [
            viewport.on('visibleRangeChange', (range) => {
                this.host.settings()?.onVisibleRangeChange?.(range);
                this.emit('visibleRangeChange', range);
            }),
            viewport.on('pointerMove', (event) => {
                this.crosshairNow = event && crosshairOf(viewport, event);
                this.host.settings()?.onPointerMove?.(event);
                this.emit('pointerMove', event);
            }),
            viewport.on('click', (event) => {
                this.host.settings()?.onClick?.(event);
                this.emit('click', event);
            }),
            viewport.on('priceScaleChange', (change) => {
                this.host.paneAt(change.pane)?.settings.onScaleChange?.(change.options, change.drawnMode);
                this.emit('priceScaleChange', change);
            }),
            viewport.on('paneResize', (resize) => {
                this.host.onPaneResize(resize);
                this.emit('paneResize', resize);
            }),
            viewport.on('draw', (summary) => {
                this.emit('draw', summary);
                this.notifyLayout();
            })
        ];
        this.syncDemand();
    }

    detach(): void {
        this.viewport = null;
        for (const unsubscribe of this.subscriptions) unsubscribe();
        this.subscriptions = [];
        for (const unsubscribe of this.itemSubscriptions ?? []) unsubscribe();
        this.itemSubscriptions = null;
        this.crosshairSubscription?.();
        this.crosshairSubscription = null;
        this.axisWidthSubscription?.();
        this.axisWidthSubscription = null;
        this.crosshairNow = null;
        this.hoveredNow = null;
        this.crosshairMarkNow = null;
    }

    /** Holds the viewport's events that cost something to report, or are rarely wanted, only while they are wanted. */
    syncDemand(): void {
        const viewport = this.viewport;
        if (!viewport) return;
        this.syncItemEvents(viewport);
        this.syncAxisWidthEvents(viewport);
        this.syncCrosshairEvents(viewport);
    }

    notifyLayout(): void {
        for (const listener of this.layoutListeners) listener();
    }

    private syncCrosshairEvents(viewport: CanvasViewportHandle): void {
        const wanted = this.listeners.crosshairChange.size > 0;
        if (wanted === (this.crosshairSubscription !== null)) return;
        if (!wanted) {
            this.crosshairSubscription?.();
            this.crosshairSubscription = null;
            this.crosshairMarkNow = null;
            return;
        }
        // The mark on screen now, since the viewport reports only changes.
        this.crosshairMarkNow = viewport.crosshairMark();
        this.crosshairSubscription = viewport.on('crosshairChange', (mark) => {
            this.crosshairMarkNow = mark;
            this.emit('crosshairChange', mark);
        });
    }

    /** Holds the viewport's reports of the axis width it needs while a listener wants them; they are rarely wanted. */
    private syncAxisWidthEvents(viewport: CanvasViewportHandle): void {
        const wanted = this.listeners.neededPriceAxisWidthChange.size > 0;
        if (wanted === (this.axisWidthSubscription !== null)) return;
        if (!wanted) {
            this.axisWidthSubscription?.();
            this.axisWidthSubscription = null;
            return;
        }
        this.axisWidthSubscription = viewport.on('neededPriceAxisWidthChange', (width) => this.emit('neededPriceAxisWidthChange', width));
    }

    /**
     * Holds the viewport's item events while a hook, a listener or the `onItemClick` prop wants them, and lets
     * go of them otherwise, so a chart nobody asks about items for does no hit testing as the pointer moves.
     */
    private syncItemEvents(viewport: CanvasViewportHandle): void {
        const wanted =
            this.listeners.itemHover.size > 0 || this.listeners.itemClick.size > 0 || this.host.settings()?.onItemClick !== undefined;
        if (wanted === (this.itemSubscriptions !== null)) return;
        if (!wanted) {
            for (const unsubscribe of this.itemSubscriptions ?? []) unsubscribe();
            this.itemSubscriptions = null;
            if (this.hoveredNow) {
                this.hoveredNow = null;
                this.emit('itemHover', null);
            }
            return;
        }
        this.itemSubscriptions = [
            viewport.on('itemHover', (hover) => {
                this.hoveredNow = hover;
                this.emit('itemHover', hover);
            }),
            viewport.on('itemClick', (click) => {
                this.host.settings()?.onItemClick?.(click);
                this.emit('itemClick', click);
            })
        ];
    }

    private emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        for (const handler of handlers) handler(payload);
    }
}
