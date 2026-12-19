import {
    DEFAULT_BEHAVIOR,
    describeBar,
    describeChart,
    type AreaStyle,
    type AxisMode,
    type Bar,
    type BarRange,
    type ChartAccessSettings,
    type ChartDescription,
    type DescribedChart,
    type CrosshairMark,
    type FrameSummary,
    type HistogramStyle,
    type LevelHandle,
    type LevelLine,
    type LineSeriesStyle,
    type PaneContents,
    type PaneCoordinates,
    type PaneIndex,
    type PanedViewportEvents,
    type PaneSize,
    type PriceScale,
    type PriceScaleOptions,
    type RangeSeriesHandle,
    type RangeStyle,
    type Scene,
    type SeriesHandle,
    type TimeView,
    type UnixSeconds,
    type Unsubscribe,
    type ValueSeriesHandle,
    type ViewportBehavior
} from '@tapeplot/core';
import {
    DEFAULT_CHART_ACCESS,
    PaneStack,
    SlotAxis,
    changeBehavior,
    changeChartAccess,
    describeView,
    scaleToYFunction,
    viewRange,
    type SlotWidthLimits
} from '@tapeplot/core/internal';
import { ChartDrawings } from '../drawings/chartDrawings';
import { DrawingLayer } from '../drawings/drawingLayer';
import type { RenderSceneStats } from '../scene/renderScene';
import { sceneTextMeasure } from '../scene/textMeasure';
import { onFontsLoaded } from '../theme/fontLoads';
import { AXIS_FONT_FAMILY, type ChartTheme } from '../theme/tokens';
import { CanvasSurface } from './canvasSurface';
import { ChartAccess } from './chartAccess';
import { composeFrame } from './composeFrame';
import { placeLastPrice } from './drawAxes';
import { ChartGeometry } from './chartGeometry';
import { ChartView } from './chartView';
import { CrosshairMarks, crosshairIndex } from './crosshairFrame';
import { EventHub } from './eventHub';
import { renderFrame } from './frame';
import { Gestures, type GestureHandlers, type KeyIntent } from './gestures';
import { GestureRouter, gestureHandlers, type GestureCursor, type GestureHost } from './gestureRouting';
import { paneCoordinates } from './paneCoordinates';
import { drawMagnifier } from './magnifier';
import { ItemTracker, type DrawnFrame, type ItemHost } from './itemTracker';
import { lastPriceChangeText, type OverlayAxis } from './paneOverlays';
import { settleLayout } from './settle';
import { lastPriceOf, SettledLayout, type LastPrice } from './settledLayout';
import { TimeSlots } from './timeSlots';
import type { CanvasViewportHandle, CanvasViewportOptions } from './viewportOptions';

export type { CanvasViewportHandle, CanvasViewportOptions, SessionShadingOptions } from './viewportOptions';

/**
 * Tapeplot's own viewport. It keeps the chart's state (the time axis, the panes, the view and the settled
 * scales) and draws a frame from it whenever it changes. What gestures do is decided in `gestureRouting`,
 * the canvas element is looked after by `CanvasSurface`, and the frame is drawn by `renderFrame`.
 */
