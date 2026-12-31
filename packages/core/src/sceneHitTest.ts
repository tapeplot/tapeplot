import { MarkerColumnMerger } from './markerColumns';
import { BarReference, MERGED_MARKER_PAD, isArrow, markerSizes, markerY, type SceneGeometry } from './markerPlacement';
import {
    itemEnd,
    laneCount,
    ribbonEnd,
    ribbonsInView,
    sceneRange,
    type BandItem,
    type PolygonLane,
    type Scene,
    type SceneLane,
    type ShapeLane
} from './scene';
import { SceneLabels } from './sceneLabels';
import { lowerBound } from './search';
import { isNarrowShape, shapeColumn } from './shapeColumns';
import type { MeasureText } from './sceneStyle';

/*
 * Which scene item is under a point, from the same placement, merging and label layout the renderer draws with,
 * visiting only the items near the point. Items are tried last drawn first: labels, markers, ribbon flags, the shapes
 * over the bars, the shapes under them, then ribbon tints. An item without an id lets the point through; a merged
 * column covering the point first answers null. Among shapes the later item in the scene counts as the upper one.
 */

/** Options of `hitTestScene`. */
export interface SceneHitOptions {
    /** The visible bar range and the limits the frame was drawn with, so merging is decided as it was drawn. */
    fromIndex: number;
    toIndex: number;
    maxMarkers: number;
    /** Defaults to `maxMarkers`, as in the renderer. */
    maxShapes?: number;
    /** How far from a mark, in CSS pixels, a point still hits it. */
    tolerance: number;
    /** Needed when labels are in view and `drawnLabels` is absent: the same measure the renderer uses. */
    measureText?: MeasureText;
    /** Buffers to lay the labels out in, kept from call to call. One is made when absent. */
    labels?: SceneLabels;
    /**
     * The labels a frame drew for this scene, as `renderScene` left them in its `labels` buffer. They are read
     * as they are rather than laid out again, so a pointer moving over a still frame costs no layout and a
     * label answers exactly when it is on screen. Throws when they were laid out for another scene or view.
     */
    drawnLabels?: SceneLabels;
}

/** The passes a scene is drawn in: `above` the bars, with markers and every label, and `below` them. */
export type ScenePass = 'above' | 'below';

/** What one pass found: an id; null when a merged column is on top; undefined when nothing is there, to look under. */
export type SceneHit = string | null | undefined;

/** Nothing hit yet: keep looking under. */
const MISS = undefined;

const merger = new MarkerColumnMerger();
const bars = new BarReference();
/** The widest outline of each polygon lane, worked out on first use; a lane never changes once built. */
const polygonReach = new WeakMap<PolygonLane, number>();

/**
 * The id of the topmost item with an id within `tolerance` of the point `(x, y)`, in CSS pixels from the
 * top left of the pane; null when there is none, or when a merged column is on top.
 */
export function hitTestScene(scene: Scene, geometry: SceneGeometry, x: number, y: number, options: SceneHitOptions): string | null {
    const above = hitScenePass(scene, geometry, x, y, 'above', options);
    if (above !== MISS) return above;
    return hitScenePass(scene, geometry, x, y, 'below', options) ?? null;
}

/**
 * One pass of `hitTestScene`, for a caller that draws something of its own between the two, as a viewport
 * draws its level lines over the `below` pass and under the `above` one: it tests its own marks between them.
 */
export function hitScenePass(
    scene: Scene,
    geometry: SceneGeometry,
    x: number,
    y: number,
    pass: ScenePass,
    options: SceneHitOptions
): SceneHit {
    const { fromIndex, toIndex, maxMarkers, tolerance } = options;
    if (!(Number.isFinite(tolerance) && tolerance >= 0)) throw new Error(`Hit tolerance must be finite and not negative, got ${tolerance}`);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`The point to hit test must be finite, got ${x}, ${y}`);
    if (!(toIndex >= fromIndex)) throw new Error(`Bar range is reversed: ${fromIndex} to ${toIndex}`);
    const { x0, slotWidth, height } = geometry;
    if (x < x0 + fromIndex * slotWidth || x > x0 + toIndex * slotWidth || y < 0 || y > height) return MISS;
    const maxShapes = options.maxShapes ?? maxMarkers;

    if (pass === 'above') {
        const label = hitLabels(scene, geometry, x, y, options);
        if (label !== MISS) return label;
        const markers = hitMarkers(scene, geometry, x, y, options);
        if (markers !== MISS) return markers;
        const flag = hitRibbonFlags(scene, x, y, options);
        if (flag !== MISS) return flag;
    }
    const lane = scene.shapes[pass];
    const merged = laneCount(lane, fromIndex, toIndex) > maxShapes;
    const query: ShapeHitQuery = { geometry, x, y, fromIndex, toIndex, tolerance };
    // A null, a merged column on top, ends the search as surely as an id does.
    const segment = hitShapes(lane, 'segment', merged, query);
    if (segment !== MISS) return segment;
    const rect = hitShapes(lane, 'rect', merged, query);
    if (rect !== MISS) return rect;
    const polygon = hitPolygons(scene.polygons[pass], geometry, x, y, fromIndex, toIndex, tolerance);
    if (polygon !== MISS) return polygon;
    const band = hitBands(scene.bands[pass], geometry, x, fromIndex, toIndex, tolerance);
    if (band !== MISS || pass === 'above') return band;
    return hitRibbonSpans(scene, geometry, x, fromIndex, toIndex);
}

