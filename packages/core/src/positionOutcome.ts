/**
 * What happened to a planned position (the position drawing): whether price reached its target or its stop first, read
 * from the bars from the entry bar on and never from any bar before it. Bars give each bar's high and low, not the order
 * they were reached in, so a bar that reaches both is reported as such, never guessed.
 */

export type PositionSide = 'long' | 'short';

/**
 * - `pending`: the entry bar is not among the bars (before the first loaded bar, or not yet arrived), so nothing is read.
 * - `open`: neither level was reached in the bars read; `expired` when those bars reach the position's right edge.
 * - `target`, `stop`: that level was reached first, on `bar`.
 * - `ambiguous`: one bar, `bar`, reached both levels, and the bar cannot tell which came first.
 */
export type PositionOutcomeKind = 'pending' | 'open' | 'target' | 'stop' | 'ambiguous';

/**
 * What became of a long or short position drawing's plan over the bars after it, as `positionOutcome` returns it.
 */
export interface PositionOutcome {
    kind: PositionOutcomeKind;
    /** The bar the outcome was decided on; for `open` the last bar read; null for `pending`. */
    bar: number | null;
    /** For `open`: whether the bars read reach the right edge, so the position ran its span with neither level reached. */
    expired: boolean;
}

/** What a position is: its side, levels and span in bars. */
export interface PositionPlan {
    side: PositionSide;
    /** The slot of the entry bar and of the position's right edge. Whole slot indexes. */
    entryBar: number;
    endBar: number;
    stop: number;
    target: number;
}

/** The highs and lows of the bars, as many as `length` says are there. */
export interface HighLowColumns {
    high: ArrayLike<number>;
    low: ArrayLike<number>;
    length: number;
}

/** A position's side from its levels: a stop below the entry is long, above it short. Throws for a stop at the entry. */
export function positionSide(entry: number, stop: number): PositionSide {
    if (stop === entry) throw new Error(`A position's stop at its entry price ${entry} gives it no side`);
    return stop < entry ? 'long' : 'short';
}

/**
 * Reads the bars from the entry bar through the right edge (or the last bar, if that comes first) and reports the first
 * of them to reach the target or the stop. A long position reaches its target when a bar's high is at or above it and
 * its stop when a low is at or below it; a short one the other way round. The entry bar counts whole: a level it
 * reaches counts as reached, though the bar cannot say whether that was before the fill. Bars after the right edge are
 * not read. As bars arrive the answer can only move from `open` to a decided outcome; a decided one never changes.
 * O(bars read).
 */
export function positionOutcome(plan: PositionPlan, bars: HighLowColumns): PositionOutcome {
    const { side, entryBar, stop, target } = plan;
    if (!Number.isInteger(entryBar) || !Number.isInteger(plan.endBar))
        throw new Error(`A position's bars are whole slots, got ${entryBar} and ${plan.endBar}`);
    if (side === 'long' ? !(stop < target) : !(stop > target))
        throw new Error(`A ${side} position's stop ${stop} and target ${target} are the wrong way round`);
    const last = bars.length - 1;
    if (entryBar < 0 || entryBar > last) return { kind: 'pending', bar: null, expired: false };
    const endBar = Math.max(entryBar, plan.endBar);
    const to = Math.min(endBar, last);
    const { high, low } = bars;
    for (let bar = entryBar; bar <= to; bar++) {
        const reachedTarget = side === 'long' ? high[bar]! >= target : low[bar]! <= target;
        const reachedStop = side === 'long' ? low[bar]! <= stop : high[bar]! >= stop;
        if (reachedTarget && reachedStop) return { kind: 'ambiguous', bar, expired: false };
        if (reachedTarget) return { kind: 'target', bar, expired: false };
        if (reachedStop) return { kind: 'stop', bar, expired: false };
    }
    return { kind: 'open', bar: to, expired: to === endBar };
}

/** The reward over the risk: the distance to the target over the distance to the stop. */
export function rewardToRisk(entry: number, stop: number, target: number): number {
    const risk = Math.abs(entry - stop);
    if (!(risk > 0)) throw new Error(`A position's stop at its entry price ${entry} has no risk to measure against`);
    return Math.abs(target - entry) / risk;
}
