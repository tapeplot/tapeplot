import {
    gesturePanScale,
    gestureSpacingLimits,
    gestureZoomScale,
    indexToX,
    panView,
    paneValueAt,
    scaleToPrice,
    scaleToY,
    separatorSizes,
    viewRange,
    xToIndex,
    zoomView,
    type SlotWidthLimits,
    type PaneBox,
    type PaneStack,
    type SlotAxis
} from '@tapeplot/core/internal';
import type {
    PaneContents,
    PaneIndex,
    PanedViewportEvents,
    PointerEvent as ViewportPointerEvent,
    PriceScale,
    PriceScaleOptions,
    TimeView,
    ViewportBehavior
} from '@tapeplot/core';
import { CHROME } from '../theme/tokens';
import type {
    ChartPoint,
    DragIntent,
    GestureHandlers,
    GlideIntent,
    KeyIntent,
    PinchIntent,
    PointerDetails,
    PressTerms,
    WheelIntent
} from './gestures';
import type { ChartHit } from './hitTest';

/**
 * Decides what each gesture does by where it happened: a drag, wheel, pinch, key or double click moves time,
 * a price scale or a separator depending on what lay under the point where it began, and a hover or a press
 * held still moves the crosshair. It also keeps the chart's own crosshair, from the pointer or the keyboard.
 *
 * It owns no view, panes or canvas. It reads and changes them through the viewport's `GestureHost` and the
 * core's pane stack and time axis, so the viewport keeps the state and this module keeps the rules.
 */

/** An arrow key moves the chart by this fraction of the pane; with Shift, by one bar. */
const KEY_SCROLL_FRACTION = 0.25;
/** Each zoom key press scales the slot width by this much. */
const KEY_ZOOM_STEP = 1.25;
/** A drag on the price axis stretches the scale by e to the power of this much per CSS pixel moved up. */
const PRICE_AXIS_ZOOM_RATE = 0.005;
/** No pane is laid out shorter than this, in CSS pixels, while the chart is tall enough to give every pane as much. */
export const MIN_PANE_HEIGHT = 32;

/** What the router needs of the viewport: its view and layout, and a way to report and redraw. */
export interface GestureHost {
    /** The view now; null before the chart has any slots. */
    view(): TimeView | null;
    /** Applies a view, kept inside the data. Returns false when that leaves the view as it was. */
    setView(view: TimeView): boolean;
    /** Shows every slot. */
    fitAll(): void;
    paneWidth(): number;
    /** The height the panes share, separators included. */
    panesHeight(): number;
    pixelRatio(): number;
    /** Every pane's box, top to bottom. */
    boxes(): PaneBox[];
    /** What lies under a point of the chart, with switched-off gestures leaving nothing to take hold of. */
    hit(point: ChartPoint): ChartHit;
    /** Brings every scale up to date. False before there are slots, when there is nothing to settle. */
    settle(): boolean;
    behavior(): ViewportBehavior;
    emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void;
    invalidate(): void;
    /** Shows what a press would take hold of. */
    setCursor(cursor: GestureCursor): void;
}

/** The cursor for what lies under the pointer: a price scale, a separator, or the crosshair over data. */
export type GestureCursor = 'ns-resize' | 'row-resize' | 'crosshair';

/**
 * What the chart's own crosshair points at, kept in data rather than pixels so it stays on its bar
 * while the view pans or the chart resizes. The pointer's crosshair is in the pane under it at the
 * price under it; the keyboard's is on a bar's close in the main pane.
 */
export type CrosshairTarget =
    | { source: 'pointer'; pane: PaneContents; index: number; price: number | null }
    | { source: 'keyboard'; index: number };

/** A price scale being moved by a gesture: where it started, so each step is worked out from the start and cannot drift. */
interface ScaleGesture {
    pane: PaneContents;
    start: PriceScale;
    height: number;
    /** The y the scale zooms about, from the pane's top. */
    anchorY: number;
    /** Vertical distance moved since the gesture began. */
    dy: number;
}

/**
 * What a drag moves, decided by what lay under the point where it began.
 * - `time`: a pane or the time axis; the view pans, and a pane with a fixed range moves vertically as well, except under a
 *   finger on a chart the page scrolls past, where up and down are the page's.
 * - `priceAxis`: the pane's price scale stretches or squeezes about its middle.
 * - `separator`: height moves between the panes either side.
 */