class CanvasViewport implements CanvasViewportHandle {
    private readonly surface: CanvasSurface;
    private theme: ChartTheme;
    private readonly fontFamily: string;
    private readonly maxMarkers: number;
    private readonly limits: SlotWidthLimits;
    /** The time axis, from bars or from times; every slot-based read goes through it. */
    private readonly axis = new SlotAxis();
    private readonly panes: PaneStack;
    /** The time index, labels and sessions of the axis's slots. */
    private readonly slots: TimeSlots;
    private readonly events = new EventHub();
    private readonly gestures: Gestures;
    private readonly router: GestureRouter;
    readonly drawings = new ChartDrawings();
    /** Puts the drawings on their panes and gives them the gestures and keys first. */
    private readonly drawingLayer: DrawingLayer;
    private readonly barInterval: number;
    private readonly items: ItemTracker;
    /** The canvas's name, its description and the keyboard's announcements. */
    private readonly access: ChartAccess;
    /** The host's own accessible name, or null to take the words' name for the subject. */
    private readonly label: string | null;
    /** The frame on screen and the panes it drew; null before the first frame. */
    private drawn: DrawnFrame | null = null;
    /** The crosshair the latest frame drew, reported as `crosshairChange` when it changes. */
    private readonly marks = new CrosshairMarks((mark) => this.events.emit('crosshairChange', mark));
    /** The cursor gestures ask for; a hovered item turns it into a pointer. */
    private gestureCursor: GestureCursor = 'crosshair';
    /** What the scene renderer drew in each pane in the latest frame. */
    private readonly stats = new WeakMap<PaneContents, RenderSceneStats | null>();
    /** The view, and whether it holds a fit that follows the panes' width (see `ChartView`). */
    private readonly timeView: ChartView;
    /** The time a linked chart points at, from `showCrosshairAt`; null when there is none. */
    private linkedTime: UnixSeconds | null = null;
    /** The price axis's width and what each pane shows on it, from the latest `settle`. */
    private readonly layout: SettledLayout;
    /** Where the panes and axes are on the canvas. */
    private readonly geometry: ChartGeometry;
    private behaviorState: ViewportBehavior;
    /** Whether the scales, labels and axis width are up to date with the data, the view and the size. */
    private settled = false;
    /** The width the axis needed as last reported through `neededPriceAxisWidthChange`. */
    private reportedAxisWidth: number;
    private frameRequest: number | null = null;
    /** Stops listening for web fonts finishing loading. */
    private readonly stopWatchingFonts: Unsubscribe;
    private destroyed = false;

    constructor(options: CanvasViewportOptions) {
        if (!(options.barIntervalSeconds > 0)) throw new Error(`Bar interval must be positive, got ${options.barIntervalSeconds}`);
        this.theme = options.theme;
        this.fontFamily = options.fontFamily ?? AXIS_FONT_FAMILY;
        this.maxMarkers = options.maxMarkers ?? 4000;
        this.limits = { min: options.minSlotWidth ?? 0.0005, max: options.maxSlotWidth ?? 64 };
        if (!(this.limits.min > 0 && this.limits.max >= this.limits.min)) {
            throw new Error(`Slot width limits are invalid: ${this.limits.min} to ${this.limits.max}`);
        }
        this.behaviorState = changeBehavior(DEFAULT_BEHAVIOR, options.behavior ?? {});
        this.panes = new PaneStack(this.axis, options.priceDecimals ?? 2, () => this.invalidate());
        this.slots = new TimeSlots(options.barIntervalSeconds, options.timeZone, options.sessions);

        this.surface = new CanvasSurface(options.container, this.behaviorState);
        this.layout = new SettledLayout(this.surface.ctx, this.fontFamily);
        this.reportedAxisWidth = this.layout.own;
        this.geometry = new ChartGeometry(this.surface, this.layout, this.panes, () => this.behaviorState.separatorDrag);
        this.timeView = new ChartView(
            {
                slots: () => this.axis.length,
                rightMargin: () => this.behaviorState.rightMargin,
                paneWidth: () => this.geometry.paneWidth(),
                changed: (view) => {
                    this.events.emit('visibleRangeChange', viewRange(view, this.geometry.paneWidth()));
                    this.invalidate();
                }
            },
            this.limits
        );
        this.router = new GestureRouter(this.gestureHost(), this.panes, this.axis, this.limits);
        this.items = new ItemTracker(this.itemHost());
        this.barInterval = options.barIntervalSeconds;
        this.drawingLayer = new DrawingLayer(this.drawingHost(), this.drawings);
        this.drawings.onToolChange(() => this.syncAccess());
        this.label = options.label ?? null;
        this.access = new ChartAccess(
            options.container,
            this.surface.canvas,
            { describe: () => this.describe() },
            {
                label: this.label,
                settings: changeChartAccess(DEFAULT_CHART_ACCESS, options.access ?? {})
            }
        );
        this.access.takeKeys(this.behaviorState.keyboard);
        this.gestures = new Gestures(
            this.surface.canvas,
            this.drawingLayer.handlers(this.spoken(gestureHandlers(this.router, this.items, () => this.invalidate())))
        );
        // Resizing a canvas clears it, so the new frame is drawn at once instead of on the next tick.
        this.surface.watch(
            () => {
                if (this.syncSize()) this.draw();
            },
            // The keyboard crosshair belongs to the keyboard, so it goes when focus leaves the chart.
            () => this.router.leaveInspect(),
            () => this.theme.accent
        );
        // The axis was sized, and anything drawn so far, in a fallback font while the chart's own was still loading.
        this.stopWatchingFonts = onFontsLoaded(() => this.remeasureText());
        this.syncSize();
        this.invalidate();
    }

