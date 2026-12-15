import { describe, expect, test } from 'bun:test';
import {
    FINER_BAR_TOLERANCE,
    fitFinerBars,
    ReplaySource,
    type Bar,
    type ReplayItem,
    type ReplaySeriesInput,
    type ReplaySourceInput,
    type ReplayView
} from '../src/index';
import { pathBar } from '../src/replayForming';
import { mulberry32 } from './seededRandom';

const START = 1_704_205_800;
const MINUTE = 60;

/** One bar made of the finer bars given, as a host's chart bar of them must be. */
function aggregate(bars: readonly Bar[], time: number): Bar {
    return {
        time,
        open: bars[0]!.open,
        high: Math.max(...bars.map((bar) => bar.high)),
        low: Math.min(...bars.map((bar) => bar.low)),
        close: bars[bars.length - 1]!.close,
        volume: bars.reduce((sum, bar) => sum + bar.volume, 0)
    };
}

/** A random walk of one-minute bars, `perBar` to each five-minute chart bar, and the chart bars made from them. */
function walk(seed: number, count: number, perBar = 5): { bars: Bar[]; finer: Bar[] } {
    const random = mulberry32(seed);
    const finer: Bar[] = [];
    const bars: Bar[] = [];
    let close = 100;
    for (let i = 0; i < count; i++) {
        const own: Bar[] = [];
        const time = START + i * 5 * MINUTE;
        for (let k = 0; k < perBar; k++) {
            const open = close;
            close = Math.max(1, open + (random() - 0.5) * 2);
            own.push({
                time: time + k * MINUTE,
                open,
                close,
                high: Math.max(open, close) + random(),
                low: Math.min(open, close) - random(),
                volume: Math.round(random() * 1000)
            });
        }
        finer.push(...own);
        bars.push(aggregate(own, time));
    }
    return { bars, finer };
}

const ids = (view: ReplayView<string>) => view.seriesIds();

/** Everything a view answers at its cursor, for comparing two views. */
function snapshot(view: ReplayView<string>): unknown {
    const length = view.length;
    const bars = Array.from({ length }, (_, i) => view.bar(i));
    const extent = (from: number, to: number) => {
        const out = { min: 0, max: 0 };
        return view.extent(from, to, out) ? out : null;
    };
    const ranges: [number, number][] = [
        [0, length - 1],
        [length - 6, length + 6],
        [length - 1, length - 1],
        [length, length + 500],
        [-3, 2.5]
    ];
    const series = ids(view).map((id) => {
        const shown = view.seriesLength(id);
        return {
            id,
            current: view.seriesCurrent(id),
            values: Array.from({ length: shown }, (_, i) => view.seriesValue(id, i)),
            forming: view.seriesForming(id),
            extents: ranges.map(([from, to]) => {
                const out = { min: 0, max: 0 };
                return view.seriesExtent(id, from, to, out) ? out : null;
            })
        };
    });
    const higher = view.higher('quarter-hour');
    return {
        position: view.position,
        closed: view.closedBars,
        fraction: view.fraction,
        length,
        cursorTime: view.cursorTime,
        forming: view.forming ? { ...view.forming } : null,
        formingSource: view.formingSource,
        illustrative: view.illustrative,
        lastClose: view.lastClose(),
        bars,
        extents: ranges.map(([from, to]) => extent(from, to)),
        series,
        items: [...view.items()],
        higher: Array.from({ length: higher.length }, (_, i) => higher.bar(i))
    };
}

const QUARTER_HOUR = 15 * MINUTE;
const quarterHour = (time: number) => time - (time % QUARTER_HOUR);

interface Fixture {
    input: ReplaySourceInput<string>;
}

