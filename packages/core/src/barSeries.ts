import { MinMaxPyramid, type PriceExtent } from './minMaxPyramid';
import type { Bar } from './types';

export type { PriceExtent } from './minMaxPyramid';

/**
 * Bars stored as columns, with a pyramid of high and low summaries over them.
 *
 * The pyramid finds the price extent of any range of bars in O(log n), which is what lets a frame
 * showing hundreds of bars per pixel cost about the same as one showing a few.
 */
export class BarSeries {
    readonly time: number[] = [];
    readonly open: number[] = [];
    readonly high: number[] = [];
    readonly low: number[] = [];
    readonly close: number[] = [];
    readonly volume: number[] = [];
    private readonly pyramid = new MinMaxPyramid(this.high, this.low);
    /**
     * Counts the times every bar was replaced (`setBars`). Between two counts the bars only change at the end: the last
     * one replaced or new ones appended (`update`), so anything summed over them can carry on from where it was.
     */
    private replaced = 0;

    /** How many times every bar has been replaced; see above. */
    get revision(): number {
        return this.replaced;
    }

    get length(): number {
        return this.time.length;
    }

    /** Replaces every bar. Bars must be in strictly ascending time order. */
    setBars(bars: readonly Bar[]): void {
        this.replaced++;
        for (const column of [this.time, this.open, this.high, this.low, this.close, this.volume]) column.length = 0;
        for (const bar of bars) this.push(bar);
        this.pyramid.rebuild();
    }

    /** Appends a bar, or replaces the last one when its time matches. */
    update(bar: Bar): 'appended' | 'replaced' {
        const last = this.length - 1;
        const outcome = last >= 0 && bar.time === this.time[last] ? 'replaced' : 'appended';
        if (outcome === 'replaced') {
            assertFinite(bar);
            this.open[last] = bar.open;
            this.high[last] = bar.high;
            this.low[last] = bar.low;
            this.close[last] = bar.close;
            this.volume[last] = bar.volume;
        } else {
            this.push(bar);
        }
        this.pyramid.update(this.length - 1);
        return outcome;
    }

    /**
     * Writes the lowest low and highest high of bars `from` to `to` (both included) into `out`.
     * The range is clipped to the data. Returns false, leaving `out` untouched, when no bar is in it.
     */
    extent(from: number, to: number, out: PriceExtent): boolean {
        return this.pyramid.extent(from, to, out);
    }

    private push(bar: Bar): void {
        assertFinite(bar);
        const last = this.length - 1;
        if (last >= 0 && !(bar.time > this.time[last]!)) {
            throw new Error(`Bar at ${bar.time} is not after the previous bar at ${this.time[last]}; bars must be in ascending time order`);
        }
        this.time.push(bar.time);
        this.open.push(bar.open);
        this.high.push(bar.high);
        this.low.push(bar.low);
        this.close.push(bar.close);
        this.volume.push(bar.volume);
    }
}

function assertFinite(bar: Bar): void {
    if (![bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)) {
        throw new Error(`Bar at ${bar.time} has a value that is not a finite number`);
    }
}
