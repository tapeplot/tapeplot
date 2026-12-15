import { BarSeries } from './barSeries';
import type { Bar, UnixSeconds } from './types';

/**
 * How a chart's time axis was set: from price bars (`setBars`), or from a list of times alone (`setTimes`)
 * for a chart of lines without candles.
 */
export type AxisMode = 'bars' | 'times';

/**
 * The time axis of one chart: an ordered list of times, one equal slot each, and the bars when the axis
 * came from bars.
 *
 * Everything that hangs off the axis (ticks, sessions, the time index, series values one per slot, the
 * crosshair, linking) reads `time` and never asks which mode it is in, so both modes share one
 * implementation. Only pane 0's candles, its last price and the colors that follow bar direction need
 * bars, and they read `candles`, which is null without them.
 */
export class SlotAxis {
    /** The bars of a chart set from bars. Kept, but empty, while the axis is set from times. */
    readonly bars: BarSeries;
    /** The times of a chart set from times. A list of its own, so the bars' columns stay in step with each other. */
    private readonly times: UnixSeconds[] = [];
    private current: AxisMode = 'bars';

    /** @param bars The bars to read in bars mode, kept by reference; a new, empty series by default. */
    constructor(bars: BarSeries = new BarSeries()) {
        this.bars = bars;
    }

    get mode(): AxisMode {
        return this.current;
    }

    /**
     * The time of every slot, ascending. The same array is kept while slots are appended, so anything
     * pointed at it picks up appended slots; it is a different array after a switch of mode.
     */
    get time(): readonly UnixSeconds[] {
        return this.current === 'bars' ? this.bars.time : this.times;
    }

    get length(): number {
        return this.time.length;
    }

    /** The bars pane 0 draws as candles; null while the axis is set from times. */
    get candles(): BarSeries | null {
        return this.current === 'bars' ? this.bars : null;
    }

    /** Replaces the axis with these bars, switching to bars mode. Bars must be in strictly ascending time order. */
    setBars(bars: readonly Bar[]): void {
        this.bars.setBars(bars);
        this.current = 'bars';
        this.times.length = 0;
    }

    /** Appends a bar or replaces the last one, as `BarSeries.update`. Throws while the axis is set from times. */
    updateBar(bar: Bar): 'appended' | 'replaced' {
        if (this.current !== 'bars') {
            throw new Error(
                'This chart’s time axis was set from times, so it takes no bars; append a slot with appendTime, or call setBars'
            );
        }
        return this.bars.update(bar);
    }

    /** Replaces the axis with these times, switching to times mode. Throws, changing nothing, unless they are finite and strictly ascending. */
    setTimes(times: readonly UnixSeconds[]): void {
        assertTimes(times);
        this.times.length = 0;
        for (const time of times) this.times.push(time);
        this.current = 'times';
        this.bars.setBars([]);
    }

    /**
     * Adds a slot after the last one, a live update. A time equal to the last slot's changes nothing, so
     * a host may append the time of each new point without checking. Throws in bars mode, and for a time
     * before the last slot.
     */
    appendTime(time: UnixSeconds): 'appended' | 'unchanged' {
        if (this.current !== 'times') {
            throw new Error(
                'This chart’s time axis was set from bars, so it takes no bare times; update it with updateBar, or call setTimes'
            );
        }
        if (!Number.isFinite(time)) throw new Error(`A slot needs a finite time, got ${time}`);
        const last = this.times[this.times.length - 1];
        if (last === time) return 'unchanged';
        if (last !== undefined && time < last) throw new Error(`Appended time ${time} is before the last slot’s time ${last}`);
        this.times.push(time);
        return 'appended';
    }
}

/** Throws unless every time is finite and each is after the one before. */
function assertTimes(times: readonly UnixSeconds[]): void {
    for (let i = 0; i < times.length; i++) {
        const time = times[i]!;
        if (!Number.isFinite(time)) throw new Error(`Time ${i} is ${time}, not a finite number`);
        if (i > 0 && !(time > times[i - 1]!)) {
            throw new Error(`Times must be strictly ascending; time ${i} (${time}) is not after time ${i - 1} (${times[i - 1]})`);
        }
    }
}

/**
 * Merges several sets of time-stamped points into one ascending list of distinct times, for a chart whose
 * series do not share a time set: set it with `setTimes`, and each series' points then land on slots of
 * their own (see `ValueSeriesHandle.setPoints`), with gaps where another series has a point and it has none.
 *
 * Each set must be in ascending time order; equal times within a set or across sets become one slot. The
 * sets are merged in pairs, so the cost is O(n log k) for n points in k sets.
 */
export function mergeTimes(sets: readonly (readonly { time: UnixSeconds }[])[]): UnixSeconds[] {
    let lists = sets.map((points, set) => distinctTimes(points, set));
    if (lists.length === 0) return [];
    while (lists.length > 1) {
        const next: UnixSeconds[][] = [];
        for (let i = 0; i < lists.length; i += 2) {
            const second = lists[i + 1];
            next.push(second ? mergeTwo(lists[i]!, second) : lists[i]!);
        }
        lists = next;
    }
    return lists[0]!;
}

/** The distinct times of one set, checked to be finite and ascending. */
function distinctTimes(points: readonly { time: UnixSeconds }[], set: number): UnixSeconds[] {
    const times: UnixSeconds[] = [];
    for (let i = 0; i < points.length; i++) {
        const time = points[i]!.time;
        if (!Number.isFinite(time)) throw new Error(`Point ${i} of set ${set} has time ${time}, not a finite number`);
        const last = times[times.length - 1];
        if (last !== undefined && time < last) {
            throw new Error(`Set ${set} is not in ascending time order: point ${i} at ${time} is before ${last}`);
        }
        if (last !== time) times.push(time);
    }
    return times;
}

/** Two ascending lists of distinct times as one, each time once. */
function mergeTwo(a: readonly UnixSeconds[], b: readonly UnixSeconds[]): UnixSeconds[] {
    const merged: UnixSeconds[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
        const x = a[i];
        const y = b[j];
        if (y === undefined || (x !== undefined && x < y)) {
            merged.push(x!);
            i++;
        } else if (x === undefined || y < x) {
            merged.push(y);
            j++;
        } else {
            merged.push(x);
            i++;
            j++;
        }
    }
    return merged;
}
