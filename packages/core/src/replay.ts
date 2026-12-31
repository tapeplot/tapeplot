import { BarSeries } from './barSeries';
import type { PriceExtent } from './minMaxPyramid';
import { copyBar, emptyBar, pathBar } from './replayForming';
import { upperBound } from './search';
import type { Bar, UnixSeconds } from './types';
import { assertValues, ValueSeries } from './valueSeries';

/*
 * Replay: a series of bars shown up to a cursor, as if it were happening now.
 *
 * A `ReplaySource` holds everything a replay can show, each item with the time it became known. A `ReplayCursor` moves
 * through it and owns a `ReplayView`, the only thing a renderer is given: every read past the cursor throws, so code
 * holding a view cannot see later data. Moving the cursor is O(log n) and copies no bars.
 *
 * A position counts bars: its whole part the bars closed, its fraction how much of the next has formed. The forming
 * bar is built from the host's finer bars when they fit (`fitFinerBars`), else along an illustrative path (`pathBar`).
 * A cursor moves by position (`seek`) or by market time (`seekTime`), as charts of other intervals follow one clock.
 */

/**
 * A position this close below a finer bar's share of its chart bar counts that finer bar as closed, so a position
 * worked out from a time and back again (`ReplaySource.positionOf`, `ReplayTimeline.timeOf`) lands on the same bars
 * whatever the rounding on the way.
 */
const FINER_SHARE_SLACK = 1e-9;

/** Something a replay shows from the time it became known: a scene item, a mark, a label. */
export interface ReplayItem<T> {
    readonly item: T;
    /** When it became known: it is shown from the moment the cursor's time reaches this. */
    readonly knownFrom: UnixSeconds;
    /** When it stopped being true, such as a detector's earlier answer replaced by a later one; shown until then. */
    readonly supersededAt?: UnixSeconds;
}

/**
 * One value series, such as an indicator, as a replay reveals it: value i belongs to bar i and is shown once bar i has
 * closed, never while it forms, so an indicator that is stable on close is shown exactly as it was known. A detector
 * that revises its history is given as several series, each a snapshot with its own `knownFrom` and `supersededAt`.
 */
export interface ReplaySeriesInput {
    readonly id: string;
    /** One value per bar, at most as many as there are bars; NaN is a gap. */
    readonly values: ArrayLike<number>;
    /** The value to show on bar i while bar i forms, when the host knows one; NaN or absent shows none. */
    readonly formingValues?: ArrayLike<number>;
    /** When this snapshot became known. Absent: from the start. */
    readonly knownFrom?: UnixSeconds;
    /** When a later snapshot replaced it. Absent: never. */
    readonly supersededAt?: UnixSeconds;
}

/** Bars of a shorter interval for the same instrument, from which the forming bar is built. */
export interface FinerBars {
    readonly bars: readonly Bar[];
    readonly intervalSeconds: number;
    /**
     * How far, as a fraction of the chart bar's price, the open, high, low and close of a chart bar's finer bars may be
     * from its own and still form it; `FINER_BAR_TOLERANCE` by default. Volume is not compared.
     */
    readonly tolerance?: number;
    /**
     * What decides whether a chart bar forms from its finer bars. `whole` (the default): its finer bars' open, high, low
     * and close are each within the tolerance of its own, which reads the whole bar, so it suits a chart whose bar that
     * does not form is drawn along its illustrative path, labeled so. `open`: its first finer bar opens within the
     * tolerance of its own open, which is known when the bar opens, so whether it forms tells nothing of how it goes on;
     * a source with `formsAlongPath` false (a companion) uses it, as there a bar that does not form is not drawn at all.
     */
    readonly agreement?: FinerAgreement;
}

/** See `FinerBars.agreement`. */
export type FinerAgreement = 'whole' | 'open';

/**
 * How far a chart bar's finer bars may be from it by default: a quarter of one percent of its price. Finer bars and
 * the chart bar they make up often come from different feeds: a stock's daily bar opens and closes at the official
 * auction prices and counts prints the minute bars leave out, so the minute bars of a day can open or close a few
 * cents away (measured up to 0.07% of the price) with a volume 7% to 20% lower, while the high and low agree. A
 * quarter of a percent leaves several times that margin and still refuses minute bars of another session or another
 * adjustment, which miss by much more.
 */
export const FINER_BAR_TOLERANCE = 0.0025;

/**
 * Which finer bars make up which chart bar, and how well. Each chart bar's run of finer bars (`start`, `count`; -1 and
 * 0 for none) and `difference`, the largest of its open, high, low and close from the chart bar's own as a fraction of
 * the chart bar's price (NaN without finer bars). A bar whose finer bars do not agree with it (`FinerBars.agreement`)
 * has no run: it forms along its illustrative path, or is not shown until it closes. Throws for a finer bar before the
 * first chart bar or running past the close of the bar it starts in.
 */
export interface FinerBarFit {
    readonly starts: Int32Array;
    readonly counts: Int32Array;
    readonly differences: Float64Array;
}

