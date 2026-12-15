import { describe, expect, test } from 'bun:test';
import { markerColumns } from '../src/markerColumns';
import {
    EXTENT_BLOCK,
    buildScene,
    itemEnd,
    laneCount,
    ribbonEnd,
    ribbonsInView,
    sceneExtent,
    sceneRange,
    type SceneItem,
    type SceneLayer
} from '../src/scene';
import { TimeIndex } from '../src/timeIndex';
import { tradeProfitPerUnit, tradeRibbonItems, type TradeSpan } from '../src/tradeRibbons';
import { parkMiller } from './seededRandom';

const marker = (index: number, price = 100, fill = 'a'): SceneItem => ({
    kind: 'marker',
    at: { index, price },
    shape: 'circle',
    radius: 3,
    fill
});
const rect = (from: number, to: number): SceneItem => ({
    kind: 'rect',
    from: { index: from, price: 1 },
    to: { index: to, price: 2 },
    fill: 'r'
});

const band = (from: number, to: number, fill = 'b', layer?: SceneLayer): SceneItem =>
    layer ? { kind: 'band', fromIndex: from, toIndex: to, fill, layer } : { kind: 'band', fromIndex: from, toIndex: to, fill };

/** The lowest bar index an item touches, worked out independently of the code under test. */
const startOf = (item: SceneItem): number => {
    if (item.kind === 'marker') return item.at.index;
    if (item.kind === 'band') return item.fromIndex;
    return Math.min(item.from.index, item.to.index);
};

/** The reference answer: every item that touches the range, found by checking them all. */
const touching = (items: readonly SceneItem[], from: number, to: number) =>
    items.filter((item) => itemEnd(item) >= from && startOf(item) <= to);

describe('sceneRange', () => {
    test('returns exactly the markers inside the range, ends included', () => {
        const scene = buildScene([marker(5), marker(1), marker(3), marker(3), marker(9)]);
        const range = sceneRange(scene, 3, 5);
        expect(scene.items.slice(range.start, range.end).map((item) => itemEnd(item))).toEqual([3, 3, 5]);
    });

    test('includes a wide item that starts left of the range and reaches into it', () => {
        const scene = buildScene([rect(0, 50), marker(10), marker(40), marker(60)]);
        const range = sceneRange(scene, 30, 45);
        const candidates = scene.items.slice(range.start, range.end);
        expect(candidates).toContainEqual(rect(0, 50));
        expect(candidates).toContainEqual(marker(40));
        expect(candidates).not.toContainEqual(marker(60));
    });

    test('never misses an item, across many random scenes and ranges', () => {
        const random = parkMiller(7);
        for (let round = 0; round < 200; round++) {
            const items: SceneItem[] = [];
            for (let i = 0; i < 60; i++) {
                const start = Math.floor(random() * 1000) / 4;
                items.push(random() < 0.5 ? marker(start) : rect(start, start + Math.floor(random() * 80) / 4));
            }
            const scene = buildScene(items);
            const from = Math.floor(random() * 250);
            const to = from + Math.floor(random() * 60);
            const range = sceneRange(scene, from, to);
            const candidates = new Set(scene.items.slice(range.start, range.end));
            for (const item of touching(scene.items, from, to)) expect(candidates.has(item)).toBe(true);
        }
    });

    test('rejects a reversed range and non-finite positions', () => {
        expect(() => sceneRange(buildScene([marker(1)]), 5, 4)).toThrow('reversed');
        expect(() => buildScene([marker(Number.NaN)])).toThrow('non-finite');
    });
});