/**
 * The flags of the trade ribbons, from the layout the frame drew. A ribbon's flags are drawn only by a frame, so
 * without `drawnLabels` there are none to find.
 */
function hitRibbonFlags(scene: Scene, x: number, y: number, options: SceneHitOptions): SceneHit {
    const flags = options.drawnLabels?.flags;
    if (scene.ribbons.items.length === 0 || !flags || flags.laidOut() !== scene) return MISS;
    return flags.idAt(x, y, options.tolerance);
}

/** The ribbons under a point, kept between calls. */
const ribbonsAt: number[] = [];

/** The tinted span of a trade ribbon, which runs the pane's full height: the later ribbon of two that overlap. */
function hitRibbonSpans(scene: Scene, geometry: SceneGeometry, x: number, fromIndex: number, toIndex: number): SceneHit {
    const lane = scene.ribbons;
    if (lane.items.length === 0) return MISS;
    const at = (x - geometry.x0) / geometry.slotWidth;
    if (at < fromIndex - 0.5 || at > toIndex + 0.5) return MISS;
    const found = ribbonsInView(lane, at, at, ribbonsAt);
    for (let k = found.length - 1; k >= 0; k--) {
        const i = found[k]!;
        const ribbon = lane.items[i]!;
        if (ribbon.id !== undefined && lane.starts[i]! <= at && ribbonEnd(lane, i, geometry.lastIndex, toIndex) >= at) return ribbon.id;
    }
    return MISS;
}

/** The labels drawn last of all, from the layout the frame drew or one made now. */
function hitLabels(scene: Scene, geometry: SceneGeometry, x: number, y: number, options: SceneHitOptions): SceneHit {
    // The renderer lays out no labels for a scene without any, so there is nothing to read.
    if (scene.labelOwners.length === 0) return MISS;
    const { drawnLabels } = options;
    let labels: SceneLabels;
    if (drawnLabels) {
        if (drawnLabels.laidOut() !== scene) throw new Error('The drawn labels were laid out for another scene');
        if (drawnLabels.x0 !== geometry.x0) {
            throw new Error(`The drawn labels were laid out with bar 0 at x ${drawnLabels.x0}, not at ${geometry.x0}`);
        }
        labels = drawnLabels;
    } else {
        labels = options.labels ?? new SceneLabels();
        labels.layout(scene, geometry, options.fromIndex, options.toIndex, options.maxMarkers, options.measureText);
    }
    return labels.idAt(x, y, options.tolerance);
}

/** Bar indexes within `reach` CSS pixels of x, clipped to the view; null when none are. */
function nearIndexes(geometry: SceneGeometry, x: number, reach: number, fromIndex: number, toIndex: number): [number, number] | null {
    const { x0, slotWidth } = geometry;
    const low = Math.max(fromIndex, (x - reach - x0) / slotWidth);
    const high = Math.min(toIndex, (x + reach - x0) / slotWidth);
    return low <= high ? [low, high] : null;
}