    setBars(bars: readonly Bar[]): void {
        this.assertAlive();
        const switched = this.axis.mode !== 'bars';
        this.panes.setBars(bars);
        this.loadAxis(switched);
    }

    setTimes(times: readonly UnixSeconds[]): void {
        this.assertAlive();
        const switched = this.axis.mode !== 'times';
        this.panes.setTimes(times);
        this.loadAxis(switched);
    }

    axisMode(): AxisMode {
        this.assertAlive();
        return this.axis.mode;
    }

    updateBar(bar: Bar): void {
        this.assertAlive();
        if (this.axis.mode === 'bars' && !this.slots.index) {
            this.setBars([bar]);
            return;
        }
        this.afterUpdate(this.panes.updateBar(bar), bar.time);
    }

    appendTime(time: UnixSeconds): void {
        this.assertAlive();
        if (this.axis.mode === 'times' && !this.slots.index) {
            this.setTimes([time]);
            return;
        }
        this.afterUpdate(this.panes.appendTime(time), time);
    }

    /**
     * Points everything that reads the axis at its slots after they were replaced. A switch between bars and
     * times also forgets everything fitted or pointed at on the old axis: scales, the crosshair, gestures
     * under way, and the view, which is fitted again.
     */
    private loadAxis(switched: boolean): void {
        const { time } = this.axis;
        this.slots.load(time);
        // The bar the keyboard was on may be gone or be another bar now.
        this.router.leaveInspect();
        if (switched) {
            this.panes.resetScales();
            this.router.forgetAll();
        }
        // The price axis is sized for the whole series before the bars are fitted, so that a fit
        // really shows every bar and the pane does not change width while the user scrolls.
        this.layout.measure(this.panes.panes, this.axis.candles, this.lastPrice());
        if (time.length === 0) this.timeView.clear();
        else this.timeView.afterLoad(switched ? null : this.timeView.current);
        this.invalidate();
    }

    /** Follows a slot appended by `updateBar` or `appendTime`. */
    private afterUpdate(change: 'appended' | 'replaced' | 'unchanged', time: UnixSeconds): void {
        if (change === 'appended') {
            this.slots.append(time);
            this.timeView.followAppended();
        }
        this.invalidate();
    }

    timeToIndex(time: UnixSeconds): number | null {
        return this.slots.timeToIndex(time);
    }

    indexToTime(index: number): UnixSeconds | null {
        return this.slots.indexToTime(index);
    }

    paneCount(): number {
        return this.panes.count;
    }

