import { laneCount, ribbonEnd, ribbonsInView } from '@tapeplot/core/internal';
import type { MeasureText, RibbonFlags, RibbonFlagSizes, Scene } from '@tapeplot/core';
import { CHROME } from '../theme/tokens';
import type { DrawContext, SceneProjection } from './renderScene';
import { labelFont } from './textMeasure';

/**
 * Trade ribbons: their tints under the bars, and their hairlines, masts and flags over them. Every edge is put on a
 * device pixel, so a hairline is one device pixel and the notch of a flag is the same at every position.
 */

/** The sizes the flags are laid out and drawn at. */
export const RIBBON_FLAG_SIZES: RibbonFlagSizes = {
    height: CHROME.flagHeight,
    notch: CHROME.flagNotch,
    padding: CHROME.flagPadding,
    offset: CHROME.flagOffset
};

/** The ribbons in view in a pass, kept between frames so a frame allocates nothing once it has grown. */
const inViewPositions: number[] = [];

/**
 * The tints of the ribbons in view: the spans of one fill that overlap or touch are drawn as one rectangle, so two
 * overlapping trades do not tint twice, and with many ribbons in view the work is one rectangle per run of them. An
 * open ribbon's span runs through the slot of the chart's last bar (`SceneProjection.lastIndex`).
 * Returns how many ribbons are in view.
 */
export function drawRibbonTints(
    ctx: DrawContext,
    scene: Scene,
    projection: SceneProjection,
    fromIndex: number,
    toIndex: number,
    ratio: number
): number {
    const lane = scene.ribbons;
    if (lane.items.length === 0) return 0;
    const { x0, slotWidth, height, lastIndex } = projection;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    /** The run being drawn for each fill: its left and right edges. */
    const runs = new Map<string, { path: Path2D; left: number; right: number }>();
    const shown = ribbonsInView(lane, fromIndex, toIndex, inViewPositions);
    for (const i of shown) {
        const ribbon = lane.items[i]!;
        const left = snap(x0 + lane.starts[i]! * slotWidth);
        const right = snap(x0 + ribbonEnd(lane, i, lastIndex, toIndex) * slotWidth);
        const run = runs.get(ribbon.fill);
        if (!run) {
            runs.set(ribbon.fill, { path: new Path2D(), left, right });
        } else if (left <= run.right) {
            run.right = Math.max(run.right, right);
        } else {
            run.path.rect(run.left, 0, run.right - run.left, height);
            run.left = left;
            run.right = right;
        }
    }
    for (const [fill, run] of runs) {
        run.path.rect(run.left, 0, run.right - run.left, height);
        ctx.fillStyle = fill;
        ctx.fill(run.path);
    }
    return shown.length;
}

/**
 * The hairlines of the ribbons in view, at the entry and exit prices across each span (an open ribbon has the entry's
 * alone), while no more ribbons than `maxShapes` are in view; then their flags, laid out in `flags` (see
 * `RibbonFlags`). Returns how many flags were drawn.
 */
export interface DrawRibbonMarksOptions {
    fromIndex: number;
    toIndex: number;
    maxShapes: number;
    flags: RibbonFlags;
    measure: MeasureText;
    fontFamily: string | undefined;
    ratio: number;
}

export function drawRibbonMarks(ctx: DrawContext, scene: Scene, projection: SceneProjection, options: DrawRibbonMarksOptions): number {
    const { fromIndex, toIndex, maxShapes, flags, measure, fontFamily, ratio } = options;
    const lane = scene.ribbons;
    if (lane.items.length === 0) return 0;
    const { x0, slotWidth, priceToY, lastIndex } = projection;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const hairline = 1 / ratio;
    if (laneCount(lane, fromIndex, toIndex) <= maxShapes) {
        const lines = new Map<string, Path2D>();
        for (const i of ribbonsInView(lane, fromIndex, toIndex, inViewPositions)) {
            const ribbon = lane.items[i]!;
            const left = snap(x0 + lane.starts[i]! * slotWidth);
            const right = snap(x0 + ribbonEnd(lane, i, lastIndex, toIndex) * slotWidth);
            let path = lines.get(ribbon.line);
            if (!path) {
                path = new Path2D();
                lines.set(ribbon.line, path);
            }
            path.rect(left, snap(priceToY(ribbon.entry.price)), right - left, hairline);
            if (ribbon.exit) path.rect(left, snap(priceToY(ribbon.exit.price)), right - left, hairline);
        }
        for (const [color, path] of lines) {
            ctx.fillStyle = color;
            ctx.fill(path);
        }
    }
    flags.layout(scene, projection, fromIndex, toIndex, measure, RIBBON_FLAG_SIZES);
    if (flags.count === 0) return 0;
    if (fontFamily === undefined)
        throw new Error('Trade ribbons have flags in view, but renderScene was given no fontFamily to set them in');
    ctx.font = labelFont('medium', 'medium', fontFamily);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let k = 0; k < flags.count; k++) {
        const ribbon = lane.items[flags.ribbons[k]!]!;
        const flag = flags.exits[k] === 1 ? ribbon.exitFlag : ribbon.entryFlag;
        if (!flag) throw new Error('A flag was laid out for a ribbon end that has none');
        const mast = snap(flags.masts[k]!);
        const line = snap(flags.lines[k]!);
        const top = snap(flags.tops[k]!);
        const bottom = top + Math.round(CHROME.flagHeight * ratio) / ratio;
        const direction = flags.directions[k]!;
        // The mast is a device pixel wide, from the line to the far edge of the body.
        const shape = new Path2D();
        shape.rect(mast, Math.min(line, top), hairline, Math.max(line, bottom) - Math.min(line, top));
        // The notch's point is one pixel from the mast, half way down the body, so it is symmetric about the body's middle.
        const tip = mast + direction * 1;
        const base = snap(tip + direction * CHROME.flagNotch);
        const far = snap(base + direction * (flags.textWidths[k]! + 2 * CHROME.flagPadding));
        const middle = (top + bottom) / 2;
        shape.moveTo(tip + (direction === 1 ? hairline : 0), middle);
        shape.lineTo(base, top);
        shape.lineTo(far, top);
        shape.lineTo(far, bottom);
        shape.lineTo(base, bottom);
        shape.closePath();
        ctx.fillStyle = flag.fill;
        ctx.fill(shape);
        ctx.fillStyle = flag.ink;
        // On a whole device pixel, a pixel below the middle: on a half pixel, engines round middle-baseline text to different rows.
        ctx.fillText(flag.text, Math.min(base, far) + CHROME.flagPadding, snap(middle + 1));
    }
    return flags.count;
}
