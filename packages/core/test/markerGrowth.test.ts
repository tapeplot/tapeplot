import { describe, expect, test } from 'bun:test';
import { MarkerColumnMerger } from '../src/markerColumns';
import { BarReference, MARKER_GAP, MARKER_GROWTH, markerRadius, markerSizes, markerY, type SceneGeometry } from '../src/markerPlacement';
import { buildScene, sceneRange, type MarkerItem } from '../src/scene';
import { hitTestScene } from '../src/sceneHitTest';
import { SceneLabels } from '../src/sceneLabels';
import { LABEL_GAP, labelHeight, type MeasureText } from '../src/sceneStyle';

const marker = (index: number, bar: 'above' | 'below' | 'inside', radius: number, extra: Partial<MarkerItem> = {}): MarkerItem => ({
    kind: 'marker',
    at: { index, bar },
    shape: 'circle',
    radius,
    fill: 'f',
    ...extra
});

/** Bars `slotWidth` apart, bar 0 at x 0, whose high is at y 400 and low at y 600; price 100 is at y 500. */
const geometry = (slotWidth: number, x0 = 0): SceneGeometry => ({
    x0,
    slotWidth,
    priceToY: (price: number) => 500 - (price - 100) * 10,
    height: 1000,
    barExtent: (_from, _to, out) => {
        out.min = 90;
        out.max = 110;
        return true;
    }
});
const HIGH_Y = 400;
const LOW_Y = 600;

const measure: MeasureText = { advance: () => 6, width: (text) => text.length * 6 };

describe('the size a marker grows to', () => {
    test('is MARKER_GROWTH times the slot width, kept between radius and maxRadius', () => {
        const growing = marker(0, 'above', 4, { maxRadius: 12 });
        expect(markerRadius(growing, 5)).toBe(4);
        expect(markerRadius(growing, 20)).toBeCloseTo(MARKER_GROWTH * 20, 12);
        expect(markerRadius(growing, 40)).toBe(12);
        // Twice the radius, the shape's width, stays inside the bar's slot wherever it grows.
        for (const spacing of [11.5, 20, 30, 34]) expect(2 * markerRadius(growing, spacing)).toBeLessThan(spacing);
    });

    test('is the radius for a marker without maxRadius, with one equal to it, or with a radius of zero', () => {
        expect(markerRadius(marker(0, 'above', 4), 100)).toBe(4);
        expect(markerRadius(marker(0, 'above', 4, { maxRadius: 4 }), 100)).toBe(4);
        expect(markerRadius(marker(0, 'above', 0, { maxRadius: 9, label: { text: 'x', color: 'c' } }), 100)).toBe(0);
    });

    test('maxRadius must be finite and at least the radius', () => {
        const rejects = (maxRadius: number) =>
            expect(() => buildScene([marker(1, 'above', 4, { maxRadius })])).toThrow(`maxRadius of ${maxRadius}`);
        rejects(3.9);
        rejects(-1);
        rejects(Number.NaN);
        rejects(Infinity);
        expect(() => buildScene([marker(1, 'above', 4, { maxRadius: 3 })])).toThrow('it must be finite and at least its radius of 4');
        expect(() => buildScene([marker(1, 'above', 4, { maxRadius: 4 })])).not.toThrow();
    });
});

describe('a lane whose markers do not grow', () => {
    test('has no growth, and is its own sizes at every spacing', () => {
        const lane = buildScene([
            marker(1, 'above', 4),
            marker(1, 'above', 4, { maxRadius: 4 }),
            marker(2, 'below', 0, { maxRadius: 20, label: { text: 'low', color: 'c' } })
        ]).markers;
        expect(lane.growth).toBeNull();
        expect(lane.maxRadii).toBe(lane.radii);
        for (const spacing of [0.01, 10, 1000]) expect(markerSizes(lane, spacing)).toBe(lane);
    });
});