type DragTarget =
    | { kind: 'time'; fixed: ScaleGesture | null; glides: boolean }
    | { kind: 'priceAxis'; scale: ScaleGesture }
    | { kind: 'separator'; above: number; weights: number[]; heights: (number | null)[]; dy: number; moved: boolean };

type PinchTarget = { kind: 'time'; spacing: number } | { kind: 'priceAxis'; scale: ScaleGesture };

/** What a gesture does to the item under the pointer, besides what the router does with it. */
interface ItemGestures {
    pointer(point: ChartPoint | null): void;
    click(point: ChartPoint): void;
    /** A drag or pinch began; nothing is under the pointer until it ends. */
    pause(): void;
    resume(): void;
}

/**
 * The handlers the chart's gestures call: each goes to the router, and the pointer and clicks also to the item
 * tracker, which holds nothing while a drag or pinch moves the chart and looks under the pointer again after.
 */
export function gestureHandlers(router: GestureRouter, items: ItemGestures, requestFrame: () => void): GestureHandlers {
    return {
        hover: (point) => {
            router.hover(point);
            items.pointer(point);
        },
        press: (point, details) => router.press(point, details),
        click: (point) => {
            router.click(point);
            items.click(point);
        },
        doubleClick: (point) => router.doubleClick(point),
        drag: (intent) => {
            if (intent.phase === 'start') items.pause();
            const glides = router.drag(intent);
            if (intent.phase === 'end') items.resume();
            return glides;
        },
        glide: (intent) => router.glide(intent),
        pinch: (intent) => {
            if (intent.phase === 'start') items.pause();
            router.pinch(intent);
            if (intent.phase === 'end') items.resume();
        },
        wheel: (intent) => router.wheel(intent),
        key: (intent) => router.key(intent),
        requestFrame
    };
}

export class GestureRouter implements Omit<GestureHandlers, 'requestFrame'> {
    private readonly host: GestureHost;
    private readonly panes: PaneStack;
    private readonly axis: SlotAxis;
    private readonly limits: SlotWidthLimits;
    /** What the current pinch moves; null when no pinch is under way or it began before there was anything to move. */
    private pinchTarget: PinchTarget | null = null;
    /** What the current drag moves; null when no drag is under way or it began on something that does not move. */
    private dragTarget: DragTarget | null = null;
    /** Whether the latest press was a finger's or pen's on a chart the page scrolls past. */
    private sharedPress = false;
    /** The chart's own crosshair, from the pointer or the keyboard; null when it has none. */
    private target: CrosshairTarget | null = null;

    constructor(host: GestureHost, panes: PaneStack, axis: SlotAxis, limits: SlotWidthLimits) {
        this.host = host;
        this.panes = panes;
        this.axis = axis;
        this.limits = limits;
    }

    /** The chart's own crosshair; null when it has none. */
    get crosshair(): CrosshairTarget | null {
        return this.target;
    }

    /**
     * Forgets every gesture under way and the crosshair, reporting that the pointer's crosshair went: for an
     * axis that switched between bars and times, where nothing pointed at on the old one means anything.
     */
    forgetAll(): void {
        this.endDrag();
        this.pinchTarget = null;
        if (!this.target) return;
        this.target = null;
        this.host.emit('pointerMove', null);
    }

    /** Stops any gesture the behavior no longer allows where it is, and leaves the keyboard crosshair when keys are off. */
    followBehavior(next: ViewportBehavior): void {
        const drag = this.dragTarget;
        if ((!next.dragPan && drag?.kind === 'time') || (!next.priceAxisDrag && drag?.kind === 'priceAxis')) this.dragTarget = null;
        if (!next.separatorDrag && this.dragTarget?.kind === 'separator') this.endDrag();
        if (!next.pinch) this.pinchTarget = null;
        if (!next.keyboard) this.leaveInspect();
    }

    /**
     * The pointer moved, or left (null). Inside a pane the crosshair follows it; anywhere, the cursor shows
     * what a press there would take hold of.
     */
    hover(point: ChartPoint | null): void {
        const hit = point ? this.host.hit(point) : null;
        this.syncCursor(hit);
        // While a drag moves a scale or a separator, the pointer is steering that, not pointing at data.
        const steering = this.dragTarget !== null && this.dragTarget.kind !== 'time';
        const event = !steering && hit?.kind === 'pane' ? this.pointerEvent(hit) : null;
        if (!event) {
            // Only the pointer's own crosshair goes; the keyboard's stays when the pointer leaves or crosses an axis.
            if (this.target?.source !== 'pointer') return;
            this.target = null;
            this.host.emit('pointerMove', null);
            this.host.invalidate();
            return;
        }
        const pane = this.panes.panes[event.pane];
        if (!pane) throw new Error(`Pane ${event.pane} was hit but does not exist`);
        // A pointer over a pane takes the crosshair, leaving the keyboard's inspect mode if it was on.
        this.target = { source: 'pointer', pane, index: event.index, price: event.price };
        this.host.emit('pointerMove', event);
        this.host.invalidate();
    }

