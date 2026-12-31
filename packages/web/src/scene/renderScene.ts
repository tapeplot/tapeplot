import {
    SceneLabels,
    type MeasureText,
    type PolygonLane,
    type Scene,
    type SceneGeometry,
    type SceneLayer,
    type ShapeItem,
    type ShapeStyle
} from '@tapeplot/core';
import { sceneRange, ShapeColumns } from '@tapeplot/core/internal';
import { drawLabels } from './drawLabels';
import { drawMarkers } from './drawMarkers';
import { crispCenter, deviceWidth, fillAll, pathFor, snapToDevice } from './paths';
import { drawRibbonMarks, drawRibbonTints } from './drawRibbons';
import { sceneTextMeasure } from './textMeasure';

/** The 2D context of an on-screen canvas or of an off-screen one, so drawing can also run in a worker. */
export type DrawContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * How data space maps to CSS pixels for one frame. `barExtent` gives markers anchored to a bar the bars'
 * highs and lows; drawing such a marker without it throws.
 */
export type SceneProjection = SceneGeometry;

/** What `renderScene` draws of a scene: the bar range in view, the layer, and when markers and shapes are merged. */
export interface RenderSceneOptions {
    /** The visible bar range. Only items that touch it are drawn. */
    fromIndex: number;
    toIndex: number;
    /**
     * When more markers than this are in view they are merged into one mark per pixel column, and carry no
     * labels. Text items are not drawn while more than this many are in view. Pass `Infinity` to always draw
     * every marker.
     */
    maxMarkers: number;
    /**
     * When more rectangles and segments of the layer being drawn than this are in view, those narrower
     * than one CSS pixel are merged into one mark per pixel column and style, and wider ones are still
     * drawn exactly. Defaults to `maxMarkers`. Pass `Infinity` to always draw every shape.
     */
    maxShapes?: number;
    /**
     * Which layer to draw. A renderer calls this once before it draws the bars (`below`) and once
     * after (`above`). Markers and all text belong to the `above` pass.
     */
    layer: SceneLayer;
    /** The chart's font family, which every label is set in. Needed when labels are in view. */
    fontFamily?: string;
    /**
     * Where the `above` pass lays out its labels. Keep one per pane and hand it to `hitTestScene` to answer
     * from the labels this frame drew. A shared one is used when absent.
     */
    labels?: SceneLabels;
    /** Called once the layer's bands are drawn, before anything else of it: what is drawn then lies over the bands. */
    afterBands?: () => void;
}

/**
 * What `renderScene` drew of a scene in one frame, as `CanvasViewportHandle.sceneStats` reports it, for a host's tests and tuning.
 */
export interface RenderSceneStats {
    /** Items the range query returned. */
    candidates: number;
    /** Markers in view. */
    markers: number;
    /** Whether the markers were merged into columns. */
    merged: boolean;
    /** Bands of this pass's layer drawn. */
    bands: number;
    /** Rectangles and segments of this pass's layer in view. */
    shapes: number;
    /** Of those, the ones drawn one by one. */
    exactShapes: number;
    /** Of those, the ones merged into pixel columns. Zero unless more than `maxShapes` were in view. */
    mergedShapes: number;
    /** Columns drawn in place of the merged shapes. */
    shapeColumns: number;
    /** Polygons of this pass's layer drawn. */
    polygons: number;
    /** Trade ribbons in view, counted in the `below` pass, which draws their tints. */
    ribbons: number;
    /** Flags of trade ribbons drawn; zero in the `below` pass. */
    flags: number;
    /** Labels that took part in the collision pass. Zero in the `below` pass. */
    labelCandidates: number;
    /** Of those, the ones drawn. */
    labels: number;
    /** Of those, the ones whose width was asked for; repeated strings are answered from a cache. */
    labelsMeasured: number;
}

interface SegmentPath {
    path: Path2D;
    stroke: string;
    width: number;
    dash: readonly number[] | null;
}

/** Reused from frame to frame; drawing is single-threaded within one realm, so one is enough. */
const shapeColumns = new ShapeColumns();
const sharedLabels = new SceneLabels();

function segmentPathFor(segments: Map<string, SegmentPath>, style: ShapeStyle): Path2D {
    let entry = segments.get(style.key);
    if (!entry) {
        entry = { path: new Path2D(), stroke: style.color, width: style.width, dash: style.dash };
        segments.set(style.key, entry);
    }
    return entry.path;
}

/** Strokes a line path, dashed when it has a dash, which is drawn whole device pixels wide so it stays sharp. */
function strokeLine(
    ctx: DrawContext,
    path: Path2D,
    stroke: string,
    width: number,
    dash: readonly number[] | null,
    ratio: () => number
): void {
    if (dash === null) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke(path);
        return;
    }
    ctx.save();
    ctx.setLineDash(dash);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = deviceWidth(width, ratio());
    ctx.stroke(path);
    ctx.restore();
}