/** How many of chart bars `from` to `to` form from finer bars, and the largest difference among those that do (null for none). */
export interface FinerBarSummary {
    readonly bars: number;
    readonly formed: number;
    readonly largestDifference: number | null;
}

/**
 * When each of bars opening at `times` closes: its open plus `intervalSeconds`, or, with `atNextOpen`, the next bar's open
 * when that comes first (`ReplaySourceInput.closesAtNextOpen`). Ascending, as the opens are.
 */
export function barCloses(times: ArrayLike<number>, intervalSeconds: number, atNextOpen = false): Float64Array {
    const closes = new Float64Array(times.length);
    for (let i = 0; i < times.length; i++) {
        const close = times[i]! + intervalSeconds;
        closes[i] = atNextOpen && i + 1 < times.length ? Math.min(close, times[i + 1]!) : close;
    }
    return closes;
}

/**
 * The fit of `finer` to `bars` (each `intervalSeconds` long, or closing at `closes` when given, see `barCloses`); see
 * `FinerBarFit`.
 */
export function fitFinerBars(bars: readonly Bar[], intervalSeconds: number, finer: FinerBars, closes?: ArrayLike<number>): FinerBarFit {
    return fitBarRuns(bars, intervalSeconds, finer, closes, -1);
}

function assignFinerBarsToParents(
    bars: readonly Bar[],
    intervalSeconds: number,
    finer: FinerBars,
    closes: ArrayLike<number> | undefined
): { starts: Int32Array; counts: Int32Array } {
    const times = Float64Array.from(bars, (bar) => bar.time);
    const starts = new Int32Array(bars.length).fill(-1);
    const counts = new Int32Array(bars.length);
    const finerSeconds = finer.intervalSeconds;
    for (const [k, bar] of finer.bars.entries()) {
        const owner = upperBound(times, bar.time) - 1;
        if (owner < 0) throw new Error(`Finer bar ${k} at ${bar.time} is before the first chart bar at ${times[0]}`);
        const close = closes === undefined ? times[owner]! + intervalSeconds : closes[owner]!;
        if (bar.time + finerSeconds > close + 1e-9) {
            throw new Error(`Finer bar ${k} at ${bar.time} runs past the close of chart bar ${owner} at ${close}`);
        }
        if (k > 0 && !(bar.time > finer.bars[k - 1]!.time)) throw new Error(`Finer bar ${k} at ${bar.time} is not after the one before`);
        if (starts[owner] === -1) starts[owner] = k;
        counts[owner]!++;
    }
    return { starts, counts };
}

function measureRunDifference(bar: Bar, finerBars: readonly Bar[], first: number, count: number): { opening: number; whole: number } {
    let high = -Infinity;
    let low = Infinity;
    for (let k = first; k < first + count; k++) {
        high = Math.max(high, finerBars[k]!.high);
        low = Math.min(low, finerBars[k]!.low);
    }
    const opening = priceDifference(finerBars[first]!.open, bar.open);
    const whole = Math.max(
        opening,
        priceDifference(high, bar.high),
        priceDifference(low, bar.low),
        priceDifference(finerBars[first + count - 1]!.close, bar.close)
    );
    return { opening, whole };
}

// The bar containing a recorded intrabar decision must qualify on its open alone. Its high, low and close
// can still change after the viewer has to make a call.
function fitBarRuns(
    bars: readonly Bar[],
    intervalSeconds: number,
    finer: FinerBars,
    closes: ArrayLike<number> | undefined,
    decisionBar: number
): FinerBarFit {
    const finerSeconds = finer.intervalSeconds;
    const tolerance = finer.tolerance ?? FINER_BAR_TOLERANCE;
    const agreement = finer.agreement ?? 'whole';
    if (agreement !== 'whole' && agreement !== 'open')
        throw new Error(`Finer bars agree by "whole" or "open", got ${JSON.stringify(agreement)}`);
    if (!(finerSeconds > 0 && finerSeconds <= intervalSeconds)) {
        throw new Error(`Finer bars need an interval above 0 and at most the chart's ${intervalSeconds} seconds, got ${finerSeconds}`);
    }
    if (!(tolerance >= 0 && tolerance < Infinity)) throw new Error(`A finer bar tolerance must be 0 or more, got ${tolerance}`);

    const { starts, counts } = assignFinerBarsToParents(bars, intervalSeconds, finer, closes);
    const differences = new Float64Array(bars.length).fill(Number.NaN);
    for (const [i, bar] of bars.entries()) {
        const count = counts[i]!;
        if (count === 0) continue;
        const { opening, whole } = measureRunDifference(bar, finer.bars, starts[i]!, count);
        differences[i] = whole;
        if ((agreement === 'open' || i === decisionBar ? opening : whole) > tolerance) {
            starts[i] = -1;
            counts[i] = 0;
        }
    }
    return { starts, counts, differences };
}

