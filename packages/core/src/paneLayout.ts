/** Where one pane sits in the stack, in CSS pixels from the top of the first pane. */
export interface PaneBox {
    top: number;
    height: number;
}

/**
 * Stacks panes from top to bottom in `available` CSS pixels, with a gap below every pane but the last: `gap` CSS pixels
 * rounded to whole device pixels and at least one, or one device pixel when it is not given.
 *
 * A pane with a height in `fixed` keeps it, and the others share what is left by their weights, each keeping at least
 * `minHeight` while there is room for every minimum. Short of room, fixed panes give up height first, then all panes
 * shrink by their weights alike. Every boundary is rounded to a whole device pixel from its exact position, so rounding
 * never builds up, and the last pane ends exactly at `available`.
 */
export function stackPanes(
    weights: readonly number[],
    available: number,
    pixelRatio: number,
    minHeight: number,
    fixed?: readonly (number | null)[],
    gap?: number
): PaneBox[] {
    assertLayout(weights, available, pixelRatio, minHeight);
    assertFixed(weights, fixed);
    if (weights.length === 1) return [{ top: 0, height: available }];

    const rows = gapRows(gap, pixelRatio);
    const separator = rows / pixelRatio;
    const { heights } = sizedHeights(weights, fixed, contentHeight(weights, available, pixelRatio, rows), minHeight);
    const boxes: PaneBox[] = [];
    const end = Math.round(available * pixelRatio);
    let exactBottom = 0;
    let top = 0;
    for (let pane = 0; pane < weights.length - 1; pane++) {
        exactBottom += heights[pane]!;
        // Device pixels, clamped so a pane never ends above its top or below the space there is.
        const bottom = Math.min(end, Math.max(top, Math.round(exactBottom * pixelRatio)));
        boxes.push({ top: top / pixelRatio, height: (bottom - top) / pixelRatio });
        exactBottom += separator;
        top = Math.min(end, bottom + rows);
    }
    boxes.push({ top: top / pixelRatio, height: Math.max(0, available - top / pixelRatio) });
    return boxes;
}

/**
 * The weights that move the separator below pane `above` by `dy` CSS pixels, down when positive, in a
 * stack that `stackPanes` lays out with the same arguments. The pane above grows by as much as the one
 * below shrinks, and every other pane keeps its height.
 *
 * Neither pane is made shorter than `minHeight`, or than it already is when it is shorter already
 * (because the chart is too short for every pane's minimum), so a drag never makes a pane jump.
 *
 * Only the two panes' weights change. They are given in the same weight per pixel as the panes laid
 * out by weight, so a pane that `stackPanes` was holding up at the minimum is laid out by weight again
 * and the others do not move. Pass the weights from when the drag began and the whole distance since,
 * so the result does not depend on how the drag was split into moves. `gap` is the gap between panes, as
 * `stackPanes` takes it.
 */
export function separatorWeights(
    weights: readonly number[],
    above: number,
    dy: number,
    available: number,
    pixelRatio: number,
    minHeight: number,
    gap?: number
): number[] {
    assertLayout(weights, available, pixelRatio, minHeight);
    assertSeparator(weights, above, dy);
    const below = above + 1;
    const content = contentHeight(weights, available, pixelRatio, gapRows(gap, pixelRatio));
    const { heights, raised } = paneHeights(weights, content, minHeight);
    const heightAbove = heights[above]!;
    const heightBelow = heights[below]!;
    const combined = heightAbove + heightBelow;
    const result = [...weights];
    // With no height to share there is nothing to move.
    if (!(combined > 0)) return result;
    const floor = Math.min(minHeight, heightAbove, heightBelow);
    const nextAbove = Math.min(combined - floor, Math.max(floor, heightAbove + dy));
    // Two panes laid out by weight already share their combined weight in proportion to their heights,
    // and keeping that sum keeps the weights the host reads back free of rounding. A pane held at the
    // minimum has a weight that says nothing about its height, so the pair is weighed again instead.
    let pair = weights[above]! + weights[below]!;
    if (raised[above] || raised[below]) {
        const byWeight = raised.findIndex((held) => !held);
        pair = (combined * weights[byWeight]!) / heights[byWeight]!;
    }
    result[above] = (pair * nextAbove) / combined;
    result[below] = (pair * (combined - nextAbove)) / combined;
    return result;
}

/** What the panes are after a separator drag: their weights, and the fixed height of each pane that has one. */
export interface PaneSizing {
    weights: number[];
    fixed: (number | null)[];
}

