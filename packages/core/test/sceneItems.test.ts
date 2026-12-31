import { describe, expect, test } from 'bun:test';
import { MarkerColumnMerger, markerColumns } from '../src/markerColumns';
import { ANCHOR_ABOVE_BAR, ANCHOR_BELOW_PRICE, ANCHOR_IN_BAR, BarReference, MARKER_GAP, markerY } from '../src/markerPlacement';
import { buildScene, labelOwnerIsText, labelOwnerPosition, sceneExtent, sceneRange, type MarkerItem, type SceneItem } from '../src/scene';
import { LABEL_GAP, labelHeight, resolveDash } from '../src/sceneStyle';

const barMarker = (index: number, bar: 'above' | 'below' | 'inside', radius = 4, extra: Partial<MarkerItem> = {}): MarkerItem => ({
    kind: 'marker',
    at: { index, bar },
    shape: 'circle',
    radius,
    fill: 'f',
    ...extra
});

/** A pane where price 100 is at y 500 and one unit of price is 10 pixels, over bars whose high is 110 and low 90. */
const geometry = {
    x0: 0,
    slotWidth: 10,
    priceToY: (price: number) => 500 - (price - 100) * 10,
    height: 1000,
    barExtent: (_from: number, _to: number, out: { min: number; max: number }) => {
        out.min = 90;
        out.max = 110;
        return true;
    }
};
const HIGH_Y = 400;
const LOW_Y = 600;

describe('buildScene validation', () => {
    const rejects = (item: SceneItem, message: string) => expect(() => buildScene([item])).toThrow(message);

    test('rejects non-finite numbers wherever they are', () => {
        rejects(
            { kind: 'marker', at: { index: 1, price: Number.NaN, side: 'above' }, shape: 'circle', radius: 3, fill: 'f' },
            'non-finite price'
        );
        rejects(barMarker(Number.POSITIVE_INFINITY, 'above'), 'non-finite bar index');
        rejects(barMarker(1, 'above', Number.NaN), 'radius of NaN');
        rejects({ ...barMarker(1, 'above'), at: { index: 1, bar: 'above', gap: Number.NaN } }, 'gap of NaN');
        rejects({ kind: 'text', at: { index: 1, price: Infinity }, text: 'x', color: 'c' }, 'non-finite price');
        rejects(
            {
                kind: 'polygon',
                points: [
                    { index: 0, price: 1 },
                    { index: 1, price: Number.NaN },
                    { index: 2, price: 1 }
                ],
                fill: 'f'
            },
            'non-finite price'
        );
        rejects(
            {
                kind: 'polygon',
                points: [
                    { index: 0, price: 1 },
                    { index: Number.NaN, price: 1 },
                    { index: 2, price: 1 }
                ],
                fill: 'f'
            },
            'non-finite bar index'
        );
        rejects({ ...barMarker(1, 'above'), priority: Number.NaN }, 'priority of NaN');
    });

    test('rejects an empty or degenerate polygon', () => {
        rejects({ kind: 'polygon', points: [], fill: 'f' }, 'has no points');
        rejects(
            {
                kind: 'polygon',
                points: [
                    { index: 0, price: 1 },
                    { index: 1, price: 2 }
                ],
                fill: 'f'
            },
            'needs at least three'
        );
        rejects(
            {
                kind: 'polygon',
                points: [
                    { index: 0, price: 1 },
                    { index: 1, price: 2 },
                    { index: 2, price: 1 }
                ],
                fill: 'f',
                stroke: 's',
                width: 0
            },
            'outline width of 0'
        );
    });

    test('rejects a dash with a negative length or nothing drawn', () => {
        const segment = (dash: readonly number[]): SceneItem => ({
            kind: 'segment',
            from: { index: 0, price: 1 },
            to: { index: 5, price: 1 },
            stroke: 's',
            width: 1,
            dash
        });
        rejects(segment([4, -1]), 'dash length of -1');
        rejects(segment([0, 0]), 'adds up to zero');
        rejects(segment([]), 'adds up to zero');
        rejects(segment([4, Number.NaN]), 'dash length of NaN');
        rejects(
            {
                kind: 'polygon',
                points: [
                    { index: 0, price: 1 },
                    { index: 1, price: 2 },
                    { index: 2, price: 1 }
                ],
                fill: 'f',
                stroke: 's',
                dash: [0]
            },
            'adds up to zero'
        );
    });

    test('rejects empty text and a marker with nothing to draw', () => {
        rejects({ kind: 'text', at: { index: 1, price: 1 }, text: '  ', color: 'c' }, 'empty text');
        rejects({ kind: 'text', at: { index: 1, price: 1 }, text: 'two\nlines', color: 'c' }, 'line break');
        rejects(barMarker(1, 'above', 4, { label: { text: '', color: 'c' } }), 'empty text');
        rejects(barMarker(1, 'above', 0), 'nothing to draw');
        rejects(barMarker(1.5, 'above'), 'not a whole bar index');
        rejects({ kind: 'text', at: { index: 1, price: 1 }, text: 'x', color: '' }, 'no text color');
    });

    test('rejects names it does not know, from callers without types', () => {
        const unknown = JSON.parse(
            '{"kind":"marker","at":{"index":1,"bar":"beside"},"shape":"circle","radius":3,"fill":"f"}'
        ) as MarkerItem;
        rejects(unknown, 'unknown bar anchor');
        rejects(
            JSON.parse('{"kind":"marker","at":{"index":1,"price":1},"shape":"star","radius":3,"fill":"f"}') as MarkerItem,
            'unknown shape'
        );
        rejects(
            JSON.parse('{"kind":"text","at":{"index":1,"price":1},"text":"x","color":"c","size":"huge"}') as SceneItem,
            'unknown text size'
        );
        rejects(
            JSON.parse(
                '{"kind":"segment","from":{"index":0,"price":1},"to":{"index":1,"price":1},"stroke":"s","width":1,"dash":"wavy"}'
            ) as SceneItem,
            'unknown dash'
        );
        rejects({ ...barMarker(1, 'above'), id: '' }, 'id that is not a non-empty string');
    });

    test('names the caller’s position of the item at fault', () => {
        expect(() => buildScene([barMarker(5, 'above'), barMarker(1, 'above'), { kind: 'polygon', points: [], fill: 'f' }])).toThrow(
            'Scene item 2 (polygon)'
        );
    });
});