    coordinates(pane: PaneIndex): PaneCoordinates {
        this.assertAlive();
        const contents = this.panes.pane(pane);
        return paneCoordinates({
            view: () => this.timeView.current,
            // The pane's height and scale, settled first so a price is placed as the next frame draws it.
            scaled: () => {
                if (!this.settle()) return null;
                const box = this.geometry.boxOf(contents);
                return contents.scale && box.height > 0 ? { height: box.height, scale: contents.scale } : null;
            },
            size: () => ({ width: this.geometry.paneWidth(), height: this.geometry.boxOf(contents).height })
        });
    }

    visibleRange(): BarRange | null {
        const view = this.timeView.current;
        return view ? viewRange(view, this.geometry.paneWidth()) : null;
    }

    setVisibleRange(range: BarRange): void {
        this.assertAlive();
        if (!this.timeView.current) throw new Error('Cannot set the visible range before any bars are set');
        // A range the chart shows already moves nothing, so charts that copy each other's leave a flick gliding.
        if (!this.timeView.shows(range)) this.gestures.stopGlide();
        this.timeView.setRange(range);
    }

    fitAll(): void {
        this.assertAlive();
        this.gestures.stopGlide();
        if (this.axis.length > 0) this.timeView.fit();
    }

    showsAll(): boolean {
        this.assertAlive();
        return this.timeView.fitHeld;
    }

    slotCount(): number {
        this.assertAlive();
        return this.axis.length;
    }

    measurePriceAxis(): void {
        this.assertAlive();
        this.remeasureAxis();
    }

    setScene(pane: PaneIndex, scene: Scene | null): void {
        this.assertAlive();
        this.panes.setScene(pane, scene);
        if (!scene) this.stats.set(this.panes.pane(pane), null);
    }

    sceneStats(pane: PaneIndex): RenderSceneStats | null {
        return this.stats.get(this.panes.pane(pane)) ?? null;
    }

    setTheme(theme: ChartTheme): void {
        this.assertAlive();
        this.theme = theme;
        this.surface.syncFocusRing(theme.accent);
        this.invalidate();
    }

    setBehavior(changes: Partial<ViewportBehavior>): void {
        this.assertAlive();
        const before = this.behaviorState;
        const next = changeBehavior(before, changes);
        this.behaviorState = next;
        this.syncAccess();
        this.access.takeKeys(next.keyboard);
        // A gesture the user can no longer make stops where it is.
        this.router.followBehavior(next);
        // The change line is sized at the next settle, and the axis only grows for it.
        if (next.lastPrice !== before.lastPrice || next.lastPriceChange !== before.lastPriceChange) this.remeasureAxis();
        if (next.rightMargin !== before.rightMargin) this.timeView.followRightMargin();
        this.invalidate();
    }

