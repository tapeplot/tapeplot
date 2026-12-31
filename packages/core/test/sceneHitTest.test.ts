import { describe, expect, test } from 'bun:test';
import { BarReference, MERGED_MARKER_PAD, markerY, type SceneGeometry } from '../src/markerPlacement';
import { buildScene, type Scene, type SceneItem, type SceneLayer } from '../src/scene';
import { hitTestScene, type SceneHitOptions } from '../src/sceneHitTest';
import { SceneLabels } from '../src/sceneLabels';
import type { MeasureText } from '../src/sceneStyle';
import { isNarrowShape, shapeColumn } from '../src/shapeColumns';
import { parkMiller } from './seededRandom';

const measure: MeasureText = { advance: () => 6, width: (text) => text.length * 5.5 };

const geometry = (x0: number, slotWidth: number): SceneGeometry => ({
    x0,
    slotWidth,
    priceToY: (price) => 450 - (price - 90) * 18,
    height: 480,
    barExtent: (from, to, out) => {
        out.min = 97 + Math.sin(from * 0.21) * 3;
        out.max = out.min + 1.5 + Math.abs(Math.cos(to * 0.37));
        return true;
    }
});

const distance = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};

const BRUTE_MISS = undefined;
type BruteHit = string | null | undefined;

function bruteLabels(scene: Scene, g: SceneGeometry, x: number, y: number, options: SceneHitOptions): BruteHit {
    const labels = new SceneLabels();
    labels.layout(scene, g, options.fromIndex, options.toIndex, options.maxMarkers, measure);
    const tol = options.tolerance;
    for (let k = 0; k < labels.count; k++) {
        const left = g.x0 + labels.lefts[k]!;
        const top = labels.tops[k]!;
        if (x >= left - tol && x <= left + labels.widths[k]! + tol && y >= top - tol && y <= top + labels.heights[k]! + tol) {
            const id = SceneLabels.idOf(scene, labels.owners[k]!);
            if (id !== undefined) return id;
        }
    }
    return BRUTE_MISS;
}

function bruteMergedMarkers(
    lane: Scene['markers'],
    inView: readonly number[],
    g: SceneGeometry,
    x: number,
    y: number,
    tol: number
): BruteHit {
    const { x0, slotWidth: s } = g;
    const bars = new BarReference();
    const columns = new Map<string, { x: number; top: number; bottom: number }>();
    for (const i of inView) {
        if (lane.radii[i] === 0) continue;
        const cy = markerY(lane, i, g, bars);
        if (Number.isNaN(cy)) continue;
        const cx = Math.floor(x0 + lane.starts[i]! * s);
        const key = `${lane.fillIds[i]}|${cx}`;
        const column = columns.get(key) ?? { x: cx, top: cy, bottom: cy };
        column.top = Math.min(column.top, cy);
        column.bottom = Math.max(column.bottom, cy);
        columns.set(key, column);
    }
    for (const column of columns.values()) {
        const inside =
            x >= column.x - tol &&
            x <= column.x + 1 + tol &&
            y >= column.top - MERGED_MARKER_PAD - tol &&
            y <= column.bottom + MERGED_MARKER_PAD + tol;
        if (inside) return null;
    }
    return BRUTE_MISS;
}

