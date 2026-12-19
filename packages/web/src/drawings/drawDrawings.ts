import type { DrawingPrimitive, DrawingPriceChip, DrawingTimeChip, DrawnDrawing, TextPrimitive } from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import { labelFont } from '../scene/textMeasure';
import type { ChartTheme } from '../theme/tokens';

/** One pane's projected drawings and the chips they put on the axes. */
export interface PaneDrawings {
    /** This pane's index in the current frame. */
    pane: number;
    /** In drawing order, the first at the bottom, with their labels kept clear of each other. */
    drawn: readonly DrawnDrawing[];
    /** Prices of horizontal lines, placed on the price axis with its other tags. */
    priceChips: readonly DrawingPriceChip[];
    /** Times of vertical lines, on the time axis. */
    timeChips: readonly DrawingTimeChip[];
}

/** A single pane as before, plus any other panes with drawings in this frame. */
export interface FrameDrawings extends PaneDrawings {
    additionalPanes?: readonly PaneDrawings[];
}

export function drawingsInPane(drawings: FrameDrawings | null | undefined, index: number): PaneDrawings | undefined {
    return drawings?.pane === index ? drawings : drawings?.additionalPanes?.find((layer) => layer.pane === index);
}

/** A selected drawing's handle: a ring of this radius in CSS pixels, in the accent, filled with the background. */
const HANDLE_DRAW_RADIUS = 4;
const HANDLE_STROKE = 1.5;
const LABEL_RADIUS = 2;

/**
 * Draws a frame's drawings in a pane, whose transform and clip are set: every primitive the geometry gave, and
 * nothing else, so what is drawn is what is hit. Lines that run straight across or down are put on whole device
 * pixels, so a one-pixel line is sharp.
 */
export function drawDrawings(ctx: DrawContext, drawings: PaneDrawings, theme: ChartTheme, fontFamily: string, ratio: number): void {
    for (const drawing of drawings.drawn) {
        for (const primitive of drawing.primitives) drawPrimitive(ctx, primitive, theme, fontFamily, ratio);
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
}

/** A coordinate a line of `width` device pixels runs along, put where its stroke covers whole device pixels. */
function crisp(value: number, deviceWidth: number, ratio: number): number {
    const device = Math.round(value * ratio);
    return (deviceWidth % 2 === 1 ? device + 0.5 : device) / ratio;
}

function drawPrimitive(ctx: DrawContext, primitive: DrawingPrimitive, theme: ChartTheme, fontFamily: string, ratio: number): void {
    switch (primitive.kind) {
        case 'line': {
            const deviceWidth = Math.max(1, Math.round(primitive.width * ratio));
            let { x1, y1, x2, y2 } = primitive;
            if (y1 === y2) y1 = y2 = crisp(y1, deviceWidth, ratio);
            if (x1 === x2) x1 = x2 = crisp(x1, deviceWidth, ratio);
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = primitive.color;
            ctx.lineWidth = deviceWidth / ratio;
            ctx.lineCap = 'butt';
            ctx.setLineDash(primitive.dash ? [...primitive.dash] : []);
            ctx.stroke();
            return;
        }
        case 'path': {
            const { xs, ys } = primitive;
            ctx.beginPath();
            ctx.moveTo(xs[0]!, ys[0]!);
            for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i]!, ys[i]!);
            ctx.strokeStyle = primitive.color;
            ctx.lineWidth = Math.max(1, Math.round(primitive.width * ratio)) / ratio;
            ctx.lineJoin = 'round';
            ctx.setLineDash(primitive.dash ? [...primitive.dash] : []);
            ctx.stroke();
            return;
        }
        case 'fill': {
            const { xs, ys } = primitive;
            ctx.beginPath();
            ctx.moveTo(xs[0]!, ys[0]!);
            for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i]!, ys[i]!);
            ctx.closePath();
            ctx.fillStyle = primitive.fill;
            ctx.fill('evenodd');
            return;
        }
        case 'text':
            drawText(ctx, primitive, fontFamily, ratio);
            return;
        case 'handle':
            ctx.beginPath();
            ctx.arc(primitive.x, primitive.y, HANDLE_DRAW_RADIUS, 0, Math.PI * 2);
            ctx.fillStyle = theme.bg;
            ctx.fill();
            ctx.lineWidth = HANDLE_STROKE;
            ctx.strokeStyle = theme.accent;
            ctx.setLineDash([]);
            ctx.stroke();
            return;
    }
}

/**
 * A label or a callout's box: its background, its outline one device pixel wide, then each line of text. A box with an
 * outline (a chip or a callout) has rounded corners; a background with none is a plain rectangle, as a scene label's is.
 */
function drawText(ctx: DrawContext, text: TextPrimitive, fontFamily: string, ratio: number): void {
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const left = snap(text.left);
    const top = snap(text.top);
    const width = snap(text.left + text.width) - left;
    const height = snap(text.top + text.height) - top;
    if (text.background !== null) {
        ctx.fillStyle = text.background;
        if (text.border === null) ctx.fillRect(left, top, width, height);
        else {
            const box = new Path2D();
            box.roundRect(left, top, width, height, LABEL_RADIUS);
            ctx.fill(box);
        }
    }
    if (text.border !== null) {
        const hairline = 1 / ratio;
        const edge = new Path2D();
        edge.roundRect(left + hairline / 2, top + hairline / 2, width - hairline, height - hairline, LABEL_RADIUS);
        ctx.strokeStyle = text.border;
        ctx.lineWidth = hairline;
        ctx.setLineDash([]);
        ctx.stroke(edge);
    }
    ctx.font = labelFont(text.size, text.weight, fontFamily);
    ctx.fillStyle = text.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const [index, line] of text.lines.entries()) {
        // A middle baseline on a whole device pixel, where every engine puts it on the same row.
        ctx.fillText(line, left + text.padX, snap(top + text.padY + text.lineHeight * (index + 0.5) + 0.5));
    }
}