/** A replay of `count` five-minute bars with finer bars (or none), three series and items known at various times. */
function fixture(seed: number, count: number, withFiner: boolean): Fixture {
    const { bars, finer } = walk(seed, count);
    const random = mulberry32(seed + 1);
    const closes = bars.map((bar) => bar.close);
    const average = closes.map((_, i) => (i < 3 ? Number.NaN : (closes[i]! + closes[i - 1]! + closes[i - 2]!) / 3));
    const series: ReplaySeriesInput[] = [
        { id: 'average', values: average },
        { id: 'with-forming', values: closes.map((close) => close + 1), formingValues: closes.map((close) => close + 0.5) },
        {
            id: 'snapshot',
            values: closes.map((close) => close - 1),
            knownFrom: bars[Math.floor(count / 3)]!.time + 90,
            supersededAt: bars[Math.floor((2 * count) / 3)]!.time + 150
        }
    ];
    const items: ReplayItem<string>[] = [];
    for (let i = 0; i < 40; i++) {
        const known = START + random() * count * 5 * MINUTE;
        items.push({
            item: `item ${i}`,
            knownFrom: known,
            ...(random() < 0.4 ? { supersededAt: known + 1 + random() * 3000 } : {})
        });
    }
    return {
        input: {
            bars,
            barIntervalSeconds: 5 * MINUTE,
            ...(withFiner ? { finer: { bars: finer, intervalSeconds: MINUTE } } : {}),
            series,
            items,
            higherTimeframes: [{ id: 'quarter-hour', bucket: quarterHour }]
        }
    };
}

/** A value far from any real one, different for each place, so a read of it cannot pass unnoticed. */
const extreme = (n: number): number => (n % 2 === 0 ? 1e9 + n : 1e-6 * (n + 1));

/**
 * The same replay with everything after what is known at `view`'s cursor changed: every later bar (its prices, volume
 * and time), the finer bars of the forming bar that have not closed, later series values, and every item not yet known
 * or its superseded time when that is still to come.
 */
function changedAfter(input: ReplaySourceInput<string>, view: ReplayView<string>): ReplaySourceInput<string> {
    const closed = view.closedBars;
    const time = view.cursorTime;
    const shift = 7 * 5 * MINUTE;
    const finerInput = input.finer;
    const chartTimes = input.bars.map((bar) => bar.time);
    const ownerOf = (fineTime: number) => {
        let owner = 0;
        while (owner + 1 < chartTimes.length && chartTimes[owner + 1]! <= fineTime) owner++;
        return owner;
    };
    let finer: Bar[] | null = null;
    if (finerInput) {
        let included = 0;
        if (view.formingSource === 'finer' && view.forming) {
            included = input.finer!.bars.filter((bar) => ownerOf(bar.time) === closed && bar.time + MINUTE <= time).length;
        }
        let seenInForming = 0;
        finer = finerInput.bars.map((bar, k) => {
            const owner = ownerOf(bar.time);
            if (owner < closed) return bar;
            if (owner === closed && seenInForming++ < included) return bar;
            const price = extreme(k);
            return {
                time: owner > closed ? bar.time + shift : bar.time,
                open: price,
                high: price * 2,
                low: price / 2,
                close: price * 1.5,
                volume: 7 + k
            };
        });
    }
    const bars = input.bars.map((bar, i) => {
        if (i < closed) return bar;
        if (finer) {
            const own = finer.filter((fine) => ownerOf(fine.time - (i > closed ? shift : 0)) === i);
            return aggregate(own, i > closed ? bar.time + shift : bar.time);
        }
        // Along the path the forming bar is drawn from its own open, high, low and close, so it stays; later bars change.
        if (i === closed) return bar;
        const price = extreme(i);
        return { time: bar.time + shift, open: price, high: price * 3, low: price / 3, close: price * 2, volume: 11 + i };
    });
    const series = input.series!.map((entry) => {
        const current = (entry.knownFrom ?? -Infinity) <= time;
        const values = Array.from(entry.values as number[], (value, i) => (current && i < closed ? value : extreme(i)));
        const formingValues = entry.formingValues
            ? Array.from(entry.formingValues as number[], (value, i) => (current && i <= closed ? value : extreme(i + 3)))
            : undefined;
        const supersededAt = entry.supersededAt !== undefined && entry.supersededAt > time ? entry.supersededAt + 999 : entry.supersededAt;
        return { ...entry, values, ...(formingValues ? { formingValues } : {}), ...(supersededAt === undefined ? {} : { supersededAt }) };
    });
    const items = input.items!.map((entry, i) => {
        if (entry.knownFrom > time) return { ...entry, item: `changed ${i}`, knownFrom: entry.knownFrom + 13 };
        if (entry.supersededAt !== undefined && entry.supersededAt > time) return { ...entry, supersededAt: entry.supersededAt + 17 };
        return entry;
    });
    return { ...input, bars, ...(finer ? { finer: { bars: finer, intervalSeconds: MINUTE } } : {}), series, items };
}

