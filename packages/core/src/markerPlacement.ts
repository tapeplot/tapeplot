import type { LinearTimeAxis } from './markerColumns';
import type { PriceExtent } from './minMaxPyramid';
import type { MarkerItem, MarkerLane, MarkerShape } from './scene';
import { LABEL_GAP, labelHeight, labelTop, type TextPlacement } from './sceneStyle';

/**
 * Where a marker is drawn. Drawing, auto-fitting and hit testing all place markers through this module,
 * so a marker is found where it was drawn and the price scale makes room for what it should.
 *
 * A marker sits on a reference y, which is a price or a bar's high, low or middle, and is moved from it by
 * an offset in CSS pixels. The offset does not depend on where the view is: it comes from the marker's size,
 * its label and the markers stacked before it, so it is worked out once when the scene is built. A marker
 * with a `maxRadius` grows with the slot width, so the bars that hold one are laid out again when a zoom
 * changes the size it grows to (see {@link MarkerGrowth}); a pan never does.
 */

/** Space in CSS pixels between a marker and its bar or price, or the marker stacked inside it, unless the anchor says otherwise. */
export const MARKER_GAP = 4;
/** Merged marker columns reach this far past the highest and lowest marker in them, in CSS pixels. */
export const MERGED_MARKER_PAD = 2;

/** Centered on a price. */
const ANCHOR_PRICE = 0;
/** Stacked upward from a price. */
const ANCHOR_ABOVE_PRICE = 1;
/** Stacked downward from a price. */
export const ANCHOR_BELOW_PRICE = 2;
/** Stacked upward from a bar's high. */
export const ANCHOR_ABOVE_BAR = 3;
/** Stacked downward from a bar's low. */
const ANCHOR_BELOW_BAR = 4;
/** Centered, as a stack, between a bar's high and low. */
export const ANCHOR_IN_BAR = 5;

/** The anchor code of a marker, from its `at`. */
export function anchorCode(item: MarkerItem): number {
    const at = item.at;
    if ('bar' in at) return at.bar === 'above' ? ANCHOR_ABOVE_BAR : at.bar === 'below' ? ANCHOR_BELOW_BAR : ANCHOR_IN_BAR;
    if (at.side === undefined) return ANCHOR_PRICE;
    return at.side === 'above' ? ANCHOR_ABOVE_PRICE : ANCHOR_BELOW_PRICE;
}

/** Whether an anchor code places the marker on a bar rather than a price. */
export const isBarAnchor = (code: number): boolean => code >= ANCHOR_ABOVE_BAR;

/** Arrows are painted one by one above the other shapes of their fill; drawing and hit testing both rely on this. */
export const isArrow = (shape: MarkerShape): boolean => shape === 'arrowUp' || shape === 'arrowDown';

/** Where a marker's label goes when the item does not say: away from the bar or price it is stacked on, else to the right. */
export function markerLabelPlacement(item: MarkerItem, code: number): TextPlacement {
    if (item.label?.placement !== undefined) return item.label.placement;
    if (code === ANCHOR_ABOVE_BAR || code === ANCHOR_ABOVE_PRICE) return 'above';
    if (code === ANCHOR_BELOW_BAR || code === ANCHOR_BELOW_PRICE) return 'below';
    return 'right';
}

/** Space between a marker's shape and its label. A marker of size zero is its label, so there is none. */
export const markerLabelGap = (radius: number): number => (radius > 0 ? LABEL_GAP : 0);

/** The vertical extent of a marker and its label, relative to the center of its shape. */
interface MarkerUnit {
    top: number;
    bottom: number;
    /** Top of the label's box, or NaN when the marker has no label. */
    labelTop: number;
}

/** The extent of a marker drawn at radius `r`, which is its own radius or, for a marker that grows, the radius it has grown to. */
function markerUnit(item: MarkerItem, code: number, r: number, out: MarkerUnit): MarkerUnit {
    out.top = -r;
    out.bottom = r;
    out.labelTop = Number.NaN;
    if (item.label) {
        const height = labelHeight(item.label.size ?? 'medium');
        const top = labelTop(markerLabelPlacement(item, code), r, markerLabelGap(r), height);
        out.labelTop = top;
        out.top = Math.min(out.top, top);
        out.bottom = Math.max(out.bottom, top + height);
    }
    return out;
}