/**
 * `separatorWeights` for a stack with fixed panes: moves the separator below pane `above` by `dy` CSS
 * pixels, within the same limits. A fixed pane either side gets a new fixed height; a weighted pane gets a
 * weight that gives it its new height while every other pane keeps its own. Without fixed panes this is
 * exactly `separatorWeights`. `gap` is the gap between panes, as `stackPanes` takes it.
 */
export function separatorSizes(
    weights: readonly number[],
    fixed: readonly (number | null)[],
    above: number,
    dy: number,
    available: number,
    pixelRatio: number,
    minHeight: number,
    gap?: number
): PaneSizing {
    assertFixed(weights, fixed);
    if (fixed.every((height) => height === null)) {
        return { weights: separatorWeights(weights, above, dy, available, pixelRatio, minHeight, gap), fixed: [...fixed] };
    }
    assertLayout(weights, available, pixelRatio, minHeight);
    assertSeparator(weights, above, dy);
    const below = above + 1;
    const content = contentHeight(weights, available, pixelRatio, gapRows(gap, pixelRatio));
    const { heights, raised } = sizedHeights(weights, fixed, content, minHeight);
    const heightAbove = heights[above]!;
    const heightBelow = heights[below]!;
    const combined = heightAbove + heightBelow;
    const result: PaneSizing = { weights: [...weights], fixed: [...fixed] };
    if (!(combined > 0)) return result;
    const floor = Math.min(minHeight, heightAbove, heightBelow);
    const nextAbove = Math.min(combined - floor, Math.max(floor, heightAbove + dy));
    const nextBelow = combined - nextAbove;
    const fixedAbove = fixed[above] !== null;
    const fixedBelow = fixed[below] !== null;
    if (fixedAbove) result.fixed[above] = nextAbove;
    if (fixedBelow) result.fixed[below] = nextBelow;
    if (fixedAbove && fixedBelow) return result;
    // Weighted panes are laid out at one weight per pixel; a pane given that many per pixel of its new height
    // gets exactly that height, and the other weighted panes keep theirs.
    const perPixel = weightPerPixel(weights, fixed, heights, raised);
    if (!fixedAbove && !fixedBelow) {
        // As in `separatorWeights`: two unraised panes keep their combined weight, so it reads back free of rounding.
        const pair = raised[above] || raised[below] ? combined * perPixel : weights[above]! + weights[below]!;
        result.weights[above] = (pair * nextAbove) / combined;
        result.weights[below] = (pair * nextBelow) / combined;
    } else if (fixedAbove) {
        result.weights[below] = perPixel * nextBelow;
    } else {
        result.weights[above] = perPixel * nextAbove;
    }
    return result;
}

/** A pane weight must be a positive finite number. */
export function assertWeight(pane: number, weight: number): void {
    if (!(weight > 0 && weight < Infinity)) throw new Error(`Pane ${pane} needs a positive, finite weight, got ${weight}`);
}

function assertSeparator(weights: readonly number[], above: number, dy: number): void {
    if (!(Number.isInteger(above) && above >= 0 && above < weights.length - 1)) {
        throw new Error(`There is no separator below pane ${above}; separators are below panes 0 to ${weights.length - 2}`);
    }
    if (!Number.isFinite(dy)) throw new Error(`A separator moves a finite number of pixels, got ${dy}`);
}

/** Fixed heights, when given, are one per pane, each null or a positive finite number of CSS pixels. */
function assertFixed(weights: readonly number[], fixed: readonly (number | null)[] | undefined): void {
    if (fixed === undefined) return;
    if (fixed.length !== weights.length) throw new Error(`There are ${weights.length} panes but ${fixed.length} fixed heights`);
    for (const [pane, height] of fixed.entries()) assertFixedHeight(pane, height);
}

/** A fixed pane height must be null, for none, or a positive finite number of CSS pixels. */
export function assertFixedHeight(pane: number, height: number | null): void {
    if (height !== null && !(height > 0 && height < Infinity)) {
        throw new Error(`Pane ${pane} needs a positive, finite height in pixels, or null for none; got ${height}`);
    }
}