function hitMarkers(scene: Scene, geometry: SceneGeometry, x: number, y: number, options: SceneHitOptions): SceneHit {
    const { fromIndex, toIndex, maxMarkers, tolerance } = options;
    const lane = scene.markers;
    const view = sceneRange(lane, fromIndex, toIndex);
    const { x0, slotWidth } = geometry;
    if (view.end - view.start > maxMarkers) {
        // Only the columns within reach of the point matter. Every marker of a column lies within one pixel of
        // it, so a range a pixel wider on each side holds them all and the merge is the one drawn.
        const near = nearIndexes(geometry, x, tolerance + 2, fromIndex, toIndex);
        if (!near) return MISS;
        let covered = false;
        merger.merge(
            lane,
            sceneRange(lane, near[0], near[1]),
            geometry,
            fromIndex,
            toIndex,
            () => undefined,
            (_fill, left, top, bottom) => {
                if (
                    x >= left - tolerance &&
                    x <= left + 1 + tolerance &&
                    y >= top - MERGED_MARKER_PAD - tolerance &&
                    y <= bottom + MERGED_MARKER_PAD + tolerance
                ) {
                    covered = true;
                }
            }
        );
        return covered ? null : MISS;
    }
    // Markers are hit at the size the frame drew them, grown with the slot width where they grow.
    const sizes = markerSizes(lane, slotWidth);
    const near = nearIndexes(geometry, x, sizes.maxRadius + tolerance, fromIndex, toIndex);
    if (!near) return MISS;
    const range = sceneRange(lane, near[0], near[1]);
    bars.reset();
    let best = -1;
    let bestLayer = -1;
    for (let i = range.start; i < range.end; i++) {
        const item = lane.items[i]!;
        const r = sizes.radii[i]!;
        if (item.id === undefined || r === 0) continue;
        const cy = markerY(lane, i, geometry, bars, sizes);
        if (Number.isNaN(cy)) continue;
        const dx = x - (x0 + lane.starts[i]! * slotWidth);
        const dy = y - cy;
        const reach = r + tolerance;
        const inside = item.shape === 'circle' ? dx * dx + dy * dy <= reach * reach : Math.abs(dx) <= reach && Math.abs(dy) <= reach;
        if (!inside) continue;
        // Each fill is painted in the order its first marker in view is met, so the later fill is on top; within
        // a fill, its arrows are filled one by one after its other shapes, so they are above those.
        const positions = lane.fillPositions[lane.fillIds[i]!]!;
        const paintLayer = positions[lowerBound(positions, view.start)]! * 2 + (isArrow(item.shape) ? 1 : 0);
        if (paintLayer > bestLayer || (paintLayer === bestLayer && i > best)) {
            best = i;
            bestLayer = paintLayer;
        }
    }
    return best >= 0 ? lane.items[best]!.id : MISS;
}

/** Distance from a point to the segment from a to b. */
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

interface ShapeHitQuery {
    geometry: SceneGeometry;
    x: number;
    y: number;
    fromIndex: number;
    toIndex: number;
    tolerance: number;
}

function hitExactShape(
    lane: ShapeLane,
    kind: 'segment' | 'rect',
    merged: boolean,
    near: readonly [number, number],
    query: ShapeHitQuery
): SceneHit {
    const { geometry, x, y, tolerance } = query;
    const { x0, slotWidth, priceToY } = geometry;
    const range = sceneRange(lane, near[0], near[1]);
    for (let i = range.end - 1; i >= range.start; i--) {
        const item = lane.items[i]!;
        if (item.kind !== kind || item.id === undefined || lane.ends[i]! < near[0]) continue;
        if (merged && isNarrowShape(lane.starts[i]!, lane.ends[i]!, slotWidth)) continue;
        const xa = x0 + item.from.index * slotWidth;
        const xb = x0 + item.to.index * slotWidth;
        const ya = priceToY(item.from.price);
        const yb = priceToY(item.to.price);
        if (item.kind === 'segment') {
            if (segmentDistance(x, y, xa, ya, xb, yb) <= item.width / 2 + tolerance) return item.id;
        } else if (
            x >= Math.min(xa, xb) - tolerance &&
            x <= Math.max(xa, xb) + tolerance &&
            y >= Math.min(ya, yb) - tolerance &&
            y <= Math.max(ya, yb) + tolerance
        ) {
            return item.id;
        }
    }
    return MISS;
}

function hitMergedShapes(lane: ShapeLane, kind: 'segment' | 'rect', reach: number, query: ShapeHitQuery): SceneHit {
    const { geometry, x, y, fromIndex, toIndex, tolerance } = query;
    const { x0, slotWidth, priceToY } = geometry;
    const columns = new Map<string, { style: number; column: number; low: number; high: number }>();
    const wide = nearIndexes(geometry, x, reach + 1, fromIndex, toIndex);
    if (!wide) return MISS;
    const all = sceneRange(lane, wide[0], wide[1]);
    for (let i = all.start; i < all.end; i++) {
        const item = lane.items[i]!;
        const start = lane.starts[i]!;
        const end = lane.ends[i]!;
        if (item.kind !== kind || end < fromIndex || start > toIndex || !isNarrowShape(start, end, slotWidth)) continue;
        const column = shapeColumn(start, end, slotWidth);
        const style = lane.styleIds[i]!;
        const key = `${style}|${column}`;
        const hull = columns.get(key);
        if (hull) {
            hull.low = Math.min(hull.low, lane.lows[i]!);
            hull.high = Math.max(hull.high, lane.highs[i]!);
        } else columns.set(key, { style, column, low: lane.lows[i]!, high: lane.highs[i]! });
    }
    for (const { style, column, low, high } of columns.values()) {
        const half = kind === 'segment' ? lane.styles[style]!.width / 2 : 0;
        const ya = priceToY(low);
        const yb = priceToY(high);
        const left = kind === 'segment' ? x0 + column + 0.5 - half : x0 + column;
        const right = kind === 'segment' ? x0 + column + 0.5 + half : x0 + column + 1;
        if (
            x >= left - tolerance &&
            x <= right + tolerance &&
            y >= Math.min(ya, yb) - half - tolerance &&
            y <= Math.max(ya, yb) + half + tolerance
        ) {
            return null;
        }
    }
    return MISS;
}

