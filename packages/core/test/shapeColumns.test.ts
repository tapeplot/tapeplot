import { describe, expect, test } from 'bun:test';
import { buildScene, itemEnd, type SceneItem, type ShapeItem, type ShapeLane } from '../src/scene';
import { ShapeColumns, isNarrowShape, shapeColumn } from '../src/shapeColumns';
import { parkMiller } from './seededRandom';

const rect = (from: number, to: number, low = 1, high = 2, fill = 'r'): SceneItem => ({
    kind: 'rect',
    from: { index: from, price: low },
    to: { index: to, price: high },
    fill
});
const segment = (from: number, to: number, price = 1, stroke = 's', width = 1): SceneItem => ({
    kind: 'segment',
    from: { index: from, price },
    to: { index: to, price: price + 1 },
    stroke,
    width
});

interface Column {
    style: string;
    column: number;
    low: number;
    high: number;
    count: number;
}

/** Runs a split and records what each sink received, with columns sorted for comparison. */
function run(lane: ShapeLane, from: number, to: number, slotWidth: number, maxShapes: number, columns = new ShapeColumns()) {
    const exact: ShapeItem[] = [];
    const merged: Column[] = [];
    columns.split(
        lane,
        from,
        to,
        slotWidth,
        maxShapes,
        (item) => exact.push(item),
        (style, column, low, high, count) => merged.push({ style: lane.styles[style]!.key, column, low, high, count })
    );
    merged.sort((a, b) => a.column - b.column || a.style.localeCompare(b.style));
    return { exact, merged, columns };
}

/** The reference answer: group the narrow shapes in view by style and center column, by checking them all. */
function reference(lane: ShapeLane, from: number, to: number, slotWidth: number) {
    const groups = new Map<string, Column>();
    const exact: ShapeItem[] = [];
    lane.items.forEach((item, i) => {
        const start = Math.min(item.from.index, item.to.index);
        const end = itemEnd(item);
        if (end < from || start > to) return;
        if ((end - start) * slotWidth >= 1) {
            exact.push(item);
            return;
        }
        const style = lane.styles[lane.styleIds[i]!]!.key;
        const column = Math.floor(((start + end) / 2) * slotWidth);
        const low = Math.min(item.from.price, item.to.price);
        const high = Math.max(item.from.price, item.to.price);
        const key = `${style}@${column}`;
        const group = groups.get(key);
        if (group) {
            group.low = Math.min(group.low, low);
            group.high = Math.max(group.high, high);
            group.count++;
        } else groups.set(key, { style, column, low, high, count: 1 });
    });
    const merged = [...groups.values()].sort((a, b) => a.column - b.column || a.style.localeCompare(b.style));
    return { exact, merged };
}

describe('shape geometry', () => {
    test('a shape is narrow when it spans less than one CSS pixel', () => {
        expect(isNarrowShape(10, 10.9, 1)).toBe(true);
        expect(isNarrowShape(10, 11, 1)).toBe(false);
        expect(isNarrowShape(0, 99, 0.01)).toBe(true);
        expect(isNarrowShape(0, 100, 0.01)).toBe(false);
    });

    test('a shape that straddles two columns belongs to the one holding its center', () => {
        expect(shapeColumn(2.7, 3.5, 1)).toBe(3);
        expect(shapeColumn(2.2, 2.9, 1)).toBe(2);
        expect(shapeColumn(2.4, 3.2, 1)).toBe(2);
        expect(shapeColumn(150, 230, 0.01)).toBe(1);
    });
});

