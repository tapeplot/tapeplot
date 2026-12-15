import { MinMaxPyramid, type PriceExtent } from './minMaxPyramid';
import { lowerBound } from './search';
import type { UnixSeconds } from './types';

/**
 * One number per bar, for a line, area or histogram: an indicator, volume, an equity curve.
 *
 * The values share the bar series' indexes, so bar i of the chart and value i belong together. A
 * pyramid over the values finds the extent of any range in O(log n), as `BarSeries` does for prices.
 */
export class ValueSeries {
    /**
     * One value per bar index. NaN means no value at that bar (an indicator's warm-up, a missing point).
     * Read it freely, but change it only through `setValues` and `set`, which keep the pyramid in step.
     */
    readonly values: number[] = [];
    private readonly pyramid = new MinMaxPyramid(this.values, this.values);

    get length(): number {
        return this.values.length;
    }

    /** Replaces every value. Infinity and -Infinity are refused; NaN is a gap. Nothing changes when a value is refused. */
    setValues(values: ArrayLike<number>): void {
        assertValues(values);
        if (values !== this.values) {
            // Emptying and pushing keeps the array packed; growing it through `length` would leave holes.
            this.values.length = 0;
            for (let i = 0; i < values.length; i++) this.values.push(values[i]!);
        }
        this.pyramid.rebuild();
    }

    /** Sets the value at a bar index, growing the series with gaps if the index is beyond the end. */
    set(index: number, value: number): void {
        assertValueIndex(index);
        assertValue(index, value);
        while (this.values.length < index) this.values.push(Number.NaN);
        this.values[index] = value;
        this.pyramid.update(index);
    }

    /** Lowest and highest value in bars `from`..`to` (both included, clipped to the data); false when there is none. */
    extent(from: number, to: number, out: PriceExtent): boolean {
        return this.pyramid.extent(from, to, out);
    }

    /**
     * The first value that is not a gap in bars `from`..`to`, or null. The base of a percentage scale.
     * It does not scan: the pyramid skips whole blocks of gaps, so this is O(log n) however long the gap.
     */
    firstValue(from: number, to: number): number | null {
        const index = this.pyramid.firstPresent(from, to);
        return index < 0 ? null : this.values[index]!;
    }

    /** The index of the first value that is not a gap in bars `from`..`to` (clipped to the data), or -1. O(log n). */
    firstIndex(from: number, to: number): number {
        return this.pyramid.firstPresent(from, to);
    }

    /** The index of the last value that is not a gap in bars `from`..`to` (clipped to the data), or -1. O(log n). */
    lastIndex(from: number, to: number): number {
        return this.pyramid.lastPresent(from, to);
    }

    /** The last value that is not a gap, or null when there is none: what a last-value tag shows. O(log n). */
    lastValue(): number | null {
        const index = this.pyramid.lastPresent(0, this.values.length - 1);
        return index < 0 ? null : this.values[index]!;
    }

    /**
     * The value a line shows at a whole bar index. A gap is null, unless `join` is set and there are values
     * on both sides of it: a joined line runs straight across the gap, so the value is read off that line.
     * O(log n) however long the gap.
     */
    valueAt(index: number, join: boolean): number | null {
        if (!Number.isInteger(index)) throw new Error(`A value is read at a whole bar index, got ${index}`);
        const value = this.values[index];
        if (value !== undefined && !Number.isNaN(value)) return value;
        if (!join || index < 0) return null;
        const before = this.pyramid.lastPresent(0, index - 1);
        const after = this.pyramid.firstPresent(index + 1, Infinity);
        if (before < 0 || after < 0) return null;
        return interpolate(before, this.values[before]!, after, this.values[after]!, index);
    }
}

/** The height at `index` of the straight line from (`i0`, `v0`) to (`i1`, `v1`). */
export function interpolate(i0: number, v0: number, i1: number, v1: number, index: number): number {
    return v0 + ((v1 - v0) * (index - i0)) / (i1 - i0);
}