describe('dashes', () => {
    test('named dashes grow with the line width; a pattern of numbers is taken as given', () => {
        expect(resolveDash('dashed', 1, 'x')).toEqual([5, 4]);
        expect(resolveDash('dotted', 2, 'x')).toEqual([2, 4]);
        expect(resolveDash('longDashed', 0.5, 'x')).toEqual([10, 5]);
        expect(resolveDash([3, 1, 1, 1], 3, 'x')).toEqual([3, 1, 1, 1]);
        expect(resolveDash('solid', 1, 'x')).toBeNull();
        expect(resolveDash(undefined, 1, 'x')).toBeNull();
    });

    test('segments share a style only when color, width and dash all match; solid keeps its old key', () => {
        const segment = (stroke: string, width: number, dash?: 'dashed' | 'dotted'): SceneItem => ({
            kind: 'segment',
            from: { index: 0, price: 1 },
            to: { index: 5, price: 1 },
            stroke,
            width,
            ...(dash ? { dash } : {})
        });
        const lane = buildScene([
            segment('a', 1),
            segment('a', 1, 'dashed'),
            segment('a', 1, 'dashed'),
            segment('a', 1, 'dotted'),
            segment('a', 2, 'dashed')
        ]).shapes.above;
        expect(lane.styles.map((style) => style.key)).toEqual(['a|1', 'a|1|5,4', 'a|1|1,2', 'a|2|10,8']);
        expect(Array.from(lane.styleIds)).toEqual([0, 1, 1, 2, 3]);
        expect(lane.styles[0]!.dash).toBeNull();
    });
});

