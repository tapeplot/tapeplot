/** The lowest and highest price of something, such as the bars in view. */
export interface PriceExtent {
    min: number;
    max: number;
}

/** The larger of two summaries, where NaN (a gap) loses to any number. */
const larger = (a: number, b: number): number => (a > b || Number.isNaN(b) ? a : b);
/** The smaller of two summaries, where NaN (a gap) loses to any number. */
const smaller = (a: number, b: number): number => (a < b || Number.isNaN(b) ? a : b);

/**
 * A pyramid of maximum and minimum summaries over two parallel arrays of numbers.
 *
 * Level k holds one maximum and one minimum per 2^k elements, so the extent of any range is found
 * in O(log n) by combining at most two blocks per level. The arrays belong to the caller, which
 * tells the pyramid when they change; level 0 is the arrays themselves, so nothing is copied.
 *
 * A NaN at level 0 is a gap: it is skipped by `extent`, and a block made only of gaps is NaN. Gaps
 * must sit at the same indexes in both arrays (they are usually the same array).
 */
export class MinMaxPyramid {
    /** `maxLevels[k][j]` is the largest maximum of elements j·2^k to (j+1)·2^k − 1. */
    private maxLevels: number[][];
    private minLevels: number[][];
    private readonly maxima: number[];
    private readonly minima: number[];

    /**
     * @param maxima The values whose largest is wanted. Kept by reference, not copied.
     * @param minima The values whose smallest is wanted; may be the same array as `maxima`.
     */
    constructor(maxima: number[], minima: number[]) {
        this.maxima = maxima;
        this.minima = minima;
        this.maxLevels = [maxima];
        this.minLevels = [minima];
        this.rebuild();
    }

    get length(): number {
        return this.maxima.length;
    }

    /** Summarizes the arrays from scratch, after their contents were replaced. O(n). */
    rebuild(): void {
        this.assertParallel();
        this.maxLevels = [this.maxima];
        this.minLevels = [this.minima];
        while (this.maxLevels[this.maxLevels.length - 1]!.length > 1) {
            const maxima = this.maxLevels[this.maxLevels.length - 1]!;
            const minima = this.minLevels[this.minLevels.length - 1]!;
            const nextMaxima: number[] = [];
            const nextMinima: number[] = [];
            for (let j = 0; j < maxima.length; j += 2) {
                nextMaxima.push(j + 1 < maxima.length ? larger(maxima[j]!, maxima[j + 1]!) : maxima[j]!);
                nextMinima.push(j + 1 < minima.length ? smaller(minima[j]!, minima[j + 1]!) : minima[j]!);
            }
            this.maxLevels.push(nextMaxima);
            this.minLevels.push(nextMinima);
        }
    }

    /**
     * Brings the summaries up to date after the value at `index` changed. Elements appended after
     * the ones already summarized are taken in as well, so growing the arrays by several elements
     * and then calling this once for the last of them is enough. O(log n + elements appended).
     */
    update(index: number): void {
        this.assertParallel();
        if (!(Number.isInteger(index) && index >= 0 && index < this.maxima.length)) {
            throw new Error(`Cannot update index ${index}; the summarized arrays hold ${this.maxima.length} elements`);
        }
        for (let k = 1; this.maxLevels[k - 1]!.length > 1; k++) {
            if (!this.maxLevels[k]) {
                this.maxLevels.push([]);
                this.minLevels.push([]);
            }
            const below = this.maxLevels[k - 1]!.length;
            const needed = (below + 1) >> 1;
            // The last block may have summarized a single element and gained a second since, so it
            // is recomputed along with every block that is new.
            const tail = Math.max(0, this.maxLevels[k]!.length - 1);
            for (let j = tail; j < needed; j++) this.summarize(k, j);
            const changed = index >> k;
            if (changed < tail) this.summarize(k, changed);
        }
    }

    /**
     * Writes the smallest minimum and largest maximum of elements `from` to `to` (both included)
     * into `out`. The range is clipped to the data; fractional ends round inwards. Returns false,
     * leaving `out` untouched, when the range holds no element or only gaps.
     */
    extent(from: number, to: number, out: PriceExtent): boolean {
        const hi = Math.min(this.maxima.length - 1, Math.floor(to));
        let i = Math.max(0, Math.ceil(from));
        if (i > hi) return false;
        const levels = this.maxLevels.length;
        let min = Infinity;
        let max = -Infinity;
        while (i <= hi) {
            const k = blockLevel(i, hi, levels);
            const high = this.maxLevels[k]![i >> k]!;
            const low = this.minLevels[k]![i >> k]!;
            // Comparisons with NaN are false, so gaps fall through here without a separate test.
            if (high > max) max = high;
            if (low < min) min = low;
            i += 1 << k;
        }
        const foundMax = max !== -Infinity;
        if (foundMax !== (min !== Infinity)) {
            throw new Error(`The maxima and minima disagree about which elements from ${from} to ${to} are gaps`);
        }
        if (!foundMax) return false;
        out.min = min;
        out.max = max;
        return true;
    }