    behavior(): ViewportBehavior {
        this.assertAlive();
        return { ...this.behaviorState };
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    addPane(weight: number, id?: string): PaneIndex {
        this.assertAlive();
        return this.panes.addPane(weight, id);
    }

    removePane(pane: PaneIndex): void {
        this.assertAlive();
        this.panes.removePane(pane);
        this.remeasureAxis();
    }

    movePane(from: PaneIndex, to: PaneIndex): void {
        this.assertAlive();
        this.panes.movePane(from, to);
    }

    setPaneWeight(pane: PaneIndex, weight: number): void {
        this.assertAlive();
        this.panes.setWeight(pane, weight);
    }

    paneWeights(): number[] {
        this.assertAlive();
        return this.panes.weights();
    }

    setPaneHeight(pane: PaneIndex, height: number | null): void {
        this.assertAlive();
        this.panes.setFixedHeight(pane, height);
    }

    fixedPaneHeights(): (number | null)[] {
        this.assertAlive();
        return this.panes.fixedHeights();
    }

    paneSizes(): PaneSize[] {
        this.assertAlive();
        const width = this.geometry.paneWidth();
        return this.geometry.boxes().map((box) => ({ width, height: box.height }));
    }

    paneTop(pane: PaneIndex): number {
        this.assertAlive();
        return this.geometry.boxOf(this.panes.pane(pane)).top;
    }

    addLine(pane: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        this.assertAlive();
        return this.panes.addLine(pane, style);
    }

    addArea(pane: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        this.assertAlive();
        return this.panes.addArea(pane, style);
    }

    addHistogram(pane: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        this.assertAlive();
        return this.panes.addHistogram(pane, style);
    }

    addRange(pane: PaneIndex, style: RangeStyle): RangeSeriesHandle {
        this.assertAlive();
        return this.panes.addRange(pane, style);
    }

    addLevel(pane: PaneIndex, level: LevelLine): LevelHandle {
        this.assertAlive();
        return this.panes.addLevel(pane, level);
    }

    setSeriesOrder(pane: PaneIndex, series: readonly SeriesHandle<unknown>[]): void {
        this.assertAlive();
        this.panes.setSeriesOrder(pane, series);
    }

    setPriceScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void {
        this.assertAlive();
        const before = this.panes.scaleOptions(pane);
        this.panes.setScaleOptions(pane, options);
        const after = this.panes.scaleOptions(pane);
        // Labels of another kind or length can need a different axis width.
        if (after.mode !== before.mode || after.decimals !== before.decimals || after.format !== before.format) this.remeasureAxis();
    }

    priceScaleOptions(pane: PaneIndex): PriceScaleOptions {
        this.assertAlive();
        return this.panes.scaleOptions(pane);
    }

    priceScale(pane: PaneIndex): PriceScale | null {
        this.assertAlive();
        const contents = this.panes.pane(pane);
        return this.settle() ? contents.scale : null;
    }

    showCrosshairAt(time: UnixSeconds): void {
        this.assertAlive();
        if (!Number.isFinite(time)) throw new Error(`A crosshair needs a finite time, got ${time}`);
        if (this.linkedTime === time) return;
        this.linkedTime = time;
        this.invalidate();
    }

    clearCrosshair(): void {
        this.assertAlive();
        if (this.linkedTime === null) return;
        this.linkedTime = null;
        this.invalidate();
    }

    crosshairMark(): CrosshairMark | null {
        this.assertAlive();
        return this.marks.current;
    }

    neededPriceAxisWidth(): number {
        this.assertAlive();
        this.settle();
        return this.layout.own;
    }

    setMinPriceAxisWidth(width: number | null): void {
        this.assertAlive();
        if (width !== null && !(Number.isFinite(width) && width >= 0)) {
            throw new Error(`The price axis cannot be at least ${width} pixels wide; give a finite width of 0 or more, or null for none`);
        }
        if (this.layout.floor === width) return;
        // The range in view is kept, so charts that showed the same range still put each time at the same x.
        this.keepingRange(() => {
            this.layout.floor = width;
        });
    }

    /**
     * Makes a change that may resize the price axis, keeping the range of slots in view across the panes' new width;
     * a held fit's range is every slot, so it stays the fit (see `ChartView`).
     */
    private keepingRange(change: () => void): void {
        const before = this.geometry.paneWidth();
        change();
        this.timeView.followWidth(before, 'range');
        this.invalidate();
    }

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        this.assertAlive();
        const unsubscribe = this.events.on(event, handler);
        if (event !== 'itemHover' && event !== 'itemClick') return unsubscribe;
        // Items are looked for only while someone listens, so a first listener needs the item under a still pointer.
        this.items.refresh();
        return () => {
            unsubscribe();
            this.items.refresh();
        };
    }

    captureFrame(): HTMLCanvasElement {
        this.assertAlive();
        this.draw(false);
        const copy = this.surface.copy();
        // A finger may be placing a point meanwhile: its magnifier goes back on the screen, and not into the picture.
        this.drawMagnifier();
        return copy;
    }

    setAccess(changes: Partial<ChartAccessSettings>): void {
        this.assertAlive();
        this.access.set({ label: this.label, settings: changeChartAccess(this.access.current.settings, changes) });
    }