/** Each polygon on its own, in scene order, so a later one is on top: filled, then outlined. */
function drawPolygons(
    ctx: DrawContext,
    lane: PolygonLane,
    projection: SceneProjection,
    fromIndex: number,
    toIndex: number,
    ratio: () => number
): number {
    if (lane.items.length === 0) return 0;
    const { x0, slotWidth, priceToY } = projection;
    const range = sceneRange(lane, fromIndex, toIndex);
    let drawn = 0;
    for (let i = range.start; i < range.end; i++) {
        if (lane.ends[i]! < fromIndex) continue;
        const polygon = lane.items[i]!;
        const path = new Path2D();
        for (const [n, point] of polygon.points.entries()) {
            const x = x0 + point.index * slotWidth;
            const y = priceToY(point.price);
            if (n === 0) path.moveTo(x, y);
            else path.lineTo(x, y);
        }
        path.closePath();
        ctx.fillStyle = polygon.fill;
        ctx.fill(path);
        if (polygon.stroke !== undefined) strokeLine(ctx, path, polygon.stroke, polygon.width ?? 1, lane.dashes[i] ?? null, ratio);
        drawn++;
    }
    return drawn;
}

/**
 * Draws a scene into a 2D context whose units are CSS pixels.
 *
 * This is the one place Tapeplot draws its own marks.
 * Work per frame is proportional to what is in view, not to the size of the scene:
 * each pass visits only the lanes of its own layer, found by binary search, shapes of one
 * color share one path, and once more markers or shapes are in view than their limits,
 * markers and sub-pixel shapes are merged into pixel columns.
 *
 * Within a layer, bands are drawn first, then (under the bars) the tints of trade ribbons, then polygons, then
 * rectangles, then segments (solid and dashed, one path per color, width and dash); the `above` pass then draws the
 * hairlines and flags of trade ribbons, markers and, last of all, the labels of markers and the text items that the
 * label layout keeps.
 */
function drawBandLane(
    ctx: DrawContext,
    scene: Scene,
    projection: SceneProjection,
    layer: SceneLayer,
    fromIndex: number,
    toIndex: number
): number {
    const bandLane = scene.bands[layer];
    if (bandLane.items.length === 0) return 0;
    const { x0, slotWidth, height } = projection;
    const bands = new Map<string, Path2D>();
    const bandRange = sceneRange(bandLane, fromIndex, toIndex);
    let bandCount = 0;
    for (let i = bandRange.start; i < bandRange.end; i++) {
        if (bandLane.ends[i]! < fromIndex) continue;
        const band = bandLane.items[i]!;
        pathFor(bands, band.fill).rect(x0 + band.fromIndex * slotWidth, 0, (band.toIndex - band.fromIndex) * slotWidth, height);
        bandCount++;
    }
    fillAll(ctx, bands);
    return bandCount;
}

function drawShapeLane(
    ctx: DrawContext,
    scene: Scene,
    projection: SceneProjection,
    options: { layer: SceneLayer; fromIndex: number; toIndex: number; maxShapes: number; ratio: () => number }
): void {
    const { x0, slotWidth, priceToY } = projection;
    const { layer, fromIndex, toIndex, maxShapes, ratio } = options;
    const shapeLane = scene.shapes[layer];
    const styles = shapeLane.styles;
    const rects = new Map<string, Path2D>();
    const segments = new Map<string, SegmentPath>();
    const exact = (item: ShapeItem, style: number): void => {
        let xa = x0 + item.from.index * slotWidth;
        let xb = x0 + item.to.index * slotWidth;
        let ya = priceToY(item.from.price);
        let yb = priceToY(item.to.price);
        if (item.kind === 'rect') {
            pathFor(rects, item.fill).rect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya));
            return;
        }
        const shape = styles[style]!;
        if (shape.dash !== null) {
            const scale = ratio();
            const width = deviceWidth(shape.width, scale);
            if (ya === yb) {
                ya = yb = crispCenter(ya, width, scale);
                xa = snapToDevice(xa, scale);
                xb = snapToDevice(xb, scale);
            } else if (xa === xb) {
                xa = xb = crispCenter(xa, width, scale);
                ya = snapToDevice(ya, scale);
                yb = snapToDevice(yb, scale);
            }
        }
        const path = segmentPathFor(segments, shape);
        path.moveTo(xa, ya);
        path.lineTo(xb, yb);
    };
    const column = (style: number, at: number, low: number, high: number): void => {
        const shape = styles[style]!;
        const ya = priceToY(low);
        const yb = priceToY(high);
        const top = Math.min(ya, yb);
        const bottom = Math.max(ya, yb);
        const x = x0 + at;
        if (shape.kind === 'rect') {
            pathFor(rects, shape.key).rect(x, top, 1, bottom - top);
        } else {
            const path = segmentPathFor(segments, shape);
            path.moveTo(x + 0.5, top - shape.width / 2);
            path.lineTo(x + 0.5, bottom + shape.width / 2);
        }
    };
    shapeColumns.split(shapeLane, fromIndex, toIndex, slotWidth, maxShapes, exact, column);
    fillAll(ctx, rects);
    for (const { path, stroke, width, dash } of segments.values()) strokeLine(ctx, path, stroke, width, dash, ratio);
}