    /** The pointer event for a point in a pane, or null before the chart can place it. */
    pointerEvent(hit: Extract<ChartHit, { kind: 'pane' }>): ViewportPointerEvent | null {
        const view = this.host.view();
        if (!view || !this.host.settle()) return null;
        const contents = this.panes.panes[hit.pane];
        const box = this.host.boxes()[hit.pane];
        if (!contents || !box) throw new Error(`Pane ${hit.pane} was hit but does not exist`);
        const { scale } = contents;
        return {
            pane: hit.pane,
            x: hit.x,
            y: hit.y,
            index: xToIndex(view, hit.x),
            price: scale && box.height > 0 ? scaleToPrice(scale, box.height, hit.y) : null
        };
    }

    /**
     * What a press may become. With `touchPageScroll` a finger's swipe up or down is the page's unless it begins on
     * something the chart moves that way: a price axis or a separator.
     */
    press(point: ChartPoint, details: PointerDetails): PressTerms {
        const { dragPan, pinch, touchPageScroll, priceAxisDrag } = this.host.behavior();
        const moves = dragPan || pinch;
        this.sharedPress = moves && touchPageScroll && details.pointerType !== 'mouse';
        if (!moves) return { page: 'any', holds: true, places: false };
        const { kind } = this.host.hit(point);
        const gripped = (kind === 'priceAxis' && priceAxisDrag) || kind === 'separator';
        return { page: touchPageScroll && !gripped ? 'vertical' : 'none', holds: true, places: false };
    }

    click(point: ChartPoint): void {
        const hit = this.host.hit(point);
        if (hit.kind !== 'pane') return;
        const pointer = this.pointerEvent(hit);
        if (pointer) this.host.emit('click', pointer);
    }

    /** A double click on the time axis shows all bars again; on a pane's price axis, it fits that pane's scale to what is in view again. */
    doubleClick(point: ChartPoint): void {
        const hit = this.host.hit(point);
        if (hit.kind === 'timeAxis') this.host.fitAll();
        else if (hit.kind === 'priceAxis') this.changeRange(hit.pane, 'auto');
    }

    /** Routes a drag by where it began. Only a drag through time begun in a pane glides on after a flick. */
    drag(intent: DragIntent): boolean {
        if (intent.phase === 'start') {
            this.endDrag();
            this.dragTarget = this.dragTargetAt(intent.origin);
        }
        const drag = this.dragTarget;
        if (intent.phase === 'end') {
            this.endDrag();
            this.syncCursor(this.host.hit(intent.point));
            return drag?.kind === 'time' && drag.glides;
        }
        if (!drag) return false;
        if (intent.phase === 'start') this.syncCursor(this.host.hit(intent.point));
        switch (drag.kind) {
            case 'time': {
                this.panBy(intent.dx);
                const { fixed } = drag;
                if (fixed) {
                    fixed.dy += intent.dy;
                    this.applyScale(fixed, gesturePanScale(fixed.start, fixed.height, fixed.dy));
                }
                break;
            }
            case 'priceAxis': {
                const { scale } = drag;
                scale.dy += intent.dy;
                // Up stretches the scale, down squeezes it.
                const factor = Math.exp(-scale.dy * PRICE_AXIS_ZOOM_RATE);
                this.applyScale(scale, gestureZoomScale(scale.start, scale.height, scale.anchorY, factor));
                break;
            }
            case 'separator':
                drag.dy += intent.dy;
                this.moveSeparator(drag);
                break;
        }
        return true;
    }

    /** One frame of the coasting after a flick. Returns whether the view moved. */
    glide(intent: GlideIntent): boolean {
        return this.panBy(intent.dx);
    }

