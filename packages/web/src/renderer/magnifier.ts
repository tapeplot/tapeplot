import type { PaneDrawings } from '../drawings/drawDrawings';
import type { DrawContext } from '../scene/renderScene';
import { renderFrame, type Frame } from './frame';
import type { ChartPoint } from './gestures';

/**
 * The round magnifier over a finger that places a point or drags a drawing's handle, which the finger would otherwise
 * cover. It is the frame drawn once more at twice the size, clipped to the circle, rather than the canvas's own pixels
 * enlarged, so bars, lines and text are sharp in it at any pixel density. That costs a second drawing of the frame, and
 * only for the frames it shows in. It is drawn on the screen's canvas alone: it is not part of the frame, so no export
 * or captured picture has it.
 */

/** Where the finger is and the point it picks, snapped, in CSS pixels from the chart's top-left corner. */
export interface MagnifierSpot {
    finger: ChartPoint;
    point: ChartPoint;
}

/** Its sizes, in CSS pixels. */
const DIAMETER = 112;
const ZOOM = 2;
/** From the middle of the finger to the circle's edge: clear of a fingertip. */
const FINGER_GAP = 32;
/** Kept between the circle and the chart's edges. */
const MARGIN = 4;
/** A chart with less room than this shows none. */
const SMALLEST_DIAMETER = 56;
/** The picked point is kept this far inside the circle's edge, where the finger is off it. */
const POINT_INSET = 14;
/** The small crosshair: each arm starts this far from the point, so the point itself shows, and is this long. */
const ARM_GAP = 3;
const ARM_LENGTH = 8;
/** The ring of background around the border; it fits in `MARGIN`. */
const HALO = 2;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * Where the magnifier goes for a finger on a chart of this size, always wholly inside the chart: above the finger; where
 * the chart's top is too near, it slides down to the side with more room, keeping its distance; and where neither side has
 * room, below. Null for a chart too small to hold one. A chart too small to keep it clear of the finger has it at the
 * finger's side all the same, as far off as it goes.
 */
export function placeMagnifier(finger: ChartPoint, width: number, height: number): { x: number; y: number; radius: number } | null {
    const diameter = Math.min(DIAMETER, width - 2 * MARGIN, height - 2 * MARGIN);
    if (!(diameter >= SMALLEST_DIAMETER)) return null;
    const radius = diameter / 2;
    const nearest = radius + MARGIN;
    const distance = radius + FINGER_GAP;
    const x = clamp(finger.x, nearest, width - nearest);
    const above = finger.y - distance;
    if (above >= nearest) return { x, y: Math.min(above, height - nearest), radius };
    const aside = Math.sqrt(Math.max(0, distance ** 2 - (finger.y - nearest) ** 2));
    const side = finger.x > width / 2 ? finger.x - aside : finger.x + aside;
    if (side >= nearest && side <= width - nearest) return { x: side, y: nearest, radius };
    const below = finger.y + distance;
    if (below <= height - nearest) return { x, y: Math.max(below, nearest), radius };
    return { x: clamp(side, nearest, width - nearest), y: nearest, radius };
}

/** Draws the magnifier over a frame just drawn on the same context, with the frame's top-left corner at the canvas's. */
export function drawMagnifier(ctx: DrawContext, frame: Frame, { finger, point }: MagnifierSpot): void {
    const circle = placeMagnifier(finger, frame.width, frame.height);
    if (!circle) return;
    const { pixelRatio: ratio, theme } = frame;
    const { x, y, radius } = circle;
    // The middle shows what is under the finger, moved only as far as keeps the picked point in the circle.
    const reach = (radius - POINT_INSET) / Math.SQRT2 / ZOOM;
    const middle = { x: clamp(finger.x, point.x - reach, point.x + reach), y: clamp(finger.y, point.y - reach, point.y + reach) };
    const origin = { x: Math.round((x - middle.x * ZOOM) * ratio), y: Math.round((y - middle.y * ZOOM) * ratio) };

    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = theme.bg;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    renderFrame(ctx, enlarged(frame), origin);

    // The arms are whole device pixels thick and centered on the device pixel the point falls in.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const thick = Math.max(1, Math.round(ratio));
    const column = Math.round(origin.x + point.x * ZOOM * ratio - thick / 2);
    const row = Math.round(origin.y + point.y * ZOOM * ratio - thick / 2);
    const gap = Math.round(ARM_GAP * ratio);
    const length = Math.round(ARM_LENGTH * ratio);
    ctx.fillStyle = theme.text;
    for (const start of [-gap - length, gap + thick]) {
        ctx.fillRect(column + start, row, length, thick);
        ctx.fillRect(column, row + start, thick, length);
    }

    ctx.restore();

    // A thin border, with a ring of background around it that parts it from the bars behind.
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.setLineDash([]);
    ring(ctx, x, y, radius + HALO / 2, HALO, theme.bg);
    ring(ctx, x, y, radius - 0.5, 1, theme.muted);
    ctx.restore();
}

function ring(ctx: DrawContext, x: number, y: number, radius: number, width: number, color: string): void {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
}

/**
 * The frame at the magnifier's size. Its scene and level labels are laid out apart from the chart's own, which say what a
 * tap finds; and the drawings leave their handles out, since one would cover the very point being placed.
 */
function enlarged(frame: Frame): Frame {
    const { drawings } = frame;
    return {
        ...frame,
        pixelRatio: frame.pixelRatio * ZOOM,
        panes: frame.panes.map(({ sceneLabels: _sceneLabels, levelLabels: _levelLabels, ...pane }) => pane),
        drawings: drawings
            ? {
                  ...withoutHandles(drawings),
                  ...(drawings.additionalPanes ? { additionalPanes: drawings.additionalPanes.map(withoutHandles) } : {})
              }
            : null
    };
}

function withoutHandles(layer: PaneDrawings): PaneDrawings {
    return {
        ...layer,
        drawn: layer.drawn.map((drawing) => ({
            ...drawing,
            primitives: drawing.primitives.filter((primitive) => primitive.kind !== 'handle')
        }))
    };
}
