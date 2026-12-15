import type { LinearTimeAxis } from './markerColumns';
import type { BarRange } from './viewport';

/**
 * The horizontal view of a pane. Bar `i` is centered on index `i` and fills index `i − 0.5` to
 * `i + 0.5`; the view maps the index at its left edge, `from`, to x = 0.
 */
export interface TimeView {
    from: number;
    /** Width of one bar slot in CSS pixels. */
    slotWidth: number;
}

export interface SlotWidthLimits {
    min: number;
    max: number;
}

const clampSpacing = (spacing: number, limits: SlotWidthLimits): number => Math.min(limits.max, Math.max(limits.min, spacing));

export const indexToX = (view: TimeView, index: number): number => (index - view.from) * view.slotWidth;
export const xToIndex = (view: TimeView, x: number): number => view.from + x / view.slotWidth;

/** The bar range a pane of `width` pixels shows. */
export const viewRange = (view: TimeView, width: number): BarRange => ({ from: view.from, to: view.from + width / view.slotWidth });

/** The same view expressed as `x = x0 + index * slotWidth`, the form the scene renderer takes. */
export const viewAxis = (view: TimeView): LinearTimeAxis => ({ x0: -view.from * view.slotWidth, slotWidth: view.slotWidth });

/** The slot width at which `barCount` slots fill a pane `width` pixels wide, kept within the limits. */
const fitSpacing = (barCount: number, width: number, limits: SlotWidthLimits): number => clampSpacing(width / barCount, limits);

/** A view showing every bar. When the bars cannot be drawn wide enough to fill the pane, they sit at its right edge. */
export function fitView(barCount: number, width: number, limits: SlotWidthLimits): TimeView {
    if (barCount <= 0) throw new Error('Cannot fit a view to no bars');
    const slotWidth = fitSpacing(barCount, width, limits);
    return { from: barCount - 0.5 - width / slotWidth, slotWidth };
}

/**
 * The slot width limits a zoom gesture (the wheel, a pinch, the zoom keys) keeps to, in O(1). Zooming out
 * stops where `barCount` bars and `rightMargin` empty slots after them fit a pane `width` pixels wide, the
 * spacing the view of every bar has, or at `limits.min` if that is larger: past it a chart only shrinks its
 * data into a sliver beside empty pane. Zooming in stops at `limits.max` as always.
 *
 * `spacing` is the view's slot width when the gesture began. A view already zoomed out further than the fit,
 * as a program, a narrower pane or fewer bars can leave it, keeps that spacing as its floor, so a gesture never
 * pulls it in with a jump: zooming out leaves it where it is and zooming in works as usual. Views set by a
 * program keep to `limits` alone.
 */
export function gestureSpacingLimits(
    barCount: number,
    rightMargin: number,
    width: number,
    spacing: number,
    limits: SlotWidthLimits
): SlotWidthLimits {
    if (!(barCount > 0 && Number.isInteger(barCount)))
        throw new Error(`A zoom gesture needs a whole number of bars above zero, got ${barCount}`);
    if (!(rightMargin >= 0 && rightMargin < Infinity)) throw new Error(`Right margin must be finite and not negative, got ${rightMargin}`);
    if (!(width >= 0 && width < Infinity)) throw new Error(`Pane width must be finite and not negative, got ${width}`);
    if (!(spacing > 0 && spacing < Infinity)) throw new Error(`Slot width must be finite and positive, got ${spacing}`);
    return { min: Math.min(spacing, fitSpacing(barCount + rightMargin, width, limits)), max: limits.max };
}

/** A view showing a bar range. When the spacing limits stop it showing the whole range, the right end is kept. */
export function rangeView(range: BarRange, width: number, limits: SlotWidthLimits): TimeView {
    if (!(range.to > range.from)) throw new Error(`Bar range is empty or reversed: ${range.from} to ${range.to}`);
    const slotWidth = clampSpacing(width / (range.to - range.from), limits);
    return { from: range.to - width / slotWidth, slotWidth };
}

/** Moves the content right by `dx` pixels (a drag to the right shows earlier bars). */
export const panView = (view: TimeView, dx: number): TimeView => ({ from: view.from - dx / view.slotWidth, slotWidth: view.slotWidth });

/** Scales the slot width by `factor`, keeping the index under `anchorX` where it is. */
export function zoomView(view: TimeView, anchorX: number, factor: number, limits: SlotWidthLimits): TimeView {
    if (!(factor > 0)) throw new Error(`Zoom factor must be positive, got ${factor}`);
    const slotWidth = clampSpacing(view.slotWidth * factor, limits);
    return { from: xToIndex(view, anchorX) - anchorX / slotWidth, slotWidth };
}

/** Keeps the right edge in place when the pane changes width. */
export const resizeView = (view: TimeView, oldWidth: number, newWidth: number): TimeView => ({
    from: view.from + (oldWidth - newWidth) / view.slotWidth,
    slotWidth: view.slotWidth
});

/** Stops the view leaving the data: at least `keepBars` bars (or all of them, if fewer) stay in the pane. */
export function clampView(view: TimeView, barCount: number, width: number, keepBars: number): TimeView {
    const keep = Math.min(barCount, keepBars);
    const latest = barCount - 0.5 - keep;
    const earliest = keep - 0.5 - width / view.slotWidth;
    const from = Math.min(latest, Math.max(earliest, view.from));
    return from === view.from ? view : { from, slotWidth: view.slotWidth };
}