function assertLayout(weights: readonly number[], available: number, pixelRatio: number, minHeight: number): void {
    if (weights.length === 0) throw new Error('A chart has at least one pane; there are no weights to lay out');
    for (const [pane, weight] of weights.entries()) assertWeight(pane, weight);
    if (!(available >= 0 && available < Infinity)) throw new Error(`Height to lay out must be zero or more and finite, got ${available}`);
    if (!(pixelRatio > 0 && pixelRatio < Infinity)) throw new Error(`Pixel ratio must be positive and finite, got ${pixelRatio}`);
    if (!(minHeight >= 0 && minHeight < Infinity)) throw new Error(`Minimum pane height must be zero or more and finite, got ${minHeight}`);
}

/** The device pixels of the gap between two panes: `gap` CSS pixels rounded and at least one, or one when not given. */
function gapRows(gap: number | undefined, pixelRatio: number): number {
    if (gap === undefined) return 1;
    if (!(gap >= 0 && gap < Infinity)) throw new Error(`The gap between panes must be zero or more and finite, got ${gap}`);
    return Math.max(1, Math.round(gap * pixelRatio));
}

/** The height the panes share once a gap `rows` device pixels tall sits between each two. */
const contentHeight = (weights: readonly number[], available: number, pixelRatio: number, rows: number): number =>
    Math.max(0, available - ((weights.length - 1) * rows) / pixelRatio);

/**
 * The heights of panes some of which may be fixed; see `stackPanes`. Without fixed panes it is exactly
 * `paneHeights`. `raised` marks weighted panes held at the minimum.
 */
function sizedHeights(
    weights: readonly number[],
    fixed: readonly (number | null)[] | undefined,
    content: number,
    minHeight: number
): { heights: number[]; raised: boolean[] } {
    if (fixed === undefined || fixed.every((height) => height === null)) return paneHeights(weights, content, minHeight);
    const flexible = weights.flatMap((weight, pane) => (fixed[pane] === null ? [weight] : []));
    if (flexible.length === 0) {
        const { heights } = paneHeights(
            fixed.map((height) => height ?? 0),
            content,
            minHeight
        );
        return { heights, raised: weights.map(() => false) };
    }
    const wanted = fixed.reduce<number>((sum, height) => sum + (height ?? 0), 0);
    const room = Math.max(0, content - Math.min(content, minHeight * flexible.length));
    const shrink = wanted > room ? room / wanted : 1;
    const shared = paneHeights(flexible, content - wanted * shrink, minHeight);
    const heights: number[] = [];
    const raised: boolean[] = [];
    let next = 0;
    for (const height of fixed) {
        if (height === null) {
            heights.push(shared.heights[next]!);
            raised.push(shared.raised[next]!);
            next++;
        } else {
            heights.push(height * shrink);
            raised.push(false);
        }
    }
    return { heights, raised };
}

/** How much weight a weighted pane carries per pixel of height, read off one that is laid out by weight. */
function weightPerPixel(
    weights: readonly number[],
    fixed: readonly (number | null)[],
    heights: readonly number[],
    raised: readonly boolean[]
): number {
    let byWeight = weights.findIndex((_, pane) => fixed[pane] === null && !raised[pane] && heights[pane]! > 0);
    // When every weighted pane is held at the minimum, any of them gives a weight that keeps it there.
    if (byWeight < 0) byWeight = weights.findIndex((_, pane) => fixed[pane] === null && heights[pane]! > 0);
    if (byWeight < 0) throw new Error('No weighted pane has any height to read its weight per pixel from');
    return weights[byWeight]! / heights[byWeight]!;
}

/**
 * Shares `content` pixels by weight, raising any pane below the minimum to it and sharing what is left
 * among the others. Raising a pane only leaves less for the rest, so each round raises every pane that
 * falls short at once, and there are at most as many rounds as panes. `raised` marks the panes held at
 * the minimum; there is always at least one pane that is not, since the heights by weight add up to the
 * content and so cannot all fall short of it.
 */
function paneHeights(weights: readonly number[], content: number, minHeight: number): { heights: number[]; raised: boolean[] } {
    const raised = weights.map(() => false);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (content < minHeight * weights.length) return { heights: weights.map((weight) => (content * weight) / total), raised };
    for (;;) {
        let free = content;
        let freeWeight = 0;
        for (const [pane, weight] of weights.entries()) {
            if (raised[pane]) free -= minHeight;
            else freeWeight += weight;
        }
        let changed = false;
        for (const [pane, weight] of weights.entries()) {
            if (!raised[pane] && (free * weight) / freeWeight < minHeight) {
                raised[pane] = true;
                changed = true;
            }
        }
        if (!changed) return { heights: weights.map((weight, pane) => (raised[pane] ? minHeight : (free * weight) / freeWeight)), raised };
    }
}
