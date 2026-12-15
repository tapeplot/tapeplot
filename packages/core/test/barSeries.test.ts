import { describe, expect, test } from 'bun:test';
import { BarSeries, type PriceExtent } from '../src/barSeries';
import type { Bar } from '../src/types';

/** A small repeatable generator, so the test data is the same on every run. */
function generator(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

function randomBars(count: number, seed: number): Bar[] {
    const random = generator(seed);
    const bars: Bar[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        const open = price;
        const close = open + (random() - 0.5) * 2;
        bars.push({
            time: 60 * (i + 1),
            open,
            high: Math.max(open, close) + random(),
            low: Math.min(open, close) - random(),
            close,
            volume: 1
        });
        price = close;
    }
    return bars;
}

function scan(bars: readonly Bar[], from: number, to: number): PriceExtent {
    let min = Infinity;
    let max = -Infinity;
    for (let i = from; i <= to; i++) {
        min = Math.min(min, bars[i]!.low);
        max = Math.max(max, bars[i]!.high);
    }
    return { min, max };
}

describe('BarSeries', () => {
    test('the extent of any range matches a plain scan', () => {
        for (const count of [1, 2, 3, 7, 8, 9, 64, 100, 257]) {
            const bars = randomBars(count, count);
            const series = new BarSeries();
            series.setBars(bars);
            const out: PriceExtent = { min: 0, max: 0 };
            for (let from = 0; from < count; from++) {
                for (let to = from; to < count; to++) {
                    expect(series.extent(from, to, out)).toBe(true);
                    expect(out).toEqual(scan(bars, from, to));
                }
            }
        }
    });

    test('the extent is clipped to the data and reports an empty range', () => {
        const bars = randomBars(20, 5);
        const series = new BarSeries();
        series.setBars(bars);
        const out: PriceExtent = { min: 0, max: 0 };
        expect(series.extent(-50.4, 300.2, out)).toBe(true);
        expect(out).toEqual(scan(bars, 0, 19));
        expect(series.extent(3.2, 6.9, out)).toBe(true);
        expect(out).toEqual(scan(bars, 4, 6));
        const untouched = { ...out };
        expect(series.extent(20, 40, out)).toBe(false);
        expect(series.extent(-9, -1, out)).toBe(false);
        expect(series.extent(4.2, 4.8, out)).toBe(false);
        expect(out).toEqual(untouched);
    });

    test('appending and replacing bars keeps extents right', () => {
        const bars = randomBars(300, 11);
        const series = new BarSeries();
        series.setBars(bars.slice(0, 1));
        const out: PriceExtent = { min: 0, max: 0 };
        for (let i = 1; i < bars.length; i++) {
            expect(series.update(bars[i]!)).toBe('appended');
            // A live bar is revised several times before the next one starts.
            const revised = { ...bars[i]!, high: bars[i]!.high + 5, low: bars[i]!.low - 5 };
            expect(series.update(revised)).toBe('replaced');
            expect(series.extent(0, i, out)).toBe(true);
            expect(out.max).toBe(Math.max(scan(bars, 0, i - 1).max, revised.high));
            expect(series.update(bars[i]!)).toBe('replaced');
            expect(series.extent(0, i, out)).toBe(true);
            expect(out).toEqual(scan(bars, 0, i));
        }
        expect(series.length).toBe(300);
        for (const [from, to] of [
            [0, 299],
            [17, 211],
            [128, 255],
            [255, 256],
            [299, 299]
        ] as const) {
            expect(series.extent(from, to, out)).toBe(true);
            expect(out).toEqual(scan(bars, from, to));
        }
    });

    test('replacing all bars forgets the old ones', () => {
        const series = new BarSeries();
        series.setBars(randomBars(100, 1));
        const fresh = randomBars(5, 2);
        series.setBars(fresh);
        const out: PriceExtent = { min: 0, max: 0 };
        expect(series.length).toBe(5);
        expect(series.extent(0, 99, out)).toBe(true);
        expect(out).toEqual(scan(fresh, 0, 4));
        series.setBars([]);
        expect(series.length).toBe(0);
        expect(series.extent(0, 99, out)).toBe(false);
    });

    test('bars out of order or with values that are not numbers are refused', () => {
        const series = new BarSeries();
        const [first, second] = randomBars(2, 3);
        expect(() => series.setBars([second!, first!])).toThrow('ascending time order');
        series.setBars([first!, second!]);
        expect(() => series.update(first!)).toThrow('ascending time order');
        expect(() => series.update({ ...second!, time: 500, high: Number.NaN })).toThrow('not a finite number');
        expect(() => series.update({ ...second!, close: Infinity })).toThrow('not a finite number');
    });
});