describe('marker stacks', () => {
    const offsets = (items: MarkerItem[]) => {
        const scene = buildScene(items);
        const bars = new BarReference();
        return scene.markers.items.map((item, i) => ({ item, y: markerY(scene.markers, i, geometry, bars) }));
    };

    test('markers above a bar stack upward in the order given, nearest first, each its own gap beyond the last', () => {
        const first = barMarker(3, 'above', 4);
        const second = barMarker(3, 'above', 2, { at: { index: 3, bar: 'above', gap: 6 } });
        const third = barMarker(3, 'above', 5);
        const placed = offsets([first, second, third]);
        expect(placed.map((entry) => entry.item)).toEqual([first, second, third]);
        expect(placed.map((entry) => entry.y)).toEqual([HIGH_Y - 4 - 4, HIGH_Y - 4 - 8 - 6 - 2, HIGH_Y - 4 - 8 - 6 - 4 - MARKER_GAP - 5]);
    });

    test('below a bar they stack downward; a label above or below its shape is part of its height', () => {
        const height = labelHeight('medium');
        const labeled = barMarker(3, 'below', 4, { label: { text: 'Long', color: 'c' } });
        const plain = barMarker(3, 'below', 3);
        const [a, b] = offsets([labeled, plain]);
        // The label of a marker below a bar goes below it by default.
        expect(a!.y).toBe(LOW_Y + MARKER_GAP + 4);
        expect(b!.y).toBe(LOW_Y + MARKER_GAP + 8 + LABEL_GAP + height + MARKER_GAP + 3);
        expect(buildScene([labeled]).markers.labelTops[0]).toBe(4 + LABEL_GAP);
    });

    test('markers inside a bar are centered on its middle as a group, running downward in the order given', () => {
        const [a, b, c] = offsets([barMarker(2, 'inside', 3), barMarker(2, 'inside', 3), barMarker(2, 'inside', 3)]);
        const middle = (HIGH_Y + LOW_Y) / 2;
        const total = 3 * 6 + 2 * MARKER_GAP;
        expect([a!.y, b!.y, c!.y]).toEqual([
            middle - total / 2 + 3,
            middle - total / 2 + 6 + MARKER_GAP + 3,
            middle - total / 2 + 12 + 2 * MARKER_GAP + 3
        ]);
    });

    test('stacks are kept apart by bar, side and, for stacks on a price, the price', () => {
        const priced = (index: number, price: number, side: 'above' | 'below'): MarkerItem => ({
            kind: 'marker',
            at: { index, price, side },
            shape: 'square',
            radius: 2,
            fill: 'f'
        });
        const placed = offsets([
            priced(1, 100, 'above'),
            priced(1, 101, 'above'),
            priced(1, 100, 'above'),
            priced(1, 100, 'below'),
            barMarker(1, 'above', 2),
            barMarker(2, 'above', 2)
        ]);
        const y = (i: number) => placed[i]!.y;
        expect(y(0)).toBe(500 - MARKER_GAP - 2);
        expect(y(1)).toBe(490 - MARKER_GAP - 2);
        expect(y(2)).toBe(500 - MARKER_GAP - 4 - MARKER_GAP - 2);
        expect(y(3)).toBe(500 + MARKER_GAP + 2);
        expect(y(4)).toBe(HIGH_Y - MARKER_GAP - 2);
        expect(y(5)).toBe(HIGH_Y - MARKER_GAP - 2);
    });

    test('markers centered on a price do not stack, and keep their place exactly', () => {
        const centered: MarkerItem = { kind: 'marker', at: { index: 1, price: 103.25 }, shape: 'circle', radius: 9, fill: 'f' };
        const placed = offsets([centered, { ...centered }]);
        expect(placed.map((entry) => entry.y)).toEqual([geometry.priceToY(103.25), geometry.priceToY(103.25)]);
    });

    test('anchor codes follow the anchor', () => {
        const scene = buildScene([
            barMarker(1, 'above'),
            barMarker(1, 'inside'),
            { kind: 'marker', at: { index: 1, price: 1, side: 'below' }, shape: 'circle', radius: 1, fill: 'f' }
        ]);
        expect(Array.from(scene.markers.anchors)).toEqual([ANCHOR_ABOVE_BAR, ANCHOR_IN_BAR, ANCHOR_BELOW_PRICE]);
    });

    test('a marker on a bar takes the whole pixel column’s extent once bars are narrower than a pixel', () => {
        const asked: [number, number][] = [];
        const dense = {
            ...geometry,
            slotWidth: 0.25,
            barExtent: (from: number, to: number, out: { min: number; max: number }) => {
                asked.push([from, to]);
                out.min = 90;
                out.max = 110;
                return true;
            }
        };
        const scene = buildScene([barMarker(9, 'above'), barMarker(10, 'above'), barMarker(13, 'above')]);
        const bars = new BarReference();
        for (let i = 0; i < 3; i++) markerY(scene.markers, i, dense, bars);
        // Bars 8 to 11 share the pixel column from x 2 to 3, so bars 9 and 10 ask once; bar 13 is in the next.
        expect(asked).toEqual([
            [8, 11],
            [12, 15]
        ]);
    });

    test('a marker on a bar without data has no place, and one without any bars throws', () => {
        const scene = buildScene([barMarker(4, 'above')]);
        const none = { ...geometry, barExtent: () => false };
        expect(markerY(scene.markers, 0, none, new BarReference())).toBeNaN();
        const { barExtent: _unused, ...withoutBars } = geometry;
        expect(() => markerY(scene.markers, 0, withoutBars, new BarReference())).toThrow('no bars');
    });
});