/**
 * Lines up time-stamped points with a bar series: returns one value per bar, NaN where no point falls.
 * A point belongs to the latest bar whose time is at or before the point's time; points before the
 * first bar are dropped; when several points fall on one bar the last wins. Points must be in
 * ascending time order (throw otherwise); equal times are allowed and the later point wins. Bar
 * times must be strictly ascending. Runs in O(points + bars).
 */
export function alignToBars(points: readonly { time: UnixSeconds; value: number }[], barTimes: readonly UnixSeconds[]): number[] {
    assertBarTimes(barTimes);
    assertPoints(points);
    return placePoints(
        points.map((point) => point.time),
        points.map((point) => point.value),
        barTimes
    );
}

/** Throws unless bar times are finite and strictly ascending, naming the first that is not. */
function assertBarTimes(barTimes: readonly UnixSeconds[]): void {
    for (let bar = 0; bar < barTimes.length; bar++) {
        const time = barTimes[bar]!;
        if (!Number.isFinite(time)) throw new Error(`Bar time at index ${bar} is ${time}, not a finite number`);
        if (bar > 0 && !(time > barTimes[bar - 1]!)) {
            throw new Error(`Bar times must be strictly ascending; index ${bar} is not after index ${bar - 1}`);
        }
    }
}

/** Throws unless points have finite times in ascending order and values a series accepts, naming the first that does not. */
export function assertPoints(points: readonly { time: UnixSeconds; value: number }[]): void {
    for (let at = 0; at < points.length; at++) {
        const point = points[at]!;
        if (!Number.isFinite(point.time)) throw new Error(`Point ${at} has time ${point.time}, not a finite number`);
        if (at > 0 && point.time < points[at - 1]!.time) {
            throw new Error(
                `Points must be in ascending time order; point ${at} at ${point.time} is before point ${at - 1} at ${points[at - 1]!.time}`
            );
        }
        assertValue(at, point.value);
    }
}

/**
 * `alignToBars` for points already checked, given as parallel lists of times and values: one value per bar,
 * NaN where no point falls. Runs in O(points + bars).
 */
export function placePoints(times: ArrayLike<number>, values: ArrayLike<number>, barTimes: readonly UnixSeconds[]): number[] {
    const aligned: number[] = [];
    for (let bar = 0; bar < barTimes.length; bar++) aligned.push(Number.NaN);
    let bar = -1;
    for (let at = 0; at < times.length; at++) {
        const time = times[at]!;
        // Both lists only move forwards, so the walk over the bars happens once in total.
        while (bar + 1 < barTimes.length && barTimes[bar + 1]! <= time) bar++;
        if (bar >= 0) aligned[bar] = values[at]!;
    }
    return aligned;
}

/**
 * The value a slot takes from points given as parallel lists of times and values: that of the last point at or
 * after `open` and before `next`, the next slot's time (Infinity for the last slot); NaN when none falls there.
 * O(log points), for placing the slots a live update touches without placing every point again.
 */
export function slotValue(times: ArrayLike<number>, values: ArrayLike<number>, open: number, next: number): number {
    const last = lowerBound(times, next) - 1;
    return last >= 0 && times[last]! >= open ? values[last]! : Number.NaN;
}

/** Throws unless a value is one a series accepts: any finite number, or NaN for a gap. */
export function assertValue(index: number, value: number): void {
    if (value === Infinity || value === -Infinity) {
        throw new Error(`Value at ${index} is ${value}; infinite values are refused (use NaN for a gap)`);
    }
}

/** Throws unless every value is one a series accepts, so a caller setting several series can check them all before changing any. */
export function assertValues(values: ArrayLike<number>): void {
    for (let i = 0; i < values.length; i++) assertValue(i, values[i]!);
}

/** Throws unless an index is one `ValueSeries.set` accepts. */
export function assertValueIndex(index: number): void {
    if (!(Number.isInteger(index) && index >= 0)) throw new Error(`Value index must be a whole number of at least 0, got ${index}`);
}