describe('ShapeColumns', () => {
    test('merges straddling shapes into the column of their center, with the hull of their prices', () => {
        const scene = buildScene([rect(2.7, 3.5, 10, 11), rect(2.2, 2.9, 20, 21), rect(3.0, 3.9, 12, 14), rect(2.4, 3.2, 5, 6)]);
        const { exact, merged, columns } = run(scene.shapes.above, 0, 10, 1, 0);
        expect(exact).toEqual([]);
        expect(merged).toEqual([
            { style: 'r', column: 2, low: 5, high: 21, count: 2 },
            { style: 'r', column: 3, low: 10, high: 14, count: 2 }
        ]);
        expect(columns.merged).toBe(4);
        expect(columns.columns).toBe(2);
    });

    test('draws everything exactly, in scene order, up to the limit, and merges one past it', () => {
        const items = [rect(1, 1.5), segment(2, 2.2), rect(3, 3.1), segment(4, 4.4), rect(40, 41)];
        const lane = buildScene(items).shapes.above;
        // Four shapes touch [0, 10]; the one at bar 40 is out of view.
        const atLimit = run(lane, 0, 10, 1, 4);
        expect(atLimit.exact).toEqual(items.slice(0, 4));
        expect(atLimit.merged).toEqual([]);
        expect(atLimit.columns.inView).toBe(4);
        expect(atLimit.columns.exact).toBe(4);
        expect(atLimit.columns.merged).toBe(0);

        const pastLimit = run(lane, 0, 10, 1, 3);
        expect(pastLimit.exact).toEqual([]);
        expect(pastLimit.columns.merged).toBe(4);
        expect(pastLimit.merged.map((column) => column.column)).toEqual([1, 2, 3, 4]);

        expect(run(lane, 0, 10, 1, Infinity).columns.merged).toBe(0);
    });

    test('keeps fills, strokes and line widths apart, and draws wide shapes exactly while merging', () => {
        const wide = rect(0, 5, 1, 9, 'a');
        const scene = buildScene([
            rect(1, 1.2, 1, 2, 'a'),
            rect(1.1, 1.3, 3, 4, 'b'),
            segment(1.2, 1.4, 5, 'a', 1),
            segment(1.3, 1.5, 7, 'a', 2),
            wide,
            rect(1.4, 1.6, 0, 1, 'a')
        ]);
        const { exact, merged } = run(scene.shapes.above, 0, 10, 1, 0);
        expect(exact).toEqual([wide]);
        expect(merged).toEqual([
            { style: 'a', column: 1, low: 0, high: 2, count: 2 },
            { style: 'a|1', column: 1, low: 5, high: 6, count: 1 },
            { style: 'a|2', column: 1, low: 7, high: 8, count: 1 },
            { style: 'b', column: 1, low: 3, high: 4, count: 1 }
        ]);
    });

    test('matches the reference grouping over random scenes, spacings and ranges', () => {
        const random = parkMiller(23);
        const columns = new ShapeColumns();
        const fills = ['p', 'l', 'm'];
        for (let round = 0; round < 150; round++) {
            const items: SceneItem[] = [];
            for (let i = 0; i < 400; i++) {
                const start = Math.floor(random() * 8000) / 8;
                const span = Math.floor(random() * 120) / 8;
                const price = 100 + random() * 20;
                const fill = fills[Math.floor(random() * fills.length)]!;
                items.push(
                    random() < 0.6
                        ? rect(start + span, start, price, price + random() * 3, fill)
                        : segment(start, start + span, price, fill, random() < 0.5 ? 1 : 1.5)
                );
            }
            const lane = buildScene(items).shapes.above;
            const slotWidth = [0.01, 0.07, 0.3, 1.7][round % 4]!;
            const from = Math.floor(random() * 900);
            const to = from + 20 + Math.floor(random() * 400);
            const result = run(lane, from, to, slotWidth, 0, columns);
            const expected = reference(lane, from, to, slotWidth);
            expect(result.merged).toEqual(expected.merged);
            expect(new Set(result.exact)).toEqual(new Set(expected.exact));
            expect(result.columns.merged + result.columns.exact).toBe(result.columns.inView);
            expect(result.merged.reduce((total, column) => total + column.count, 0)).toBe(result.columns.merged);
        }
    });

    test('panning by a fraction of a pixel moves no shape from one column to another', () => {
        const random = parkMiller(31);
        const items: SceneItem[] = [];
        for (let i = 0; i < 3000; i++) {
            const start = Math.floor(random() * 40000) / 4;
            items.push(rect(start, start + 5 + Math.floor(random() * 110), 100 + random(), 102 + random(), random() < 0.5 ? 'p' : 'l'));
        }
        const lane = buildScene(items).shapes.above;
        const slotWidth = 0.0075;
        const from = 1000;
        const to = 9000;
        const before = run(lane, from, to, slotWidth, 0).merged;
        // Columns near either edge may gain or lose shapes that enter or leave the view; every other must be unchanged.
        const inner = (column: { column: number }, shift: number) =>
            column.column > Math.floor((from + shift) * slotWidth) + 1 && column.column < Math.floor(to * slotWidth) - 1;
        for (const pixels of [0.1, 0.37, 0.5, 0.93]) {
            const shift = pixels / slotWidth;
            const after = run(lane, from + shift, to + shift, slotWidth, 0).merged;
            expect(after.filter((column) => inner(column, shift))).toEqual(before.filter((column) => inner(column, shift)));
        }
    });

    test('reusing one instance across splits gives the same answer, even after a sink threw', () => {
        const scene = buildScene([rect(1, 1.5), rect(1.2, 1.4, 3, 4), segment(2, 2.5), rect(9, 9.5)]);
        const columns = new ShapeColumns();
        const first = run(scene.shapes.above, 0, 10, 1, 0, columns).merged;
        expect(() =>
            columns.split(
                scene.shapes.above,
                0,
                10,
                1,
                0,
                () => undefined,
                () => {
                    throw new Error('sink failed');
                }
            )
        ).toThrow('sink failed');
        expect(run(scene.shapes.above, 0, 10, 1, 0, columns).merged).toEqual(first);
    });

    test('rejects a bad limit, spacing or range', () => {
        const lane = buildScene([rect(0, 1)]).shapes.above;
        const columns = new ShapeColumns();
        const none = () => undefined;
        expect(() => columns.split(lane, 0, 1, 1, Number.NaN, none, none)).toThrow('maxShapes');
        expect(() => columns.split(lane, 0, 1, 1, -1, none, none)).toThrow('maxShapes');
        expect(() => columns.split(lane, 0, 1, 0, 10, none, none)).toThrow('Slot width');
        expect(() => columns.split(lane, 2, 1, 1, 10, none, none)).toThrow('reversed');
    });
});