describe('sceneExtent with the new items', () => {
    test('takes polygons, text and markers on a price, and leaves out markers placed from a bar', () => {
        const scene = buildScene([
            barMarker(5, 'above'),
            barMarker(6, 'below', 0, { label: { text: 'low', color: 'c' } }),
            { kind: 'marker', at: { index: 7, price: 80, side: 'below' }, shape: 'circle', radius: 3, fill: 'f' },
            { kind: 'text', at: { index: 20, price: 140 }, text: 'Target', color: 'c' },
            {
                kind: 'polygon',
                points: [
                    { index: 30, price: 60 },
                    { index: 40, price: 70 },
                    { index: 35, price: 65 }
                ],
                fill: 'f',
                layer: 'below'
            }
        ]);
        const out = { min: 0, max: 0 };
        expect(sceneExtent(scene, 0, 6, out)).toBe(false);
        expect(sceneExtent(scene, 0, 7, out)).toBe(true);
        expect(out).toEqual({ min: 80, max: 80 });
        expect(sceneExtent(scene, 0, 25, out)).toBe(true);
        expect(out).toEqual({ min: 80, max: 140 });
        expect(sceneExtent(scene, 38, 50, out)).toBe(true);
        expect(out).toEqual({ min: 60, max: 70 });
    });

    test('matches a plain scan over random scenes of every kind', () => {
        let seed = 29;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const makeItems = (): SceneItem[] => {
            const items: SceneItem[] = [];
            for (let i = 0; i < 300; i++) {
                const index = Math.floor(random() * 500);
                const price = 50 + random() * 100;
                const pick = random();
                if (pick < 0.3) items.push(barMarker(index, random() < 0.5 ? 'above' : 'below'));
                else if (pick < 0.5)
                    items.push({ kind: 'marker', at: { index, price, side: 'above' }, shape: 'circle', radius: 2, fill: 'f' });
                else if (pick < 0.7) items.push({ kind: 'text', at: { index, price }, text: 't', color: 'c' });
                else {
                    items.push({
                        kind: 'polygon',
                        points: [
                            { index, price },
                            { index: index + random() * 30, price: price + 5 },
                            { index: index + random() * 10, price: price - 3 }
                        ],
                        fill: 'f',
                        layer: random() < 0.5 ? 'below' : 'above'
                    });
                }
            }
            return items;
        };
        const itemPricesIn = (item: SceneItem, from: number, to: number): number[] => {
            if (item.kind === 'marker' && 'price' in item.at && item.at.index >= from && item.at.index <= to) return [item.at.price];
            if (item.kind === 'text' && item.at.index >= from && item.at.index <= to) return [item.at.price];
            if (item.kind === 'polygon') {
                const indexes = item.points.map((point) => point.index);
                if (Math.max(...indexes) >= from && Math.min(...indexes) <= to) return item.points.map((point) => point.price);
            }
            return [];
        };
        const out = { min: 0, max: 0 };
        for (let round = 0; round < 60; round++) {
            const items = makeItems();
            const scene = buildScene(items);
            const from = Math.floor(random() * 500) - 20;
            const to = from + Math.floor(random() * 200);
            let min = Infinity;
            let max = -Infinity;
            for (const item of items) {
                for (const price of itemPricesIn(item, from, to)) {
                    min = Math.min(min, price);
                    max = Math.max(max, price);
                }
            }
            expect(sceneExtent(scene, from, to, out)).toBe(min <= max);
            if (min <= max) expect(out).toEqual({ min, max });
        }
    });
});