const gapOf = (item: MarkerItem): number => item.at.gap ?? MARKER_GAP;

/** Scratch for {@link layOutBar}; laying out is single-threaded within one realm, so one of each is enough. */
const scratchUnit: MarkerUnit = { top: 0, bottom: 0, labelTop: 0 };
/** Running distance from the reference to the outer edge of each stack on the bar being laid out. */
const scratchStacks = new Map<string, number>();
const scratchInside: number[] = [];

/**
 * Lays out the stacks of a marker lane: for each marker, the offset in CSS pixels from its reference y to
 * the center of its shape, and the top of its label relative to that center. `radii` gives the radius each
 * marker is drawn at.
 *
 * Markers stack when they share a bar index and anchor and, for markers stacked from a price, the price.
 * A stack grows outward from its reference in the order the markers were given, nearest first: each marker
 * sits its own `gap` beyond what is inward of it. A stack inside a bar is centered on the bar's middle and
 * runs downward in the order given. Markers centered on a price do not stack.
 */
export function layOutStacks(
    items: readonly MarkerItem[],
    starts: Float64Array,
    codes: Uint8Array,
    radii: Float64Array,
    offsets: Float64Array,
    labelTops: Float64Array
): void {
    let run = 0;
    for (let i = 1; i <= items.length; i++) {
        if (i < items.length && starts[i] === starts[run]) continue;
        layOutBar(items, codes, radii, run, i, offsets, labelTops);
        run = i;
    }
}

/** Lays out the stacks of positions `from` to `to - 1`, which share one bar index, as {@link layOutStacks} does. */
function layOutBar(
    items: readonly MarkerItem[],
    codes: Uint8Array,
    radii: Float64Array,
    from: number,
    to: number,
    offsets: Float64Array,
    labelTops: Float64Array
): void {
    const unit = scratchUnit;
    const stacks = scratchStacks;
    const inside = scratchInside;
    stacks.clear();
    inside.length = 0;
    for (let k = from; k < to; k++) {
        const item = items[k]!;
        const code = codes[k]!;
        markerUnit(item, code, radii[k]!, unit);
        labelTops[k] = unit.labelTop;
        if (code === ANCHOR_PRICE) {
            offsets[k] = 0;
            continue;
        }
        if (code === ANCHOR_IN_BAR) {
            inside.push(k);
            continue;
        }
        const key =
            code === ANCHOR_ABOVE_PRICE || code === ANCHOR_BELOW_PRICE ? `${code}|${'price' in item.at ? item.at.price : ''}` : `${code}`;
        const reached = (stacks.get(key) ?? 0) + gapOf(item);
        const upward = code === ANCHOR_ABOVE_PRICE || code === ANCHOR_ABOVE_BAR;
        offsets[k] = upward ? -(reached + unit.bottom) : reached - unit.top;
        stacks.set(key, reached + unit.bottom - unit.top);
    }
    if (inside.length === 0) return;
    let total = 0;
    for (const [n, k] of inside.entries()) {
        markerUnit(items[k]!, ANCHOR_IN_BAR, radii[k]!, unit);
        total += unit.bottom - unit.top + (n > 0 ? gapOf(items[k]!) : 0);
    }
    let at = -total / 2;
    for (const [n, k] of inside.entries()) {
        markerUnit(items[k]!, ANCHOR_IN_BAR, radii[k]!, unit);
        if (n > 0) at += gapOf(items[k]!);
        offsets[k] = at - unit.top;
        at += unit.bottom - unit.top;
    }
}

/**
 * A marker with a `maxRadius` grows to this many times the slot width, so its shape, twice that wide, takes
 * 70% of its bar's slot: just under a candle body, which takes 72%, so a marker is never wider than the
 * bar it marks and neighboring markers keep the same space between them as the candles do.
 */
export const MARKER_GROWTH = 0.35;

/**
 * The radius a marker is drawn at with bars `slotWidth` CSS pixels apart: its `radius` when it has no
 * `maxRadius` or is only a label, else `MARKER_GROWTH × slotWidth` kept between `radius` and `maxRadius`.
 */
export function markerRadius(item: MarkerItem, slotWidth: number): number {
    const { radius, maxRadius } = item;
    if (maxRadius === undefined || radius === 0) return radius;
    return Math.min(maxRadius, Math.max(radius, MARKER_GROWTH * slotWidth));
}