    accessSettings(): ChartAccessSettings {
        this.assertAlive();
        return { ...this.access.current.settings };
    }

    description(): ChartDescription {
        this.assertAlive();
        return this.access.flush();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.access.destroy();
        this.panes.destroy();
        this.stopWatchingFonts();
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.gestures.destroy();
        this.events.clear();
        this.surface.destroy();
    }

    /** What the chart shows, as its description reads it: settled first, so a percent pane's base is the one drawn. */
    private described(): DescribedChart {
        this.settle();
        const { instrument, interval } = this.access.current.settings;
        return {
            subject: { instrument, interval },
            candles: this.axis.candles,
            times: this.axis.time,
            panes: this.panes.panes,
            range: this.visibleRange(),
            keyboard: this.behaviorState.keyboard,
            // The time tag's text, with the gap that sets the time apart on screen read as one space.
            timeText: (time) => this.slots.fullLabel(time).replace(/\s+/g, ' ')
        };
    }

    private describe(): ChartDescription {
        return describeChart(this.described(), this.access.current.settings.words);
    }

    /**
     * The gesture handlers with the keyboard's announcements: after a key the router used, what it did is said once the
     * keys settle (see `ChartAccess`): the bar under the keyboard's crosshair, that the crosshair went off, or the span
     * now in view. A pointer taking the crosshair stops what was about to be said; the pointer itself says nothing.
     */
    private spoken(handlers: GestureHandlers): GestureHandlers {
        return {
            ...handlers,
            hover: (point, details) => {
                handlers.hover(point, details);
                if (this.router.crosshair?.source === 'pointer') this.access.cancelAnnouncement();
            },
            key: (intent) => {
                const used = handlers.key(intent);
                if (used) this.access.keyed(this.announcement(intent));
                return used;
            }
        };
    }

    /** What a key the router used will say, worked out when it is said. */
    private announcement(intent: KeyIntent): () => string | null {
        const words = (): ChartAccessSettings['words'] => this.access.current.settings.words;
        if (this.router.crosshair?.source === 'keyboard') {
            return () => {
                const target = this.router.crosshair;
                // The crosshair may have gone with the focus, or to the pointer, before the keys settled.
                return target?.source === 'keyboard' ? describeBar(this.described(), target.index, words()) : null;
            };
        }
        if (intent.kind === 'inspect' || intent.kind === 'leave') return () => words().inspectOff();
        return () => describeView(this.described(), words());
    }

    /** What the gesture router reads and changes, and nothing more. */
    private gestureHost(): GestureHost {
        return {
            view: () => this.timeView.current,
            setView: (view) => this.timeView.set(view),
            fitAll: () => this.fitAll(),
            paneWidth: () => this.geometry.paneWidth(),
            panesHeight: () => this.geometry.panesHeight(),
            pixelRatio: () => this.surface.pixelRatio,
            boxes: () => this.geometry.boxes(),
            hit: (point) => this.geometry.hit(point),
            settle: () => this.settle(),
            behavior: () => this.behaviorState,
            emit: (event, payload) => this.events.emit(event, payload),
            invalidate: () => this.invalidate(),
            setCursor: (cursor) => {
                this.gestureCursor = cursor;
                this.syncCursor();
            }
        };
    }

    /** What the drawing layer reads, and nothing more. */
    private drawingHost(): ConstructorParameters<typeof DrawingLayer>[0] {
        const measure = sceneTextMeasure(this.surface.ctx, this.fontFamily);
        return {
            view: () => this.timeView.current,
            settle: () => this.settle(),
            paneWidth: () => this.geometry.paneWidth(),
            panes: () => this.panes.panes,
            boxes: () => this.geometry.boxes(),
            times: () => this.axis.time,
            candles: () => this.axis.candles,
            intervalSeconds: this.barInterval,
            timeText: (time) => this.slots.fullLabel(time),
            theme: () => this.theme,
            measure: () => measure,
            lastPriceBand: (height) => this.lastPriceBand(height),
            changed: () => {
                if (this.destroyed) return;
                this.syncCursor();
                this.invalidate();
            }
        };
    }