    /**
     * Over a pane's price axis a pinch stretches or squeezes that pane's scale about where it began.
     * Anywhere else the bar under the midpoint of the fingers stays under it: the view follows the
     * midpoint, then zooms about it, no further out than every bar fits (see `gestureLimits`). Both are set
     * from where the pinch began, so neither can creep while the fingers move together at a limit, and a
     * pinch begun zoomed out further than the fit can return to where it began.
     */
    pinch(intent: PinchIntent): void {
        if (intent.phase === 'start') {
            const hit = this.host.hit(intent.origin);
            const { pinch: pinches, priceAxisDrag } = this.host.behavior();
            if (!pinches) {
                this.pinchTarget = null;
            } else if (hit.kind === 'priceAxis' && priceAxisDrag) {
                const scale = this.scaleGesture(hit.pane, hit.y);
                this.pinchTarget = scale ? { kind: 'priceAxis', scale } : null;
            } else {
                const view = this.host.view();
                this.pinchTarget = view ? { kind: 'time', spacing: view.slotWidth } : null;
            }
            return;
        }
        const pinch = this.pinchTarget;
        if (intent.phase === 'end') {
            this.pinchTarget = null;
            return;
        }
        if (!pinch) return;
        if (pinch.kind === 'priceAxis') {
            const { scale } = pinch;
            this.applyScale(scale, gestureZoomScale(scale.start, scale.height, scale.anchorY, intent.scale));
            return;
        }
        const view = this.host.view();
        if (!view) return;
        const moved = panView(view, intent.dx);
        this.host.setView(
            zoomView(moved, intent.center.x, (pinch.spacing * intent.scale) / moved.slotWidth, this.gestureLimits(pinch.spacing))
        );
    }

    /**
     * Over a pane's price axis the wheel zooms that pane's scale about the pointer. Anywhere else, and for
     * a sideways scroll anywhere, it moves the time axis every pane shares, zooming no further out than
     * every bar fits.
     */
    wheel(intent: WheelIntent): boolean {
        const view = this.host.view();
        const behavior = this.host.behavior();
        // A gesture switched off is left to the page, so it scrolls or zooms as it would without the chart.
        const allowed = intent.kind === 'zoom' && intent.pinch ? behavior.pinch : behavior.wheel;
        if (!view || !allowed) return false;
        if (intent.kind === 'pan') {
            this.host.setView(panView(view, intent.dx));
            return true;
        }
        const hit = this.host.hit(intent.point);
        if (hit.kind === 'priceAxis' && behavior.priceAxisDrag) {
            const scale = this.scaleGesture(hit.pane, hit.y);
            if (scale) this.applyScale(scale, gestureZoomScale(scale.start, scale.height, scale.anchorY, intent.factor));
            return true;
        }
        const anchor = Math.min(this.host.paneWidth(), Math.max(0, intent.point.x));
        this.host.setView(zoomView(view, anchor, intent.factor, this.gestureLimits(view.slotWidth)));
        return true;
    }

    /**
     * Keys move the view, or, in inspect mode, the keyboard crosshair: left and right step it one bar and
     * Home and End take it to the oldest and newest bar, scrolling only as far as it needs to stay in view.
     * Zoom keys keep it in place; outside inspect mode they zoom about the middle of the pane. Like the wheel,
     * they zoom no further out than every bar fits.
     */
    key(intent: KeyIntent): boolean {
        const view = this.host.view();
        const behavior = this.host.behavior();
        if (!view || !behavior.keyboard) return false;
        const paneWidth = this.host.paneWidth();
        const inspected = this.target?.source === 'keyboard' ? this.target.index : null;
        switch (intent.kind) {
            case 'inspect':
                if (inspected === null) return this.inspect(this.inspectStart(view));
                this.leaveInspect();
                return true;
            case 'leave':
                if (inspected === null) return false;
                this.leaveInspect();
                return true;
            case 'scroll': {
                if (inspected !== null) return this.inspect(inspected + intent.direction);
                const distance = intent.unit === 'bar' ? view.slotWidth : paneWidth * KEY_SCROLL_FRACTION;
                this.host.setView(panView(view, -intent.direction * distance));
                return true;
            }
            case 'zoom': {
                const anchor = inspected === null ? paneWidth / 2 : Math.min(paneWidth, Math.max(0, indexToX(view, inspected)));
                const factor = intent.direction > 0 ? KEY_ZOOM_STEP : 1 / KEY_ZOOM_STEP;
                this.host.setView(zoomView(view, anchor, factor, this.gestureLimits(view.slotWidth)));
                return true;
            }
            case 'jump': {
                if (inspected !== null) return this.inspect(intent.to === 'oldest' ? 0 : this.axis.length - 1);
                // The oldest bar at the left edge, or the newest at the right with the right margin after it, at the current zoom.
                const newest = this.axis.length - 0.5 + behavior.rightMargin;
                const from = intent.to === 'oldest' ? -0.5 : newest - paneWidth / view.slotWidth;
                this.host.setView({ from, slotWidth: view.slotWidth });
                return true;
            }
            case 'fit':
                this.host.fitAll();
                return true;
        }
    }