/** What depends on the size markers are drawn at: each one's radius, its place in its stack and its label's, and the largest radius. */
export interface MarkerSizes {
    readonly radii: Float64Array;
    /** CSS pixels from a marker's reference y to the center of its shape, from its stack. */
    readonly offsets: Float64Array;
    /** Top of a marker's label relative to the center of its shape, or NaN when it has none. */
    readonly labelTops: Float64Array;
    /** The largest of `radii`, so a hit test knows how far from a point to look. */
    readonly maxRadius: number;
}

/**
 * The sizes of a lane's markers at a slot width, which every reader of a marker's size goes through so that
 * drawing, stacking, labels and hit testing agree. A lane where no marker grows is its own sizes, at any
 * spacing; so is any lane at a spacing too narrow for its growing markers to grow.
 */
export function markerSizes(lane: MarkerLane, slotWidth: number): MarkerSizes {
    return lane.growth?.at(slotWidth) ?? lane;
}

/**
 * The markers of a lane that grow with the slot width, kept for laying their bars out again when the
 * spacing changes. Only the bars that hold a growing marker are laid out again, and only when the radius
 * they grow to changes, which a zoom does and a pan does not; the sizes of the last spacing are kept, so
 * a frame and the hit tests that follow it share one layout. The arrays it hands out change on the next call
 * at another spacing, so a reader reads them again for each frame rather than holding on to them.
 */
export class MarkerGrowth {
    /** Below this growth radius no marker has grown: the smallest `radius` of a marker that grows. */
    private readonly smallest: number;
    /** Above this one none grows further: the largest `maxRadius`. */
    private readonly largest: number;
    /** `runs[2k]` to `runs[2k + 1] - 1` are the positions of the k-th bar that holds a growing marker. */
    private readonly runs: Uint32Array;
    private readonly items: readonly MarkerItem[];
    private readonly codes: Uint8Array;
    private readonly baseRadii: Float64Array;
    private readonly maxRadii: Float64Array;
    private readonly baseMaxRadius: number;
    private readonly sizes: { radii: Float64Array; offsets: Float64Array; labelTops: Float64Array; maxRadius: number };
    /** The growth radius `sizes` was laid out for; NaN before the first. */
    private grownTo = Number.NaN;

    /**
     * Keeps what laying the growing bars out again needs, and copies of the lane's sizes, of which only the
     * positions of those bars ever change. Throws when no marker grows: such a lane needs no growth.
     */
    constructor(items: readonly MarkerItem[], starts: Float64Array, codes: Uint8Array, base: MarkerSizes, maxRadii: Float64Array) {
        let smallest = Infinity;
        let largest = 0;
        const runs: number[] = [];
        let run = 0;
        let grows = false;
        for (let i = 0; i <= items.length; i++) {
            if (i === items.length || starts[i] !== starts[run]) {
                if (grows) runs.push(run, i);
                run = i;
                grows = false;
            }
            if (i === items.length) break;
            const radius = base.radii[i]!;
            const maxRadius = maxRadii[i]!;
            if (maxRadius === radius) continue;
            grows = true;
            smallest = Math.min(smallest, radius);
            largest = Math.max(largest, maxRadius);
        }
        if (runs.length === 0) throw new Error('No marker of the lane grows, so it needs no growth');
        this.smallest = smallest;
        this.largest = largest;
        this.runs = Uint32Array.from(runs);
        this.items = items;
        this.codes = codes;
        this.baseRadii = base.radii;
        this.maxRadii = maxRadii;
        this.baseMaxRadius = base.maxRadius;
        this.sizes = {
            radii: base.radii.slice(),
            offsets: base.offsets.slice(),
            labelTops: base.labelTops.slice(),
            maxRadius: base.maxRadius
        };
    }