    /** The rows the last-price tag takes beside the price pane, in the pane's CSS pixels, as the axis places it; null for none. */
    private lastPriceBand(height: number): { top: number; bottom: number } | null {
        const lastPrice = this.lastPrice();
        const pane = this.panes.pane(0);
        if (!lastPrice || !pane.scale || !(height > 0)) return null;
        const y = scaleToYFunction(pane.scale, height)(lastPrice.price);
        if (!(y >= 0 && y <= height)) return null;
        const detail = lastPriceChangeText(lastPrice, pane.options) !== null;
        const tag = placeLastPrice(y, height, detail, this.surface.pixelRatio);
        return { top: tag.top, bottom: tag.top + tag.height };
    }

    /** What the item tracker reads, and nothing more. */
    private itemHost(): ItemHost {
        return {
            heard: (event) => this.events.heard(event),
            hit: (point) => this.geometry.hit(point),
            drawn: () => this.drawn,
            pane: (index) => this.panes.pane(index),
            emit: (event, payload) => this.events.emit(event, payload),
            hoverChanged: () => this.syncCursor(),
            pointerEvent: (pane, x, y) => this.router.pointerEvent({ kind: 'pane', pane, x, y })
        };
    }

    /** What the drawings ask for (a tool armed, a drawing under the pointer), else a pointer over an item with an id, else what gestures ask for. */
    private syncCursor(): void {
        this.surface.setCursor(this.drawingLayer.cursor ?? (this.items.hovered ? 'pointer' : this.gestureCursor));
    }

    /**
     * Measures the axis again after the panes changed, keeping the bars in place against the right edge, or a held fit
     * the fit of the new width.
     */
    private remeasureAxis(): void {
        const before = this.geometry.paneWidth();
        this.layout.measure(this.panes.panes, this.axis.candles, this.lastPrice());
        this.timeView.followWidth(before, 'rightEdge');
        this.invalidate();
    }

    /** Measures every text the axis is sized from again after the page's fonts changed, and draws the chart again in them. */
    private remeasureText(): void {
        this.remeasureAxis();
    }

    /** Matches the canvas to its container and the screen's pixel density. Returns whether anything changed. */
    private syncSize(): boolean {
        const paneBefore = this.geometry.paneWidth();
        if (!this.surface.sync()) return false;
        this.settled = false;
        // A held fit stays the fit of the new width; any other view keeps its right edge.
        this.timeView.followWidth(paneBefore, 'rightEdge');
        return true;
    }

    /** Draws the magnifier over the frame on screen while a finger places a point or drags a handle. */
    private drawMagnifier(): void {
        const spot = this.drawingLayer.magnified();
        if (spot && this.drawn) drawMagnifier(this.surface.ctx, this.drawn.frame, spot);
    }

    /** Matches the canvas to the behavior and to whether a drawing tool is armed. */
    private syncAccess(): void {
        this.surface.syncAccess(this.behaviorState, this.drawings.tool !== null);
    }

    private invalidate(): void {
        this.settled = false;
        if (!this.destroyed) this.access.changed();
        if (this.destroyed || this.frameRequest !== null) return;
        this.frameRequest = requestAnimationFrame(() => this.draw());
    }

    /**
     * Brings every pane's scale and labels, and the width of the price axis, up to date with the data,
     * the view and the size (`settleLayout`). Returns false before there are bars, when there is nothing to settle.
     */
    private settle(): boolean {
        const view = this.timeView.current;
        if (!view) return false;
        if (this.settled) return true;
        settleLayout(
            {
                panes: this.panes,
                geometry: this.geometry,
                layout: this.layout,
                timeView: this.timeView,
                overlayAxis: (current) => this.overlayAxis(current),
                lastPrice: this.lastPrice()
            },
            view
        );
        this.settled = true;
        return true;
    }

