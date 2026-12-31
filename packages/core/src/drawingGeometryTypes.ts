import type { AnchoredVwap } from './anchoredVwap';
import type { BarSeries } from './barSeries';
import { deepFreeze } from './deepFreeze';
import type { Drawing, DrawingAnchor, DrawingColor, DrawingOf, TextDrawing } from './drawingDocument';
import type { PositionOutcome } from './positionOutcome';
import type { PriceChangeText } from './priceChange';
import type { RegressionFit } from './regressionFit';
import {
    SCENE_LABEL_PAD_X,
    SCENE_LABEL_PAD_Y,
    TEXT_FONT_SIZES,
    resolveDash,
    type MeasureText,
    type TextSize,
    type TextWeight
} from './sceneStyle';
import type { UnixSeconds } from './types';

/** A straight line between two points. */
export interface LinePrimitive {
    kind: 'line';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    /** In CSS pixels. */
    width: number;
    /** Lengths drawn and skipped in CSS pixels, or null for solid. */
    dash: readonly number[] | null;
}

/** A line through many points, as an anchored VWAP, a polyline and an ellipse are drawn. */
export interface PathPrimitive {
    kind: 'path';
    xs: number[];
    ys: number[];
    color: string;
    width: number;
    dash: readonly number[] | null;
}

/** A closed shape, filled. */
export interface FillPrimitive {
    kind: 'fill';
    xs: number[];
    ys: number[];
    /** A CSS color, usually translucent. */
    fill: string;
}

/** A box of text: one line or several, with an optional background and outline. */
export interface TextPrimitive {
    kind: 'text';
    left: number;
    top: number;
    width: number;
    height: number;
    lines: string[];
    size: TextSize;
    weight: TextWeight;
    ink: string;
    /** The box's background, or null for text alone. */
    background: string | null;
    /** The box's outline, one device pixel wide, or null for none. */
    border: string | null;
    padX: number;
    padY: number;
    lineHeight: number;
    /**
     * Whether the label may be left out where it would cover another drawing's label (see `layOutDrawingLabels`). A
     * callout's box and a text note never are.
     */
    optional: boolean;
}

/** A handle of a selected drawing: a point that can be dragged to reshape it. */
export interface HandlePrimitive {
    kind: 'handle';
    x: number;
    y: number;
    /** Which of the drawing's handles it is: its index, from 0. What dragging each one does is in `moveDrawingHandle`. */
    handle: number;
}

/** One thing a drawing is drawn as, in CSS pixels of its pane: a line, a path, a fill, a text or a handle. */
export type DrawingPrimitive = LinePrimitive | PathPrimitive | FillPrimitive | TextPrimitive | HandlePrimitive;

/** A price shown in a chip on the price axis, in the drawing's color, placed with the axis's other tags. */
export interface DrawingPriceChip {
    price: number;
    text: string;
    color: string;
}

/** A time shown in a chip on the time axis, centered on `x`. */
export interface DrawingTimeChip {
    x: number;
    text: string;
    color: string;
}

/** A drawing as one frame draws it. */
export interface DrawnDrawing {
    id: string;
    drawing: Drawing;
    /** In drawing order. Handles come last, over everything of the drawing. */
    primitives: DrawingPrimitive[];
    priceChip: DrawingPriceChip | null;
    timeChip: DrawingTimeChip | null;
    /** The box around every primitive, for a cheap first test of a point and to place a toolbar by it. */
    left: number;
    top: number;
    right: number;
    bottom: number;
    /** For a position: what happened, as drawn; null for every other tool. */
    outcome: PositionOutcome | null;
}

/** Where things are in the pane a drawing is drawn in. */
export interface DrawingProjection {
    /** The pane's size in CSS pixels. */
    width: number;
    height: number;
    /** One slot's width in CSS pixels. */
    slotWidth: number;
    /** The slots at the pane's left and right edges; fractional. */
    fromSlot: number;
    toSlot: number;
    /** The x of a slot's center. */
    slotX(slot: number): number;
    /** The y of a price; not finite for a price the scale cannot place (zero or below on a log scale). */
    priceY(price: number): number;
    /** The slot an anchor of a drawing drawn at `intervalSeconds` sits on (see `anchorSlot`). */
    anchorSlot(anchor: DrawingAnchor, intervalSeconds: number): number;
}

