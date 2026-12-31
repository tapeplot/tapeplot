import {
    DEFAULT_BEHAVIOR,
    TimeIndex,
    describeChart,
    type AxisMode,
    type Bar,
    type BarRange,
    type ChartAccessSettings,
    type ChartDescription,
    type CrosshairMark,
    type FrameSummary,
    type ItemHover,
    type PaneIndex,
    type PanedViewportEvents,
    type PointerEvent,
    type PriceScaleOptions,
    type UnixSeconds,
    type Unsubscribe,
    type ViewportBehavior
} from '@tapeplot/core';
import { DEFAULT_CHART_ACCESS, changeBehavior, changeChartAccess } from '@tapeplot/core/internal';
import type { CanvasViewportHandle, CanvasViewportOptions, ChartTheme } from '@tapeplot/web';
import { FAKE_AXIS_WIDTH, FAKE_HEIGHT, FAKE_WIDTH, FakeViewportPanes } from './fakeViewportPanes';

export { FAKE_AXIS_WIDTH, FAKE_HEIGHT, FAKE_WIDTH };

/**
 * A viewport that draws nothing and writes down every call made to it, for testing the bindings without a
 * canvas. Panes, series, levels and scales are held by the core's own `PaneStack`, so the fake refuses
 * what the real renderer refuses, with the same messages; its time axis is the core's `SlotAxis`, so it
 * takes bars or times and switches between them as the real one does. Its layout is simple: every pane is
 * `FAKE_WIDTH` wide, the panes share `FAKE_HEIGHT` with no separators (fixed heights first, the rest by
 * weight), and the visible range spans the whole width. A floor for the price axis is kept and reported back, but
 * the panes stay `FAKE_WIDTH` wide; the width the axis needs is what a test gives `needAxisWidth`.
 */
export class FakeViewport extends FakeViewportPanes implements CanvasViewportHandle {
    /** The time set by `showCrosshairAt`, or null. */
    linkedTime: UnixSeconds | null = null;
    /** The floor set by `setMinPriceAxisWidth`, or null. */
    minAxisWidth: number | null = null;
    /** The width the price axis needs, as `neededPriceAxisWidth` reports it. */
    private axisNeed = FAKE_AXIS_WIDTH;
    private behaviorState: ViewportBehavior;
    private accessState: ChartAccessSettings;
    private timeIndex: TimeIndex | null = null;
    /** Whether the view is a fit nothing has changed since, as a new chart's is. */
    private fitHeld = true;
    /** The bar the pointer's crosshair is on, or null when it has none. */
    private pointerIndex: number | null = null;
    /** The crosshair last reported through `crosshairChange`. */
    private mark: CrosshairMark | null = null;
    /** The item last reported through `itemHover`. */
    private hovered: ItemHover | null = null;
    /** The axis width last reported through `neededPriceAxisWidthChange`. */
    private reportedAxisNeed = FAKE_AXIS_WIDTH;

    constructor(options: CanvasViewportOptions) {
        super(options);
        this.behaviorState = changeBehavior(DEFAULT_BEHAVIOR, options.behavior ?? {});
        this.accessState = changeChartAccess(DEFAULT_CHART_ACCESS, options.access ?? {});
    }

    setBars(bars: readonly Bar[]): void {
        this.record(`setBars(${bars.length})`);
        const switched = this.axis.mode !== 'bars';
        this.panes.setBars(bars);
        this.loadAxis(switched);
    }

    setTimes(times: readonly UnixSeconds[]): void {
        this.record(`setTimes(${times.length})`);
        const switched = this.axis.mode !== 'times';
        this.panes.setTimes(times);
        this.loadAxis(switched);
    }

    axisMode(): AxisMode {
        this.assertAlive();
        return this.axis.mode;
    }

    updateBar(bar: Bar): void {
        this.record(`updateBar(${bar.time})`);
        this.appended(this.panes.updateBar(bar), bar.time);
    }

    appendTime(time: UnixSeconds): void {
        this.record(`appendTime(${time})`);
        this.appended(this.panes.appendTime(time), time);
    }

    timeToIndex(time: UnixSeconds): number | null {
        return this.timeIndex ? this.timeIndex.indexOf(time) : null;
    }

    indexToTime(index: number): UnixSeconds | null {
        return this.timeIndex ? this.timeIndex.timeOf(index) : null;
    }

    visibleRange(): BarRange | null {
        return this.view ? { ...this.view } : null;
    }

    setVisibleRange(range: BarRange): void {
        this.record(`setVisibleRange(${range.from}, ${range.to})`);
        if (!this.view) throw new Error('Cannot set the visible range before any bars are set');
        this.view = { ...range };
        this.fitHeld = false;
        this.emit('visibleRangeChange', { ...range });
    }

