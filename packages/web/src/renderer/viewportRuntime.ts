import {
    DEFAULT_BEHAVIOR,
    describeBar,
    describeChart,
    type BarRange,
    type ChartAccessSettings,
    type ChartDescription,
    type DescribedChart,
    type FrameSummary,
    type PaneContents,
    type TimeView,
    type UnixSeconds,
    type Unsubscribe,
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
import { ChartGeometry } from './chartGeometry';
import { ChartView } from './chartView';
import { composeFrame } from './composeFrame';
import { CrosshairMarks, crosshairIndex } from './crosshairFrame';
import { placeLastPrice } from './drawAxes';
import { EventHub } from './eventHub';
import { renderFrame } from './frame';
import { GestureRouter, gestureHandlers, type GestureCursor, type GestureHost } from './gestureRouting';
import { Gestures, type GestureHandlers, type KeyIntent } from './gestures';
import { ItemTracker, type DrawnFrame, type ItemHost } from './itemTracker';
import { drawMagnifier } from './magnifier';
import { lastPriceChangeText, type OverlayAxis } from './paneOverlays';
import { settleLayout } from './settle';
import { SettledLayout, lastPriceOf, type LastPrice } from './settledLayout';
import { TimeSlots } from './timeSlots';
import type { CanvasViewportOptions } from './viewportOptions';

/**
 * Owns the viewport's rendering pipeline, settled layout, interaction hosts, accessibility announcements and canvas
 * lifecycle. `CanvasViewport` exposes the public `CanvasViewportHandle` methods on top of this runtime.
 */
export class ViewportRuntime {
    readonly surface: CanvasSurface;
    theme: ChartTheme;
    readonly fontFamily: string;
    readonly maxMarkers: number;
    readonly limits: SlotWidthLimits;
    readonly axis = new SlotAxis();
    readonly panes: PaneStack;
    readonly slots: TimeSlots;
    readonly events = new EventHub();
    readonly gestures: Gestures;
    readonly router: GestureRouter;
    readonly drawings = new ChartDrawings();
    readonly drawingLayer: DrawingLayer;
    readonly barInterval: number;
    readonly items: ItemTracker;
    readonly access: ChartAccess;
    readonly label: string | null;
    drawn: DrawnFrame | null = null;
    readonly marks: CrosshairMarks;
    private gestureCursor: GestureCursor = 'crosshair';
    readonly stats = new WeakMap<PaneContents, RenderSceneStats | null>();
    readonly timeView: ChartView;
    linkedTime: UnixSeconds | null = null;
    readonly layout: SettledLayout;
    readonly geometry: ChartGeometry;
    behaviorState: ViewportBehavior;
    settled = false;
    private reportedAxisWidth: number;
    private frameRequest: number | null = null;
    private readonly stopWatchingFonts: Unsubscribe;
    destroyed = false;

    constructor(options: CanvasViewportOptions) {
        if (!(options.barIntervalSeconds > 0)) throw new Error(`Bar interval must be positive, got ${options.barIntervalSeconds}`);
        this.theme = options.theme;
        this.fontFamily = options.fontFamily ?? AXIS_FONT_FAMILY;
        this.maxMarkers = options.maxMarkers ?? 4000;
        this.limits = { min: options.minSlotWidth ?? 0.0005, max: options.maxSlotWidth ?? 64 };
        if (!(this.limits.min > 0 && this.limits.max >= this.limits.min)) {
            throw new Error(`Slot width limits are invalid: ${this.limits.min} to ${this.limits.max}`);
        }
        this.marks = new CrosshairMarks((mark) => this.events.emit('crosshairChange', mark));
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
        this.surface.watch(
            () => {
                if (this.syncSize()) this.draw();
            },
            () => this.router.leaveInspect(),
            () => this.theme.accent
        );
        this.stopWatchingFonts = onFontsLoaded(() => this.remeasureAxis());
        this.syncSize();
        this.invalidate();
    }

    assertAlive(): void {
        if (this.destroyed) throw new Error('This viewport has been destroyed');
    }

    visibleRange(): BarRange | null {
        const view = this.timeView.current;
        return view ? viewRange(view, this.geometry.paneWidth()) : null;
    }

    fitAll(): void {
        this.assertAlive();
        this.gestures.stopGlide();
        if (this.axis.length > 0) this.timeView.fit();
    }

    loadAxis(switched: boolean): void {
        const { time } = this.axis;
        this.slots.load(time);
        this.router.leaveInspect();
        if (switched) {
            this.panes.resetScales();
            this.router.forgetAll();
        }
        this.layout.measure(this.panes.panes, this.axis.candles, this.lastPrice());
        if (time.length === 0) this.timeView.clear();
        else this.timeView.afterLoad(switched ? null : this.timeView.current);
        this.invalidate();
    }

    afterUpdate(change: 'appended' | 'replaced' | 'unchanged', time: UnixSeconds): void {
        if (change === 'appended') {
            this.slots.append(time);
            this.timeView.followAppended();
        }
        this.invalidate();
    }

    keepingRange(change: () => void): void {
        const before = this.geometry.paneWidth();
        change();
        this.timeView.followWidth(before, 'range');
        this.invalidate();
    }

    remeasureAxis(): void {
        const before = this.geometry.paneWidth();
        this.layout.measure(this.panes.panes, this.axis.candles, this.lastPrice());
        this.timeView.followWidth(before, 'rightEdge');
        this.invalidate();
    }

    syncAccess(): void {
        this.surface.syncAccess(this.behaviorState, this.drawings.tool !== null);
    }

    invalidate(): void {
        this.settled = false;
        if (!this.destroyed) this.access.changed();
        if (this.destroyed || this.frameRequest !== null) return;
        this.frameRequest = requestAnimationFrame(() => this.draw());
    }

    settle(): boolean {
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

    draw(magnify = true): void {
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

    drawMagnifier(): void {
        const spot = this.drawingLayer.magnified();
        if (spot && this.drawn) drawMagnifier(this.surface.ctx, this.drawn.frame, spot);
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
            timeText: (time) => this.slots.fullLabel(time).replace(/\s+/g, ' ')
        };
    }

    private describe(): ChartDescription {
        return describeChart(this.described(), this.access.current.settings.words);
    }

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

    private announcement(intent: KeyIntent): () => string | null {
        const words = (): ChartAccessSettings['words'] => this.access.current.settings.words;
        if (this.router.crosshair?.source === 'keyboard') {
            return () => {
                const target = this.router.crosshair;
                return target?.source === 'keyboard' ? describeBar(this.described(), target.index, words()) : null;
            };
        }
        if (intent.kind === 'inspect' || intent.kind === 'leave') return () => words().inspectOff();
        return () => describeView(this.described(), words());
    }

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

    private syncCursor(): void {
        this.surface.setCursor(this.drawingLayer.cursor ?? (this.items.hovered ? 'pointer' : this.gestureCursor));
    }

    private syncSize(): boolean {
        const paneBefore = this.geometry.paneWidth();
        if (!this.surface.sync()) return false;
        this.settled = false;
        this.timeView.followWidth(paneBefore, 'rightEdge');
        return true;
    }

    private lastPrice(): LastPrice | null {
        const { lastPrice, lastPriceChange, barStyle } = this.behaviorState;
        return lastPriceOf(this.axis.candles, lastPrice, lastPriceChange, barStyle);
    }

    private overlayAxis(view: TimeView): OverlayAxis {
        return { view, paneWidth: this.geometry.paneWidth(), slots: this.slots.index, candles: this.axis.candles };
    }

    private reportFrame(summary: FrameSummary): void {
        this.events.emit('draw', summary);
        const needed = this.layout.own;
        if (needed === this.reportedAxisWidth) return;
        this.reportedAxisWidth = needed;
        this.events.emit('neededPriceAxisWidthChange', needed);
    }
}