describe('the forming bar along its path', () => {
    const rising: Bar = { time: 0, open: 10, high: 12, low: 9, close: 11, volume: 100 };
    const falling: Bar = { time: 0, open: 11, high: 12, low: 9, close: 10, volume: 100 };
    const out = (): Bar => ({ time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 });

    test('a rising bar goes open, low, high, close at a constant speed in price', () => {
        // Legs of 1, 3 and 1: the low is reached at a fifth of the way, the high at four fifths.
        expect(pathBar(rising, 0.1, out())).toEqual({ time: 0, open: 10, high: 10, low: 9.5, close: 9.5, volume: 10 });
        expect(pathBar(rising, 0.2, out())).toEqual({ time: 0, open: 10, high: 10, low: 9, close: 9, volume: 20 });
        expect(pathBar(rising, 0.6, out())).toEqual({ time: 0, open: 10, high: 11, low: 9, close: 11, volume: 60 });
        expect(pathBar(rising, 0.8, out())).toEqual({ time: 0, open: 10, high: 12, low: 9, close: 12, volume: 80 });
        expect(pathBar(rising, 0.9, out()).close).toBeCloseTo(11.5, 12);
        expect(pathBar(rising, 1, out())).toEqual(rising);
    });

    test('a falling bar goes open, high, low, close', () => {
        expect(pathBar(falling, 0.2, out())).toEqual({ time: 0, open: 11, high: 12, low: 11, close: 12, volume: 20 });
        expect(pathBar(falling, 0.6, out())).toEqual({ time: 0, open: 11, high: 12, low: 10, close: 10, volume: 60 });
        expect(pathBar(falling, 0.8, out())).toEqual({ time: 0, open: 11, high: 12, low: 9, close: 9, volume: 80 });
        expect(pathBar(falling, 1, out())).toEqual(falling);
    });

    test('a bar that never moved stays at its open, and a fraction outside 0 to 1 is refused', () => {
        const flat: Bar = { time: 5, open: 3, high: 3, low: 3, close: 3, volume: 8 };
        expect(pathBar(flat, 0.5, out())).toEqual({ time: 5, open: 3, high: 3, low: 3, close: 3, volume: 4 });
        expect(() => pathBar(flat, 1.5, out())).toThrow("A forming bar's fraction must be from 0 to 1, got 1.5");
    });

    test('a replay without finer bars says its forming bar is illustrative, and times it by the interval', () => {
        const { input } = fixture(3, 30, false);
        const cursor = new ReplaySource(input).cursor(10.25);
        const { view } = cursor;
        expect(view.formingSource).toBe('path');
        expect(view.illustrative).toBe(true);
        expect(view.length).toBe(11);
        expect(view.cursorTime).toBe(input.bars[10]!.time + 0.25 * 5 * MINUTE);
        expect(view.bar(10)).toEqual(pathBar(input.bars[10]!, 0.25, out()));
        cursor.seek(10);
        expect(view.forming).toBeNull();
        expect(view.illustrative).toBe(false);
        expect(view.cursorTime).toBe(input.bars[9]!.time + 5 * MINUTE);
    });
});

