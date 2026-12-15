/**
 * Binary searches over ascending lists of numbers, shared by everything that keeps positions sorted:
 * bar times, tick ranks, session runs and scene lanes.
 */

/** The first position in an ascending list whose value is at least `value`; the list's length when there is none. */
export function lowerBound(sorted: ArrayLike<number>, value: number): number {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid]! < value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** The first position in an ascending list whose value is greater than `value`; the list's length when there is none. */
export function upperBound(sorted: ArrayLike<number>, value: number): number {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid]! <= value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}