/** How a drawing's labels are written and measured. */
export interface DrawingText {
    /** A price as the pane's axis writes it. */
    price(value: number): string;
    /** The change between two prices, as the pane writes prices. */
    change(from: number, to: number): PriceChangeText;
    /** A time as the crosshair's time chip writes it. */
    time(time: UnixSeconds): string;
    measure: MeasureText;
}

/** The colors a drawing is drawn in, resolved from the chart's theme. */
export interface DrawingLook {
    /** A drawing color as it is drawn in this theme. */
    stroke(color: DrawingColor): string;
    /** Text in a drawing's color, or the theme's text color where that color would not read on the background. */
    ink(color: DrawingColor): string;
    /** A six-digit hex color at an opacity. */
    tint(hex: string, opacity: number): string;
    text: string;
    label: string;
    muted: string;
    bg: string;
    accent: string;
    pos: string;
    neg: string;
    chipLine: string;
}

/** What some tools read besides their anchors: the bars, an anchored VWAP's running sums and a regression channel's fit. */
export interface DrawingSources {
    /** The chart's bars; null on a chart set from times. */
    bars: BarSeries | null;
    /** The last slot on the axis; -1 while there is none. */
    lastSlot: number;
    /** The running sums of an anchored VWAP drawing, synced with the bars; null where there are no bars. */
    vwap(drawing: DrawingOf<'anchoredVwap'>, anchorBar: number): AnchoredVwap | null;
    /**
     * The line fitted to the closes of bars `from` to `to` for a regression channel, in logarithms where the pane's scale is
     * logarithmic, synced with the bars; null where there are no bars.
     */
    regression(drawing: DrawingOf<'regressionChannel'>, from: number, to: number): RegressionFit | null;
    /**
     * The rows the last-price tag takes on the price axis beside the pane's right edge, in the pane's CSS pixels, which
     * a label at the pane's right end keeps clear of; null or left out where there is no last-price tag.
     */
    lastPriceBand?: { top: number; bottom: number } | null;
}

/** How one drawing is shown: hot under the pointer, selected with its handles. */
export interface DrawingShowing {
    hot: boolean;
    selected: boolean;
}

/** Everything a drawing's geometry reads. */
export interface GeometryInput {
    projection: DrawingProjection;
    text: DrawingText;
    look: DrawingLook;
    sources: DrawingSources;
}

/** How the text a person writes is set in its box: the text's size, and lengths in CSS pixels. */
export interface DrawingTextLayout {
    size: TextSize;
    fontSize: number;
    lineHeight: number;
    padX: number;
    padY: number;
}

export const HOT_EXTRA_WIDTH = 1;
export const DRAWING_LABEL_PAD_X = 5;
export const DRAWING_LABEL_PAD_Y = 3;
export const LABEL_OFFSET = 6;
export const LINE_GAP = 4;
export const HANDLE_EDGE_INSET = 12;
export const GROUNDED_LABEL_GAP = 2;

const TEXT_PADS = /* @__PURE__ */ deepFreeze({ callout: { padX: 8, padY: 6 }, textNote: { padX: 4, padY: 2 } } as const);
const CALLOUT_TEXT: TextSize = 'medium';

/** How a callout's or a text note's text is set in its box, so an editor over the box can set it the same way. */
export function drawingTextLayout(drawing: TextDrawing): DrawingTextLayout {
    const size = drawing.tool === 'textNote' ? drawing.options.size : CALLOUT_TEXT;
    return { size, fontSize: TEXT_FONT_SIZES[size], lineHeight: TEXT_FONT_SIZES[size] + LINE_GAP, ...TEXT_PADS[drawing.tool] };
}

/** A placed anchor: its slot and its point in the pane. */
export interface Placed {
    slot: number;
    x: number;
    y: number;
}

export interface StrokeStyle {
    color: string;
    width: number;
    dash: readonly number[] | null;
}

export interface Segment2D {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

/** Builds a drawing's primitives and keeps their bounding box. */
export class GeometryBuilder {
    readonly primitives: DrawingPrimitive[] = [];
    left = Infinity;
    top = Infinity;
    right = -Infinity;
    bottom = -Infinity;

    private grow(x: number, y: number): void {
        if (x < this.left) this.left = x;
        if (x > this.right) this.right = x;
        if (y < this.top) this.top = y;
        if (y > this.bottom) this.bottom = y;
    }