describe('markerColumns', () => {
    test('merges markers that share a pixel column and keeps colors apart', () => {
        // Half a pixel per bar: bars 0 and 1 share column 10, bars 2 and 3 share column 11.
        const scene = buildScene([marker(0, 100, 'a'), marker(1, 104, 'a'), marker(1, 98, 'b'), marker(2, 101, 'a'), marker(3, 99, 'a')]);
        const columns = markerColumns(scene.markers, sceneRange(scene.markers, 0, 3), { x0: 10, slotWidth: 0.5 }, 0, 3);
        const byKey = new Map(columns.map((column) => [`${column.fill}@${column.x}`, column]));
        expect(byKey.get('a@10')).toEqual({ x: 10, minPrice: 100, maxPrice: 104, count: 2, fill: 'a' });
        expect(byKey.get('b@10')).toEqual({ x: 10, minPrice: 98, maxPrice: 98, count: 1, fill: 'b' });
        expect(byKey.get('a@11')).toEqual({ x: 11, minPrice: 99, maxPrice: 101, count: 2, fill: 'a' });
        expect(columns.reduce((total, column) => total + column.count, 0)).toBe(5);
    });

    test('ignores markers outside the visible range', () => {
        const scene = buildScene([rect(0, 20), marker(2), marker(12)]);
        const columns = markerColumns(scene.markers, sceneRange(scene.markers, 10, 15), { x0: 0, slotWidth: 1 }, 10, 15);
        expect(columns).toEqual([{ x: 12, minPrice: 100, maxPrice: 100, count: 1, fill: 'a' }]);
    });
});