function bruteMarkers(scene: Scene, g: SceneGeometry, x: number, y: number, options: SceneHitOptions): BruteHit {
    const { fromIndex: from, toIndex: to, maxMarkers, tolerance: tol } = options;
    const { x0, slotWidth: s } = g;
    const lane = scene.markers;
    const inView = lane.items.map((_, i) => i).filter((i) => lane.starts[i]! >= from && lane.starts[i]! <= to);
    if (inView.length > maxMarkers) return bruteMergedMarkers(lane, inView, g, x, y, tol);

    const bars = new BarReference();
    let best = -1;
    let bestLayer = -1;
    for (const i of inView) {
        const item = lane.items[i]!;
        const r = item.radius;
        if (item.id === undefined || r === 0) continue;
        const cy = markerY(lane, i, g, bars);
        if (Number.isNaN(cy)) continue;
        const dx = x - (x0 + lane.starts[i]! * s);
        const dy = y - cy;
        const inside = item.shape === 'circle' ? Math.hypot(dx, dy) <= r + tol : Math.abs(dx) <= r + tol && Math.abs(dy) <= r + tol;
        if (!inside) continue;
        const layer =
            inView.find((j) => lane.fillIds[j] === lane.fillIds[i])! * 2 + (item.shape === 'arrowUp' || item.shape === 'arrowDown' ? 1 : 0);
        if (layer > bestLayer || (layer === bestLayer && i > best)) {
            best = i;
            bestLayer = layer;
        }
    }
    return best >= 0 ? lane.items[best]!.id! : BRUTE_MISS;
}

function bruteMergedShapes(
    shapes: Scene['shapes'][SceneLayer],
    touching: readonly number[],
    kind: 'segment' | 'rect',
    g: SceneGeometry,
    point: { x: number; y: number; tol: number }
): BruteHit {
    const { x0, slotWidth: s, priceToY } = g;
    const { x, y, tol } = point;
    const hulls = new Map<string, { style: number; column: number; low: number; high: number }>();
    for (const i of touching) {
        if (shapes.items[i]!.kind !== kind || !isNarrowShape(shapes.starts[i]!, shapes.ends[i]!, s)) continue;
        const column = shapeColumn(shapes.starts[i]!, shapes.ends[i]!, s);
        const key = `${shapes.styleIds[i]}|${column}`;
        const hull = hulls.get(key) ?? { style: shapes.styleIds[i]!, column, low: Infinity, high: -Infinity };
        hull.low = Math.min(hull.low, shapes.lows[i]!);
        hull.high = Math.max(hull.high, shapes.highs[i]!);
        hulls.set(key, hull);
    }
    for (const hull of hulls.values()) {
        const half = kind === 'segment' ? shapes.styles[hull.style]!.width / 2 : 0;
        const left = kind === 'segment' ? x0 + hull.column + 0.5 - half : x0 + hull.column;
        const right = kind === 'segment' ? x0 + hull.column + 0.5 + half : x0 + hull.column + 1;
        const top = priceToY(hull.high) - half;
        const bottom = priceToY(hull.low) + half;
        if (x >= left - tol && x <= right + tol && y >= top - tol && y <= bottom + tol) return null;
    }
    return BRUTE_MISS;
}

function bruteShapeKind(
    shapes: Scene['shapes'][SceneLayer],
    touching: readonly number[],
    kind: 'segment' | 'rect',
    merged: boolean,
    g: SceneGeometry,
    point: { x: number; y: number; tol: number }
): BruteHit {
    const { x0, slotWidth: s, priceToY } = g;
    const { x, y, tol } = point;
    for (const i of [...touching].reverse()) {
        const item = shapes.items[i]!;
        if (item.kind !== kind || item.id === undefined || (merged && isNarrowShape(shapes.starts[i]!, shapes.ends[i]!, s))) continue;
        const xa = x0 + item.from.index * s;
        const xb = x0 + item.to.index * s;
        const ya = priceToY(item.from.price);
        const yb = priceToY(item.to.price);
        const hit =
            item.kind === 'segment'
                ? distance(x, y, xa, ya, xb, yb) <= item.width / 2 + tol
                : x >= Math.min(xa, xb) - tol && x <= Math.max(xa, xb) + tol && y >= Math.min(ya, yb) - tol && y <= Math.max(ya, yb) + tol;
        if (hit) return item.id;
    }
    return merged ? bruteMergedShapes(shapes, touching, kind, g, point) : BRUTE_MISS;
}