    /** The last close as pane 0 shows it, or null when the behavior hides it or the chart has no bars. */
    private lastPrice(): LastPrice | null {
        const { lastPrice, lastPriceChange, barStyle } = this.behaviorState;
        return lastPriceOf(this.axis.candles, lastPrice, lastPriceChange, barStyle);
    }

    private overlayAxis(view: TimeView): OverlayAxis {
        return { view, paneWidth: this.geometry.paneWidth(), slots: this.slots.index, candles: this.axis.candles };
    }

    /** Draws the chart, with the magnifier over a finger that is placing a point unless `magnify` is false. */
    private draw(magnify = true): void {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
        if (this.destroyed) return;
        this.syncSize();
        const { surface } = this;
        const { width, height, pixelRatio, ctx } = surface;
        if (width === 0 || height === 0) return;
        this.gestures.advance(performance.now());
        const view = this.timeView.current;
        if (!view || !this.settle()) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = this.theme.bg;
            ctx.fillRect(0, 0, surface.canvas.width, surface.canvas.height);
            this.drawn = null;
            this.drawingLayer.compose();
            this.reportFrame({ slots: this.axis.length, panes: this.panes.count, panesWithData: 0 });
            this.marks.drawn(null);
            this.items.refresh();
            this.drawingLayer.framed();
            return;
        }
        // Settling can widen the axis and so move the view.
        const settledView = this.timeView.current ?? view;

        const paneWidth = this.geometry.paneWidth();
        const boxes = this.geometry.boxes();
        const contents = this.panes.panes;
        const panes = this.layout.framePanes({
            contents,
            boxes,
            candles: this.axis.candles,
            lastPrice: this.lastPrice(),
            dotsAt: crosshairIndex(this.router.crosshair, this.axis.length),
            labelsOf: (pane) => this.items.labelsOf(pane)
        });

        const { frame, mark } = composeFrame({
            width,
            height,
            pixelRatio,
            paneWidth,
            view: settledView,
            boxes,
            panes,
            theme: this.theme,
            fontFamily: this.fontFamily,
            maxMarkers: this.maxMarkers,
            slots: this.slots,
            periodBands: this.behaviorState.periodBands,
            barStyle: this.behaviorState.barStyle,
            crosshair: {
                target: this.router.crosshair,
                linkedTime: this.linkedTime,
                panes: contents,
                crosshairPrice: this.behaviorState.crosshairPrice,
                keyboardPrice: (index) => this.router.keyboardPrice(index)
            },
            drawings: this.drawingLayer.compose(boxes)
        });
        const stats = renderFrame(ctx, frame);
        for (const [index, pane] of contents.entries()) this.stats.set(pane, stats[index] ?? null);
        this.drawn = { frame, panes: contents.slice() };
        if (magnify) this.drawMagnifier();
        const panesWithData = panes.reduce((count, pane) => (pane.scale && pane.height > 0 ? count + 1 : count), 0);
        this.reportFrame({ slots: this.axis.length, panes: panes.length, panesWithData });
        this.marks.drawn(mark);
        this.items.refresh();
        this.drawingLayer.framed();
    }

    /** Reports a frame just drawn, then the width the axis needs if that changed since it was last reported. */
    private reportFrame(summary: FrameSummary): void {
        this.events.emit('draw', summary);
        const needed = this.layout.own;
        if (needed === this.reportedAxisWidth) return;
        this.reportedAxisWidth = needed;
        this.events.emit('neededPriceAxisWidthChange', needed);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('This viewport has been destroyed');
    }
}

/** A viewport drawn on a Canvas 2D context. */
export function createCanvasViewport(options: CanvasViewportOptions): CanvasViewportHandle {
    return new CanvasViewport(options);
}
