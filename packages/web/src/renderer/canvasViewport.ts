import type {
    AxisMode,
    Bar,
    BarRange,
    ChartAccessSettings,
    ChartDescription,
    CrosshairMark,
    PanedViewportEvents,
    UnixSeconds,
    Unsubscribe,
    ViewportBehavior
} from '@tapeplot/core';
import { changeBehavior, changeChartAccess } from '@tapeplot/core/internal';
import type { ChartDrawings } from '../drawings/chartDrawings';
import type { ChartTheme } from '../theme/tokens';
import type { CanvasViewportHandle, CanvasViewportOptions } from './viewportOptions';
import { ViewportPanes } from './viewportPanes';
import { ViewportRuntime } from './viewportRuntime';

export type { CanvasViewportHandle, CanvasViewportOptions, SessionShadingOptions } from './viewportOptions';

/**
 * Tapeplot's own viewport. It exposes the `CanvasViewportHandle` API over `ViewportRuntime` (rendering, layout
 * settling, interaction hosts and accessibility) and `ViewportPanes` (panes, series, levels and price scales).
 */
class CanvasViewport extends ViewportPanes implements CanvasViewportHandle {
    readonly drawings: ChartDrawings;

    constructor(options: CanvasViewportOptions) {
        const runtime = new ViewportRuntime(options);
        super(runtime);
        this.drawings = runtime.drawings;
    }

    setBars(bars: readonly Bar[]): void {
        this.runtime.assertAlive();
        const switched = this.runtime.axis.mode !== 'bars';
        this.runtime.panes.setBars(bars);
        this.runtime.loadAxis(switched);
    }

    setTimes(times: readonly UnixSeconds[]): void {
        this.runtime.assertAlive();
        const switched = this.runtime.axis.mode !== 'times';
        this.runtime.panes.setTimes(times);
        this.runtime.loadAxis(switched);
    }

    axisMode(): AxisMode {
        this.runtime.assertAlive();
        return this.runtime.axis.mode;
    }

    updateBar(bar: Bar): void {
        this.runtime.assertAlive();
        if (this.runtime.axis.mode === 'bars' && !this.runtime.slots.index) {
            this.setBars([bar]);
            return;
        }
        this.runtime.afterUpdate(this.runtime.panes.updateBar(bar), bar.time);
    }

    appendTime(time: UnixSeconds): void {
        this.runtime.assertAlive();
        if (this.runtime.axis.mode === 'times' && !this.runtime.slots.index) {
            this.setTimes([time]);
            return;
        }
        this.runtime.afterUpdate(this.runtime.panes.appendTime(time), time);
    }

    timeToIndex(time: UnixSeconds): number | null {
        return this.runtime.slots.timeToIndex(time);
    }

    indexToTime(index: number): UnixSeconds | null {
        return this.runtime.slots.indexToTime(index);
    }

    visibleRange(): BarRange | null {
        return this.runtime.visibleRange();
    }

    setVisibleRange(range: BarRange): void {
        this.runtime.assertAlive();
        if (!this.runtime.timeView.current) throw new Error('Cannot set the visible range before any bars are set');
        if (!this.runtime.timeView.shows(range)) this.runtime.gestures.stopGlide();
        this.runtime.timeView.setRange(range);
    }

    fitAll(): void {
        this.runtime.fitAll();
    }

    showsAll(): boolean {
        this.runtime.assertAlive();
        return this.runtime.timeView.fitHeld;
    }

    slotCount(): number {
        this.runtime.assertAlive();
        return this.runtime.axis.length;
    }

    measurePriceAxis(): void {
        this.runtime.assertAlive();
        this.runtime.remeasureAxis();
    }

    setTheme(theme: ChartTheme): void {
        this.runtime.assertAlive();
        this.runtime.theme = theme;
        this.runtime.surface.syncFocusRing(theme.accent);
        this.runtime.invalidate();
    }

    setBehavior(changes: Partial<ViewportBehavior>): void {
        this.runtime.assertAlive();
        const before = this.runtime.behaviorState;
        const next = changeBehavior(before, changes);
        this.runtime.behaviorState = next;
        this.runtime.syncAccess();
        this.runtime.access.takeKeys(next.keyboard);
        this.runtime.router.followBehavior(next);
        if (next.lastPrice !== before.lastPrice || next.lastPriceChange !== before.lastPriceChange) this.runtime.remeasureAxis();
        if (next.rightMargin !== before.rightMargin) this.runtime.timeView.followRightMargin();
        this.runtime.invalidate();
    }

    behavior(): ViewportBehavior {
        this.runtime.assertAlive();
        return { ...this.runtime.behaviorState };
    }

    isDestroyed(): boolean {
        return this.runtime.destroyed;
    }

    showCrosshairAt(time: UnixSeconds): void {
        this.runtime.assertAlive();
        if (!Number.isFinite(time)) throw new Error(`A crosshair needs a finite time, got ${time}`);
        if (this.runtime.linkedTime === time) return;
        this.runtime.linkedTime = time;
        this.runtime.invalidate();
    }

    clearCrosshair(): void {
        this.runtime.assertAlive();
        if (this.runtime.linkedTime === null) return;
        this.runtime.linkedTime = null;
        this.runtime.invalidate();
    }

    crosshairMark(): CrosshairMark | null {
        this.runtime.assertAlive();
        return this.runtime.marks.current;
    }

    neededPriceAxisWidth(): number {
        this.runtime.assertAlive();
        this.runtime.settle();
        return this.runtime.layout.own;
    }

    setMinPriceAxisWidth(width: number | null): void {
        this.runtime.assertAlive();
        if (width !== null && !(Number.isFinite(width) && width >= 0)) {
            throw new Error(`The price axis cannot be at least ${width} pixels wide; give a finite width of 0 or more, or null for none`);
        }
        if (this.runtime.layout.floor === width) return;
        this.runtime.keepingRange(() => {
            this.runtime.layout.floor = width;
        });
    }

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        this.runtime.assertAlive();
        const unsubscribe = this.runtime.events.on(event, handler);
        if (event !== 'itemHover' && event !== 'itemClick') return unsubscribe;
        this.runtime.items.refresh();
        return () => {
            unsubscribe();
            this.runtime.items.refresh();
        };
    }

    captureFrame(): HTMLCanvasElement {
        this.runtime.assertAlive();
        this.runtime.draw(false);
        const copy = this.runtime.surface.copy();
        this.runtime.drawMagnifier();
        return copy;
    }

    setAccess(changes: Partial<ChartAccessSettings>): void {
        this.runtime.assertAlive();
        this.runtime.access.set({
            label: this.runtime.label,
            settings: changeChartAccess(this.runtime.access.current.settings, changes)
        });
    }

    accessSettings(): ChartAccessSettings {
        this.runtime.assertAlive();
        return { ...this.runtime.access.current.settings };
    }

    description(): ChartDescription {
        this.runtime.assertAlive();
        return this.runtime.access.flush();
    }

    destroy(): void {
        this.runtime.destroy();
    }
}

/** A viewport drawn on a Canvas 2D context. */
export function createCanvasViewport(options: CanvasViewportOptions): CanvasViewportHandle {
    return new CanvasViewport(options);
}