    line(x1: number, y1: number, x2: number, y2: number, color: string, width: number, dash: readonly number[] | null): void {
        this.primitives.push({ kind: 'line', x1, y1, x2, y2, color, width, dash });
        this.grow(x1, y1);
        this.grow(x2, y2);
    }

    path(xs: number[], ys: number[], color: string, width: number, dash: readonly number[] | null): void {
        if (xs.length < 2) return;
        this.primitives.push({ kind: 'path', xs, ys, color, width, dash });
        for (let i = 0; i < xs.length; i++) this.grow(xs[i]!, ys[i]!);
    }

    fill(xs: number[], ys: number[], fill: string): void {
        this.primitives.push({ kind: 'fill', xs, ys, fill });
        for (let i = 0; i < xs.length; i++) this.grow(xs[i]!, ys[i]!);
    }

    text(primitive: TextPrimitive): void {
        this.primitives.push(primitive);
        this.grow(primitive.left, primitive.top);
        this.grow(primitive.left + primitive.width, primitive.top + primitive.height);
    }

    handle(x: number, y: number, handle: number): void {
        this.primitives.push({ kind: 'handle', x, y, handle });
        this.grow(x, y);
    }
}

export function textBox(
    lines: string[],
    size: TextSize,
    weight: TextWeight,
    measure: MeasureText,
    style: { ink: string; background: string | null; border: string | null; padX: number; padY: number; optional: boolean },
    lineGap = LINE_GAP
): TextPrimitive {
    let widest = 0;
    for (const line of lines) widest = Math.max(widest, measure.width(line, size, weight));
    const lineHeight = TEXT_FONT_SIZES[size] + lineGap;
    return {
        kind: 'text',
        left: 0,
        top: 0,
        width: Math.ceil(widest) + style.padX * 2,
        height: lineHeight * lines.length + style.padY * 2,
        lines,
        size,
        weight,
        ...style,
        lineHeight
    };
}

export function chipLabel(lines: string[], input: GeometryInput, ink: string): TextPrimitive {
    const { look, text } = input;
    return textBox(lines, 'medium', 'regular', text.measure, {
        ink,
        background: look.bg,
        border: look.chipLine,
        padX: DRAWING_LABEL_PAD_X,
        padY: DRAWING_LABEL_PAD_Y,
        optional: true
    });
}

export function groundedLabel(line: string, input: GeometryInput, ink: string, size: TextSize): TextPrimitive {
    const style = { ink, background: input.look.bg, border: null, padX: SCENE_LABEL_PAD_X, padY: SCENE_LABEL_PAD_Y, optional: true };
    return textBox([line], size, 'regular', input.text.measure, style, 0);
}

export function keepInside(box: TextPrimitive, width: number, height: number): void {
    box.left = Math.max(0, Math.min(width - box.width, box.left));
    box.top = Math.max(0, Math.min(height - box.height, box.top));
}

/**
 * The part of the line through (x1, y1) and (x2, y2) at parameters from `t0` to `t1` (0 at the first point, 1 at the
 * second, either end may be infinite) that lies inside the box from (0, 0) to (width, height); null when none does.
 * Liang and Barsky's clip.
 */
export function clipLine(
    segment: Segment2D,
    t0: number,
    t1: number,
    width: number,
    height: number
): [number, number, number, number] | null {
    const { x1, y1, x2, y2 } = segment;
    const dx = x2 - x1;
    const dy = y2 - y1;
    let low = t0;
    let high = t1;
    const edges: [number, number][] = [
        [-dx, x1],
        [dx, width - x1],
        [-dy, y1],
        [dy, height - y1]
    ];
    for (const [p, q] of edges) {
        if (p === 0) {
            if (q < 0) return null;
            continue;
        }
        const t = q / p;
        if (p < 0) {
            if (t > high) return null;
            if (t > low) low = t;
        } else {
            if (t < low) return null;
            if (t < high) high = t;
        }
    }
    if (!(low <= high) || !Number.isFinite(low) || !Number.isFinite(high)) return null;
    return [x1 + low * dx, y1 + low * dy, x1 + high * dx, y1 + high * dy];
}

export function clipConvex(xs: readonly number[], ys: readonly number[], width: number, height: number): { xs: number[]; ys: number[] } {
    let shape = { xs: xs.slice(), ys: ys.slice() };
    const inside: ((x: number, y: number) => number)[] = [(x) => x, (x) => width - x, (_x, y) => y, (_x, y) => height - y];
    for (const depth of inside) {
        const kept = { xs: [] as number[], ys: [] as number[] };
        for (let i = 0; i < shape.xs.length; i++) {
            const j = (i + 1) % shape.xs.length;
            const [x1, y1, x2, y2] = [shape.xs[i]!, shape.ys[i]!, shape.xs[j]!, shape.ys[j]!];
            const from = depth(x1, y1);
            const to = depth(x2, y2);
            if (from >= 0) {
                kept.xs.push(x1);
                kept.ys.push(y1);
            }
            if (from >= 0 !== to >= 0) {
                const t = from / (from - to);
                kept.xs.push(x1 + t * (x2 - x1));
                kept.ys.push(y1 + t * (y2 - y1));
            }
        }
        shape = kept;
    }
    return shape;
}

export function stroke(drawing: Drawing, input: GeometryInput, showing: DrawingShowing): StrokeStyle {
    const width = drawing.style.width + (showing.hot ? HOT_EXTRA_WIDTH : 0);
    return {
        color: input.look.stroke(drawing.style.color),
        width,
        dash: resolveDash(drawing.style.dash, drawing.style.width, `Drawing ${drawing.id}`)
    };
}

export function placeAnchors(drawing: Drawing, projection: DrawingProjection): Placed[] {
    return drawing.anchors.map((anchor) => {
        const slot = projection.anchorSlot(anchor, drawing.intervalSeconds);
        return { slot, x: projection.slotX(slot), y: projection.priceY(anchor.price) };
    });
}

export const placeable = (points: readonly Placed[]): boolean =>
    points.every((point) => Number.isFinite(point.y) && Number.isFinite(point.x));

export function spansView(from: number, to: number, projection: DrawingProjection, runsLeft: boolean, runsRight: boolean): boolean {
    const low = Math.min(from, to) - 0.5;
    const high = Math.max(from, to) + 0.5;
    return (runsRight || high >= projection.fromSlot) && (runsLeft || low <= projection.toSlot);
}

export function boxHandles(builder: GeometryBuilder, a: Placed, b: Placed): void {
    builder.handle(a.x, a.y, 0);
    builder.handle(b.x, b.y, 1);
    builder.handle(a.x, b.y, 2);
    builder.handle(b.x, a.y, 3);
}

export function boxPoints(x1: number, y1: number, x2: number, y2: number): { xs: number[]; ys: number[] } {
    return { xs: [x1, x2, x2, x1], ys: [y1, y1, y2, y2] };
}

export function boxOutline(
    builder: GeometryBuilder,
    rect: { left: number; top: number; right: number; bottom: number },
    style: StrokeStyle
): void {
    const { left, top, right, bottom } = rect;
    const { color, width, dash } = style;
    builder.line(left, top, right, top, color, width, dash);
    builder.line(right, top, right, bottom, color, width, dash);
    builder.line(right, bottom, left, bottom, color, width, dash);
    builder.line(left, bottom, left, top, color, width, dash);
}

/** Whether two text boxes come within a pixel of each other. */
export function overlaps(p: TextPrimitive, q: TextPrimitive): boolean {
    return p.left < q.left + q.width + 1 && q.left < p.left + p.width + 1 && p.top < q.top + q.height + 1 && q.top < p.top + p.height + 1;
}

/** A ratio written short: `0`, `0.236`, `0.5`, `1.618`. */
export function ratioText(ratio: number): string {
    return String(Math.round(ratio * 1000) / 1000);
}

/** The price of a retracement level: `ratio` of the way back from the second anchor's price to the first's. */
export function fibonacciPrice(start: number, end: number, ratio: number, spacing: 'price' | 'logPrice'): number {
    if (spacing === 'price') return end + (start - end) * ratio;
    if (!(start > 0 && end > 0)) return Number.NaN;
    return Math.exp(Math.log(end) + (Math.log(start) - Math.log(end)) * ratio);
}

/**
 * The price of an extension level: `ratio` of the move from `start` to `end`, laid off from the price the move pulled
 * back to.
 */
export function fibonacciExtensionPrice(
    start: number,
    end: number,
    pullback: number,
    ratio: number,
    spacing: 'price' | 'logPrice'
): number {
    if (spacing === 'price') return pullback + (end - start) * ratio;
    if (!(start > 0 && end > 0 && pullback > 0)) return Number.NaN;
    return Math.exp(Math.log(pullback) + (Math.log(end) - Math.log(start)) * ratio);
}
