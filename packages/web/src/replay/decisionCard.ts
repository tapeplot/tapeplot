/** A box on a pane, in CSS pixels from the pane's top-left corner, that a decision card keeps off. */
export interface CardBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/**
 * What `decisionCardPlacement` places a decision card by: the point it explains, the card's size and the pane's, in CSS
 * pixels, and the boxes it keeps off.
 */
export interface CardPlacementInput {
    /** The point, in CSS pixels from the pane's top-left corner. */
    x: number;
    y: number;
    /** The card's size and the pane's. */
    width: number;
    height: number;
    paneWidth: number;
    paneHeight: number;
    /** Boxes the card keeps off where there is room, in the same pixels: the bars of the chapter playing. None by default. */
    avoid?: readonly CardBox[];
    /**
     * Boxes the card keeps off before the bars: what it explains and what would be lost under it, as lit marks and
     * labels. Where every place covers something, the card covers bars rather than these. None by default.
     */
    keepOff?: readonly CardBox[];
    /**
     * Boxes the card keeps off before everything else: the trade's own flags, and its executions' marks and labels. It
     * covers these only where every place covers something of them. None by default.
     */
    protect?: readonly CardBox[];
    /** Between the point and the card, and between the card and a box it avoids. Defaults to 12. */
    gap?: number;
    /** Between the card and the pane's edges. Defaults to 8. */
    margin?: number;
}

/**
 * Where `decisionCardPlacement` puts a decision card: its top-left corner in CSS pixels from the pane's, and its side of the point.
 */
export interface CardPlacement {
    left: number;
    top: number;
    /** Which side of the point the card is on. */
    side: 'left' | 'right' | 'above' | 'below';
}

/** `value` kept from `low` to `high`; `low` when the range is empty (`high` below `low`). */
const clampLowFirst = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

/** The area of a card at `left`, `top` that the boxes cover. */
function coveredArea(left: number, top: number, width: number, height: number, boxes: readonly CardBox[]): number {
    let area = 0;
    for (const box of boxes) {
        const across = Math.min(left + width, box.right) - Math.max(left, box.left);
        const down = Math.min(top + height, box.bottom) - Math.max(top, box.top);
        if (across > 0 && down > 0) area += across * down;
    }
    return area;
}

/**
 * The top nearest `wanted`, from `low` to `high`, at which a card spanning `left` to `left + width` covers none of the
 * boxes; null when every top covers one. The free tops are the gaps between the boxes that overlap the card's span.
 */
function nearestFreeTop(
    wanted: number,
    low: number,
    high: number,
    left: number,
    width: number,
    height: number,
    boxes: readonly CardBox[]
): number | null {
    const blocked = boxes
        .filter((box) => box.left < left + width && box.right > left)
        .map((box) => ({ from: box.top - height, to: box.bottom }))
        .sort((a, b) => a.from - b.from);
    // Tops strictly inside a blocked run cover its box; the run's ends are free.
    const candidates = [clampLowFirst(wanted, low, high), low, high];
    for (const run of blocked) candidates.push(run.from, run.to);
    let best: number | null = null;
    for (const top of candidates) {
        if (top < low || top > high) continue;
        if (blocked.some((run) => top > run.from && top < run.to)) continue;
        if (best === null || Math.abs(top - wanted) < Math.abs(best - wanted)) best = top;
    }
    return best;
}

/**
 * What `decisionCardFits` measures: the card's size and the pane's, in CSS pixels, and the share of the pane it may take.
 */
export interface CardFitInput {
    /** The card's size and the pane's, in CSS pixels. */
    width: number;
    height: number;
    paneWidth: number;
    paneHeight: number;
    /** The most of the pane's area the card may take, from 0 to 1. */
    maxShare: number;
    /** Between the card and the pane's edges. Defaults to 8, as `decisionCardPlacement`'s. */
    margin?: number;
}

/**
 * Whether a card may float over its pane: it fits inside it, `margin` from every edge, and takes at most `maxShare`
 * of the pane's area. A card that may not is shown elsewhere than over the chart (the player docks it under it), so a
 * floating card never leaves its pane and never hides most of it.
 */
export function decisionCardFits(input: CardFitInput): boolean {
    const { width, height, paneWidth, paneHeight, maxShare } = input;
    const margin = input.margin ?? 8;
    for (const value of [width, height, paneWidth, paneHeight, margin]) {
        if (!(Number.isFinite(value) && value >= 0)) throw new Error(`A decision card's fit needs finite sizes of 0 or more, got ${value}`);
    }
    if (!(maxShare >= 0 && maxShare <= 1)) throw new Error(`A decision card's share of its pane is from 0 to 1, not ${maxShare}`);
    if (width + 2 * margin > paneWidth || height + 2 * margin > paneHeight) return false;
    return width * height <= maxShare * paneWidth * paneHeight;
}