describe('the forming bar from finer bars', () => {
    test('is the exact aggregate of the finer bars closed by the cursor', () => {
        const { input } = fixture(5, 20, true);
        const finer = input.finer!.bars;
        const cursor = new ReplaySource(input).cursor(0);
        const { view } = cursor;
        for (const [fraction, included] of [
            [0.1, 0],
            [0.2, 1],
            [0.39, 1],
            [0.4, 2],
            [0.99, 4]
        ] as const) {
            cursor.seek(7 + fraction);
            expect(view.formingSource).toBe(included === 0 ? null : 'finer');
            expect(view.illustrative).toBe(false);
            if (included === 0) {
                expect(view.forming).toBeNull();
                expect(view.length).toBe(7);
                expect(view.cursorTime).toBe(input.bars[6]!.time + 5 * MINUTE);
                continue;
            }
            const own = finer.slice(35, 35 + included);
            expect(view.forming).toEqual(aggregate(own, input.bars[7]!.time));
            expect(view.length).toBe(8);
            expect(view.cursorTime).toBe(own[own.length - 1]!.time + MINUTE);
        }
        // Closed, the bar is the host's own.
        cursor.seek(8);
        expect(view.bar(7)).toEqual(input.bars[7]!);
    });

    test('finer bars within the tolerance of their chart bar form it, and the closed bar is the chart bar itself', () => {
        const { bars, finer } = walk(9, 4);
        // Bar 1 opens and closes 0.1% away from its minutes and has a fifth more volume: official prints, as a daily bar has.
        const official = bars.map((bar, i) =>
            i === 1 ? { ...bar, open: bar.open * 1.001, close: bar.close * 0.999, volume: bar.volume * 1.2 } : bar
        );
        const fixed = official.map((bar) => ({
            ...bar,
            high: Math.max(bar.high, bar.open, bar.close),
            low: Math.min(bar.low, bar.open, bar.close)
        }));
        const source = new ReplaySource({ bars: fixed, barIntervalSeconds: 300, finer: { bars: finer, intervalSeconds: 60 } });
        const cursor = source.cursor(1.6);
        expect(cursor.view.formingSource).toBe('finer');
        // Forming, it is the minutes closed so far: their open, not the official one.
        expect(cursor.view.forming).toEqual(aggregate(finer.slice(5, 8), fixed[1]!.time));
        cursor.seek(2);
        expect(cursor.view.bar(1)).toEqual(fixed[1]!);
        const summary = source.finerSummary(0, 3);
        expect(summary.bars).toBe(4);
        expect(summary.formed).toBe(4);
        expect(summary.largestDifference).toBeCloseTo(0.001 / 0.999, 12);
    });

    test('a chart bar whose finer bars are further off than the tolerance forms along its path, and says so', () => {
        const { bars, finer } = walk(9, 4);
        const wrong = bars.map((bar, i) => (i === 2 ? { ...bar, high: bar.high * 1.01 } : bar));
        const source = new ReplaySource({ bars: wrong, barIntervalSeconds: 300, finer: { bars: finer, intervalSeconds: 60 } });
        expect(source.cursor(2.5).view.formingSource).toBe('path');
        expect(source.cursor(1.5).view.formingSource).toBe('finer');
        expect(source.finerSummary(0, 3)).toEqual({ bars: 4, formed: 3, largestDifference: 0 });
        // A tolerance of the host's own takes it.
        const loose = new ReplaySource({
            bars: wrong,
            barIntervalSeconds: 300,
            finer: { bars: finer, intervalSeconds: 60, tolerance: 0.02 }
        });
        expect(loose.cursor(2.5).view.formingSource).toBe('finer');
        expect(fitFinerBars(wrong, 300, { bars: finer, intervalSeconds: 60 }).differences[2]).toBeCloseTo(
            1 - bars[2]!.high / wrong[2]!.high,
            12
        );
        expect(
            () => new ReplaySource({ bars, barIntervalSeconds: 300, finer: { bars: finer, intervalSeconds: 60, tolerance: -1 } })
        ).toThrow('A finer bar tolerance must be 0 or more, got -1');
        const late = finer.map((bar, k) => (k === 4 ? { ...bar, time: bar.time + 30 } : bar));
        expect(() => new ReplaySource({ bars, barIntervalSeconds: 300, finer: { bars: late, intervalSeconds: 60 } })).toThrow(
            `Finer bar 4 at ${late[4]!.time} runs past the close of chart bar 0`
        );
    });

    test('a higher timeframe is built from the chart bars shown, the forming one as far as it has gone', () => {
        const { input } = fixture(11, 12, true);
        const cursor = new ReplaySource(input).cursor(4.6);
        const higher = cursor.view.higher('quarter-hour');
        // Bars 0-2 make the first quarter hour, 3 and the forming 4 the second so far.
        expect(higher.length).toBe(2);
        expect(higher.bar(0)).toEqual(aggregate(input.bars.slice(0, 3), quarterHour(input.bars[0]!.time)));
        const forming = cursor.view.forming!;
        expect(higher.bar(1)).toEqual(aggregate([input.bars[3]!, { ...forming }], quarterHour(input.bars[3]!.time)));
        expect(() => higher.bar(2)).toThrow('Bar of higher timeframe "quarter-hour" 2 is after the replay\'s cursor, which shows 2');
    });
});

