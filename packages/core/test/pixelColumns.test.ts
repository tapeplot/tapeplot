import { describe, expect, test } from 'bun:test';
import type { PriceExtent } from '../src/minMaxPyramid';
import { columnBars, lineColumnExtent, type BarSpan } from '../src/pixelColumns';
import { ValueSeries } from '../src/valueSeries';

/** Views across a few bars per pixel to hundreds, starting before, at and inside the data. */
const VIEWS = [
    { from: -0.5, spacing: 0.5 },
    { from: 3.25, spacing: 0.37 },
    { from: -40.7, spacing: 0.01 },
    { from: 120.5, spacing: 0.003 },
    { from: 0, spacing: 0.999 }
];

describe('the bars of a pixel column', () => {
    test('each bar falls in the one column that holds its center, and columns neither share nor skip bars', () => {
        const count = 5000;
        const span: BarSpan = { first: 0, last: 0 };
        for (const { from, spacing } of VIEWS) {
            const owner = new Int32Array(count).fill(-1);
            const columns = Math.ceil(((count - from) * spacing) / 1) + 2;
            for (let column = 0; column < columns; column++) {
                if (!columnBars(from, spacing, column, count, span)) continue;
                for (let bar = span.first; bar <= span.last; bar++) {
                    expect(owner[bar]).toBe(-1);
                    owner[bar] = column;
                }
            }
            for (let bar = 0; bar < count; bar++) {
                // A bar's center is at x = (bar - from) * spacing; bars left of the pane are in no column.
                const center = (bar - from) * spacing;
                const expected = center < 0 ? -1 : Math.floor(center + 1e-9);
                if (expected < columns && Math.abs(center - Math.round(center)) > 1e-6) expect(owner[bar]).toBe(expected);
            }
        }
    });

    test('columns are clipped to the bars there are, and a column with none reports false', () => {
        const span: BarSpan = { first: -1, last: -1 };
        expect(columnBars(0, 0.5, 10, 4, span)).toBe(false);
        expect(span).toEqual({ first: -1, last: -1 });
        expect(columnBars(-10, 0.5, 0, 4, span)).toBe(false);
        expect(columnBars(-1, 0.5, 0, 4, span)).toBe(true);
        expect(span).toEqual({ first: 0, last: 0 });
        expect(columnBars(0, 0.5, 1, 4, span)).toBe(true);
        expect(span).toEqual({ first: 2, last: 3 });
    });
});

describe('the extent of a line in a pixel column', () => {
    const series = new ValueSeries();
    series.setValues([1, 5, 3, Number.NaN, 8, 2, Number.NaN, Number.NaN, 4, 6]);
    const extent = (first: number, last: number): PriceExtent | null => {
        const out: PriceExtent = { min: 0, max: 0 };
        return lineColumnExtent(series, first, last, out) ? out : null;
    };

    test('reaches back to the value before the column when the line runs on from it', () => {
        // Bars 1 and 2 hold 5 and 3; bar 0 before them holds 1, and the line runs on from it.
        expect(extent(1, 2)).toEqual({ min: 1, max: 5 });
        expect(extent(5, 5)).toEqual({ min: 2, max: 8 });
        expect(extent(9, 9)).toEqual({ min: 4, max: 6 });
    });

    test('does not bridge a gap on either side of the boundary', () => {
        // A gap just before the column.
        expect(extent(4, 5)).toEqual({ min: 2, max: 8 });
        expect(extent(8, 9)).toEqual({ min: 4, max: 6 });
        // A gap at the start of the column, with a value before it.
        expect(extent(3, 4)).toEqual({ min: 8, max: 8 });
    });

    test('the first column of the data has nothing before it, and a column of gaps has no extent', () => {
        expect(extent(0, 1)).toEqual({ min: 1, max: 5 });
        expect(extent(6, 7)).toBeNull();
    });

    test('a long random line joined column by column covers every value and each step between neighbors', () => {
        let seed = 7;
        const random = (): number => {
            seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
            return seed / 4_294_967_296;
        };
        const values = Array.from({ length: 4000 }, () => (random() < 0.03 ? Number.NaN : random() * 100));
        const walk = new ValueSeries();
        walk.setValues(values);
        const span: BarSpan = { first: 0, last: 0 };
        const out: PriceExtent = { min: 0, max: 0 };
        for (let column = 0; columnBars(-0.5, 0.13, column, values.length, span); column++) {
            const found = lineColumnExtent(walk, span.first, span.last, out);
            const inColumn = values.slice(span.first, span.last + 1).filter((value) => !Number.isNaN(value));
            const before = values[span.first - 1];
            const joined = before !== undefined && !Number.isNaN(before) && !Number.isNaN(values[span.first]!);
            const expected = joined ? [...inColumn, before] : inColumn;
            expect(found).toBe(inColumn.length > 0);
            if (found) expect(out).toEqual({ min: Math.min(...expected), max: Math.max(...expected) });
        }
    });
});