function drawAboveOverlays(
    ctx: DrawContext,
    scene: Scene,
    projection: SceneProjection,
    options: RenderSceneOptions,
    maxShapes: number,
    ratio: () => number
): { markerCount: number; flagCount: number; labels: SceneLabels | null } {
    const { fromIndex, toIndex, maxMarkers, fontFamily } = options;
    let flagCount = 0;
    if (scene.ribbons.items.length > 0) {
        const measure: MeasureText = fontFamily === undefined ? missingFont : sceneTextMeasure(ctx, fontFamily);
        const flags = (options.labels ?? sharedLabels).flags;
        ctx.save();
        flagCount = drawRibbonMarks(ctx, scene, projection, {
            fromIndex,
            toIndex,
            maxShapes,
            flags,
            measure,
            fontFamily,
            ratio: ratio()
        });
        ctx.restore();
    }
    const markerLane = scene.markers;
    const markerRange = sceneRange(markerLane, fromIndex, toIndex);
    const markerCount = markerRange.end - markerRange.start;
    if (markerCount > 0) {
        drawMarkers(ctx, markerLane, markerRange, projection, { fromIndex, toIndex, merged: markerCount > maxMarkers, ratio });
    }
    let labels: SceneLabels | null = null;
    if (scene.labelOwners.length > 0) {
        labels = options.labels ?? sharedLabels;
        ctx.save();
        const measure: MeasureText = fontFamily === undefined ? missingFont : sceneTextMeasure(ctx, fontFamily);
        labels.layout(scene, projection, fromIndex, toIndex, maxMarkers, measure);
        if (labels.count > 0 && fontFamily !== undefined) drawLabels(ctx, scene, labels, fontFamily, ratio());
        ctx.restore();
    }
    return { markerCount, flagCount, labels };
}

export function renderScene(ctx: DrawContext, scene: Scene, projection: SceneProjection, options: RenderSceneOptions): RenderSceneStats {
    const { fromIndex, toIndex, maxMarkers, layer } = options;
    const maxShapes = options.maxShapes ?? maxMarkers;
    if (!(projection.height >= 0)) throw new Error(`Pane height must be zero or more, got ${projection.height}`);
    const range = sceneRange(scene, fromIndex, toIndex);
    let deviceRatio = 0;
    const ratio = (): number => {
        if (deviceRatio === 0) deviceRatio = ctx.getTransform().a;
        return deviceRatio;
    };

    const bandCount = drawBandLane(ctx, scene, projection, layer, fromIndex, toIndex);
    options.afterBands?.();

    const tinted = layer === 'below' && scene.ribbons.items.length > 0;
    const ribbonCount = tinted ? drawRibbonTints(ctx, scene, projection, fromIndex, toIndex, ratio()) : 0;
    const polygonCount = drawPolygons(ctx, scene.polygons[layer], projection, fromIndex, toIndex, ratio);
    drawShapeLane(ctx, scene, projection, { layer, fromIndex, toIndex, maxShapes, ratio });

    const overlays =
        layer === 'above'
            ? drawAboveOverlays(ctx, scene, projection, options, maxShapes, ratio)
            : { markerCount: 0, flagCount: 0, labels: null };

    return {
        candidates: range.end - range.start,
        markers: overlays.markerCount,
        merged: overlays.markerCount > maxMarkers,
        bands: bandCount,
        shapes: shapeColumns.inView,
        exactShapes: shapeColumns.exact,
        mergedShapes: shapeColumns.merged,
        shapeColumns: shapeColumns.columns,
        polygons: polygonCount,
        ribbons: ribbonCount,
        flags: overlays.flagCount,
        labelCandidates: overlays.labels?.candidates ?? 0,
        labels: overlays.labels?.count ?? 0,
        labelsMeasured: overlays.labels?.measured ?? 0
    };
}

function noFont(): number {
    throw new Error('Labels are in view, but renderScene was given no fontFamily to set them in');
}

/** Stands in for a measure when no font family was given, so the first label in view says what is missing. */
const missingFont: MeasureText = { advance: noFont, width: noFont };