describe('reads past the cursor', () => {
    test('throw, for bars, values and higher-timeframe bars alike', () => {
        const { input } = fixture(2, 20, false);
        const { view } = new ReplaySource(input).cursor(6);
        expect(view.length).toBe(6);
        expect(() => view.bar(6)).toThrow("Bar 6 is after the replay's cursor, which shows 6");
        expect(() => view.time(19)).toThrow("Bar 19 is after the replay's cursor, which shows 6");
        expect(() => view.seriesValue('average', 6)).toThrow('Value of series "average" 6 is after the replay\'s cursor, which shows 6');
        expect(() => view.seriesValue('nothing', 0)).toThrow('The replay has no series "nothing"');
        const out = { min: 0, max: 0 };
        expect(view.extent(6, 100, out)).toBe(false);
    });

    test('the view hands out nothing that reaches the source', () => {
        const { input } = fixture(2, 20, false);
        const { view } = new ReplaySource(input).cursor(6);
        // The source is held in a private field: no property of the view leads to it.
        expect(Object.keys(view)).toEqual([]);
        expect(Object.getOwnPropertyNames(view)).toEqual([]);
        expect('seek' in view).toBe(false);
    });
});

describe('what is known when', () => {
    test('an item shows from its known-from time until its superseded time', () => {
        const bars = walk(4, 10).bars;
        const items: ReplayItem<string>[] = [
            { item: 'always', knownFrom: -Infinity },
            { item: 'from bar 3', knownFrom: bars[3]!.time + 300 },
            { item: 'mid bar 5', knownFrom: bars[5]!.time + 120, supersededAt: bars[7]!.time + 60 },
            { item: 'later', knownFrom: bars[9]!.time }
        ];
        const cursor = new ReplaySource({ bars, barIntervalSeconds: 300, items }).cursor(0);
        const shown = (position: number) => {
            cursor.seek(position);
            return cursor.view.items();
        };
        expect(shown(0)).toEqual(['always']);
        expect(shown(3.99)).toEqual(['always']);
        // Bar 3 closes at its open plus five minutes: what became known then shows with it.
        expect(shown(4)).toEqual(['always', 'from bar 3']);
        expect(shown(5.39)).toEqual(['always', 'from bar 3']);
        expect(shown(5.4)).toEqual(['always', 'from bar 3', 'mid bar 5']);
        expect(shown(7.2)).toEqual(['always', 'from bar 3']);
        expect(shown(9.01)).toEqual(['always', 'from bar 3', 'later']);
        const version = cursor.view.itemsVersion;
        expect(shown(9.5)).toEqual(['always', 'from bar 3', 'later']);
        expect(cursor.view.itemsVersion).toBe(version);
    });

    test('a value shows once its bar has closed; on the forming bar only when the host gave one', () => {
        const { input } = fixture(8, 30, false);
        const cursor = new ReplaySource(input).cursor(12.5);
        const { view } = cursor;
        expect(view.seriesLength('average')).toBe(12);
        expect(view.seriesForming('average')).toBeNull();
        expect(view.seriesForming('with-forming')).toBe(input.bars[12]!.close + 0.5);
        expect(view.seriesValue('with-forming', 11)).toBe(input.bars[11]!.close + 1);
        // The snapshot is known from a minute and a half into bar 10 and replaced two and a half minutes into bar 20.
        expect(view.seriesCurrent('snapshot')).toBe(true);
        cursor.seek(10.2);
        expect(view.seriesCurrent('snapshot')).toBe(false);
        expect(view.seriesLength('snapshot')).toBe(0);
        cursor.seek(10.3);
        expect(view.seriesLength('snapshot')).toBe(10);
        cursor.seek(20.5);
        expect(view.seriesCurrent('snapshot')).toBe(false);
    });

    test('positions outside the replay are refused', () => {
        const { input } = fixture(8, 30, false);
        const cursor = new ReplaySource(input).cursor(0);
        expect(() => cursor.seek(30.5)).toThrow('A replay position must be from 0 to 30 bars, got 30.5');
        expect(() => cursor.seek(Number.NaN)).toThrow('A replay position must be from 0 to 30 bars, got NaN');
        cursor.seek(30);
        expect(cursor.view.length).toBe(30);
        expect(cursor.view.forming).toBeNull();
    });
});