    /** Where the keyboard crosshair reads a price: the bar's close, else the first series in the main pane with a value there. */
    keyboardPrice(index: number): number | null {
        const pane = this.panes.panes[0];
        if (!pane) throw new Error('A viewport always has a main pane');
        return paneValueAt(pane, this.axis.candles, index);
    }

    /** Turns the keyboard crosshair off, if it is on. */
    leaveInspect(): void {
        if (this.target?.source !== 'keyboard') return;
        this.target = null;
        this.host.emit('pointerMove', null);
        this.host.invalidate();
    }

    /**
     * The slot width limits of a zoom gesture that began at `spacing`: out to where every bar and the right
     * margin fit the pane, or to `spacing` when the view was already zoomed out further, so it is never pulled
     * in. Only gestures keep to them; a view set by the host keeps to the chart's limits alone.
     */
    private gestureLimits(spacing: number): SlotWidthLimits {
        return gestureSpacingLimits(this.axis.length, this.host.behavior().rightMargin, this.host.paneWidth(), spacing, this.limits);
    }

    /** Moves the content right by `dx` pixels. Returns whether the view changed. */
    private panBy(dx: number): boolean {
        const view = this.host.view();
        return view ? this.host.setView(panView(view, dx)) : false;
    }

    /** Sets a pane's range for the user and reports the change, unless it changes nothing. */
    private changeRange(index: PaneIndex, range: PriceScaleOptions['range']): void {
        const before = this.panes.scaleOptions(index).range;
        const same = range === 'auto' ? before === 'auto' : before !== 'auto' && before.min === range.min && before.max === range.max;
        if (same) return;
        this.panes.setScaleOptions(index, { range });
        const view = this.host.view();
        const drawnMode = this.panes.drawnMode(index, view ? viewRange(view, this.host.paneWidth()) : null);
        this.host.emit('priceScaleChange', { pane: index, options: this.panes.scaleOptions(index), drawnMode });
    }

    /** Fixes a gesture's pane at the scale the gesture worked out. */
    private applyScale(gesture: ScaleGesture, scale: PriceScale): void {
        const index = this.panes.panes.indexOf(gesture.pane);
        // The host removed the pane during the gesture, which leaves the gesture nothing to move.
        if (index < 0) return;
        this.changeRange(index, { min: scale.min, max: scale.max });
    }

    /** A gesture on pane `index`'s price scale, starting from the scale the pane is drawn with now; null while it has none. */
    private scaleGesture(index: PaneIndex, anchorY: number): ScaleGesture | null {
        if (!this.host.settle()) return null;
        const pane = this.panes.panes[index];
        const box = this.host.boxes()[index];
        if (!pane || !box) throw new Error(`Pane ${index} was hit but does not exist`);
        return pane.scale && box.height > 0 ? { pane, start: pane.scale, height: box.height, anchorY, dy: 0 } : null;
    }

    /** What a drag moves, from what lay under the point where it began; null for nothing. */
    private dragTargetAt(origin: ChartPoint): DragTarget | null {
        const hit = this.host.hit(origin);
        const { dragPan, priceAxisDrag } = this.host.behavior();
        switch (hit.kind) {
            case 'priceAxis': {
                if (!priceAxisDrag) return null;
                const scale = this.scaleGesture(hit.pane, 0);
                if (!scale) return null;
                // The scale stretches about the pane's middle, wherever on the axis the drag began.
                scale.anchorY = scale.height / 2;
                return { kind: 'priceAxis', scale };
            }
            case 'separator':
                return {
                    kind: 'separator',
                    above: hit.above,
                    weights: this.panes.weights(),
                    heights: this.panes.fixedHeights(),
                    dy: 0,
                    moved: false
                };
            case 'pane': {
                if (!dragPan) return null;
                const fixed = !this.sharedPress && this.panes.panes[hit.pane]?.options.range !== 'auto';
                return { kind: 'time', fixed: fixed ? this.scaleGesture(hit.pane, 0) : null, glides: true };
            }
            // Dragging the time axis pans as dragging a pane does, but like every drag begun on an axis it
            // stops where the pointer lets go: an axis is grabbed to place something, not to throw it.
            case 'timeAxis':
                return dragPan ? { kind: 'time', fixed: null, glides: false } : null;
            case 'outside':
                return dragPan ? { kind: 'time', fixed: null, glides: true } : null;
        }
    }

