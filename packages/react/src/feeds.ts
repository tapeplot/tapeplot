import type {
    Bar,
    PanedViewport,
    RangeSeriesHandle,
    TimedRange,
    TimedValue,
    UnixSeconds,
    Unsubscribe,
    ValueSeriesHandle,
    Viewport
} from '@tapeplot/core';

/**
 * Live data for a chart, held outside React.
 *
 * A feed keeps everything it has been given: the last whole set and every live change since. A chart
 * connected to it gets the lot once, then each change as it happens, through the cheapest call the
 * viewport has for it: `update` reaches `updateBar` and `setValue` reaches the series' `setValue`, and
 * React does not render at all. A chart that connects later, or a pane shown again, gets the same picture
 * as one that was connected all along.
 *
 * A feed stores what it is given and leaves the checking to the charts it feeds: a value a chart cannot
 * draw (such as an infinite value) is reported to that chart's error boundary.
 */
export abstract class Feed<TTarget> {
    private readonly targets = new Map<TTarget, FeedRunner>();

    /**
     * Gives `target` everything the feed holds, then every change until the returned function is called.
     * Each change reaches the target through `run`, which decides what happens to an error it raises.
     */
    connect(target: TTarget, run: FeedRunner): Unsubscribe {
        if (this.targets.has(target)) throw new Error('This feed is already connected to that target');
        this.replay(target);
        this.targets.set(target, run);
        return () => {
            this.targets.delete(target);
        };
    }

    protected emit(change: (target: TTarget) => void): void {
        for (const [target, run] of this.targets) run(() => change(target));
    }

    protected abstract replay(target: TTarget): void;
}

/** Runs one change on one connected target. A chart runs it so that an error reaches its error boundary. */
export type FeedRunner = (change: () => void) => void;

/** What a bar feed drives: a viewport, or anything with the same two methods. */
export type BarTarget = Pick<Viewport<unknown>, 'setBars' | 'updateBar'>;

/** The bars of a chart, with live updates to the newest bar. Pass it to `<Chart bars>`. */
export class BarFeed extends Feed<BarTarget> {
    private given: readonly Bar[];
    /** A copy of the given bars, made by the first `update` after `set`, which later updates change in place. */
    private owned: Bar[] | null = null;

    constructor(bars: readonly Bar[] = []) {
        super();
        this.given = bars;
    }

    /** The bars as they are now, every update included. The array is the feed's own; do not change it. */
    get bars(): readonly Bar[] {
        return this.owned ?? this.given;
    }

    /** Replaces every bar. The array is kept, not copied, so do not change it afterwards. */
    set(bars: readonly Bar[]): void {
        this.given = bars;
        this.owned = null;
        this.emit((target) => target.setBars(bars));
    }

    /** Appends a bar, or replaces the newest one when its time matches, as `Viewport.updateBar` does. */
    update(bar: Bar): void {
        const bars = this.owned ?? (this.owned = [...this.given]);
        const last = bars.length - 1;
        if (last >= 0 && bars[last]!.time === bar.time) bars[last] = bar;
        else bars.push(bar);
        this.emit((target) => target.updateBar(bar));
    }

    protected replay(target: BarTarget): void {
        target.setBars(this.bars);
    }
}

/** What a time feed drives: a paned viewport, or anything with the same two methods. */
export type TimeTarget = Pick<PanedViewport<unknown>, 'setTimes' | 'appendTime'>;

/**
 * The slots of a chart without bars, one per time, with live appends. Pass it to `<Chart times>`. A time
 * equal to the newest is ignored, as the chart ignores it.
 */
export class TimeFeed extends Feed<TimeTarget> {
    private given: readonly UnixSeconds[];
    /** A copy of the given times, made by the first `append` after `set`, which later appends extend in place. */
    private owned: UnixSeconds[] | null = null;

    constructor(times: readonly UnixSeconds[] = []) {
        super();
        this.given = times;
    }

    /** The times as they are now, every append included. The array is the feed's own; do not change it. */
    get times(): readonly UnixSeconds[] {
        return this.owned ?? this.given;
    }

    /** Replaces every time. The array is kept, not copied, so do not change it afterwards. */
    set(times: readonly UnixSeconds[]): void {
        this.given = times;
        this.owned = null;
        this.emit((target) => target.setTimes(times));
    }