function hitShapes(lane: ShapeLane, kind: 'segment' | 'rect', merged: boolean, query: ShapeHitQuery): SceneHit {
    let widest = 0;
    for (const style of lane.styles) widest = Math.max(widest, style.width);
    const reach = query.tolerance + widest / 2 + 1;
    const near = nearIndexes(query.geometry, query.x, reach, query.fromIndex, query.toIndex);
    if (!near) return MISS;
    const exact = hitExactShape(lane, kind, merged, near, query);
    if (exact !== MISS || !merged) return exact;
    return hitMergedShapes(lane, kind, reach, query);
}

/** Whether a point is inside a polygon by the non-zero winding rule, which scene shapes are filled with. */
function insideNonZero(x: number, y: number, xs: readonly number[], ys: readonly number[]): boolean {
    let winding = 0;
    for (let a = 0; a < xs.length; a++) {
        const b = (a + 1) % xs.length;
        const ay = ys[a]!;
        const by = ys[b]!;
        const side = (xs[b]! - xs[a]!) * (y - ay) - (x - xs[a]!) * (by - ay);
        if (ay <= y) {
            if (by > y && side > 0) winding++;
        } else if (by <= y && side < 0) winding--;
    }
    return winding !== 0;
}

function hitPolygons(
    lane: PolygonLane,
    geometry: SceneGeometry,
    x: number,
    y: number,
    fromIndex: number,
    toIndex: number,
    tolerance: number
): SceneHit {
    if (lane.items.length === 0) return MISS;
    const { x0, slotWidth, priceToY } = geometry;
    let widest = polygonReach.get(lane);
    if (widest === undefined) {
        widest = 0;
        for (const item of lane.items) if (item.stroke !== undefined) widest = Math.max(widest, item.width ?? 1);
        polygonReach.set(lane, widest);
    }
    // Only polygons whose span comes within reach of the point can hold it or have an outline near it.
    const near = nearIndexes(geometry, x, tolerance + widest / 2, fromIndex, toIndex);
    if (!near) return MISS;
    const range = sceneRange(lane, near[0], near[1]);
    const left = (x - tolerance - x0) / slotWidth;
    const right = (x + tolerance - x0) / slotWidth;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = range.end - 1; i >= range.start; i--) {
        const item = lane.items[i]!;
        const half = item.stroke === undefined ? 0 : (item.width ?? 1) / 2;
        if (item.id === undefined || lane.ends[i]! < fromIndex) continue;
        if (lane.ends[i]! < left - half / slotWidth || lane.starts[i]! > right + half / slotWidth) continue;
        xs.length = 0;
        ys.length = 0;
        for (const point of item.points) {
            xs.push(x0 + point.index * slotWidth);
            ys.push(priceToY(point.price));
        }
        if (insideNonZero(x, y, xs, ys)) return item.id;
        for (let a = 0; a < xs.length; a++) {
            const b = (a + 1) % xs.length;
            if (segmentDistance(x, y, xs[a]!, ys[a]!, xs[b]!, ys[b]!) <= half + tolerance) return item.id;
        }
    }
    return MISS;
}

function hitBands(
    lane: SceneLane<BandItem>,
    geometry: SceneGeometry,
    x: number,
    fromIndex: number,
    toIndex: number,
    tolerance: number
): SceneHit {
    const near = nearIndexes(geometry, x, tolerance, fromIndex, toIndex);
    if (!near) return MISS;
    const range = sceneRange(lane, near[0], near[1]);
    for (let i = range.end - 1; i >= range.start; i--) {
        const band = lane.items[i]!;
        if (band.id !== undefined && itemEnd(band) >= near[0]) return band.id;
    }
    return MISS;
}