    /** Moves height between the panes either side of a separator and reports the new sizes. */
    private moveSeparator(drag: Extract<DragTarget, { kind: 'separator' }>): void {
        // A pane added or removed during the drag leaves the sizes it began with meaningless.
        if (drag.weights.length !== this.panes.count) return;
        const sizes = separatorSizes(
            drag.weights,
            drag.heights,
            drag.above,
            drag.dy,
            this.host.panesHeight(),
            this.host.pixelRatio(),
            MIN_PANE_HEIGHT,
            CHROME.paneGap
        );
        const weights = this.panes.weights();
        const heights = this.panes.fixedHeights();
        if (
            sizes.weights.every((weight, pane) => weight === weights[pane]) &&
            sizes.fixed.every((height, pane) => height === heights[pane])
        )
            return;
        this.panes.setSizes(sizes.weights, sizes.fixed);
        drag.moved = true;
        this.reportSizes(false);
    }

    private reportSizes(done: boolean): void {
        this.host.emit('paneResize', { weights: this.panes.weights(), heights: this.panes.fixedHeights(), done });
    }

    /** Lets go of what the drag under way holds, reporting the sizes a separator's drag leaves. */
    private endDrag(): void {
        const drag = this.dragTarget;
        this.dragTarget = null;
        if (drag?.kind === 'separator' && drag.moved) this.reportSizes(true);
    }

    /** Where the keyboard crosshair starts: on the pointer's bar while the pointer has the crosshair, else on the newest bar wholly in view. */
    private inspectStart(view: TimeView): number {
        const target = this.target;
        if (target?.source === 'pointer') return Math.round(target.index);
        return Math.floor(viewRange(view, this.host.paneWidth()).to - 0.5);
    }

    /**
     * Puts the keyboard crosshair on a bar, clamped to the data, scrolls just far enough to show it, and
     * reports it as a pointer there would be: at the bar's close in the main pane. Returns false, leaving
     * the crosshair as it was, while the main pane has no scale to place the bar on.
     */
    private inspect(index: number): boolean {
        const bar = Math.min(this.axis.length - 1, Math.max(0, index));
        const view = this.host.view();
        if (!view) return false;
        const width = this.host.paneWidth();
        const { from, to } = viewRange(view, width);
        if (bar - 0.5 < from) this.host.setView({ from: bar - 0.5, slotWidth: view.slotWidth });
        else if (bar + 0.5 > to) this.host.setView({ from: bar + 0.5 - width / view.slotWidth, slotWidth: view.slotWidth });
        const event = this.barEvent(bar);
        if (!event) return false;
        this.target = { source: 'keyboard', index: bar };
        this.host.emit('pointerMove', event);
        this.host.invalidate();
        return true;
    }

    /**
     * The pointer event for the keyboard crosshair at a bar: at its close in the main pane, or on a chart
     * set from times at the value of the main pane's first series there; null while the pane has no scale.
     */
    private barEvent(index: number): ViewportPointerEvent | null {
        const view = this.host.view();
        if (!view || !this.host.settle()) return null;
        const scale = this.panes.panes[0]?.scale;
        const height = this.host.boxes()[0]?.height ?? 0;
        if (!scale || !(height > 0)) return null;
        const price = this.keyboardPrice(index);
        const y = price === null ? height / 2 : scaleToY(scale, height, price);
        return { pane: 0, x: indexToX(view, index), y, index, price };
    }

    /** Shows what a press would take hold of: a scale on the price axis, a separator, else the crosshair. A drag keeps its cursor wherever the pointer goes. */
    private syncCursor(hit: ChartHit | null): void {
        const drag = this.dragTarget;
        const kind = drag && drag.kind !== 'time' ? drag.kind : hit?.kind;
        const scalable = kind === 'priceAxis' && this.host.behavior().priceAxisDrag;
        this.host.setCursor(scalable ? 'ns-resize' : kind === 'separator' ? 'row-resize' : 'crosshair');
    }
}
