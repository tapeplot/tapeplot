import { clampView, fitView, panView, rangeView, resizeView, viewRange, type SlotWidthLimits } from '@tapeplot/core/internal';
import type { BarRange, TimeView } from '@tapeplot/core';

/** What the chart's view reads of the chart, and how it reports a new view. */
export interface ChartViewHost {
    /** Slots on the time axis. */
    slots(): number;
    /** Empty slots a fit leaves after the last one. */
    rightMargin(): number;
    /** The panes' width in CSS pixels. */
    paneWidth(): number;
    /** Told of every new view once it is applied. */
    changed(view: TimeView): void;
}

/**
 * How a view follows a change in the panes' width: `rightEdge` keeps its slot width and the slot at its right edge,
 * so a narrower pane shows fewer slots before it; `range` keeps the slots in view, changing the spacing, so charts
 * that showed one range still put each time at the same x. A held fit follows either way only where that leaves it
 * the fit (see `ChartView`).
 */
type WidthFollow = 'rightEdge' | 'range';

/** Bars a view keeps in the pane however far it is moved (`clampView`). */
const KEEP_BARS = 2;

/**
 * How far apart, in slots, the edges of a range may be from the fit's and the range still be the fit: rounding, as in
 * a fitted range carried from one chart into another or kept across a new width, and never a range anyone chose.
 */
const FIT_ROUNDING_SLOTS = 1e-9;

/**
 * The chart's horizontal view, kept inside the data, and whether it holds a fit.
 *
 * A fit (the first view of a chart's slots, `fitAll`, a double click on the time axis, the 0 key) shows every slot
 * and the right margin. It is held, and kept the fit as the panes' width or the right margin change, until any view is
 * set: a pan or zoom, a range from `setVisibleRange`, a slot appended while the newest is in view, or slots replaced
 * while the view is kept. A range equal to the fit's own does not end the hold, so charts linked by their ranges all
 * hold their fits. Where following a new width leaves a held fit the fit, the view is kept bar for bar rather than
 * fitted again, so no bar on a half pixel moves.
 */
export class ChartView {
    private readonly host: ChartViewHost;
    private readonly limits: SlotWidthLimits;
    private view: TimeView | null = null;
    private held = false;

    constructor(host: ChartViewHost, limits: SlotWidthLimits) {
        this.host = host;
        this.limits = limits;
    }

    /** The view; null while the chart has no slots. */
    get current(): TimeView | null {
        return this.view;
    }

    /** Whether the view is a fit that is still held (see the class). */
    get fitHeld(): boolean {
        return this.held;
    }

    /** Forgets the view, for an axis left with no slots. */
    clear(): void {
        this.view = null;
        this.held = false;
    }

    /** Applies a view, kept inside the data, and ends a held fit. Returns false when that leaves the view as it was. */
    set(next: TimeView): boolean {
        this.held = false;
        return this.apply(next);
    }

    /** Shows every slot and the right margin after them, and holds that fit. */
    fit(): void {
        this.hold(this.fitted());
    }

    /** Whether the view shows a range of slots already, to within rounding, as one that comes back from a linked chart. */
    shows({ from, to }: BarRange): boolean {
        if (!this.view) return false;
        const shown = viewRange(this.view, this.host.paneWidth());
        return Math.abs(shown.from - from) <= FIT_ROUNDING_SLOTS && Math.abs(shown.to - to) <= FIT_ROUNDING_SLOTS;
    }

    /** Shows a range of slots, as it is; when that is the fit's own to within rounding, the fit is held, else as `set`. */
    setRange(range: BarRange): void {
        const next = rangeView(range, this.host.paneWidth(), this.limits);
        if (this.showsFit(next)) this.hold(next);
        else this.set(next);
    }

    /**
     * Follows slots that were replaced: `kept` is the view to keep, reported again even when it is the same, and
     * null fits the new slots.
     */
    afterLoad(kept: TimeView | null): void {
        this.view = null;
        if (kept) this.set(kept);
        else this.fit();
    }

    /**
     * Follows a slot appended at the end: while the slot before it, with the right margin after, was in view the view
     * follows the tape by a slot at the same spacing; once the user has scrolled back into history it stays put.
     */
    followAppended(): void {
        const view = this.view;
        if (!view) return;
        const previousLast = this.host.slots() - 2;
        if (viewRange(view, this.host.paneWidth()).to >= previousLast + this.host.rightMargin()) {
            this.set(panView(view, -view.slotWidth));
        }
    }

    /**
     * Follows the panes changing width from `before`, for a reason that is not the user's: any view as `follow` says,
     * and a held fit so only where that leaves it the fit, else fitted again (see the class).
     */
    followWidth(before: number, follow: WidthFollow): void {
        const view = this.view;
        const after = this.host.paneWidth();
        if (!view || after === before) return;
        const followed = follow === 'rightEdge' ? resizeView(view, before, after) : rangeView(viewRange(view, before), after, this.limits);
        if (this.held && !this.showsFit(followed)) this.fit();
        else this.apply(followed);
    }

    /** Follows a change of the right margin: a held fit is fitted again with the new margin; any other view stays. */
    followRightMargin(): void {
        if (this.held && this.view) this.fit();
    }

    /** The view of every slot and the right margin after them. */
    private fitted(): TimeView {
        const slots = this.host.slots();
        if (slots === 0) throw new Error('Cannot fit a view to a chart without slots');
        return fitView(slots + this.host.rightMargin(), this.host.paneWidth(), this.limits);
    }

    /** Whether `view` shows the fit's range in the panes' width to within rounding. */
    private showsFit(view: TimeView): boolean {
        const width = this.host.paneWidth();
        const shown = viewRange(view, width);
        const fitted = viewRange(this.fitted(), width);
        return Math.abs(shown.from - fitted.from) <= FIT_ROUNDING_SLOTS && Math.abs(shown.to - fitted.to) <= FIT_ROUNDING_SLOTS;
    }

    /** Applies a view that is the fit, and holds it. */
    private hold(fit: TimeView): void {
        this.apply(fit);
        this.held = true;
    }

    private apply(next: TimeView): boolean {
        const clamped = clampView(next, this.host.slots(), this.host.paneWidth(), KEEP_BARS);
        const current = this.view;
        if (current && current.from === clamped.from && current.slotWidth === clamped.slotWidth) return false;
        this.view = clamped;
        this.host.changed(clamped);
        return true;
    }
}