function growAvoidBoxes(boxes: readonly CardBox[] | undefined, gap: number): CardBox[] {
    return (boxes ?? []).map((box): CardBox => {
        if (![box.left, box.top, box.right, box.bottom].every(Number.isFinite)) {
            throw new Error(`A box a decision card avoids needs finite edges, got ${JSON.stringify(box)}`);
        }
        return { left: box.left - gap, top: box.top - gap, right: box.right + gap, bottom: box.bottom + gap };
    });
}

function chooseBestPlacement(
    places: readonly CardPlacement[],
    width: number,
    height: number,
    layers: readonly (readonly CardBox[])[]
): CardPlacement {
    let best = places[0]!;
    let bestCover: readonly number[] = [Infinity, Infinity, Infinity];
    for (const place of places) {
        const cover = layers.map((boxes) => coveredArea(place.left, place.top, width, height, boxes));
        if (cover.every((area) => area === 0)) return place;
        const k = cover.findIndex((area, i) => area !== bestCover[i]);
        if (k >= 0 && cover[k]! < bestCover[k]!) {
            best = place;
            bestCover = cover;
        }
    }
    return best;
}

/**
 * Where a decision card goes beside the point it explains, inside the pane, `margin` from its edges. The places, in
 * order: beside the point on the side away from the bars to avoid (`avoid`), else beyond those bars; the same on the
 * other side; above the point; below it. A place counts only where the card fits between it and the pane's edge.
 *
 * The card takes the first place that covers nothing in `avoid`, `keepOff` (the marks and labels it explains) or
 * `protect` (the trade's own flags, marks and labels), each grown by `gap`. When every place covers something, it takes
 * the one covering the least of `protect`, then `keepOff`, then `avoid`, the earlier on a tie. Beside the point it
 * stands at the free height nearest the point's, centered on the point where that is free.
 */
export function decisionCardPlacement(input: CardPlacementInput): CardPlacement {
    const { x, y, width, height, paneWidth, paneHeight } = input;
    const gap = input.gap ?? 12;
    const margin = input.margin ?? 8;
    for (const value of [x, y, width, height, paneWidth, paneHeight, gap, margin]) {
        if (!Number.isFinite(value)) throw new Error(`A decision card's placement needs finite sizes and positions, got ${value}`);
    }
    const avoid = growAvoidBoxes(input.avoid, gap);
    const keepOff = growAvoidBoxes(input.keepOff, gap);
    const protect = growAvoidBoxes(input.protect, gap);
    const all = [...avoid, ...protect, ...keepOff];
    const labeled = [...protect, ...keepOff];
    const lowest = margin;
    const highest = paneHeight - margin - height;
    const centered = clampLowFirst(y - height / 2, lowest, highest);
    const middle = avoid.length === 0 ? x : avoid.reduce((sum, box) => sum + (box.left + box.right) / 2, 0) / avoid.length;
    const order: ('left' | 'right')[] = middle >= x ? ['left', 'right'] : ['right', 'left'];
    const places: CardPlacement[] = [];
    const fits = (left: number): boolean => left >= margin && left + width <= paneWidth - margin;

    for (const side of order) {
        const beside = side === 'left' ? x - gap - width : x + gap;
        const past = (boxes: readonly CardBox[]): number => {
            let edge = beside;
            for (const box of boxes) edge = side === 'left' ? Math.min(edge, box.left - width) : Math.max(edge, box.right);
            return edge;
        };
        const lefts = [...new Set([beside, past(avoid), past([...avoid, ...protect]), past(all)])];
        for (const left of lefts) {
            if (!fits(left)) continue;
            const wanted = y - height / 2;
            const free = nearestFreeTop(wanted, lowest, highest, left, width, height, all);
            if (free !== null) return { left, top: free, side };
            const clear =
                nearestFreeTop(wanted, lowest, highest, left, width, height, labeled) ??
                nearestFreeTop(wanted, lowest, highest, left, width, height, protect);
            places.push({ left, top: clear ?? centered, side });
        }
    }
    const across = clampLowFirst(x - width / 2, margin, paneWidth - margin - width);
    if (y - gap - height >= margin) places.push({ left: across, top: y - gap - height, side: 'above' });
    places.push({ left: across, top: clampLowFirst(y + gap, lowest, highest), side: 'below' });
    return chooseBestPlacement(places, width, height, [protect, keepOff, avoid]);
}