/** How far `price` is from `own`, as a fraction of `own`. */
function priceDifference(price: number, own: number): number {
    if (own === 0) return price === 0 ? 0 : Infinity;
    return Math.abs(price - own) / Math.abs(own);
}

/** Bars of a longer interval built up from the chart's own bars: `bucket` gives the open time of the bar a time falls in. */
export interface HigherTimeframeInput {
    readonly id: string;
    readonly bucket: (time: UnixSeconds) => UnixSeconds;
}

/**
 * What a `ReplaySource` is made from: the bars, their interval in seconds, finer bars, value series, items and higher
 * timeframes. The source checks it and throws for anything it cannot replay.
 */
export interface ReplaySourceInput<T> {
    /** The chart's bars, in strictly ascending time order. At least one. */
    readonly bars: readonly Bar[];
    readonly barIntervalSeconds: number;
    readonly finer?: FinerBars;
    /** @internal A story's bar with a decision inside it, where only observed prices may be shown. */
    readonly decisionBar?: number;
    readonly series?: readonly ReplaySeriesInput[];
    readonly items?: readonly ReplayItem<T>[];
    readonly higherTimeframes?: readonly HigherTimeframeInput[];
    /**
     * Whether a bar with no finer bars that agree with it forms along its illustrative path (`pathBar`) while the
     * cursor is inside it. True by default. False: such a bar is not shown until it has closed, which suits a chart
     * of a longer interval beside the replay, whose path would draw a day's whole range at its first minute.
     */
    readonly formsAlongPath?: boolean;
    /**
     * Whether a bar closes when the next bar opens, should that come before its open plus the interval; false by default,
     * so every bar is the interval long. True suits bars of calendar periods, whose length varies (a week across a
     * change of the clocks is 167 or 169 hours): the interval is then a bar's nominal, longest length. Causal: at a time
     * before the next bar opens, the bar is closed only once its open plus the interval has passed, whenever the next
     * one opens, so nothing after the cursor is read.
     */
    readonly closesAtNextOpen?: boolean;
}

/** Where the bar that is forming comes from: the host's finer bars, or the illustrative path. */
export type FormingSource = 'finer' | 'path';

/** Read-only access to bars as far as the cursor, the chart's own or a higher timeframe's. */
export interface ReplayBars {
    /** Bars shown: the closed ones and, while one is forming and has something to show, the forming bar after them. */
    readonly length: number;
    /** Writes bar `index` into `out` (a new object when absent) and returns it. Throws for a bar after the cursor. */
    bar(index: number, out?: Bar): Bar;
}

/** A value series of a replay, as its source holds it. */
interface SeriesEntry {
    readonly values: ValueSeries;
    readonly forming: ArrayLike<number> | null;
    readonly knownFrom: number;
    readonly supersededAt: number;
}

/** A higher timeframe of a replay, as its source holds it. */
interface HigherEntry {
    /** The bucket of each chart bar, counted from 0. */
    readonly bucketOf: Int32Array;
    /** The first chart bar of each bucket, and the open time of each bucket. */
    readonly firsts: Int32Array;
    readonly opens: Float64Array;
}

/** Everything a replay can show, checked once. Hand it to `ReplayCursor`; give a renderer only the cursor's view. */
export class ReplaySource<T = unknown> {
    readonly length: number;
    readonly barIntervalSeconds: number;
    /** Whether a bar without agreeing finer bars forms along its path; see `ReplaySourceInput.formsAlongPath`. */
    readonly formsAlongPath: boolean;
    /** @internal The chart's bars. */
    readonly bars = new BarSeries();
    /** @internal The bar that advances by market time through a recorded decision, or -1. */
    readonly decisionBar: number;
    /**
     * @internal When each bar closes: its open plus the interval; with `closesAtNextOpen`, the next bar's open when that
     * comes first, which matters only once the cursor has reached it, and so is known by then.
     */
    readonly closes: Float64Array;
    /** @internal The finer bars, and where each chart bar's run of them starts and how many it has. */
    readonly finer: BarSeries | null = null;
    /** @internal When each finer bar closes. */
    readonly finerCloses: Float64Array | null = null;
    /** @internal Where each chart bar's run of finer bars starts. */
    readonly finerStarts: Int32Array | null = null;
    /** @internal How many finer bars each chart bar has. */
    readonly finerCounts: Int32Array | null = null;
    /** @internal How far each chart bar's finer bars are from it (see `FinerBarFit`). */
    readonly finerDifferences: Float64Array | null = null;
    /** @internal Running sums of volume, finer and chart, so an aggregate's volume is one subtraction. */
    readonly finerVolume: Float64Array | null = null;
    /** @internal Running sums of the chart bars' volume. */
    readonly volumeSums: Float64Array;
    /** @internal The value series, by id. */
    readonly series = new Map<string, SeriesEntry>();
    /** @internal The higher timeframes, by id. */
    readonly higher = new Map<string, HigherEntry>();
    /** @internal The items in the host's order, and their known-from and superseded times each sorted ascending. */
    readonly items: readonly ReplayItem<T>[];
    /** @internal The items' known-from times, sorted ascending. */
    readonly knownTimes: Float64Array;
    /** @internal The items' superseded times, sorted ascending. */
    readonly supersededTimes: Float64Array;