    fitAll(): void {
        this.record('fitAll');
        this.fitHeld = true;
        if (!this.view) return;
        this.view = { from: 0, to: this.axis.length - 1 + this.behaviorState.rightMargin };
        this.emit('visibleRangeChange', { ...this.view });
    }

    showsAll(): boolean {
        this.assertAlive();
        return this.fitHeld && this.view !== null;
    }

    slotCount(): number {
        this.assertAlive();
        return this.axis.length;
    }

    measurePriceAxis(): void {
        this.record('measurePriceAxis');
    }

    setTheme(theme: ChartTheme): void {
        this.record(`setTheme(${theme.bg})`);
        this.theme = theme;
    }

    setBehavior(changes: Partial<ViewportBehavior>): void {
        this.record(`setBehavior(${JSON.stringify(changes)})`);
        this.behaviorState = changeBehavior(this.behaviorState, changes);
    }

    behavior(): ViewportBehavior {
        this.assertAlive();
        return { ...this.behaviorState };
    }

    setAccess(changes: Partial<ChartAccessSettings>): void {
        this.record(`setAccess(${JSON.stringify(changes)})`);
        this.accessState = changeChartAccess(this.accessState, changes);
    }

    accessSettings(): ChartAccessSettings {
        this.assertAlive();
        return { ...this.accessState };
    }

    /** The description the core writes from this fake's axis, panes and range, with times in UTC seconds. */
    description(): ChartDescription {
        this.assertAlive();
        const { instrument, interval, words } = this.accessState;
        if (this.view) this.panes.fit(this.view);
        return describeChart(
            {
                subject: { instrument, interval },
                candles: this.axis.candles,
                times: this.axis.time,
                panes: this.panes.panes,
                range: this.view,
                keyboard: this.behaviorState.keyboard,
                timeText: (time) => String(time)
            },
            words
        );
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        this.assertAlive();
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        handlers.add(handler);
        return () => {
            handlers.delete(handler);
        };
    }

    captureFrame(): HTMLCanvasElement {
        this.record('captureFrame');
        return document.createElement('canvas');
    }

    /** Records how many event handlers were still subscribed, so a test sees any the bindings left behind. */
    destroy(): void {
        this.record(`destroy(${this.listenerCount()} listeners)`);
        this.destroyed = true;
        this.panes.destroy();
        for (const handlers of Object.values(this.listeners)) handlers.clear();
    }

    showCrosshairAt(time: UnixSeconds): void {
        this.record(`showCrosshairAt(${time})`);
        if (!Number.isFinite(time)) throw new Error(`A crosshair needs a finite time, got ${time}`);
        this.linkedTime = time;
        this.markCrosshair();
    }

    clearCrosshair(): void {
        this.record('clearCrosshair');
        this.linkedTime = null;
        this.markCrosshair();
    }

    crosshairMark(): CrosshairMark | null {
        this.assertAlive();
        return this.mark && { ...this.mark };
    }

    neededPriceAxisWidth(): number {
        this.assertAlive();
        return this.axisNeed;
    }

    setMinPriceAxisWidth(width: number | null): void {
        this.record(`setMinPriceAxisWidth(${width})`);
        if (width !== null && !(Number.isFinite(width) && width >= 0)) {
            throw new Error(`The price axis cannot be at least ${width} pixels wide; give a finite width of 0 or more, or null for none`);
        }
        this.minAxisWidth = width;
    }

    // What the user and the renderer do, played by the tests.

    /** The pointer moves to `x`, `y` in a pane, or leaves the chart. */
    pointer(at: { pane: PaneIndex; x: number; y: number } | null): void {
        const event = at && this.pointerEvent(at);
        this.pointerIndex = event && Math.round(event.index);
        this.emit('pointerMove', event);
        // The real viewport reports the crosshair after the frame that draws it; the fake has no frames to wait for.
        this.markCrosshair();
    }

    /** A click at `x`, `y` in a pane, on the item with id `item` there, or on none (null). */
    click(at: { pane: PaneIndex; x: number; y: number }, item: string | null = null): void {
        if (item !== null) this.assertItem(at.pane, item);
        const event = this.pointerEvent(at);
        this.emit('click', event);
        if (this.listeners.itemClick.size > 0) this.emit('itemClick', { ...event, item });
    }

    /**
     * The pointer comes to rest over the item with id `item` in a pane, or over none (null). As the real
     * viewport does, it is reported only while something listens for items, and only when it changes.
     */
    hoverItem(over: ItemHover | null): void {
        if (over) this.assertItem(over.pane, over.item);
        const listening = this.listeners.itemHover.size > 0 || this.listeners.itemClick.size > 0;
        const next = listening ? over : null;
        const current = this.hovered;
        if (current === next || (current && next && current.pane === next.pane && current.item === next.item)) return;
        this.hovered = next;
        this.emit('itemHover', next);
    }