describe('no look-ahead', () => {
    for (const withFiner of [false, true]) {
        test(`changing everything after the cursor changes nothing the view answers (${withFiner ? 'finer bars' : 'path'})`, () => {
            const count = 60;
            const { input } = fixture(withFiner ? 21 : 22, count, withFiner);
            const source = new ReplaySource(input);
            const random = mulberry32(withFiner ? 31 : 32);
            const positions = [0, 0.5, 1, count / 2, count - 0.25, count];
            for (let i = 0; i < 120; i++) positions.push(Math.floor(random() * count * 8) / 8 + (random() < 0.2 ? random() * 0.1 : 0));
            let compared = 0;
            for (const position of positions) {
                const { view } = source.cursor(position);
                const changed = new ReplaySource(changedAfter(input, view)).cursor(position).view;
                expect(snapshot(changed)).toEqual(snapshot(view));
                compared++;
            }
            expect(compared).toBe(126);
        });
    }

    test("changing a forming chart bar's own open, high, low, close and volume within the tolerance changes nothing drawn before it closes", () => {
        const count = 40;
        const { input } = fixture(51, count, true);
        const source = new ReplaySource(input);
        const random = mulberry32(52);
        let compared = 0;
        for (let step = 0; step < 200; step++) {
            const position = Math.floor(random() * count) + random() * 0.999;
            const { view } = source.cursor(position);
            const forming = view.closedBars;
            // Within the tolerance, wherever the change goes: the open and close either way, the high up, the low down.
            const nudge = (): number => (random() - 0.5) * 1.8 * FINER_BAR_TOLERANCE;
            const bars = input.bars.map((bar, i) => {
                if (i !== forming) return bar;
                const open = bar.open * (1 + nudge());
                const close = bar.close * (1 + nudge());
                return {
                    time: bar.time,
                    open,
                    close,
                    high: Math.max(bar.high * (1 + Math.abs(nudge()) / 2), open, close),
                    low: Math.min(bar.low * (1 - Math.abs(nudge()) / 2), open, close),
                    volume: bar.volume * (0.5 + random())
                };
            });
            const changed = new ReplaySource({ ...input, bars }).cursor(position).view;
            expect(changed.formingSource).toBe(view.formingSource);
            expect(snapshot(changed)).toEqual(snapshot(view));
            compared++;
        }
        expect(compared).toBe(200);
    });

    test('arriving backwards gives the same view as arriving forwards', () => {
        const { input } = fixture(41, 50, true);
        const source = new ReplaySource(input);
        const random = mulberry32(42);
        const wandering = source.cursor(0);
        for (let step = 0; step < 300; step++) {
            const position = Math.round(random() * 50 * 16) / 16;
            wandering.seek(position);
            const direct = source.cursor(position);
            expect(snapshot(wandering.view)).toEqual(snapshot(direct.view));
        }
    });
});