describe('label ranks', () => {
    test('rank labels by priority, then the later bar, then the later item', () => {
        const labeled = (index: number, priority?: number, text = 'x'): MarkerItem =>
            barMarker(index, 'above', 3, { label: { text, color: 'c' }, ...(priority === undefined ? {} : { priority }) });
        const scene = buildScene([
            labeled(5, undefined, 'a'),
            labeled(9, undefined, 'b'),
            labeled(5, undefined, 'c'),
            labeled(1, 2, 'd'),
            { kind: 'text', at: { index: 9, price: 1 }, text: 'e', color: 'c' },
            barMarker(20, 'above')
        ]);
        const textOf = (owner: number) =>
            labelOwnerIsText(owner)
                ? scene.texts.items[labelOwnerPosition(owner)]!.text
                : scene.markers.items[labelOwnerPosition(owner)]!.label!.text;
        expect(Array.from(scene.labelOwners, textOf)).toEqual(['d', 'e', 'b', 'c', 'a']);
        expect(scene.markers.labelRanks[scene.markers.items.length - 1]).toBe(-1);
    });
});

describe('MarkerColumnMerger', () => {
    test('merges markers on a price exactly as markerColumns does', () => {
        let seed = 61;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const items: SceneItem[] = Array.from({ length: 2000 }, () => ({
            kind: 'marker',
            at: { index: Math.floor(random() * 4000) / 4, price: 90 + random() * 20 },
            shape: 'circle',
            radius: 3,
            fill: random() < 0.5 ? 'a' : 'b'
        }));
        const scene = buildScene(items);
        const view = { ...geometry, x0: 7, slotWidth: 0.37 };
        const range = sceneRange(scene.markers, 30, 900);
        const merged: { fill: string; x: number; top: number; bottom: number }[] = [];
        new MarkerColumnMerger().merge(
            scene.markers,
            range,
            view,
            30,
            900,
            () => undefined,
            (fill, x, top, bottom) => merged.push({ fill: scene.markers.fills[fill]!, x, top, bottom })
        );
        const reference = markerColumns(scene.markers, range, view, 30, 900).map((column) => ({
            fill: column.fill,
            x: column.x,
            top: view.priceToY(column.maxPrice),
            bottom: view.priceToY(column.minPrice)
        }));
        const order = (a: { fill: string; x: number }, b: { fill: string; x: number }) => a.fill.localeCompare(b.fill) || a.x - b.x;
        expect(merged.sort(order)).toEqual(reference.sort(order));
    });

    test('100,000 markers on bars cost one bar lookup per pixel column and give at most one column per pixel and fill', () => {
        const items: SceneItem[] = Array.from({ length: 100_000 }, (_, i) => ({
            kind: 'marker',
            at: { index: i * 2, bar: i % 2 === 0 ? 'above' : 'below' },
            shape: 'arrowDown',
            radius: 4,
            fill: i % 3 === 0 ? 'a' : 'b',
            label: { text: i % 2 === 0 ? 'Short' : 'Long', color: 'c' }
        }));
        const scene = buildScene(items);
        let lookups = 0;
        const width = 1200;
        const view = {
            ...geometry,
            slotWidth: width / 200_000,
            barExtent: (_from: number, _to: number, out: { min: number; max: number }) => {
                lookups++;
                out.min = 90;
                out.max = 110;
                return true;
            }
        };
        const merger = new MarkerColumnMerger();
        merger.merge(
            scene.markers,
            sceneRange(scene.markers, 0, 200_000),
            view,
            0,
            200_000,
            () => undefined,
            () => undefined
        );
        expect(lookups).toBeLessThanOrEqual(width + 1);
        expect(merger.columns).toBeLessThanOrEqual(2 * (width + 1));
    });
});
