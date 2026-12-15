import { describe, expect, test } from 'bun:test';
import type { SceneGeometry } from '../src/markerPlacement';
import { buildScene, type SceneItem } from '../src/scene';
import { hitScenePass, hitTestScene, type SceneHitOptions } from '../src/sceneHitTest';
import { SceneLabels } from '../src/sceneLabels';
import type { MeasureText } from '../src/sceneStyle';
import { parkMiller } from './seededRandom';

const measure: MeasureText = { advance: () => 6, width: (text) => text.length * 5.5 };

const geometry = (x0: number, slotWidth: number): SceneGeometry => ({
    x0,
    slotWidth,
    priceToY: (price) => 450 - (price - 90) * 18,
    height: 480,
    barExtent: (from, to, out) => {
        out.min = 97 + Math.sin(from * 0.21) * 3;
        out.max = out.min + 1.5 + Math.cos(to * 0.37);
        return true;
    }
});

/** Labeled markers and texts, some with ids, crowded enough that the layout drops some labels. */
function labeled(random: () => number, count: number, bars: number): SceneItem[] {
    const items: SceneItem[] = [];
    for (let i = 0; i < count; i++) {
        const index = Math.floor(random() * bars);
        const price = 92 + random() * 14;
        const base = random() < 0.7 ? { id: `item-${i}` } : {};
        if (random() < 0.6) {
            items.push({
                ...base,
                kind: 'marker',
                at: { index, price },
                shape: 'circle',
                radius: 3,
                fill: 'a',
                label: { text: `m${i}`.repeat(1 + Math.floor(random() * 3)), color: 'c' }
            });
        } else {
            items.push({ ...base, kind: 'text', at: { index, price }, text: `t${i}`, color: 'c' });
        }
    }
    return items;
}

/** The lowest kept label within reach of a point, by looking at every one. */
function scan(labels: SceneLabels, x: number, y: number, tolerance: number, withId: boolean): number {
    const scene = labels.laidOut();
    for (let k = 0; k < labels.count; k++) {
        const left = labels.x0 + labels.lefts[k]!;
        const top = labels.tops[k]!;
        const near =
            x >= left - tolerance &&
            x <= left + labels.widths[k]! + tolerance &&
            y >= top - tolerance &&
            y <= top + labels.heights[k]! + tolerance;
        if (near && (!withId || SceneLabels.idOf(scene, labels.owners[k]!) !== undefined)) return k;
    }
    return -1;
}

describe('the items of a scene under a point', () => {
    test('a scene says whether any item has an id, so a chart can skip hit testing one without', () => {
        expect(buildScene([]).hasIds).toBe(false);
        expect(buildScene([{ kind: 'text', at: { index: 1, price: 100 }, text: 'a', color: 'c' }]).hasIds).toBe(false);
        expect(
            buildScene([
                { kind: 'text', at: { index: 1, price: 100 }, text: 'a', color: 'c' },
                { kind: 'band', id: 'b', fromIndex: 0, toIndex: 3, fill: 'f' }
            ]).hasIds
        ).toBe(true);
    });

    test('the labels’ grid finds what a scan of every label finds, with and without ids', () => {
        const random = parkMiller(71);
        const labels = new SceneLabels();
        let found = 0;
        for (let round = 0; round < 30; round++) {
            const scene = buildScene(labeled(random, 60 + Math.floor(random() * 300), 200));
            const slotWidth = [2, 5, 12][round % 3]!;
            const from = Math.floor(random() * 20);
            const to = from + 900 / slotWidth;
            const g = geometry(-from * slotWidth + random() * 40, slotWidth);
            labels.layout(scene, g, from, to, 4000, measure);
            for (let p = 0; p < 300; p++) {
                const x = random() * 940 - 20;
                const y = random() * 500 - 10;
                const tolerance = [0, 3, 9][p % 3]!;
                const any = scan(labels, x, y, tolerance, false);
                const withId = scan(labels, x, y, tolerance, true);
                expect(labels.find(x, y, tolerance), `find at ${x}, ${y}`).toBe(any);
                const expected = withId < 0 ? undefined : SceneLabels.idOf(scene, labels.owners[withId]!);
                expect(labels.idAt(x, y, tolerance), `idAt at ${x}, ${y}`).toBe(expected);
                if (any >= 0) found++;
            }
        }
        // The random points must land on labels often enough to mean something.
        expect(found).toBeGreaterThan(1000);
    });

    test('labels not yet laid out cannot be read', () => {
        const labels = new SceneLabels();
        expect(() => labels.laidOut()).toThrow('have not been laid out for any scene yet');
        expect(labels.find(10, 10, 2)).toBe(-1);
    });

    test('the two passes split the scene at the bars: labels, markers and above, then below; together they are hitTestScene', () => {
        const scene = buildScene([
            { kind: 'rect', id: 'under', from: { index: 0, price: 90 }, to: { index: 20, price: 110 }, fill: 'z', layer: 'below' },
            { kind: 'rect', id: 'over', from: { index: 5, price: 99 }, to: { index: 8, price: 101 }, fill: 'z', layer: 'above' },
            { kind: 'marker', id: 'dot', at: { index: 14, price: 100 }, shape: 'circle', radius: 4, fill: 'a' }
        ]);
        const g = geometry(0, 10);
        const options: SceneHitOptions = { fromIndex: 0, toIndex: 40, maxMarkers: 4000, tolerance: 0, measureText: measure };
        const y = g.priceToY(100);
        expect(hitScenePass(scene, g, 60, y, 'above', options)).toBe('over');
        expect(hitScenePass(scene, g, 140, y, 'above', options)).toBe('dot');
        // The rect below the bars is under both, but only the pass below reaches it.
        expect(hitScenePass(scene, g, 30, y, 'above', options)).toBeUndefined();
        expect(hitScenePass(scene, g, 30, y, 'below', options)).toBe('under');
        expect(hitScenePass(scene, g, 140, y, 'below', options)).toBe('under');
        expect(hitScenePass(scene, g, 300, y, 'below', options)).toBeUndefined();
        for (const x of [30, 60, 140, 300]) {
            const above = hitScenePass(scene, g, x, y, 'above', options);
            const whole = above === undefined ? (hitScenePass(scene, g, x, y, 'below', options) ?? null) : above;
            expect(hitTestScene(scene, g, x, y, options)).toBe(whole);
        }
    });

    test('labels laid out as drawn are read as they are, and refused for another scene or another scroll', () => {
        const items: SceneItem[] = [
            {
                kind: 'marker',
                id: 'm',
                at: { index: 10, price: 100 },
                shape: 'circle',
                radius: 4,
                fill: 'a',
                label: { text: 'Mark', color: 'c' }
            }
        ];
        const scene = buildScene(items);
        const g = geometry(0, 10);
        const drawn = new SceneLabels();
        drawn.layout(scene, g, 0, 40, 4000, measure);
        expect(drawn.count).toBe(1);
        const x = drawn.x0 + drawn.lefts[0]! + 2;
        const y = drawn.tops[0]! + 2;
        const options: SceneHitOptions = { fromIndex: 0, toIndex: 40, maxMarkers: 4000, tolerance: 0, drawnLabels: drawn };
        // No way to measure text is needed: the labels are read, not laid out again.
        expect(hitTestScene(scene, g, x, y, options)).toBe('m');
        expect(() => hitTestScene(buildScene(items), g, x, y, options)).toThrow('laid out for another scene');
        expect(() => hitTestScene(scene, geometry(5, 10), x, y, options)).toThrow('with bar 0 at x 0, not at 5');
    });
});