describe('moving by market time', () => {
    test('shows the bars closed by the time and the one it falls in, built from the finer bars closed by then', () => {
        const { input } = fixture(61, 20, true);
        const finer = input.finer!.bars;
        const cursor = new ReplaySource(input).cursor(0);
        const { view } = cursor;
        const open = input.bars[7]!.time;
        for (const [seconds, included] of [
            [30, 0],
            [60, 1],
            [119, 1],
            [120, 2],
            [299, 4]
        ] as const) {
            cursor.seekTime(open + seconds);
            expect(view.closedBars).toBe(7);
            expect(view.cursorTime).toBe(open + seconds);
            expect(view.formingOpen).toBe(open);
            expect(view.position).toBe(7 + seconds / 300);
            if (included === 0) {
                expect(view.forming).toBeNull();
                expect(view.length).toBe(7);
                continue;
            }
            expect(view.formingSource).toBe('finer');
            expect(view.forming).toEqual(aggregate(finer.slice(35, 35 + included), open));
        }
        // At a bar's close it is closed, and the host's own; nothing of the next has formed at its open.
        cursor.seekTime(open + 300);
        expect(view.closedBars).toBe(8);
        expect(view.forming).toBeNull();
        expect(view.formingOpen).toBeNull();
        expect(view.bar(7)).toEqual(input.bars[7]!);
        // Before the first bar nothing is shown; after the last bar's close, everything.
        cursor.seekTime(START - 1000);
        expect(view.length).toBe(0);
        expect(view.cursorTime).toBe(START - 1000);
        cursor.seekTime(START + 10 ** 7);
        expect(view.length).toBe(20);
        expect(() => cursor.seekTime(Number.NaN)).toThrow('A replay time must be a finite number of seconds, got NaN');
    });

    test('counts finer bars by their closes, not by their share of the bar: a day of session minutes', () => {
        // One daily bar from midnight, its minutes from 09:30 to 16:00 only.
        const day = START - (START % 86_400);
        const minutes: Bar[] = Array.from({ length: 390 }, (_, k) => {
            const price = 100 + Math.sin(k / 20);
            return { time: day + 34_200 + k * MINUTE, open: price, high: price + 0.2, low: price - 0.2, close: price + 0.05, volume: 10 };
        });
        const bars = [aggregate(minutes, day)];
        const source = new ReplaySource({ bars, barIntervalSeconds: 86_400, finer: { bars: minutes, intervalSeconds: MINUTE } });
        const cursor = source.cursor(0);
        // At 10:00 half an hour of minutes has closed, though the day is five twelfths through.
        cursor.seekTime(day + 36_000);
        expect(cursor.view.forming).toEqual(aggregate(minutes.slice(0, 30), day));
        // Before the session opens the day has begun, but nothing of it is shown.
        cursor.seekTime(day + 30_000);
        expect(cursor.view.forming).toBeNull();
        expect(cursor.view.formingOpen).toBe(day);
    });

    test('a source that does not form along paths shows a bar without agreeing finer bars only once it has closed', () => {
        const { input } = fixture(62, 10, false);
        const along = new ReplaySource(input).cursor(0);
        const closedOnly = new ReplaySource({ ...input, formsAlongPath: false }).cursor(0);
        const time = input.bars[4]!.time + 120;
        along.seekTime(time);
        closedOnly.seekTime(time);
        expect(along.view.formingSource).toBe('path');
        expect(along.view.forming).toEqual(pathBar(input.bars[4]!, 0.4, { time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 }));
        expect(closedOnly.view.forming).toBeNull();
        expect(closedOnly.view.formingSource).toBeNull();
        expect(closedOnly.view.length).toBe(4);
        expect(() => closedOnly.view.bar(4)).toThrow("Bar 4 is after the replay's cursor, which shows 4");
        // By position too.
        closedOnly.seek(4.4);
        expect(closedOnly.view.forming).toBeNull();
        expect(closedOnly.view.cursorTime).toBe(input.bars[3]!.time + 300);
        // Finer bars that disagree with their bar leave it unshown as well.
        const { bars, finer } = walk(9, 4);
        const wrong = bars.map((bar, i) => (i === 2 ? { ...bar, high: bar.high * 1.01 } : bar));
        const source = new ReplaySource({
            bars: wrong,
            barIntervalSeconds: 300,
            finer: { bars: finer, intervalSeconds: 60 },
            formsAlongPath: false
        });
        const cursor = source.cursor(0);
        cursor.seekTime(wrong[2]!.time + 200);
        expect(cursor.view.forming).toBeNull();
        cursor.seekTime(wrong[1]!.time + 200);
        expect(cursor.view.formingSource).toBe('finer');
    });

    for (const withFiner of [false, true]) {
        test(`changing everything after the time changes nothing the view answers (${withFiner ? 'finer bars' : 'closed bars only'})`, () => {
            const count = 40;
            const { input: base } = fixture(withFiner ? 63 : 64, count, withFiner);
            const input = { ...base, formsAlongPath: false };
            const source = new ReplaySource(input);
            const random = mulberry32(withFiner ? 65 : 66);
            let compared = 0;
            for (let i = 0; i < 150; i++) {
                const time = START - 600 + Math.floor(random() * (count * 300 + 1200));
                const cursor = source.cursor(0);
                cursor.seekTime(time);
                const changed = new ReplaySource(changedAfter(input, cursor.view)).cursor(0);
                changed.seekTime(time);
                expect(snapshot(changed.view)).toEqual(snapshot(cursor.view));
                compared++;
            }
            expect(compared).toBe(150);
        });
    }

    for (const withFiner of [false, true]) {
        test(`positionOf finds the earliest position standing at a time, and back again (${withFiner ? 'finer bars' : 'path'})`, () => {
            const count = 30;
            const { input } = fixture(withFiner ? 67 : 68, count, withFiner);
            const source = new ReplaySource(input);
            const random = mulberry32(69);
            for (let i = 0; i < 300; i++) {
                const position = random() < 0.2 ? Math.floor(random() * count) : random() * count;
                const { view } = source.cursor(position);
                const time = view.cursorTime;
                const found = source.positionOf(time);
                expect(found).toBeLessThanOrEqual(position + 1e-9);
                expect(source.cursor(found).view.cursorTime).toBe(time);
                // A moment before it, the cursor stands earlier.
                if (found > 1e-6) expect(source.cursor(found - 1e-6).view.cursorTime).toBeLessThan(time);
            }
            // A time no position reaches exactly goes to the latest one before it.
            if (withFiner) {
                const open = input.bars[5]!.time;
                expect(source.positionOf(open + 150)).toBe(5 + 2 / 5);
            } else {
                expect(source.positionOf(input.bars[5]!.time + 150)).toBe(5.5);
            }
            expect(source.positionOf(START - 50)).toBe(0);
            expect(source.positionOf(START + 10 ** 7)).toBe(count);
            expect(() => source.positionOf(Number.NaN)).toThrow('A replay time must be a number of seconds, got NaN');
        });
    }
});
