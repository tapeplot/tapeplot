import { describe, expect, test } from 'bun:test';
import { MinMaxPyramid, type PriceExtent } from '../src/minMaxPyramid';
import { columnBars, joinedColumnExtent, joinedFillExtent, lineColumnExtent, type BarSpan } from '../src/pixelColumns';
import { ValueSeries, interpolate } from '../src/valueSeries';

/** A small repeatable generator, so the test data is the same on every run. */
function generator(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

/** Values with long and short gaps, including at both ends, as a balance sampled at irregular times would have. */
function sparseValues(count: number, seed: number, presence: number): number[] {
    const random = generator(seed);
    let value = 100;
    return Array.from({ length: count }, () => {
        value += random() - 0.5;
        return random() < presence ? value : Number.NaN;
    });
}

const series = (values: readonly number[]): ValueSeries => {
    const result = new ValueSeries();
    result.setValues(values);
    return result;
};

/** The joined line at slot `x`, read by walking the values: null outside the first and last value. */
function joinedAt(values: readonly number[], x: number): number | null {
    let before = -1;
    for (let i = 0; i < values.length && i <= x; i++) if (!Number.isNaN(values[i]!)) before = i;
    if (before < 0) return null;
    if (before === x) return values[before]!;
    for (let i = Math.floor(x) + 1; i < values.length; i++) {
        if (!Number.isNaN(values[i]!)) return interpolate(before, values[before]!, i, values[i]!, x);
    }
    return null;
}

/**
 * The extent of the joined line over slots `from` to `to`, by evaluating it at both ends and at every value
 * between. A line that only touches `from`, ending there, has nothing in the stretch.
 */
function bruteJoined(values: readonly number[], from: number, to: number): PriceExtent | null {
    const samples: number[] = [];
    const end = joinedAt(values, to);
    if (end !== null) samples.push(end);
    for (let i = Math.max(0, from + 1); i <= Math.min(values.length - 1, to); i++) if (!Number.isNaN(values[i]!)) samples.push(values[i]!);
    if (samples.length === 0) return null;
    const start = joinedAt(values, from);
    if (start !== null) samples.push(start);
    return { min: Math.min(...samples), max: Math.max(...samples) };
}

describe('the present values of a series', () => {
    test('lastPresent mirrors firstPresent, in O(log n), across random gaps', () => {
        const values = sparseValues(3000, 11, 0.05);
        const pyramid = new MinMaxPyramid(values, values);
        const random = generator(3);
        for (let k = 0; k < 2000; k++) {
            const a = Math.floor(random() * 3100) - 50;
            const b = a + Math.floor(random() * 400);
            let expected = -1;
            for (let i = Math.min(b, values.length - 1); i >= Math.max(0, a); i--) {
                if (!Number.isNaN(values[i]!)) {
                    expected = i;
                    break;
                }
            }
            expect(pyramid.lastPresent(a, b)).toBe(expected);
        }
    });

    test('firstIndex, lastIndex and lastValue skip gaps; an empty or all-gap series has none', () => {
        const values = series([Number.NaN, 4, Number.NaN, 6, Number.NaN]);
        expect(values.firstIndex(0, 4)).toBe(1);
        expect(values.firstIndex(2, 2)).toBe(-1);
        expect(values.lastIndex(0, 4)).toBe(3);
        expect(values.lastIndex(0, Infinity)).toBe(3);
        expect(values.lastValue()).toBe(6);
        expect(series([]).lastValue()).toBeNull();
        expect(series([Number.NaN]).lastValue()).toBeNull();
    });

    test('valueAt reads a gap as nothing, or across it on the joined line', () => {
        const values = series([Number.NaN, 10, Number.NaN, Number.NaN, 16, Number.NaN]);
        expect(values.valueAt(1, false)).toBe(10);
        expect(values.valueAt(2, false)).toBeNull();
        expect(values.valueAt(2, true)).toBe(12);
        expect(values.valueAt(3, true)).toBe(14);
        // Before the first value and after the last there is no line to read.
        expect(values.valueAt(0, true)).toBeNull();
        expect(values.valueAt(5, true)).toBeNull();
        expect(values.valueAt(99, true)).toBeNull();
    });
});

describe('a joined line in pixel columns', () => {
    const span: BarSpan = { first: 0, last: 0 };
    const out: PriceExtent = { min: 0, max: 0 };

    test('each column spans the joined line from the slot before it to its last slot, whatever the gaps', () => {
        for (const presence of [0.002, 0.05, 0.5, 1]) {
            const values = sparseValues(4000, 17, presence);
            const joined = series(values);
            for (const spacing of [0.5, 0.13, 0.004]) {
                const columns = Math.ceil(4100 * spacing);
                for (let column = 0; column < columns; column++) {
                    if (!columnBars(-20, spacing, column, values.length, span)) continue;
                    const expected = bruteJoined(values, span.first - 1, span.last);
                    const found = joinedColumnExtent(joined, span.first, span.last, out);
                    expect(found).toBe(expected !== null);
                    if (expected) {
                        expect(out.min).toBeCloseTo(expected.min, 9);
                        expect(out.max).toBeCloseTo(expected.max, 9);
                    }
                }
            }
        }
    });

    test('on values without gaps it is exactly the broken line’s extent', () => {
        const values = sparseValues(2000, 23, 1);
        const joined = series(values);
        const other: PriceExtent = { min: 0, max: 0 };
        for (let column = 0; column < 400; column++) {
            if (!columnBars(0, 0.2, column, values.length, span)) continue;
            expect(joinedColumnExtent(joined, span.first, span.last, out)).toBe(lineColumnExtent(joined, span.first, span.last, other));
            expect(out).toEqual(other);
        }
    });

    test('a fill column inside a gap takes the crossing line over its slots; beyond the ends there is none', () => {
        const values = [Number.NaN, 10, ...Array<number>(9).fill(Number.NaN), 20, Number.NaN];
        const joined = series(values);
        expect(joinedFillExtent(joined, 0, 0, out)).toBe(false);
        expect(joinedFillExtent(joined, 12, 12, out)).toBe(false);
        expect(joinedFillExtent(joined, 3, 5, out)).toBe(true);
        expect(out).toEqual({ min: 12, max: 14 });
        expect(joinedFillExtent(joined, 1, 3, out)).toBe(true);
        expect(out).toEqual({ min: 10, max: 10 });
    });
});
