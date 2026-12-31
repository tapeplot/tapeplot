import {
    BarReference,
    MERGED_MARKER_PAD,
    MarkerColumnMerger,
    isArrow,
    markerSizes,
    markerY,
    type SceneRange
} from '@tapeplot/core/internal';
import type { MarkerLane, MarkerShape, SceneGeometry } from '@tapeplot/core';
import { fillAll, pathFor, snapToDevice } from './paths';
import type { DrawContext } from './renderScene';

const TAU = Math.PI * 2;
/** An arrow's stem is this fraction of the arrow's width. */
const STEM_FRACTION = 0.4;

/** Reused from frame to frame; drawing is single-threaded within one realm, so one of each is enough. */
const merger = new MarkerColumnMerger();
const bars = new BarReference();
const squareBox: number[] = [];

/** A square marker's box on device pixel edges, as (left, top, width, height) appended to `out`. */
function pushSquare(out: number[], x: number, y: number, r: number, scale: number): void {
    const left = snapToDevice(x - r, scale);
    const top = snapToDevice(y - r, scale);
    out.push(left, top, snapToDevice(x + r, scale) - left, snapToDevice(y + r, scale) - top);
}

/** Adds boxes from `pushSquare` to a path, in order. */
function addSquares(path: Path2D, boxes: readonly number[]): void {
    for (let k = 0; k < boxes.length; k += 4) path.rect(boxes[k]!, boxes[k + 1]!, boxes[k + 2]!, boxes[k + 3]!);
}

/**
 * Adds one marker's shape of radius `r`, centered on (x, y), to the path of its fill. Circles and triangles are
 * drawn where they fall; squares have straight edges, so theirs are put on device pixel
 * edges to stay sharp at any pixel density. Arrows are not added here: see `fillArrow`.
 */
function addMarkerShape(path: Path2D, shape: MarkerShape, r: number, x: number, y: number, ratio: () => number): void {
    switch (shape) {
        case 'circle':
            path.moveTo(x + r, y);
            path.arc(x, y, r, 0, TAU);
            return;
        case 'triangleUp':
        case 'triangleDown': {
            const tip = shape === 'triangleUp' ? -r : r;
            path.moveTo(x, y + tip);
            path.lineTo(x + r, y - tip);
            path.lineTo(x - r, y - tip);
            path.closePath();
            return;
        }
        case 'square':
            squareBox.length = 0;
            pushSquare(squareBox, x, y, r, ratio());
            addSquares(path, squareBox);
            return;
        case 'arrowUp':
        case 'arrowDown':
            throw new Error('Arrows are filled one at a time with fillArrow, not added to a shared path');
    }
}

/**
 * Fills one arrow centered on (x, y): the head is the half of its box nearest the tip, the stem the other half,
 * both on device pixel edges. Arrows are filled one at a time because a GPU canvas fills many small convex
 * shapes far faster than one path of many polygons (measured: 0.6 ms against 14.6 ms for 2,500 arrows).
 */
function fillArrow(ctx: DrawContext, up: boolean, r: number, x: number, y: number, scale: number): void {
    const stem = Math.max(1, Math.round(2 * r * STEM_FRACTION * scale));
    const center = stem % 2 === 1 ? (Math.floor(x * scale) + 0.5) / scale : snapToDevice(x, scale);
    const top = snapToDevice(y - r, scale);
    const middle = snapToDevice(y, scale);
    const bottom = snapToDevice(y + r, scale);
    const [tip, stemFrom, stemTo] = up ? [top, middle, bottom] : [bottom, top, middle];
    ctx.beginPath();
    ctx.moveTo(center, tip);
    ctx.lineTo(center + r, middle);
    ctx.lineTo(center - r, middle);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(center - stem / scale / 2, stemFrom, stem / scale, stemTo - stemFrom);
}

/**
 * What one fill draws: its shared path, and, while the fill has met nothing but squares, those squares' boxes
 * kept out of the path (null once it has met another shape, when they were moved into the path in order).
 */
interface FillMarks {
    path: Path2D;
    squares: number[] | null;
}

/**
 * Whether the context's fill color, as just set, is opaque. A canvas reads a color back as `#rrggbb` when it
 * is opaque and as `rgba(...)` otherwise, so the check needs no color parsing of its own.
 */