function brutePolygons(
    polygons: Scene['polygons'][SceneLayer],
    g: SceneGeometry,
    x: number,
    y: number,
    options: SceneHitOptions
): BruteHit {
    const { fromIndex: from, toIndex: to, tolerance: tol } = options;
    const { x0, slotWidth: s, priceToY } = g;
    for (let i = polygons.items.length - 1; i >= 0; i--) {
        const item = polygons.items[i]!;
        if (item.id === undefined || polygons.ends[i]! < from || polygons.starts[i]! > to) continue;
        const xs = item.points.map((point) => x0 + point.index * s);
        const ys = item.points.map((point) => priceToY(point.price));
        let winding = 0;
        for (let a = 0; a < xs.length; a++) {
            const b = (a + 1) % xs.length;
            const side = (xs[b]! - xs[a]!) * (y - ys[a]!) - (x - xs[a]!) * (ys[b]! - ys[a]!);
            if (ys[a]! <= y) {
                if (ys[b]! > y && side > 0) winding++;
            } else if (ys[b]! <= y && side < 0) winding--;
        }
        const half = item.stroke === undefined ? 0 : (item.width ?? 1) / 2;
        const onEdge = xs.some((_, a) => distance(x, y, xs[a]!, ys[a]!, xs[(a + 1) % xs.length]!, ys[(a + 1) % xs.length]!) <= half + tol);
        if (winding !== 0 || onEdge) return item.id;
    }
    return BRUTE_MISS;
}

function bruteLayerPolygonsAndBands(
    scene: Scene,
    layer: SceneLayer,
    g: SceneGeometry,
    x: number,
    y: number,
    options: SceneHitOptions
): BruteHit {
    const polyHit = brutePolygons(scene.polygons[layer], g, x, y, options);
    if (polyHit !== BRUTE_MISS) return polyHit;
    const { fromIndex: from, toIndex: to, tolerance: tol } = options;
    const { x0, slotWidth: s } = g;
    const bands = scene.bands[layer];
    for (let i = bands.items.length - 1; i >= 0; i--) {
        const band = bands.items[i]!;
        if (band.id === undefined || band.toIndex < from || band.fromIndex > to) continue;
        if (x >= x0 + band.fromIndex * s - tol && x <= x0 + band.toIndex * s + tol) return band.id;
    }
    return BRUTE_MISS;
}

/** The answer worked out from every item, by the documented order, without the lanes' range queries. */
function brute(scene: Scene, g: SceneGeometry, x: number, y: number, options: SceneHitOptions): string | null {
    const { fromIndex: from, toIndex: to, maxMarkers, tolerance: tol } = options;
    const maxShapes = options.maxShapes ?? maxMarkers;
    if (x < g.x0 + from * g.slotWidth || x > g.x0 + to * g.slotWidth || y < 0 || y > g.height) return null;
    const labelHit = bruteLabels(scene, g, x, y, options);
    if (labelHit !== BRUTE_MISS) return labelHit;
    const markerHit = bruteMarkers(scene, g, x, y, options);
    if (markerHit !== BRUTE_MISS) return markerHit;

    for (const layer of ['above', 'below'] as SceneLayer[]) {
        const shapes = scene.shapes[layer];
        const touching = shapes.items.map((_, i) => i).filter((i) => shapes.ends[i]! >= from && shapes.starts[i]! <= to);
        const merged = touching.length > maxShapes;
        for (const kind of ['segment', 'rect'] as const) {
            const shapeHit = bruteShapeKind(shapes, touching, kind, merged, g, { x, y, tol });
            if (shapeHit !== BRUTE_MISS) return shapeHit;
        }
        const restHit = bruteLayerPolygonsAndBands(scene, layer, g, x, y, options);
        if (restHit !== BRUTE_MISS) return restHit;
    }
    return null;
}