    /** Appends a slot at `time`, after the newest; see `PanedViewport.appendTime`. */
    append(time: UnixSeconds): void {
        const times = this.owned ?? (this.owned = [...this.given]);
        if (times[times.length - 1] !== time) times.push(time);
        this.emit((target) => target.appendTime(time));
    }

    protected replay(target: TimeTarget): void {
        target.setTimes(this.times);
    }
}

/**
 * A series' values as a whole set of one kind, plus single values changed live since. The two kinds of
 * series feed differ only in what a value is.
 */
export abstract class SeriesFeed<TTarget, TWhole, TValue> extends Feed<TTarget> {
    private whole: TWhole;
    /** Values set one at a time since the whole set, by bar index; replayed after it. */
    private readonly live = new Map<number, TValue>();

    protected constructor(whole: TWhole) {
        super();
        this.whole = whole;
    }

    protected replaceWhole(whole: TWhole): void {
        this.whole = whole;
        this.live.clear();
        this.emit((target) => this.applyWhole(target, whole));
    }

    protected changeValue(index: number, value: TValue): void {
        this.live.set(index, value);
        this.emit((target) => this.applyValue(target, index, value));
    }

    protected replay(target: TTarget): void {
        this.applyWhole(target, this.whole);
        for (const [index, value] of this.live) this.applyValue(target, index, value);
    }

    protected abstract applyWhole(target: TTarget, whole: TWhole): void;
    protected abstract applyValue(target: TTarget, index: number, value: TValue): void;
}

/** What a value feed drives: a line, area or histogram series. */
export type ValueTarget = Pick<ValueSeriesHandle<unknown>, 'setValues' | 'setPoints' | 'setValue'>;

/** A line, area or histogram series' whole set of values: one value per bar, or time-stamped points. */
export type ValueWhole = { values: ArrayLike<number> } | { points: readonly TimedValue[] };

/** The values of a line, area or histogram series, with live updates. Pass it as the series' `values`. */
export class ValueFeed extends SeriesFeed<ValueTarget, ValueWhole, number> {
    constructor(values: ArrayLike<number> = []) {
        super({ values });
    }

    /** Replaces every value; value i belongs to bar i. The array is kept, not copied. See `ValueSeriesHandle.setValues`. */
    set(values: ArrayLike<number>): void {
        this.replaceWhole({ values });
    }

    /** Replaces every value with time-stamped points, each on the bar it falls in, placed again whenever the bars are replaced. */
    setPoints(points: readonly TimedValue[]): void {
        this.replaceWhole({ points });
    }

    /** Sets the value at one bar index, a live update. */
    setValue(index: number, value: number): void {
        this.changeValue(index, value);
    }

    protected applyWhole(target: ValueTarget, whole: ValueWhole): void {
        if ('values' in whole) target.setValues(whole.values);
        else target.setPoints(whole.points);
    }

    protected applyValue(target: ValueTarget, index: number, value: number): void {
        target.setValue(index, value);
    }
}

/** What a range feed drives: a range series. */
export type RangeTarget = Pick<RangeSeriesHandle, 'setValues' | 'setPoints' | 'setValue'>;

/** Both lines of a range series' values, a pair of arrays compared by identity. */
export interface RangeValues {
    first: ArrayLike<number>;
    second: ArrayLike<number>;
}

/** A range series' whole set of values: both lines one value per bar, or time-stamped points. */
export type RangeWhole = { values: RangeValues } | { points: readonly TimedRange[] };

/** The values of a range series, with live updates. Pass it as the series' `values`. */
export class RangeFeed extends SeriesFeed<RangeTarget, RangeWhole, readonly [number, number]> {
    constructor(values: RangeValues = { first: [], second: [] }) {
        super({ values });
    }

    /** Replaces both lines of values. The arrays are kept, not copied. */
    set(values: RangeValues): void {
        this.replaceWhole({ values });
    }

    /** Replaces both lines with time-stamped pairs, placed as `ValueFeed.setPoints` places points. */
    setPoints(points: readonly TimedRange[]): void {
        this.replaceWhole({ points });
    }

    /** Sets both values at one bar index, a live update. */
    setValue(index: number, first: number, second: number): void {
        this.changeValue(index, [first, second]);
    }

    protected applyWhole(target: RangeTarget, whole: RangeWhole): void {
        if ('values' in whole) target.setValues(whole.values.first, whole.values.second);
        else target.setPoints(whole.points);
    }

    protected applyValue(target: RangeTarget, index: number, [first, second]: readonly [number, number]): void {
        target.setValue(index, first, second);
    }
}