describe('tradeRibbonItems', () => {
    const timeIndex = new TimeIndex([0, 60, 120, 180, 240], 60);
    const style = {
        fill: 'tint',
        line: 'line',
        entryFlag: { fill: 'entry', ink: 'entryInk' },
        profit: { fill: 'profit', ink: 'profitInk' },
        loss: { fill: 'loss', ink: 'lossInk' }
    };
    const long: TradeSpan = { side: 'long', entryTime: 60, entryPrice: 327.5, exitTime: 200, exitPrice: 331.15 };

    test('a trade becomes a ribbon between the right bars, with a flag at each end that has text', () => {
        expect(tradeRibbonItems([{ ...long, entryText: 'L 327.50', exitText: '+1.1%', id: 't1' }], timeIndex, style)).toEqual([
            {
                kind: 'ribbon',
                id: 't1',
                entry: { index: 1, price: 327.5 },
                exit: { index: 3, price: 331.15 },
                side: 'long',
                fill: 'tint',
                line: 'line',
                entryFlag: { text: 'L 327.50', fill: 'entry', ink: 'entryInk' },
                exitFlag: { text: '+1.1%', fill: 'profit', ink: 'profitInk' }
            }
        ]);
        expect(tradeRibbonItems([long], timeIndex, style)[0]).not.toHaveProperty('entryFlag');
    });

    test('profit follows the side of the trade, and colors the exit flag unless the host says otherwise', () => {
        expect(tradeProfitPerUnit(long)).toBeCloseTo(3.65);
        const short: TradeSpan = { ...long, side: 'short', exitText: '-1.1%' };
        expect(tradeProfitPerUnit(short)).toBeCloseTo(-3.65);
        expect(tradeRibbonItems([short], timeIndex, style)[0]?.exitFlag).toEqual({ text: '-1.1%', fill: 'loss', ink: 'lossInk' });
        expect(tradeRibbonItems([{ ...short, outcome: 'profit' }], timeIndex, style)[0]?.exitFlag?.fill).toBe('profit');
        expect(() => tradeRibbonItems([{ ...short, outcome: 'win' as never }], timeIndex, style)).toThrow('outcome must be profit or loss');
    });

    test('an exit beyond the last bar is placed to the right of the data', () => {
        const open: TradeSpan = { ...long, exitTime: 240 + 180 };
        expect(tradeRibbonItems([open], timeIndex, style)[0]).toMatchObject({ exit: { index: 7 } });
    });

    test('a ribbon spans its slots, counts its prices towards a fit, and is checked when the scene is built', () => {
        const scene = buildScene(tradeRibbonItems([long], timeIndex, style));
        expect(scene.ribbons.starts[0]).toBe(0.5);
        expect(scene.ribbons.ends[0]).toBe(3.5);
        const extent = { min: 0, max: 0 };
        expect(sceneExtent(scene, 0, 4, extent)).toBe(true);
        expect(extent).toEqual({ min: 327.5, max: 331.15 });
        const ribbon = tradeRibbonItems([long], timeIndex, style)[0]!;
        expect(() => buildScene([{ ...ribbon, entry: { index: 1.5, price: 1 } }])).toThrow('which is not a whole bar index');
        expect(() => buildScene([{ ...ribbon, entryFlag: { text: ' ', fill: 'a', ink: 'b' } }])).toThrow('entry flag has empty text');
    });

    test('rejects a trade that exits before it enters', () => {
        expect(() => tradeRibbonItems([{ ...long, exitTime: 0 }], timeIndex, style)).toThrow('exits before it enters');
    });

    const { exitTime: _exitTime, exitPrice: _exitPrice, ...entered } = long;
    const open: TradeSpan = { ...entered, entryText: 'L 327.50', id: 'open' };

    test('an open trade, with no exit, becomes a ribbon with its entry alone', () => {
        expect(tradeRibbonItems([open], timeIndex, style)).toEqual([
            {
                kind: 'ribbon',
                id: 'open',
                entry: { index: 1, price: 327.5 },
                side: 'long',
                fill: 'tint',
                line: 'line',
                entryFlag: { text: 'L 327.50', fill: 'entry', ink: 'entryInk' }
            }
        ]);
        expect(() => tradeProfitPerUnit(open)).toThrow('An open trade has no profit yet');
    });

    test('rejects an exit time without its price, or the other way round, and an open trade with exit text or an outcome', () => {
        expect(() => tradeRibbonItems([{ ...entered, exitTime: 200 }], timeIndex, style)).toThrow('has an exit time alone');
        expect(() => tradeRibbonItems([{ ...entered, exitPrice: 330 }], timeIndex, style)).toThrow('has an exit price alone');
        expect(() => tradeRibbonItems([{ ...open, exitText: '+1%' }], timeIndex, style)).toThrow('is open, so it can have no exit text');
        expect(() => tradeRibbonItems([{ ...open, outcome: 'profit' }], timeIndex, style)).toThrow('or outcome');
        const ribbon = tradeRibbonItems([open], timeIndex, style)[0]!;
        expect(() => buildScene([{ ...ribbon, exitFlag: { text: '+1%', fill: 'a', ink: 'b' } }])).toThrow(
            'is open, so it cannot have an exit flag'
        );
    });

    test('an open ribbon runs on through the last bar, counts only its entry price, and is found from wherever it starts', () => {
        const template = tradeRibbonItems([long], timeIndex, style)[0]!;
        const closed = Array.from({ length: 50 }, (_, i) => ({
            ...template,
            entry: { index: 10 + i * 4, price: 300 },
            exit: { index: 11 + i * 4, price: 301 }
        }));
        const openRibbon = tradeRibbonItems([open], timeIndex, style)[0]!;
        const scene = buildScene([...closed, openRibbon]);
        const lane = scene.ribbons;
        expect(itemEnd(openRibbon)).toBe(Infinity);
        expect(Array.from(lane.open)).toEqual([0]);
        expect(lane.ends[0]).toBe(Infinity);
        // The open ribbon does not widen the span the range query reaches back by.
        expect(lane.maxSpan).toBe(2);
        expect(scene.maxSpan).toBe(2);
        // Far right of its entry, the open ribbon is still in view, before the closed ones that are.
        expect(ribbonsInView(lane, 150, 160, [])).toEqual([0, 36, 37, 38]);
        expect(laneCount(lane, 150, 160)).toBe(4);
        expect(ribbonEnd(lane, 0, 199, 160)).toBe(199.5);
        expect(ribbonEnd(lane, 0, undefined, 160)).toBe(160.5);
        expect(ribbonEnd(lane, 36, 199, 160)).toBe(lane.ends[36]);
        const extent = { min: 0, max: 0 };
        expect(sceneExtent(buildScene([openRibbon]), 0, 4, extent)).toBe(true);
        expect(extent).toEqual({ min: 327.5, max: 327.5 });
    });
});