function randomMarkerItem(random: () => number, index: number, price: number, i: number, base: { id?: string }): SceneItem {
    const shapes = ['circle', 'square', 'triangleUp', 'triangleDown', 'arrowUp', 'arrowDown'] as const;
    const fills = ['p', 'q', 'r'];
    const anchorPick = random();
    const radius = random() < 0.1 ? 0 : 2 + Math.floor(random() * 5);
    const labeled = radius === 0 || random() < 0.4;
    return {
        ...base,
        kind: 'marker',
        at:
            anchorPick < 0.4
                ? { index, bar: (['above', 'below', 'inside'] as const)[Math.floor(random() * 3)]! }
                : anchorPick < 0.7
                  ? { index: index + Math.floor(random() * 4) / 4, price }
                  : { index, price, side: random() < 0.5 ? 'above' : 'below' },
        shape: shapes[Math.floor(random() * shapes.length)]!,
        radius,
        fill: fills[Math.floor(random() * fills.length)]!,
        ...(labeled ? { label: { text: `m${i}`, color: 'c', size: random() < 0.5 ? ('small' as const) : ('large' as const) } } : {})
    };
}

function randomScene(random: () => number, count: number, bars: number): SceneItem[] {
    const fills = ['p', 'q', 'r'];
    const items: SceneItem[] = [];
    for (let i = 0; i < count; i++) {
        const index = Math.floor(random() * bars);
        const price = 92 + random() * 14;
        const id = random() < 0.85 ? `item-${i}` : undefined;
        const layer: SceneLayer = random() < 0.5 ? 'below' : 'above';
        const pick = random();
        const base = id === undefined ? {} : { id };
        if (pick < 0.45) {
            items.push(randomMarkerItem(random, index, price, i, base));
        } else if (pick < 0.65) {
            const span = random() < 0.5 ? random() * 1.2 : random() * 40;
            items.push({
                ...base,
                kind: 'segment',
                from: { index, price },
                to: { index: index + span, price: price + (random() < 0.4 ? 0 : random() * 4 - 2) },
                stroke: fills[Math.floor(random() * fills.length)]!,
                width: random() < 0.5 ? 1 : 2,
                layer,
                ...(random() < 0.3 ? { dash: 'dashed' as const } : {})
            });
        } else if (pick < 0.8) {
            const span = random() < 0.5 ? random() * 1.2 : random() * 30;
            items.push({
                ...base,
                kind: 'rect',
                from: { index, price },
                to: { index: index + span, price: price + random() * 2 },
                fill: fills[Math.floor(random() * 3)]!,
                layer
            });
        } else if (pick < 0.88) {
            items.push({
                ...base,
                kind: 'polygon',
                points: [
                    { index, price },
                    { index: index + random() * 20, price: price + random() * 3 },
                    { index: index + random() * 20, price: price - random() * 3 }
                ],
                fill: 'p',
                ...(random() < 0.5 ? { stroke: 's', width: 2 } : {}),
                layer
            });
        } else if (pick < 0.96) {
            items.push({ ...base, kind: 'text', at: { index, price }, text: `t${i}`, color: 'c' });
        } else {
            items.push({ ...base, kind: 'band', fromIndex: index - 0.5, toIndex: index + random() * 6, fill: 'b', layer });
        }
    }
    return items;
}