describe('a lane with growing markers', () => {
    const items = [
        marker(3, 'above', 4, { maxRadius: 12 }),
        marker(3, 'above', 2),
        marker(3, 'below', 3, { maxRadius: 6, label: { text: 'Long', color: 'c' } }),
        marker(5, 'above', 4)
    ];

    test('is its own sizes while the bars are too close together for any marker to grow', () => {
        const lane = buildScene(items).markers;
        expect(lane.growth).not.toBeNull();
        // 0.35 × 8 = 2.8 is below the smallest growing radius, 3.
        expect(markerSizes(lane, 8)).toBe(lane);
        expect(Array.from(lane.maxRadii)).toEqual([12, 2, 6, 4]);
    });

    test('stacks markers by the size they have grown to, and leaves bars without a growing marker as they were', () => {
        const scene = buildScene(items);
        const lane = scene.markers;
        const placed = (spacing: number) => {
            const g = geometry(spacing);
            const bars = new BarReference();
            return lane.items.map((_, i) => markerY(lane, i, g, bars));
        };
        // At 20 pixels a bar, the first marker grows to 7 and the labeled one to its largest, 6.
        const grown = MARKER_GROWTH * 20;
        const sizes = markerSizes(lane, 20);
        expect(Array.from(sizes.radii)).toEqual([grown, 2, 6, 4]);
        expect(sizes.maxRadius).toBe(grown);
        expect(placed(20)).toEqual([
            HIGH_Y - MARKER_GAP - grown,
            HIGH_Y - MARKER_GAP - 2 * grown - MARKER_GAP - 2,
            LOW_Y + MARKER_GAP + 6,
            HIGH_Y - MARKER_GAP - 4
        ]);
        // Its label sits its gap below the grown shape.
        expect(sizes.labelTops[2]).toBe(6 + LABEL_GAP);
        expect(lane.labelTops[2]).toBe(3 + LABEL_GAP);
        // Wider still, each stops at its maxRadius.
        expect(Array.from(markerSizes(lane, 200).radii)).toEqual([12, 2, 6, 4]);
        expect(placed(200)[1]).toBe(HIGH_Y - MARKER_GAP - 24 - MARKER_GAP - 2);
        // Back to narrow bars, the lane's own sizes hold again.
        expect(placed(4)).toEqual([
            HIGH_Y - MARKER_GAP - 4,
            HIGH_Y - MARKER_GAP - 8 - MARKER_GAP - 2,
            LOW_Y + MARKER_GAP + 3,
            HIGH_Y - MARKER_GAP - 4
        ]);
    });

    test('lays its bars out again only when the size they grow to changes, which a pan never does', () => {
        const lane = buildScene(items).markers;
        const growth = lane.growth;
        if (!growth) throw new Error('The lane should grow');
        const first = growth.at(20);
        const offsets = Float64Array.from(first?.offsets ?? []);
        // The same spacing at another x0, as after a pan, answers from what was laid out, unchanged.
        const bars = new BarReference();
        expect(markerY(lane, 1, geometry(20, 300), bars)).toBe(markerY(lane, 1, geometry(20), bars));
        expect(growth.at(20)).toBe(first);
        expect(Array.from(growth.at(20)?.offsets ?? [])).toEqual(Array.from(offsets));
        // Spacings wide enough that every marker is at its largest share one layout: a mark left in the arrays
        // survives the second call, so it laid nothing out, and a zoom to another size lays the bar out again.
        const widest = growth.at(100);
        if (!widest) throw new Error('Markers should have grown at 100 pixels a bar');
        const laidOut = widest.offsets[0]!;
        widest.offsets[0] = 12_345;
        expect(growth.at(1000)?.offsets[0]).toBe(12_345);
        expect(growth.at(20)?.offsets[0]).toBe(offsets[0]!);
        expect(growth.at(1000)?.offsets[0]).toBe(laidOut);
    });

    test('places labels beside the grown shape', () => {
        const scene = buildScene([
            marker(3, 'below', 3, { maxRadius: 10, label: { text: 'Long', color: 'c' } }),
            marker(6, 'above', 3, { maxRadius: 10, label: { text: 'Side', color: 'c', placement: 'right' } })
        ]);
        const labels = new SceneLabels();
        const g = geometry(40);
        labels.layout(scene, g, 0, 10, 4000, measure);
        expect(labels.count).toBe(2);
        const bars = new BarReference();
        const below = markerY(scene.markers, 0, g, bars);
        const side = markerY(scene.markers, 1, g, bars);
        const boxOf = (owner: number) => {
            const k = Array.from(labels.owners.subarray(0, labels.count)).indexOf(owner);
            return { left: labels.lefts[k]!, top: labels.tops[k]! };
        };
        // Marker 0's label is below its shape of radius 10; marker 1's is to the right of its own.
        expect(boxOf(0).top).toBe(below + 10 + LABEL_GAP);
        expect(boxOf(2).left).toBe(6 * 40 + 10 + LABEL_GAP);
        expect(boxOf(2).top).toBe(side - labelHeight('medium') / 2);
    });

    test('is hit at the size it was drawn', () => {
        const scene = buildScene([
            marker(3, 'above', 4, { id: 'near', maxRadius: 12 }),
            marker(3, 'above', 4, { id: 'far', maxRadius: 12 }),
            marker(8, 'above', 4, { id: 'fixed', shape: 'square' })
        ]);
        const hit = (spacing: number, x: number, y: number) =>
            hitTestScene(scene, geometry(spacing), x, y, { fromIndex: 0, toIndex: 20, maxMarkers: 4000, tolerance: 0 });
        // At 40 pixels a bar both grow to 12, and stack by that size.
        const nearY = HIGH_Y - MARKER_GAP - 12;
        const farY = nearY - 12 - MARKER_GAP - 12;
        expect(hit(40, 3 * 40 + 11, nearY)).toBe('near');
        expect(hit(40, 3 * 40, farY - 11)).toBe('far');
        expect(hit(40, 3 * 40 + 13, nearY)).toBeNull();
        // At 10 pixels a bar they keep their radius of 4, so the same reach from the center misses.
        const smallY = HIGH_Y - MARKER_GAP - 4;
        expect(hit(10, 3 * 10 + 4, smallY)).toBe('near');
        expect(hit(10, 3 * 10 + 5, smallY)).toBeNull();
        // A marker that does not grow is hit at its radius at any spacing.
        expect(hit(40, 8 * 40 + 4, HIGH_Y - MARKER_GAP - 4)).toBe('fixed');
        expect(hit(40, 8 * 40 + 5, HIGH_Y - MARKER_GAP - 4)).toBeNull();
    });

    test('is merged into columns at the places its markers would be drawn', () => {
        const scene = buildScene(items);
        const lane = scene.markers;
        // Merging is decided by how many markers are in view, so it can meet grown markers too.
        const g = geometry(30);
        const tops: number[] = [];
        new MarkerColumnMerger().merge(
            lane,
            sceneRange(lane, 0, 10),
            g,
            0,
            10,
            () => undefined,
            (_fill, _x, top) => tops.push(top)
        );
        const bars = new BarReference();
        expect(tops).toEqual([markerY(lane, 1, g, bars), markerY(lane, 3, g, bars)]);
        expect(tops[0]).toBe(HIGH_Y - MARKER_GAP - 2 * MARKER_GROWTH * 30 - MARKER_GAP - 2);
    });
});