describe('bands', () => {
    test('are ordered by their left edge among the other items and end at their right edge', () => {
        const session = band(1.5, 4.5);
        const scene = buildScene([marker(3), rect(2, 6), session, marker(0)]);
        expect(scene.items.map(startOf)).toEqual([0, 1.5, 2, 3]);
        expect(scene.items[1]).toBe(session);
        expect(itemEnd(session)).toBe(4.5);
    });

    test('go to the layer they name, below by default, and nowhere else', () => {
        const under = band(0, 1);
        const over = band(1, 2, 'b', 'above');
        const scene = buildScene([under, over, rect(0, 1), marker(1)]);
        expect(scene.bands.below.items).toEqual([under]);
        expect(scene.bands.above.items).toEqual([over]);
        expect(scene.shapes.above.items).toHaveLength(1);
        expect(scene.markers.items).toHaveLength(1);
    });

    test('a band that starts left of the range and reaches into it is found; one that ends before it is not', () => {
        const scene = buildScene([band(-0.5, 389.5, 'day'), band(389.5, 779.5, 'day'), band(779.5, 1169.5, 'day')]);
        const lane = scene.bands.below;
        const range = sceneRange(lane, 400, 500);
        const inView = lane.items.slice(range.start, range.end).filter((_, i) => lane.ends[range.start + i]! >= 400);
        expect(inView).toEqual([band(389.5, 779.5, 'day')]);
        expect(laneCount(lane, 400, 500)).toBe(1);
        expect(laneCount(lane, 389.5, 389.5)).toBe(2);
    });

    test('culling never misses a band, across many random sessions and ranges', () => {
        const random = parkMiller(11);
        for (let round = 0; round < 200; round++) {
            const items: SceneItem[] = [];
            let edge = -0.5;
            for (let i = 0; i < 40; i++) {
                const width = 1 + Math.floor(random() * 30);
                items.push(band(edge, edge + width, random() < 0.5 ? 'a' : 'b'));
                edge += width + (random() < 0.3 ? Math.floor(random() * 10) : 0);
            }
            const scene = buildScene(items);
            const from = Math.floor(random() * edge);
            const to = from + Math.floor(random() * 80);
            const lane = scene.bands.below;
            const range = sceneRange(lane, from, to);
            const candidates = new Set(lane.items.slice(range.start, range.end));
            const expected = touching(items, from, to);
            for (const item of expected) expect(candidates.has(item)).toBe(true);
            expect(laneCount(lane, from, to)).toBe(expected.length);
        }
    });

    test('rejects a reversed or non-finite band', () => {
        expect(() => buildScene([band(5, 4)])).toThrow('reversed');
        expect(() => buildScene([band(0, Number.POSITIVE_INFINITY)])).toThrow('non-finite');
    });
});

describe('laneCount', () => {
    test('counts exactly the items that touch the range, across random scenes', () => {
        const random = parkMiller(3);
        for (let round = 0; round < 300; round++) {
            const items: SceneItem[] = [];
            for (let i = 0; i < 50; i++) {
                const start = Math.floor(random() * 400) / 4;
                items.push(random() < 0.3 ? marker(start) : rect(start, start + Math.floor(random() * 120) / 4));
            }
            const scene = buildScene(items);
            const from = Math.floor(random() * 100);
            const to = from + Math.floor(random() * 30);
            const shapes = items.filter((item) => item.kind !== 'marker');
            expect(laneCount(scene.shapes.above, from, to)).toBe(touching(shapes, from, to).length);
            expect(laneCount(scene.markers, from, to)).toBe(touching(scene.markers.items, from, to).length);
        }
    });
});