describe('hitTestScene', () => {
    test('agrees with a scan of every item over random scenes, exact and merged', () => {
        const random = parkMiller(53);
        const labels = new SceneLabels();
        let hits = 0;
        let nulls = 0;
        for (const [slotWidth, maxMarkers, maxShapes, count] of [
            [6, 4000, 4000, 150],
            [14, 4000, 4000, 80],
            [0.6, 60, 40, 500],
            [0.6, 4000, 40, 400]
        ] as const) {
            for (let round = 0; round < 25; round++) {
                const scene = buildScene(randomScene(random, count, 400));
                const from = Math.floor(random() * 60) - 5;
                const to = from + 900 / slotWidth;
                const g = geometry(-from * slotWidth, slotWidth);
                const options: SceneHitOptions = {
                    fromIndex: from,
                    toIndex: to,
                    maxMarkers,
                    maxShapes,
                    tolerance: [0, 2, 4][round % 3]!,
                    measureText: measure,
                    labels
                };
                const points: [number, number][] = [];
                for (let p = 0; p < 150; p++) points.push([random() * 920 - 10, random() * 500 - 10]);
                // Points on or near items, so most of them hit something.
                const bars = new BarReference();
                for (const [i, item] of scene.markers.items.entries()) {
                    if (random() < 0.5) continue;
                    const cy = markerY(scene.markers, i, g, bars);
                    if (!Number.isNaN(cy)) points.push([g.x0 + item.at.index * slotWidth + random() * 6 - 3, cy + random() * 6 - 3]);
                }
                for (const item of scene.items) {
                    if (item.kind !== 'segment' && item.kind !== 'rect') continue;
                    const t = random();
                    points.push([
                        g.x0 + (item.from.index + t * (item.to.index - item.from.index)) * slotWidth,
                        g.priceToY(item.from.price + t * (item.to.price - item.from.price)) + random() * 4 - 2
                    ]);
                }
                for (const [x, y] of points) {
                    const expected = brute(scene, g, x, y, options);
                    expect(hitTestScene(scene, g, x, y, options), `at ${x}, ${y}`).toBe(expected);
                    if (expected === null) nulls++;
                    else hits++;
                }
            }
        }
        // The random points must exercise both answers.
        expect(hits).toBeGreaterThan(2000);
        expect(nulls).toBeGreaterThan(2000);
    });

    test('names the topmost of stacked markers and the marker under its label, and passes through items without an id', () => {
        const scene = buildScene([
            { kind: 'rect', id: 'zone', from: { index: 0, price: 90 }, to: { index: 20, price: 110 }, fill: 'z', layer: 'below' },
            { kind: 'marker', id: 'near', at: { index: 10, bar: 'above' }, shape: 'circle', radius: 4, fill: 'a' },
            {
                kind: 'marker',
                id: 'far',
                at: { index: 10, bar: 'above' },
                shape: 'square',
                radius: 4,
                fill: 'b',
                label: { text: 'Far', color: 'c', placement: 'above' }
            },
            { kind: 'segment', from: { index: 0, price: 100 }, to: { index: 20, price: 100 }, stroke: 's', width: 2 }
        ]);
        const g = geometry(0, 10);
        const options = { fromIndex: 0, toIndex: 40, maxMarkers: 4000, tolerance: 0, measureText: measure };
        const reference = new BarReference();
        const near = markerY(scene.markers, 0, g, reference);
        const far = markerY(scene.markers, 1, g, reference);
        expect(far).toBeLessThan(near - 8);
        expect(hitTestScene(scene, g, 100, near, options)).toBe('near');
        expect(hitTestScene(scene, g, 100, far, options)).toBe('far');
        expect(hitTestScene(scene, g, 100, far - 4 - 3 - 7, options)).toBe('far');
        // The segment has no id, so the zone under it answers.
        expect(hitTestScene(scene, g, 50, g.priceToY(100), options)).toBe('zone');
        expect(hitTestScene(scene, g, 300, g.priceToY(100), options)).toBeNull();
        expect(hitTestScene(scene, g, 50, -1, options)).toBeNull();
    });

    test('throws for a bad tolerance or point, and for labels with no way to measure them', () => {
        const scene = buildScene([{ kind: 'text', id: 't', at: { index: 1, price: 100 }, text: 'hello', color: 'c' }]);
        const g = geometry(0, 10);
        expect(() => hitTestScene(scene, g, 10, 10, { fromIndex: 0, toIndex: 10, maxMarkers: 10, tolerance: -1 })).toThrow('tolerance');
        expect(() => hitTestScene(scene, g, Number.NaN, 10, { fromIndex: 0, toIndex: 10, maxMarkers: 10, tolerance: 1 })).toThrow('finite');
        expect(() => hitTestScene(scene, g, 10, 10, { fromIndex: 0, toIndex: 10, maxMarkers: 10, tolerance: 1 })).toThrow(
            'no way to measure text'
        );
    });
});
