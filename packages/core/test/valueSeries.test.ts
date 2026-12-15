import { describe, expect, test } from 'bun:test';
import { MinMaxPyramid, type PriceExtent } from '../src/minMaxPyramid';
import { alignToBars, ValueSeries } from '../src/valueSeries';

/** A small repeatable generator, so the test data is the same on every run. */
function generator(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

/** A random walk with a warm-up of gaps at the start and scattered gaps and runs of gaps after it. */
function randomValues(count: number, seed: number): number[] {
    const random = generator(seed);
    const warmUp = Math.floor(random() * Math.min(count, 20));
    const values: number[] = [];
    let value = 50;
    let gapRun = 0;
    for (let i = 0; i < count; i++) {
        value += (random() - 0.5) * 4;
        if (gapRun === 0 && random() < 0.05) gapRun = 1 + Math.floor(random() * 12);
        const gap = i < warmUp || gapRun > 0;
        if (gapRun > 0) gapRun--;
        values.push(gap ? Number.NaN : value);
    }
    return values;
}

function scan(values: readonly number[], from: number, to: number): PriceExtent | null {
    let min = Infinity;
    let max = -Infinity;
    for (let i = Math.max(0, Math.ceil(from)); i <= Math.min(values.length - 1, Math.floor(to)); i++) {
        const value = values[i]!;
        if (Number.isNaN(value)) continue;
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    return max === -Infinity ? null : { min, max };
}

function firstByScan(values: readonly number[], from: number, to: number): number | null {
    for (let i = Math.max(0, Math.ceil(from)); i <= Math.min(values.length - 1, Math.floor(to)); i++) {
        if (!Number.isNaN(values[i]!)) return values[i]!;
    }
    return null;
}

/** Checks every range of a short series, or a few thousand random ranges of a long one. */
function expectMatchesScan(series: ValueSeries, values: readonly number[], seed: number): void {
    const random = generator(seed);
    const count = values.length;
    const ranges: [number, number][] = [];
    if (count <= 70) {
        for (let from = -2; from < count + 2; from++) for (let to = from - 1; to < count + 2; to++) ranges.push([from, to]);
    } else {
        for (let n = 0; n < 3000; n++) {
            const from = Math.floor(random() * (count + 20)) - 10;
            const length = random() < 0.5 ? Math.floor(random() * 40) : Math.floor(random() * count);
            ranges.push([from, from + length]);
        }
    }
    const sentinel = { min: -12345, max: 12345 };
    for (const [from, to] of ranges) {
        const out: PriceExtent = { ...sentinel };
        const expected = scan(values, from, to);
        expect(series.extent(from, to, out)).toBe(expected !== null);
        expect(out).toEqual(expected ?? sentinel);
        expect(series.firstValue(from, to)).toBe(firstByScan(values, from, to));
    }
}

describe('ValueSeries', () => {
    test('extents and first values with gaps match a plain scan for many sizes and ranges', () => {
        for (const count of [0, 1, 2, 3, 7, 8, 9, 31, 64, 65, 1000, 4097, 100_000]) {
            const values = randomValues(count, count + 1);
            const series = new ValueSeries();
            series.setValues(values);
            expect(series.length).toBe(count);
            expectMatchesScan(series, values, count);
        }
    });

    test('fractional ranges round inwards, as for bars', () => {
        const series = new ValueSeries();
        series.setValues([5, 1, 9, 3]);
        const out: PriceExtent = { min: 0, max: 0 };
        expect(series.extent(0.2, 2.9, out)).toBe(true);
        expect(out).toEqual({ min: 1, max: 9 });
        expect(series.extent(1.2, 1.8, out)).toBe(false);
        expect(series.firstValue(0.5, 3)).toBe(1);
    });

    test('a range holding only gaps reports nothing and leaves the output alone', () => {
        const series = new ValueSeries();
        const values = [Number.NaN, Number.NaN, Number.NaN, 4, Number.NaN, Number.NaN, Number.NaN, Number.NaN, 2];
        series.setValues(values);
        const out: PriceExtent = { min: -1, max: -1 };
        expect(series.extent(0, 2, out)).toBe(false);
        expect(series.extent(4, 7, out)).toBe(false);
        expect(out).toEqual({ min: -1, max: -1 });
        expect(series.firstValue(4, 7)).toBeNull();
        expect(series.firstValue(0, 100)).toBe(4);
        expect(series.firstValue(4, 100)).toBe(2);
        expect(series.extent(0, 100, out)).toBe(true);
        expect(out).toEqual({ min: 2, max: 4 });
    });

    test('set grows the series with gaps and keeps extents right as values change anywhere', () => {
        const random = generator(77);
        const series = new ValueSeries();
        const values: number[] = [];
        series.set(10, 3);
        values.push(...Array.from({ length: 10 }, () => Number.NaN), 3);
        expect(series.length).toBe(11);
        expect(series.values.slice(0, 10).every(Number.isNaN)).toBe(true);
        expectMatchesScan(series, values, 1);
        for (let step = 0; step < 600; step++) {
            const roll = random();
            // Mostly live updates at the end, some edits in the middle, some jumps ahead.
            const index =
                roll < 0.5
                    ? values.length - 1
                    : roll < 0.7
                      ? values.length
                      : roll < 0.9
                        ? Math.floor(random() * values.length)
                        : values.length + Math.floor(random() * 300);
            const value = random() < 0.15 ? Number.NaN : (random() - 0.5) * 1000;
            series.set(index, value);
            while (values.length < index) values.push(Number.NaN);
            values[index] = value;
            expect(series.length).toBe(values.length);
            if (step % 50 === 0) expectMatchesScan(series, values, step);
        }
        expect(series.values).toEqual(values);
        expectMatchesScan(series, values, 999);
    });

    test('replacing every value forgets the old ones, including when given its own array', () => {
        const series = new ValueSeries();
        series.setValues(randomValues(500, 3));
        series.setValues([7, Number.NaN, 2]);
        const out: PriceExtent = { min: 0, max: 0 };
        expect(series.length).toBe(3);
        expect(series.extent(0, 499, out)).toBe(true);
        expect(out).toEqual({ min: 2, max: 7 });
        series.setValues(series.values);
        expect(series.values).toEqual([7, Number.NaN, 2]);
        series.setValues(new Float64Array([1, 2]));
        expect(series.values).toEqual([1, 2]);
        series.setValues([]);
        expect(series.extent(0, 10, out)).toBe(false);
        expect(series.firstValue(0, 10)).toBeNull();
    });

    test('infinite values and bad indexes are refused without changing anything', () => {
        const series = new ValueSeries();
        series.setValues([1, 2, 3]);
        expect(() => series.setValues([1, Infinity])).toThrow('infinite values are refused');
        expect(() => series.setValues([-Infinity])).toThrow('infinite values are refused');
        expect(series.values).toEqual([1, 2, 3]);
        expect(() => series.set(1, Infinity)).toThrow('infinite values are refused');
        expect(() => series.set(-1, 5)).toThrow('whole number of at least 0');
        expect(() => series.set(1.5, 5)).toThrow('whole number of at least 0');
        expect(() => series.set(Number.NaN, 5)).toThrow('whole number of at least 0');
        expect(series.values).toEqual([1, 2, 3]);
    });
});

describe('MinMaxPyramid', () => {
    test('separate maxima and minima are summarized in step', () => {
        const random = generator(5);
        const highs: number[] = [];
        const lows: number[] = [];
        const pyramid = new MinMaxPyramid(highs, lows);
        const out: PriceExtent = { min: 0, max: 0 };
        for (let i = 0; i < 300; i++) {
            const low = random() * 100;
            highs.push(low + random() * 10);
            lows.push(low);
            pyramid.update(i);
            const from = Math.floor(random() * (i + 1));
            expect(pyramid.extent(from, i, out)).toBe(true);
            expect(out).toEqual({ min: Math.min(...lows.slice(from)), max: Math.max(...highs.slice(from)) });
        }
    });

    test('misuse is reported rather than summarized wrongly', () => {
        const highs = [3, 4];
        const lows = [1];
        expect(() => new MinMaxPyramid(highs, lows)).toThrow('the minima hold 1');
        lows.push(Number.NaN);
        const pyramid = new MinMaxPyramid(highs, lows);
        expect(() => pyramid.extent(1, 1, { min: 0, max: 0 })).toThrow('disagree about which elements');
        expect(() => pyramid.update(2)).toThrow('Cannot update index 2');
        expect(() => pyramid.update(-1)).toThrow('Cannot update index -1');
    });
});

describe('alignToBars', () => {
    const bars = [100, 160, 220, 280];

    test('a point lands on the latest bar at or before it, and the last point on a bar wins', () => {
        const aligned = alignToBars(
            [
                { time: 40, value: 1 },
                { time: 100, value: 2 },
                { time: 130, value: 3 },
                { time: 230, value: 4 },
                { time: 230, value: 5 },
                { time: 9999, value: 6 }
            ],
            bars
        );
        expect(aligned).toEqual([3, Number.NaN, 5, 6]);
    });

    test('empty inputs, gaps in the points and points only before the bars', () => {
        expect(alignToBars([], bars)).toEqual([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
        expect(alignToBars([{ time: 5, value: 1 }], [])).toEqual([]);
        expect(alignToBars([{ time: 5, value: 1 }], bars)).toEqual([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
        expect(alignToBars([{ time: 160, value: Number.NaN }], bars)).toEqual([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
    });

    test('a large input lines up the same as a binary search per point', () => {
        const random = generator(21);
        const barTimes: number[] = [];
        for (let time = 1000; barTimes.length < 50_000; time += 60 + Math.floor(random() * 3) * 3600) barTimes.push(time);
        const points: { time: number; value: number }[] = [];
        for (let time = 0; time < barTimes.at(-1)! + 5000; time += 1 + Math.floor(random() * 900)) points.push({ time, value: time / 7 });
        const expected = barTimes.map(() => Number.NaN);
        for (const point of points) {
            let low = -1;
            let high = barTimes.length - 1;
            while (low < high) {
                const middle = (low + high + 1) >> 1;
                if (barTimes[middle]! <= point.time) low = middle;
                else high = middle - 1;
            }
            if (low >= 0) expected[low] = point.value;
        }
        expect(alignToBars(points, barTimes)).toEqual(expected);
    });

    test('points out of order and bad times or values are refused', () => {
        expect(() =>
            alignToBars(
                [
                    { time: 200, value: 1 },
                    { time: 150, value: 2 }
                ],
                bars
            )
        ).toThrow('ascending time order');
        expect(() => alignToBars([{ time: Number.NaN, value: 1 }], bars)).toThrow('not a finite number');
        expect(() => alignToBars([{ time: 120, value: Infinity }], bars)).toThrow('infinite values are refused');
        expect(() => alignToBars([], [100, 100])).toThrow('strictly ascending');
        expect(() => alignToBars([], [100, Infinity])).toThrow('not a finite number');
    });
});