describe('sceneExtent', () => {
    /** The reference answer: a plain scan over every priced item. */
    const scan = (items: readonly SceneItem[], from: number, to: number) => {
        let min = Infinity;
        let max = -Infinity;
        for (const item of touching(items, from, to)) {
            if (item.kind === 'band') continue;
            const prices = item.kind === 'marker' ? [item.at.price] : [item.from.price, item.to.price];
            for (const price of prices) {
                min = Math.min(min, price);
                max = Math.max(max, price);
            }
        }
        return min > max ? null : { min, max };
    };

    const randomScene = (random: () => number, count: number, length: number): SceneItem[] => {
        const items: SceneItem[] = [];
        for (let i = 0; i < count; i++) {
            const start = Math.floor(random() * length * 4) / 4;
            const price = 50 + Math.floor(random() * 1000) / 10;
            const pick = random();
            const layer: SceneLayer = random() < 0.5 ? 'below' : 'above';
            // A few very long items make the range query reach far to the left.
            const span = random() < 0.02 ? Math.floor(random() * length) : Math.floor(random() * 40) / 4;
            if (pick < 0.35) items.push(marker(start, price));
            else if (pick < 0.65) {
                items.push({
                    kind: 'rect',
                    from: { index: start + span, price },
                    to: { index: start, price: price + random() * 5 },
                    fill: 'r',
                    layer
                });
            } else if (pick < 0.9) {
                items.push({
                    kind: 'segment',
                    from: { index: start, price },
                    to: { index: start + span, price: price - random() * 5 },
                    stroke: 's',
                    width: 1,
                    layer
                });
            } else items.push(band(start, start + span));
        }
        return items;
    };

    test('matches a plain scan over random scenes and ranges, small and large', () => {
        const random = parkMiller(19);
        const out = { min: 0, max: 0 };
        for (const [count, length] of [
            [20, 50],
            [300, 400],
            [5000, 20000]
        ] as const) {
            for (let round = 0; round < 60; round++) {
                const items = randomScene(random, count, length);
                const scene = buildScene(items);
                for (let query = 0; query < 10; query++) {
                    const from = Math.floor(random() * length * 4) / 4 - 5;
                    const to = from + Math.floor(random() * length) / (random() < 0.5 ? 1 : 20);
                    const expected = scan(items, from, to);
                    const answered = sceneExtent(scene, from, to, out);
                    expect(answered).toBe(expected !== null);
                    if (expected) expect(out).toEqual(expected);
                }
            }
        }
    });

    test('the large scenes above build a summary several levels deep, ending in one entry', () => {
        const scene = buildScene(randomScene(parkMiller(5), 5000, 20000));
        const levels = scene.shapes.below.extentLevels;
        expect(levels[0]!.low.length).toBe(Math.ceil(scene.shapes.below.items.length / EXTENT_BLOCK));
        expect(levels.length).toBeGreaterThan(3);
        expect(levels[levels.length - 1]!.low.length).toBe(1);
    });

    test('a stop drawn as a wide rectangle keeps its price whatever part of it is in view', () => {
        const stop: SceneItem = { kind: 'rect', from: { index: 10, price: 95 }, to: { index: 500, price: 96 }, fill: 'r', layer: 'below' };
        const scene = buildScene([stop, marker(300, 101), marker(301, 103)]);
        const out = { min: 0, max: 0 };
        expect(sceneExtent(scene, 290, 310, out)).toBe(true);
        expect(out).toEqual({ min: 95, max: 103 });
        expect(sceneExtent(scene, 302, 499, out)).toBe(true);
        expect(out).toEqual({ min: 95, max: 96 });
    });

    test('ignores bands, and leaves out untouched when nothing priced is in range', () => {
        const scene = buildScene([band(0, 100), marker(200, 7)]);
        const out = { min: -1, max: -2 };
        expect(sceneExtent(scene, 10, 20, out)).toBe(false);
        expect(out).toEqual({ min: -1, max: -2 });
        expect(sceneExtent(buildScene([]), 0, 1, out)).toBe(false);
        expect(sceneExtent(scene, 200, 200, out)).toBe(true);
        expect(out).toEqual({ min: 7, max: 7 });
    });

    test('rejects a reversed range and a scene with a non-finite price', () => {
        expect(() => sceneExtent(buildScene([marker(1)]), 2, 1, { min: 0, max: 0 })).toThrow('reversed');
        expect(() => buildScene([marker(1, Number.NaN)])).toThrow('non-finite price');
        expect(() => buildScene([{ kind: 'rect', from: { index: 0, price: 1 }, to: { index: 1, price: Infinity }, fill: 'r' }])).toThrow(
            'non-finite price'
        );
    });
});