    constructor(input: ReplaySourceInput<T>) {
        const { bars, barIntervalSeconds } = input;
        if (!(barIntervalSeconds > 0 && barIntervalSeconds < Infinity))
            throw new Error(`A replay's bar interval must be a positive number of seconds, got ${barIntervalSeconds}`);
        if (bars.length === 0) throw new Error('A replay needs at least one bar');
        this.bars.setBars(bars);
        this.length = bars.length;
        this.barIntervalSeconds = barIntervalSeconds;
        this.formsAlongPath = input.formsAlongPath ?? true;
        this.decisionBar = input.decisionBar ?? -1;
        const times = this.bars.time;
        this.closes = barCloses(times, barIntervalSeconds, input.closesAtNextOpen ?? false);
        this.volumeSums = runningSums(this.bars.volume);
        if (input.finer) {
            const fit = fitBarRuns(bars, barIntervalSeconds, input.finer, this.closes, this.decisionBar);
            const finer = new BarSeries();
            finer.setBars(input.finer.bars);
            this.finer = finer;
            this.finerCloses = Float64Array.from(finer.time, (time) => time + input.finer!.intervalSeconds);
            this.finerVolume = runningSums(finer.volume);
            this.finerStarts = fit.starts;
            this.finerCounts = fit.counts;
            this.finerDifferences = fit.differences;
        }
        for (const series of input.series ?? []) this.addSeries(series);
        for (const higher of input.higherTimeframes ?? []) this.addHigher(higher);
        const items = input.items ?? [];
        for (const [i, item] of items.entries()) assertKnown(item.knownFrom, item.supersededAt, `Replay item ${i}`);
        this.items = items.slice();
        this.knownTimes = Float64Array.from(items, (item) => item.knownFrom).sort();
        this.supersededTimes = Float64Array.from(
            items.filter((item) => item.supersededAt !== undefined),
            (item) => item.supersededAt!
        ).sort();
    }

    /** The time the cursor stands at with `bars` closed and nothing of the next formed: the close of the last of them. */
    closeBefore(bars: number): UnixSeconds {
        return bars > 0 ? this.closes[bars - 1]! : this.bars.time[0]!;
    }

    /** The open time of bar `index`, for any bar of the source. */
    timeOf(index: number): UnixSeconds {
        const time = this.bars.time[index];
        if (time === undefined) throw new Error(`The replay has no bar ${index}; it has ${this.length}`);
        return time;
    }

    /** A cursor at `position`, owning its own view. */
    cursor(position = 0): ReplayCursor<T> {
        return new ReplayCursor(this, position);
    }

    /**
     * The earliest position at which a cursor moved by position (`ReplayCursor.seek`) stands at the latest time it
     * reaches at or before `time` (`ReplayView.cursorTime`): the bars closed by `time`, and of the bar `time` falls in,
     * the finer bars closed by then, or along its path the part of the bar passed. A time no position reaches exactly
     * (between two finer bars' closes, or between bars) gives the position of the latest one before it. Before the
     * first bar opens it is 0, whose time is that open. O(log n).
     */
    positionOf(time: UnixSeconds): number {
        if (Number.isNaN(time)) throw new Error('A replay time must be a number of seconds, got NaN');
        const closed = upperBound(this.closes, time);
        if (closed === this.length) return closed;
        const open = this.bars.time[closed]!;
        // The time the cursor stands at with `closed` bars and nothing of the next: later than it, or nothing more is reached.
        const base = this.closeBefore(closed);
        if (time <= open || time <= base) return closed;
        if (closed === this.decisionBar) return closed + (time - open) / this.barIntervalSeconds;
        const count = this.finerCounts?.[closed] ?? 0;
        if (count > 0) {
            const included = this.finerClosedBy(closed, time);
            if (included === 0 || this.finerCloses![this.finerStarts![closed]! + included - 1]! <= base) return closed;
            return closed + included / count;
        }
        return this.formsAlongPath ? closed + (time - open) / this.barIntervalSeconds : closed;
    }