    /**
     * A frame is drawn, reported with what it drew as the real viewport reports it; then, as the real one does after
     * a frame, the width the axis needs if it changed since it was last reported.
     */
    drawFrame(): void {
        this.emit('draw', this.frameSummary());
        if (this.axisNeed !== this.reportedAxisNeed) {
            this.reportedAxisNeed = this.axisNeed;
            this.emit('neededPriceAxisWidthChange', this.axisNeed);
        }
    }

    /** The chart's labels come to need a price axis this wide, which the next frame drawn reports. */
    needAxisWidth(width: number): void {
        this.axisNeed = width;
    }

    /** The user changes a pane's scale, as dragging its axis does. */
    userScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void {
        this.panes.setScaleOptions(pane, options);
        this.emit('priceScaleChange', { pane, options: this.panes.scaleOptions(pane), drawnMode: this.panes.drawnMode(pane, this.view) });
    }

    /** The user drags a separator, leaving the panes with these weights and, if given, these fixed heights; `done` lets go of it. */
    userResize(weights: readonly number[], heights: readonly (number | null)[] = this.panes.fixedHeights(), done = false): void {
        this.panes.setSizes(weights, heights);
        this.emit('paneResize', { weights: this.panes.weights(), heights: this.panes.fixedHeights(), done });
    }

    /** The user pans or zooms. */
    userView(range: BarRange): void {
        this.view = { ...range };
        this.fitHeld = false;
        this.emit('visibleRangeChange', { ...range });
    }

    /** How many handlers are subscribed to events, across every kind. */
    listenerCount(): number {
        return Object.values(this.listeners).reduce((sum, handlers) => sum + handlers.size, 0);
    }

    /**
     * Reports the crosshair as a frame would draw it: the pointer's, else the linked time's slot; null when there
     * is neither or its slot is out of view.
     */
    private markCrosshair(): void {
        const timeIndex = this.timeIndex;
        const view = this.view;
        let next: CrosshairMark | null = null;
        if (timeIndex && view) {
            const index = this.pointerIndex ?? (this.linkedTime === null ? null : timeIndex.barAt(this.linkedTime));
            if (index !== null && index + 0.5 >= view.from && index - 0.5 <= view.to) {
                next = { source: this.pointerIndex === null ? 'link' : 'pointer', index, time: timeIndex.timeOf(index) };
            }
        }
        const current = this.mark;
        if (
            current === next ||
            (current && next && current.source === next.source && current.index === next.index && current.time === next.time)
        ) {
            return;
        }
        this.mark = next;
        this.emit('crosshairChange', next);
    }

    private pointerEvent({ pane, x, y }: { pane: PaneIndex; x: number; y: number }): PointerEvent {
        const coordinates = this.coordinates(pane);
        const index = coordinates.xToIndex(x);
        if (index === null) throw new Error('The fake has no bars to point at');
        return { pane, x, y, index, price: coordinates.yToPrice(y) };
    }

    /** What a frame drawn now would show: the slots, the panes, and those that have a height and a scale. */
    private frameSummary(): FrameSummary {
        const { panes } = this;
        const view = this.view;
        if (!view) return { slots: this.axis.length, panes: panes.count, panesWithData: 0 };
        panes.fit(view);
        const heights = this.heights();
        const panesWithData = panes.panes.filter((pane, index) => pane.scale !== null && (heights[index] ?? 0) > 0).length;
        return { slots: this.axis.length, panes: panes.count, panesWithData };
    }

    /**
     * Points the time index and the view at the axis after it was replaced; a switch of mode fits the view afresh, as
     * the real one does.
     */
    private loadAxis(switched: boolean): void {
        const { length } = this.axis;
        if (switched) this.panes.resetScales();
        this.timeIndex = length > 0 ? new TimeIndex(this.axis.time, this.options.barIntervalSeconds) : null;
        this.view = length > 0 ? ((switched ? null : this.view) ?? { from: -0.5, to: length - 0.5 }) : null;
        if (this.view) this.emit('visibleRangeChange', { ...this.view });
    }

    private appended(change: 'appended' | 'replaced' | 'unchanged', time: UnixSeconds): void {
        if (change === 'appended') {
            if (this.timeIndex) this.timeIndex.append(time);
            else this.timeIndex = new TimeIndex(this.axis.time, this.options.barIntervalSeconds);
        }
        this.view ??= { from: -0.5, to: 0.5 };
    }
}