    /** The sizes at a slot width, or null when no marker has grown there and the lane's own sizes hold. */
    at(slotWidth: number): MarkerSizes | null {
        const grownTo = Math.min(this.largest, Math.max(this.smallest, MARKER_GROWTH * slotWidth));
        if (!(grownTo > this.smallest)) return null;
        if (grownTo === this.grownTo) return this.sizes;
        const { runs, baseRadii, maxRadii, sizes } = this;
        let maxRadius = this.baseMaxRadius;
        for (let k = 0; k < runs.length; k += 2) {
            const from = runs[k]!;
            const to = runs[k + 1]!;
            // The same rule as `markerRadius`: a marker that does not grow has a `maxRadius` equal to its radius.
            for (let i = from; i < to; i++) {
                const radius = Math.min(maxRadii[i]!, Math.max(baseRadii[i]!, grownTo));
                sizes.radii[i] = radius;
                if (radius > maxRadius) maxRadius = radius;
            }
            layOutBar(this.items, this.codes, sizes.radii, from, to, sizes.offsets, sizes.labelTops);
        }
        sizes.maxRadius = maxRadius;
        this.grownTo = grownTo;
        return sizes;
    }
}

/** Fills `out` with the lowest low and highest high of bars `from` to `to`, both included; false when there are none. */
export type BarExtent = (from: number, to: number, out: PriceExtent) => boolean;

/** How data space maps to CSS pixels in one pane for one frame. */
export interface SceneGeometry extends LinearTimeAxis {
    priceToY: (price: number) => number;
    /** Height of the pane in CSS pixels. */
    height: number;
    /** The bars of the pane, for markers anchored to a bar. Absent in a pane without bars. */
    barExtent?: BarExtent;
    /** Width of the pane in CSS pixels, which the flags of trade ribbons are kept inside. Absent: they are kept inside no width. */
    width?: number;
    /**
     * The index of the chart's last slot, through which an open trade ribbon runs. Absent: an open ribbon runs to the
     * right edge of the view.
     */
    lastIndex?: number;
}

/**
 * The high and low a bar-anchored marker sits on: its own bar's, or, once bars are narrower than a CSS
 * pixel and the renderer draws each pixel column as one mark, the whole column's, so the marker clears
 * what is drawn there. Remembers the last bars it read, since markers arrive in order of bar.
 */
export class BarReference {
    readonly extent: PriceExtent = { min: 0, max: 0 };
    private first = Number.NaN;
    private last = Number.NaN;
    private found = false;

    /** Forgets the last bars read. Call at the start of each pass, since the bars may have changed. */
    reset(): void {
        this.first = Number.NaN;
        this.last = Number.NaN;
        this.found = false;
    }

    /** Reads the extent for a marker on bar `index` into `extent`. False when there is no bar there. */
    read(geometry: SceneGeometry, index: number): boolean {
        const barExtent = geometry.barExtent;
        if (!barExtent) throw new Error('A marker is anchored to a bar, but this pane has no bars to anchor it to');
        const { x0, slotWidth } = geometry;
        let first = index;
        let last = index;
        if (slotWidth < 1) {
            const column = Math.floor(x0 + index * slotWidth);
            first = Math.min(index, Math.ceil((column - x0) / slotWidth));
            last = Math.max(index, Math.ceil((column + 1 - x0) / slotWidth) - 1);
        }
        if (first !== this.first || last !== this.last) {
            this.first = first;
            this.last = last;
            this.found = barExtent(first, last, this.extent);
        }
        return this.found;
    }
}

/**
 * The y of the center of marker `i`'s shape, in CSS pixels from the top of the pane, or NaN for a marker on
 * a bar that has no data. Its x is `x0 + index * slotWidth`. A caller placing many markers of one frame
 * passes the lane's `sizes` at the frame's slot width, read once.
 */
export function markerY(
    lane: MarkerLane,
    i: number,
    geometry: SceneGeometry,
    bars: BarReference,
    sizes: MarkerSizes = markerSizes(lane, geometry.slotWidth)
): number {
    const code = lane.anchors[i]!;
    if (!isBarAnchor(code)) return geometry.priceToY(lane.prices[i]!) + sizes.offsets[i]!;
    if (!bars.read(geometry, lane.starts[i]!)) return Number.NaN;
    const { min, max } = bars.extent;
    let reference: number;
    if (code === ANCHOR_ABOVE_BAR) reference = geometry.priceToY(max);
    else if (code === ANCHOR_BELOW_BAR) reference = geometry.priceToY(min);
    else reference = (geometry.priceToY(max) + geometry.priceToY(min)) / 2;
    return reference + sizes.offsets[i]!;
}