    /** @internal How many of chart bar `index`'s finer bars have closed by `time`. O(log n). */
    finerClosedBy(index: number, time: UnixSeconds): number {
        const count = this.finerCounts?.[index] ?? 0;
        if (count === 0) return 0;
        const closes = this.finerCloses!;
        const start = this.finerStarts![index]!;
        let low = start;
        let high = start + count;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (closes[middle]! <= time) low = middle + 1;
            else high = middle;
        }
        return low - start;
    }

    /**
     * How many of chart bars `from` to `to` (both included) form from finer bars, and the largest difference among
     * those that do, so a host can tell the reader how real the forming bars are and how much a bar may change as it
     * closes into the chart's own.
     */
    finerSummary(from: number, to: number): FinerBarSummary {
        if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from <= to && to < this.length)) {
            throw new Error(`Chart bars ${from} to ${to} are not a range of the replay's ${this.length} bars`);
        }
        let formed = 0;
        let largest: number | null = null;
        for (let i = from; i <= to; i++) {
            if ((this.finerCounts?.[i] ?? 0) === 0) continue;
            formed++;
            const difference = this.finerDifferences![i]!;
            largest = largest === null ? difference : Math.max(largest, difference);
        }
        return { bars: to - from + 1, formed, largestDifference: largest };
    }

    private addSeries(input: ReplaySeriesInput): void {
        const where = `Replay series "${input.id}"`;
        if (typeof input.id !== 'string' || input.id === '') throw new Error('A replay series needs a non-empty id');
        if (this.series.has(input.id)) throw new Error(`${where} is given twice`);
        if (input.values.length > this.length) throw new Error(`${where} has ${input.values.length} values for ${this.length} bars`);
        assertValues(input.values);
        if (input.formingValues !== undefined) {
            if (input.formingValues.length > this.length)
                throw new Error(`${where} has ${input.formingValues.length} forming values for ${this.length} bars`);
            assertValues(input.formingValues);
        }
        assertKnown(input.knownFrom ?? -Infinity, input.supersededAt, where);
        const values = new ValueSeries();
        values.setValues(input.values);
        this.series.set(input.id, {
            values,
            forming: input.formingValues ?? null,
            knownFrom: input.knownFrom ?? -Infinity,
            supersededAt: input.supersededAt ?? Infinity
        });
    }

    private addHigher({ id, bucket }: HigherTimeframeInput): void {
        if (typeof id !== 'string' || id === '') throw new Error('A higher timeframe needs a non-empty id');
        if (this.higher.has(id)) throw new Error(`Higher timeframe "${id}" is given twice`);
        const bucketOf = new Int32Array(this.length);
        const firsts: number[] = [];
        const opens: number[] = [];
        for (let i = 0; i < this.length; i++) {
            const time = this.bars.time[i]!;
            const open = bucket(time);
            if (!(Number.isFinite(open) && open <= time)) {
                throw new Error(
                    `Higher timeframe "${id}" puts bar ${i} at ${time} in a bar opening at ${open}, which is not at or before it`
                );
            }
            const previous = opens[opens.length - 1];
            if (previous === undefined || open > previous) {
                firsts.push(i);
                opens.push(open);
            } else if (open < previous) {
                throw new Error(
                    `Higher timeframe "${id}" puts bar ${i} in a bar opening at ${open}, before the previous one at ${previous}`
                );
            }
            bucketOf[i] = opens.length - 1;
        }
        this.higher.set(id, { bucketOf, firsts: Int32Array.from(firsts), opens: Float64Array.from(opens) });
    }
}

function runningSums(values: readonly number[]): Float64Array {
    const sums = new Float64Array(values.length + 1);
    for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i]! + values[i]!;
    return sums;
}

function assertKnown(knownFrom: number, supersededAt: number | undefined, where: string): void {
    if (Number.isNaN(knownFrom) || knownFrom === Infinity) throw new Error(`${where} has known-from time ${knownFrom}`);
    if (supersededAt !== undefined && !(supersededAt > knownFrom && supersededAt < Infinity)) {
        throw new Error(`${where} is superseded at ${supersededAt}, which is not a finite time after it became known at ${knownFrom}`);
    }
}

/**
 * Moves through a replay. The cursor is the only thing that can move its view; hand the view, never the cursor or the
 * source, to anything that draws.
 */
export class ReplayCursor<T = unknown> {
    readonly view: ReplayView<T>;
    readonly #move: ReplayMoves;

    constructor(source: ReplaySource<T>, position = 0) {
        const { view, moves } = openView(source);
        this.view = view;
        this.#move = moves;
        this.#move.seek(position);
    }

    get position(): number {
        return this.view.position;
    }

    /** Moves to `position`, forwards or backwards: the view then reads exactly as if it had arrived there from the start. */
    seek(position: number): void {
        this.#move.seek(position);
    }

    /**
     * Moves to market time `time`, forwards or backwards: every bar that has closed by then (its open plus the
     * interval at or before `time`), and the bar `time` falls in as the aggregate of its finer bars closed by then, when
     * it has finer bars that agree with it; without them it forms along its path, or, with `formsAlongPath` false, is
     * not shown. The view's `cursorTime` is then `time` itself, and items known by then are shown. A time before the
     * first bar shows nothing; one after the last bar's close shows every bar.
     */
    seekTime(time: UnixSeconds): void {
        this.#move.seekTime(time);
    }
}

/** What a view hands the cursor that owns it: the two ways to move it. */
interface ReplayMoves {
    seek(position: number): void;
    seekTime(time: UnixSeconds): void;
}

