import { upperBound } from './search';
import type { UnixSeconds } from './types';

/**
 * Maps between time and bar index for one series of bars.
 *
 * A bar index is a position on the horizontal axis: bar 0 is the first bar, and each
 * bar takes one equal-width slot regardless of the time gap before it (nights, weekends).
 * Indexes can be fractional and can lie before the first bar or beyond the last one;
 * outside the data they are extrapolated with the bar interval, which is how a drawing
 * or a projected exit can sit to the right of the last bar.
 */
export class TimeIndex {
    private readonly times: number[];
    private readonly barIntervalSeconds: number;

    /**
     * @param times Bar open times, strictly ascending.
     * @param barIntervalSeconds Length of one bar, used only outside the data.
     */
    constructor(times: ArrayLike<UnixSeconds>, barIntervalSeconds: number) {
        if (times.length === 0) throw new Error('TimeIndex needs at least one bar time');
        if (!(barIntervalSeconds > 0)) throw new Error(`Bar interval must be positive, got ${barIntervalSeconds}`);
        this.times = Array.from(times);
        for (let i = 1; i < this.times.length; i++) {
            if (!(this.times[i]! > this.times[i - 1]!)) {
                throw new Error(`Bar times must be strictly ascending; index ${i} is not after index ${i - 1}`);
            }
        }
        this.barIntervalSeconds = barIntervalSeconds;
    }

    get length(): number {
        return this.times.length;
    }

    /** The open time of the last bar. */
    get lastTime(): UnixSeconds {
        return this.times[this.times.length - 1]!;
    }

    /** Adds a bar after the last one. */
    append(time: UnixSeconds): void {
        if (!(time > this.lastTime)) throw new Error(`Appended bar time ${time} is not after the last bar time ${this.lastTime}`);
        this.times.push(time);
    }

    /**
     * The bar index for a time. Inside the data this is the bar that contains the time
     * (the last bar opening at or before it), so an event at 09:36:20 on one-minute bars
     * lands on the 09:36 bar. Outside the data the result is fractional.
     */
    indexOf(time: UnixSeconds): number {
        const times = this.times;
        const last = times.length - 1;
        const firstTime = times[0]!;
        const lastTime = times[last]!;
        if (time < firstTime) return (time - firstTime) / this.barIntervalSeconds;
        if (time >= lastTime) return last + (time - lastTime) / this.barIntervalSeconds;
        // The last bar opening at or before the time is the one before the first that opens after it.
        return upperBound(times, time) - 1;
    }

    /**
     * The whole bar slot a time falls in: inside the data the bar that contains it, as `indexOf` gives,
     * and outside it the slot of one bar interval that it would open in. A crosshair placed by time
     * snaps to this, so a five-minute chart shows the 09:35 bar for a time of 09:37.
     */
    barAt(time: UnixSeconds): number {
        if (!Number.isFinite(time)) throw new Error(`A time must be a finite number of seconds, got ${time}`);
        return Math.floor(this.indexOf(time));
    }

    /** The time at a bar index. Fractional and out-of-range indexes are extrapolated. */
    timeOf(index: number): UnixSeconds {
        const times = this.times;
        const last = times.length - 1;
        if (index <= 0) return times[0]! + index * this.barIntervalSeconds;
        if (index >= last) return times[last]! + (index - last) * this.barIntervalSeconds;
        const whole = Math.floor(index);
        return times[whole]! + (index - whole) * this.barIntervalSeconds;
    }
}

/** Both directions between time and bar index on one chart; a viewport has both, null before it has bars. */
export interface TimeMapping {
    indexToTime(index: number): UnixSeconds | null;
    timeToIndex(time: UnixSeconds): number | null;
}

/**
 * The same place on another chart's time axis: the bar is matched by its open time and the fraction of
 * a slot past it is carried over, so two charts of one bar interval line up even when one has more
 * history than the other. Null when either chart has no bars yet.
 */
export function carryIndex(index: number, from: TimeMapping, to: TimeMapping): number | null {
    if (!Number.isFinite(index)) throw new Error(`A bar index must be a finite number, got ${index}`);
    const whole = Math.floor(index);
    const time = from.indexToTime(whole);
    if (time === null) return null;
    const target = to.timeToIndex(time);
    return target === null ? null : Math.floor(target) + (index - whole);
}