const opaqueFill = (ctx: DrawContext): boolean => typeof ctx.fillStyle === 'string' && ctx.fillStyle.startsWith('#');

/**
 * Draws the markers of a range of the lane, one path per fill, each fill once, in the order the fills are
 * first met. A fill of squares alone in an opaque color is filled as separate rects, which a GPU canvas does
 * faster than one path of them (measured at 4,000 squares: 0.74 ms against 0.85 ms a frame) with the same
 * pixels: the boxes are on device pixel edges, so there are no partly covered pixels to blend twice. With
 * another shape in the fill, or a color that is not opaque, the pixels would change, so the path is kept. When `merged`, markers that share a CSS pixel column and fill become one vertical mark spanning
 * where they would have been drawn. Markers on a bar without data are not drawn.
 */
export interface DrawMarkersOptions {
    fromIndex: number;
    toIndex: number;
    merged: boolean;
    ratio: () => number;
}

export function drawMarkers(
    ctx: DrawContext,
    lane: MarkerLane,
    range: SceneRange,
    geometry: SceneGeometry,
    options: DrawMarkersOptions
): void {
    const { fromIndex, toIndex, merged, ratio } = options;
    const { fills } = lane;
    if (merged) {
        const columns = new Map<string, Path2D>();
        merger.merge(
            lane,
            range,
            geometry,
            fromIndex,
            toIndex,
            (fill) => pathFor(columns, fills[fill]!),
            (fill, x, top, bottom) => {
                pathFor(columns, fills[fill]!).rect(x, top - MERGED_MARKER_PAD, 1, bottom - top + 2 * MERGED_MARKER_PAD);
            }
        );
        fillAll(ctx, columns);
        return;
    }
    const marks = new Map<string, FillMarks>();
    // Arrows of each fill as (x, y, radius, up) runs, filled one at a time after the fill's path.
    const arrows = new Map<string, number[]>();
    const { items, starts } = lane;
    const { x0, slotWidth } = geometry;
    // Each marker is drawn at the size it has at this spacing: its own radius unless it grows.
    const sizes = markerSizes(lane, slotWidth);
    const { radii } = sizes;
    bars.reset();
    for (let i = range.start; i < range.end; i++) {
        const item = items[i]!;
        // The fill is met even for a marker with nothing to draw, so the order fills are painted in is the
        // order they are met, which is what hit testing assumes.
        let fill = marks.get(item.fill);
        if (!fill) {
            fill = { path: new Path2D(), squares: [] };
            marks.set(item.fill, fill);
        }
        const r = radii[i]!;
        if (r === 0) continue;
        const y = markerY(lane, i, geometry, bars, sizes);
        if (Number.isNaN(y)) continue;
        const x = x0 + starts[i]! * slotWidth;
        if (isArrow(item.shape)) {
            let run = arrows.get(item.fill);
            if (!run) {
                run = [];
                arrows.set(item.fill, run);
            }
            run.push(x, y, r, item.shape === 'arrowUp' ? 1 : 0);
        } else if (item.shape === 'square' && fill.squares) {
            pushSquare(fill.squares, x, y, r, ratio());
        } else {
            // The squares so far all came before this shape, so moving them into the path now keeps their order.
            if (fill.squares) addSquares(fill.path, fill.squares);
            fill.squares = null;
            addMarkerShape(fill.path, item.shape, r, x, y, ratio);
        }
    }
    for (const [color, { path, squares }] of marks) {
        ctx.fillStyle = color;
        if (squares && squares.length > 0 && opaqueFill(ctx)) {
            for (let k = 0; k < squares.length; k += 4) ctx.fillRect(squares[k]!, squares[k + 1]!, squares[k + 2]!, squares[k + 3]!);
        } else {
            if (squares) addSquares(path, squares);
            ctx.fill(path);
        }
        const run = arrows.get(color);
        if (!run) continue;
        const scale = ratio();
        for (let k = 0; k < run.length; k += 4) fillArrow(ctx, run[k + 3] === 1, run[k + 2]!, run[k]!, run[k + 1]!, scale);
    }
}