/**
 * Makes a view of a source and the moves only its cursor may hold. `ReplayView`'s constructor is private, so this,
 * which the class sets when it is defined, is the one way to make one.
 */
let openView: <T>(source: ReplaySource<T>) => { view: ReplayView<T>; moves: ReplayMoves };

/**
 * What is known at a replay's cursor. Every read is bounded by the cursor: bars, the forming bar, extents, value
 * series, items and higher-timeframe bars. See the module's comment.
 */
export class ReplayView<T = unknown> implements ReplayBars {
    readonly #source: ReplaySource<T>;
    #closed = 0;
    #fraction = 0;
    #formingShown = false;
    #formingSource: FormingSource | null = null;
    readonly #forming: Bar = emptyBar();
    /** Scratch for the source bar the forming bar is built from. */
    readonly #scratch: Bar = emptyBar();
    #cursorTime: UnixSeconds;
    #itemsKnown = -1;
    #itemsSuperseded = -1;
    #items: readonly T[] = [];
    #itemsVersion = 0;
    readonly #extent: PriceExtent = { min: 0, max: 0 };

    static {
        openView = <U>(source: ReplaySource<U>) => {
            const view = new ReplayView(source);
            return {
                view,
                moves: { seek: (position: number) => view.#seek(position), seekTime: (time: UnixSeconds) => view.#seekTime(time) }
            };
        };
    }

    /** Made only by a `ReplayCursor`, which alone holds the means to move the view: `cursor.view` is the way to get one. */
    private constructor(source: ReplaySource<T>) {
        this.#source = source;
        this.#cursorTime = source.closeBefore(0);
    }

    /** The cursor: closed bars plus the fraction of the next. */
    get position(): number {
        return this.#closed + this.#fraction;
    }

    /** Bars that have closed. */
    get closedBars(): number {
        return this.#closed;
    }

    /** How much of bar `closedBars` has formed, from 0 up to (not including) 1. */
    get fraction(): number {
        return this.#fraction;
    }

    get barIntervalSeconds(): number {
        return this.#source.barIntervalSeconds;
    }

    get length(): number {
        return this.#closed + (this.#formingShown ? 1 : 0);
    }

    /**
     * The time the cursor stands at: the close of the newest data shown. With no forming bar shown it is the close of
     * the last closed bar (the first bar's open before any has closed), a bar's close being its open plus the bar
     * interval; a bar formed from finer bars stands at the close of the newest finer bar in it; one formed along its path
     * at its open plus the fraction of the interval. After `ReplayCursor.seekTime` it is the time sought. It never goes
     * back as the cursor moves forwards.
     */
    get cursorTime(): UnixSeconds {
        return this.#cursorTime;
    }

    /** The bar forming at the cursor, or null while none is shown. The object is reused: copy it to keep it. */
    get forming(): Readonly<Bar> | null {
        return this.#formingShown ? this.#forming : null;
    }

    /** Where the forming bar comes from; null while none is shown. */
    get formingSource(): FormingSource | null {
        return this.#formingShown ? this.#formingSource : null;
    }

    /** Whether the forming bar shown follows the illustrative path rather than real finer bars, for a host to label it. */
    get illustrative(): boolean {
        return this.#formingShown && this.#formingSource === 'path';
    }

    /**
     * The open time of the bar the cursor stands inside, which has opened by the cursor's time, whether or not anything
     * of it is shown yet; null when the cursor stands between bars or past the last. Its slot is bar `closedBars`.
     */
    get formingOpen(): UnixSeconds | null {
        return this.#fraction > 0 ? this.#source.bars.time[this.#closed]! : null;
    }

    bar(index: number, out: Bar = emptyBar()): Bar {
        this.#assertShown(index, this.length, 'Bar');
        if (index === this.#closed) return copyBar(this.#forming, out);
        const bars = this.#source.bars;
        out.time = bars.time[index]!;
        out.open = bars.open[index]!;
        out.high = bars.high[index]!;
        out.low = bars.low[index]!;
        out.close = bars.close[index]!;
        out.volume = bars.volume[index]!;
        return out;
    }

    /** The open time of a bar shown. */
    time(index: number): UnixSeconds {
        this.#assertShown(index, this.length, 'Bar');
        return this.#source.bars.time[index]!;
    }

    /** The close of the last bar shown: the forming bar's while one is shown. Null before any bar is shown. */
    lastClose(): number | null {
        if (this.#formingShown) return this.#forming.close;
        return this.#closed > 0 ? this.#source.bars.close[this.#closed - 1]! : null;
    }

    /**
     * Lowest low and highest high of the bars shown from `from` to `to` (both included, clipped to the bars shown,
     * fractional ends rounding inwards), the forming bar as far as it has gone; false when none is in range. O(log n).
     */
    extent(from: number, to: number, out: PriceExtent): boolean {
        const closedTo = Math.min(Math.floor(to), this.#closed - 1);
        let found = this.#source.bars.extent(from, closedTo, out);
        const forming = this.#closed;
        if (this.#formingShown && Math.ceil(from) <= forming && forming <= Math.floor(to)) {
            out.min = found ? Math.min(out.min, this.#forming.low) : this.#forming.low;
            out.max = found ? Math.max(out.max, this.#forming.high) : this.#forming.high;
            found = true;
        }
        return found;
    }

    /** Whether the series is current at the cursor: known by now and not yet superseded. Throws for an unknown id. */
    seriesCurrent(id: string): boolean {
        const series = this.#seriesEntry(id);
        return series.knownFrom <= this.#cursorTime && this.#cursorTime < series.supersededAt;
    }

    /** How many of a series' values are shown: one per closed bar while the series is current, else none. */
    seriesLength(id: string): number {
        return this.seriesCurrent(id) ? Math.min(this.#closed, this.#seriesEntry(id).values.length) : 0;
    }

    /** Value `index` of a series (NaN for a gap). Throws for a value not shown. */
    seriesValue(id: string, index: number): number {
        this.#assertShown(index, this.seriesLength(id), `Value of series "${id}"`);
        return this.#seriesEntry(id).values.values[index]!;
    }

    /** The host's value for the forming bar, while the series is current, a bar is forming and the host gave one; else null. */
    seriesForming(id: string): number | null {
        const series = this.#seriesEntry(id);
        if (!this.#formingShown || !this.seriesCurrent(id) || !series.forming) return null;
        const value = series.forming[this.#closed];
        return value === undefined || Number.isNaN(value) ? null : value;
    }

    /** Lowest and highest value of a series shown from `from` to `to`, the forming value included; false when none. */
    seriesExtent(id: string, from: number, to: number, out: PriceExtent): boolean {
        const length = this.seriesLength(id);
        let found = length > 0 && this.#seriesEntry(id).values.extent(from, Math.min(Math.floor(to), length - 1), out);
        const forming = this.seriesForming(id);
        if (forming !== null && Math.ceil(from) <= this.#closed && this.#closed <= Math.floor(to)) {
            out.min = found ? Math.min(out.min, forming) : forming;
            out.max = found ? Math.max(out.max, forming) : forming;
            found = true;
        }
        return found;
    }

    /** The ids of the source's series, current or not. */
    seriesIds(): string[] {
        return [...this.#source.series.keys()];
    }

    /** The items known at the cursor and not superseded, in the order the host gave them. The array is kept until they change. */
    items(): readonly T[] {
        return this.#items;
    }

    /** Changes whenever the items shown change, and only then. */
    get itemsVersion(): number {
        return this.#itemsVersion;
    }

    /**
     * Bars of a higher timeframe built from the chart's bars as far as the cursor: one per bucket that has closed, and the
     * forming one, the exact aggregate of its chart bars shown, the forming chart bar as far as it has gone.
     */
    higher(id: string): ReplayBars {
        const entry = this.#source.higher.get(id);
        if (!entry) throw new Error(`The replay has no higher timeframe "${id}"`);
        const shown = this.length;
        const length = shown === 0 ? 0 : entry.bucketOf[shown - 1]! + 1;
        return {
            length,
            bar: (index, out = emptyBar()) => {
                this.#assertShown(index, length, `Bar of higher timeframe "${id}"`);
                const first = entry.firsts[index]!;
                const last = Math.min(index + 1 < entry.firsts.length ? entry.firsts[index + 1]! - 1 : this.#source.length - 1, shown - 1);
                return this.#aggregate(first, last, entry.opens[index]!, out);
            }
        };
    }

    /** Chart bars `first` to `last` shown, as one bar opening at `time`. */
    #aggregate(first: number, last: number, time: UnixSeconds, out: Bar): Bar {
        const bars = this.#source.bars;
        const formingIn = this.#formingShown && last === this.#closed;
        const closedLast = formingIn ? last - 1 : last;
        out.time = time;
        out.open = first === this.#closed && formingIn ? this.#forming.open : bars.open[first]!;
        let low = Infinity;
        let high = -Infinity;
        if (closedLast >= first && bars.extent(first, closedLast, this.#extent)) {
            low = this.#extent.min;
            high = this.#extent.max;
        }
        let volume = closedLast >= first ? this.#source.volumeSums[closedLast + 1]! - this.#source.volumeSums[first]! : 0;
        if (formingIn) {
            low = Math.min(low, this.#forming.low);
            high = Math.max(high, this.#forming.high);
            volume += this.#forming.volume;
        }
        out.low = low;
        out.high = high;
        out.close = formingIn ? this.#forming.close : bars.close[last]!;
        out.volume = volume;
        return out;
    }

    #seek(position: number): void {
        const source = this.#source;
        if (!(position >= 0 && position <= source.length)) {
            throw new Error(`A replay position must be from 0 to ${source.length} bars, got ${position}`);
        }
        const closed = Math.min(Math.floor(position), source.length);
        const fraction = closed === source.length ? 0 : position - closed;
        // A recorded decision is a fraction of elapsed time, not of the number of samples that arrived.
        // Use their real close times, including when the first or last minute is missing.
        if (closed === source.decisionBar && fraction > 0) {
            const seconds = fraction * source.barIntervalSeconds;
            const nearest = Math.round(seconds);
            const elapsed = Math.abs(seconds - nearest) < FINER_SHARE_SLACK * source.barIntervalSeconds ? nearest : seconds;
            // A short calendar bar can reach the next open before the nominal interval has passed.
            this.#seekTime(Math.min(source.timeOf(closed) + elapsed, source.closeBefore(closed + 1)));
            return;
        }
        let time = source.closeBefore(closed);
        const formed = this.#form(closed, fraction, (count) => Math.min(count, Math.floor(fraction * count + FINER_SHARE_SLACK)));
        // Never before the close of the bar before, should that bar have run into this one's interval.
        if (formed !== null) time = Math.max(time, formed);
        this.#cursorTime = time;
        this.#updateItems();
    }

    #seekTime(time: UnixSeconds): void {
        const source = this.#source;
        if (!Number.isFinite(time)) throw new Error(`A replay time must be a finite number of seconds, got ${time}`);
        const closed = upperBound(source.closes, time);
        const open = source.bars.time[closed];
        // Inside the bar after those closed once it has opened; in a gap between bars, or past the last, nothing forms.
        const fraction = open !== undefined && time > open ? (time - open) / source.barIntervalSeconds : 0;
        this.#form(closed, fraction, () => source.finerClosedBy(closed, time));
        this.#cursorTime = time;
        this.#updateItems();
    }

    /**
     * Stands the view at `closed` bars with `fraction` of the next formed: from its finer bars, `included(count)` of
     * them, when it has finer bars that agree with it; else along its path, when the source forms along paths. Returns
     * the market time the forming bar shown reaches (the newest finer bar's close, or the time along the path), or null
     * while none is shown.
     */
    #form(closed: number, fraction: number, included: (count: number) => number): UnixSeconds | null {
        const source = this.#source;
        this.#closed = closed;
        this.#fraction = fraction;
        this.#formingShown = false;
        this.#formingSource = null;
        if (fraction <= 0) return null;
        const count = source.finerCounts?.[closed] ?? 0;
        if (count > 0) {
            this.#formingSource = 'finer';
            const shown = included(count);
            if (shown === 0) return null;
            const start = source.finerStarts![closed]!;
            this.#finerAggregate(start, start + shown - 1);
            this.#formingShown = true;
            return source.finerCloses![start + shown - 1]!;
        }
        // A path through the final high and low would reveal prices after the decision.
        if (!source.formsAlongPath || closed === source.decisionBar) return null;
        this.#formingSource = 'path';
        pathBar(this.#sourceBar(closed), fraction, this.#forming);
        this.#formingShown = true;
        return source.bars.time[closed]! + fraction * source.barIntervalSeconds;
    }

    /** Bar `index` of the source, which only the view itself reads, to build the forming bar from. */
    #sourceBar(index: number): Bar {
        const bars = this.#source.bars;
        const bar = this.#scratch;
        bar.time = bars.time[index]!;
        bar.open = bars.open[index]!;
        bar.high = bars.high[index]!;
        bar.low = bars.low[index]!;
        bar.close = bars.close[index]!;
        bar.volume = bars.volume[index]!;
        return bar;
    }

    #finerAggregate(first: number, last: number): void {
        const source = this.#source;
        const finer = source.finer!;
        finer.extent(first, last, this.#extent);
        const forming = this.#forming;
        forming.time = source.bars.time[this.#closed]!;
        forming.open = finer.open[first]!;
        forming.high = this.#extent.max;
        forming.low = this.#extent.min;
        forming.close = finer.close[last]!;
        forming.volume = source.finerVolume![last + 1]! - source.finerVolume![first]!;
    }

    #updateItems(): void {
        const source = this.#source;
        const time = this.#cursorTime;
        const known = upperBound(source.knownTimes, time);
        const superseded = upperBound(source.supersededTimes, time);
        if (known === this.#itemsKnown && superseded === this.#itemsSuperseded) return;
        this.#itemsKnown = known;
        this.#itemsSuperseded = superseded;
        const shown: T[] = [];
        for (const entry of source.items) {
            if (entry.knownFrom <= time && !(entry.supersededAt !== undefined && entry.supersededAt <= time)) shown.push(entry.item);
        }
        this.#items = shown;
        this.#itemsVersion++;
    }

    #seriesEntry(id: string): SeriesEntry {
        const series = this.#source.series.get(id);
        if (!series) throw new Error(`The replay has no series "${id}"`);
        return series;
    }

    #assertShown(index: number, length: number, what: string): void {
        if (!Number.isInteger(index) || index < 0) throw new Error(`${what} ${index} is not a whole index of at least 0`);
        if (index >= length) throw new Error(`${what} ${index} is after the replay's cursor, which shows ${length}`);
    }
}