    /**
     * The index of the first element from `from` to `to` (both included, clipped to the data) that
     * is not a gap, or -1. O(log n): it skips whole blocks of gaps, then walks down into the first
     * block that holds a value.
     */
    firstPresent(from: number, to: number): number {
        const hi = Math.min(this.maxima.length - 1, Math.floor(to));
        let i = Math.max(0, Math.ceil(from));
        const levels = this.maxLevels.length;
        while (i <= hi) {
            let k = blockLevel(i, hi, levels);
            let j = i >> k;
            if (!Number.isNaN(this.maxLevels[k]![j]!)) {
                // A block that is not all gaps has a value in its left half, or else in its right half.
                while (k > 0) {
                    k--;
                    j *= 2;
                    if (Number.isNaN(this.maxLevels[k]![j]!)) j++;
                }
                return j;
            }
            i += 1 << k;
        }
        return -1;
    }

    /**
     * The index of the last element from `from` to `to` (both included, clipped to the data) that is not
     * a gap, or -1. The mirror of `firstPresent`, also O(log n): it walks leftwards from `to` over whole
     * blocks of gaps, then down into the last block that holds a value.
     */
    lastPresent(from: number, to: number): number {
        const lo = Math.max(0, Math.ceil(from));
        let i = Math.min(this.maxima.length - 1, Math.floor(to));
        const levels = this.maxLevels.length;
        while (i >= lo) {
            let k = blockLevelEndingAt(i, lo, levels);
            let j = i >> k;
            if (!Number.isNaN(this.maxLevels[k]![j]!)) {
                // A block ending at `i` is whole, so both halves exist; the value is in the right half, or else the left.
                while (k > 0) {
                    k--;
                    j = j * 2 + 1;
                    if (Number.isNaN(this.maxLevels[k]![j]!)) j--;
                }
                return j;
            }
            i -= 1 << k;
        }
        return -1;
    }

    private summarize(k: number, j: number): void {
        const maxima = this.maxLevels[k - 1]!;
        const minima = this.minLevels[k - 1]!;
        const left = 2 * j;
        const hasRight = left + 1 < maxima.length;
        this.maxLevels[k]![j] = hasRight ? larger(maxima[left]!, maxima[left + 1]!) : maxima[left]!;
        this.minLevels[k]![j] = hasRight ? smaller(minima[left]!, minima[left + 1]!) : minima[left]!;
    }

    private assertParallel(): void {
        if (this.maxima.length !== this.minima.length) {
            throw new Error(`The maxima hold ${this.maxima.length} elements but the minima hold ${this.minima.length}`);
        }
    }
}

/**
 * The level of the largest block that starts at `i`, is aligned to its own size and ends at or before `hi`.
 *
 * Found in constant time from the bits of the numbers rather than by trying one level after another: a
 * block of 2^k starts at `i` only if `i` ends in k zero bits, and fits only if 2^k ≤ hi − i + 1. A dense
 * chart asks for the extent of every pixel column of every series each frame, so this is its inner loop.
 */
function blockLevel(i: number, hi: number, levels: number): number {
    // `i & -i` keeps the lowest set bit of i; for i = 0 it is 0, and every block size is aligned.
    const aligned = i === 0 ? levels - 1 : 31 - Math.clz32(i & -i);
    const fits = 31 - Math.clz32(hi - i + 1);
    return Math.min(aligned, fits, levels - 1);
}

/** As `blockLevel`, for the largest aligned block that ends at `i` and starts at or after `lo`. */
function blockLevelEndingAt(i: number, lo: number, levels: number): number {
    // A block of 2^k ends at `i` only if i + 1 ends in k zero bits.
    const end = i + 1;
    const aligned = 31 - Math.clz32(end & -end);
    const fits = 31 - Math.clz32(i - lo + 1);
    return Math.min(aligned, fits, levels - 1);
}
