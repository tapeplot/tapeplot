import type { AnchoredVwap } from './anchoredVwap';
import type { BarSeries } from './barSeries';
import { isTextDrawing, type Drawing, type DrawingAnchor, type DrawingColor, type DrawingOf, type TextDrawing } from './drawingDocument';
import { formatDuration } from './duration';
import { positionOutcome, rewardToRisk, type PositionOutcome } from './positionOutcome';
import type { PriceChangeText } from './priceChange';
import type { RegressionFit } from './regressionFit';
import {
    SCENE_LABEL_PAD_X,
    SCENE_LABEL_PAD_Y,
    resolveDash,
    TEXT_FONT_SIZES,
    type MeasureText,
    type TextSize,
    type TextWeight
} from './sceneStyle';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * The geometry of each tool: one pure function from a drawing and the pane's coordinate functions to what is drawn, as
 * pixel-space primitives (lines, paths, fills, text boxes and handles) in CSS pixels from the pane's top-left corner.
 * The renderer draws exactly these and the hit tester tests exactly these, so what a pointer finds is what is on
 * screen. Lines are straight on screen on any scale: each anchor is placed with the pane's own price-to-y, which is
 * logarithmic on a log scale, and the line runs straight between the placed points, as scene segments do. Rays,
 * extended lines and horizontal and vertical lines are clipped to the pane.
 */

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

/** A line under the pointer is drawn this much wider, so it reads as the one a press would take. */
const HOT_EXTRA_WIDTH = 1;
/** Labels: the space between text and box, the space between a label and what it belongs to, and extra line spacing. */
const DRAWING_LABEL_PAD_X = 5;
const DRAWING_LABEL_PAD_Y = 3;
const LABEL_OFFSET = 6;
const LINE_GAP = 4;
/** The padding of a callout's outlined box and of a text note's, which has no outline, and the size of a callout's text. */
const TEXT_PADS = /* @__PURE__ */ deepFreeze({ callout: { padX: 8, padY: 6 }, textNote: { padX: 4, padY: 2 } } as const);
const CALLOUT_TEXT: TextSize = 'medium';

/** How the text a person writes is set in its box: the text's size, and lengths in CSS pixels. */
export interface DrawingTextLayout {
    size: TextSize;
    fontSize: number;
    lineHeight: number;
    padX: number;
    padY: number;
}

/** How a callout's or a text note's text is set in its box, so an editor over the box can set it the same way. */
export function drawingTextLayout(drawing: TextDrawing): DrawingTextLayout {
    const size = drawing.tool === 'textNote' ? drawing.options.size : CALLOUT_TEXT;
    return { size, fontSize: TEXT_FONT_SIZES[size], lineHeight: TEXT_FONT_SIZES[size] + LINE_GAP, ...TEXT_PADS[drawing.tool] };
}

/** An arrow's head, in CSS pixels: its length and half its breadth, each growing with the line's width. */
const ARROW_LENGTH = 7;
const ARROW_LENGTH_PER_WIDTH = 3;
const ARROW_HALF = 3;
const ARROW_HALF_PER_WIDTH = 1.5;
/** An ellipse is drawn as a closed path of this many sides at least and at most, more the larger it is. */
const ELLIPSE_MIN_SIDES = 24;
const ELLIPSE_MAX_SIDES = 720;
/** How far in from the pane's edge a handle of a line that spans the pane sits when its anchor is out of view. */
const HANDLE_EDGE_INSET = 12;
/** A Fibonacci level's label and an anchored VWAP's are written in the small label size. */
const FIB_LABEL_SIZE: TextSize = 'small';
const VWAP_LABEL_SIZE: TextSize = 'small';
/** The space between a label on a background and the line it belongs to, in CSS pixels. */
const GROUNDED_LABEL_GAP = 2;

/** A placed anchor: its slot and its point in the pane. */
interface Placed {
    slot: number;
    x: number;
    y: number;
}

/** Builds a drawing's primitives and keeps their bounding box. */
class Builder {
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

/** A box of text of `lines` at `size`, its left and top yet to be set, measured with the chart's font. */
function textBox(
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

/** A label in a chip on the pane's background, which reads over bars: the kind a line's measure and a position's levels take. */
function chipLabel(lines: string[], input: GeometryInput, ink: string): TextPrimitive {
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

/**
 * A one-line label on the pane's background, as a scene label with a background is drawn: the pane's background at full
 * strength, so no bar or line behind it shows through the text, the scene labels' padding (`SCENE_LABEL_PAD_X`,
 * `SCENE_LABEL_PAD_Y`), and no outline. The kind a Fibonacci level and an anchored VWAP write their values in.
 */
function groundedLabel(line: string, input: GeometryInput, ink: string, size: TextSize): TextPrimitive {
    const style = { ink, background: input.look.bg, border: null, padX: SCENE_LABEL_PAD_X, padY: SCENE_LABEL_PAD_Y, optional: true };
    return textBox([line], size, 'regular', input.text.measure, style, 0);
}

/** Moves a box so it lies inside the pane where it can, by the least distance. */
function keepInside(box: TextPrimitive, width: number, height: number): void {
    box.left = Math.max(0, Math.min(width - box.width, box.left));
    box.top = Math.max(0, Math.min(height - box.height, box.top));
}

/**
 * The part of the line through (x1, y1) and (x2, y2) at parameters from `t0` to `t1` (0 at the first point, 1 at the
 * second, either end may be infinite) that lies inside the box from (0, 0) to (width, height); null when none does.
 * Liang and Barsky's clip.
 */
export function clipLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    t0: number,
    t1: number,
    width: number,
    height: number
): [number, number, number, number] | null {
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

/** The part of a convex shape inside the box from (0, 0) to (width, height); no points when none is. Sutherland and Hodgman's clip. */
function clipConvex(xs: readonly number[], ys: readonly number[], width: number, height: number): { xs: number[]; ys: number[] } {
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

/** The line's color, width and dash as drawn, one pixel wider while hot. */
function stroke(
    drawing: Drawing,
    input: GeometryInput,
    showing: DrawingShowing
): { color: string; width: number; dash: readonly number[] | null } {
    const width = drawing.style.width + (showing.hot ? HOT_EXTRA_WIDTH : 0);
    return {
        color: input.look.stroke(drawing.style.color),
        width,
        dash: resolveDash(drawing.style.dash, drawing.style.width, `Drawing ${drawing.id}`)
    };
}

/** Each anchor on its slot and at its point in the pane. */
function placeAnchors(drawing: Drawing, projection: DrawingProjection): Placed[] {
    return drawing.anchors.map((anchor) => {
        const slot = projection.anchorSlot(anchor, drawing.intervalSeconds);
        return { slot, x: projection.slotX(slot), y: projection.priceY(anchor.price) };
    });
}

/** Whether every point is somewhere a pane can draw: a finite y, which a log scale gives no price at or below zero. */
const placeable = (points: readonly Placed[]): boolean => points.every((point) => Number.isFinite(point.y) && Number.isFinite(point.x));

/**
 * Whether a drawing that spans slots `from` to `to` (either way round), and may run on to the pane's edges, has any part
 * in view: the cheap test that keeps a drawing wholly out of view from costing more than its anchors' slots.
 */
function spansView(from: number, to: number, projection: DrawingProjection, runsLeft: boolean, runsRight: boolean): boolean {
    const low = Math.min(from, to) - 0.5;
    const high = Math.max(from, to) + 0.5;
    return (runsRight || high >= projection.fromSlot) && (runsLeft || low <= projection.toSlot);
}

/** The label of a line's measure: the change in price and percent, and the bars between its ends. */
function measureLines(from: Placed, to: Placed, start: DrawingAnchor, end: DrawingAnchor, input: GeometryInput): string {
    const change = input.text.change(start.price, end.price);
    const bars = Math.round(to.slot - from.slot);
    return `${change.amount}${change.percent === null ? '' : ` (${change.percent})`} · ${bars} ${Math.abs(bars) === 1 ? 'bar' : 'bars'}`;
}

/**
 * A drawing as a frame draws it, or null when it is hidden, cannot be placed on this scale (an anchor at or below zero
 * on a log scale), or lies wholly out of view, which is found from its anchors' slots alone.
 */
export function drawingGeometry(drawing: Drawing, input: GeometryInput, showing: DrawingShowing): DrawnDrawing | null {
    if (drawing.hidden) return null;
    const placed = placeAnchors(drawing, input.projection);
    const builder = new Builder();
    let priceChip: DrawingPriceChip | null = null;
    let timeChip: DrawingTimeChip | null = null;
    let outcome: PositionOutcome | null = null;
    switch (drawing.tool) {
        case 'trendLine':
        case 'ray':
        case 'extendedLine':
        case 'arrow': {
            if (!placeable(placed)) return null;
            const [a, b] = placed as [Placed, Placed];
            const leftFirst = a.x <= b.x;
            const [backward, forward] = runsOn(drawing, leftFirst);
            const runsLeft = (leftFirst && backward) || (!leftFirst && forward) || a.slot === b.slot;
            const runsRight = (leftFirst && forward) || (!leftFirst && backward) || a.slot === b.slot;
            if (!spansView(a.slot, b.slot, input.projection, runsLeft, runsRight)) return null;
            const { color, width, dash } = stroke(drawing, input, showing);
            const head = drawing.tool === 'arrow' ? arrowHead(a, b, width) : null;
            const end = head ? head.base : b;
            const clipped = clipLine(
                a.x,
                a.y,
                end.x,
                end.y,
                backward ? -Infinity : 0,
                forward ? Infinity : 1,
                input.projection.width,
                input.projection.height
            );
            if (clipped) builder.line(clipped[0], clipped[1], clipped[2], clipped[3], color, width, dash);
            if (head) builder.fill(head.xs, head.ys, color);
            if (drawing.options.measure) {
                const label = chipLabel([measureLines(a, b, drawing.anchors[0]!, drawing.anchors[1]!, input)], input, input.look.text);
                label.left = b.x + LABEL_OFFSET;
                label.top = b.y - label.height / 2;
                if (label.left + label.width > input.projection.width) label.left = b.x - LABEL_OFFSET - label.width;
                keepInside(label, input.projection.width, input.projection.height);
                builder.text(label);
            }
            if (showing.selected) {
                builder.handle(a.x, a.y, 0);
                builder.handle(b.x, b.y, 1);
            }
            break;
        }
        case 'horizontalLine': {
            const [a] = placed as [Placed];
            const { width: paneWidth, height } = input.projection;
            if (!Number.isFinite(a.y) || a.y < -drawing.style.width || a.y > height + drawing.style.width) return null;
            const { color, width, dash } = stroke(drawing, input, showing);
            builder.line(0, a.y, paneWidth, a.y, color, width, dash);
            if (drawing.options.axisLabel)
                priceChip = { price: drawing.anchors[0]!.price, text: input.text.price(drawing.anchors[0]!.price), color };
            if (showing.selected) builder.handle(Math.max(HANDLE_EDGE_INSET, Math.min(paneWidth - HANDLE_EDGE_INSET, a.x)), a.y, 0);
            break;
        }
        case 'horizontalRay': {
            const [a] = placed as [Placed];
            const { width: paneWidth, height } = input.projection;
            if (!Number.isFinite(a.y) || a.y < -drawing.style.width || a.y > height + drawing.style.width || a.x > paneWidth) return null;
            const { color, width, dash } = stroke(drawing, input, showing);
            builder.line(Math.max(0, a.x), a.y, paneWidth, a.y, color, width, dash);
            if (drawing.options.axisLabel)
                priceChip = { price: drawing.anchors[0]!.price, text: input.text.price(drawing.anchors[0]!.price), color };
            if (showing.selected) builder.handle(a.x, a.y, 0);
            break;
        }
        case 'verticalLine': {
            const [a] = placed as [Placed];
            const { width: paneWidth, height } = input.projection;
            if (a.x < -drawing.style.width || a.x > paneWidth + drawing.style.width) return null;
            const { color, width, dash } = stroke(drawing, input, showing);
            builder.line(a.x, 0, a.x, height, color, width, dash);
            if (drawing.options.axisLabel) timeChip = { x: a.x, text: input.text.time(drawing.anchors[0]!.time), color };
            const y = Number.isFinite(a.y) ? a.y : height / 2;
            if (showing.selected) builder.handle(a.x, Math.max(HANDLE_EDGE_INSET, Math.min(height - HANDLE_EDGE_INSET, y)), 0);
            break;
        }
        case 'polyline': {
            if (!placeable(placed)) return null;
            const slots = placed.map((point) => point.slot);
            if (!spansView(Math.min(...slots), Math.max(...slots), input.projection, false, false)) return null;
            const { color, width, dash } = stroke(drawing, input, showing);
            builder.path(
                placed.map((point) => point.x),
                placed.map((point) => point.y),
                color,
                width,
                dash
            );
            if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
            break;
        }
        case 'ellipse': {
            if (!placeable(placed)) return null;
            const [a, b] = placed as [Placed, Placed];
            if (!spansView(a.slot, b.slot, input.projection, false, false)) return null;
            ellipse(drawing, a, b, input, showing, builder);
            break;
        }
        case 'zone':
        case 'ruler': {
            if (!placeable(placed)) return null;
            const [a, b] = placed as [Placed, Placed];
            const extend = drawing.tool === 'zone' && drawing.options.extendRight;
            if (!spansView(a.slot, b.slot, input.projection, false, extend)) return null;
            zoneOrRuler(drawing, a, b, extend, input, showing, builder);
            break;
        }
        case 'parallelChannel': {
            if (!placeable(placed)) return null;
            const [a, b] = placed as [Placed, Placed, Placed];
            const { extendLeft, extendRight } = drawing.options;
            if (!spansView(a.slot, b.slot, input.projection, extendLeft || a.slot === b.slot, extendRight || a.slot === b.slot))
                return null;
            channel(drawing, placed, input, showing, builder);
            break;
        }
        case 'regressionChannel': {
            const [a, b] = placed as [Placed, Placed];
            regressionChannel(drawing, a, b, input, showing, builder);
            break;
        }
        case 'pitchfork': {
            if (!placeable(placed)) return null;
            pitchfork(drawing, placed, input, showing, builder);
            break;
        }
        case 'fibRetracement':
        case 'fibExtension': {
            if (!placeable(placed)) return null;
            const slots = placed.map((point) => point.slot);
            if (!spansView(Math.min(...slots), Math.max(...slots), input.projection, false, drawing.options.extendRight)) return null;
            fibonacci(drawing, placed, input, showing, builder);
            break;
        }
        case 'position': {
            if (!placeable(placed)) return null;
            const [entry, edge] = placed as [Placed, Placed, Placed];
            if (!spansView(entry.slot, edge.slot, input.projection, false, false)) return null;
            outcome = position(drawing, placed, input, showing, builder);
            break;
        }
        case 'anchoredVwap': {
            const [a] = placed as [Placed];
            if (a.slot > input.projection.toSlot + 0.5 || input.sources.lastSlot < input.projection.fromSlot - 0.5) return null;
            priceChip = anchoredVwapLine(drawing, a, input, showing, builder);
            break;
        }
        case 'callout': {
            if (!placeable(placed)) return null;
            callout(drawing, placed, input, showing, builder);
            break;
        }
        case 'textNote': {
            if (!placeable(placed)) return null;
            textNote(drawing, placed[0]!, input, showing, builder);
            break;
        }
    }
    if (builder.primitives.length === 0 && !priceChip && !timeChip) return null;
    const { left, top, right, bottom } = builder;
    return { id: drawing.id, drawing, primitives: builder.primitives, priceChip, timeChip, left, top, right, bottom, outcome };
}

/** Whether a straight line runs on to the pane's edge behind its first anchor, and past its second. */
function runsOn(
    drawing: DrawingOf<'trendLine'> | DrawingOf<'ray'> | DrawingOf<'extendedLine'> | DrawingOf<'arrow'>,
    leftFirst: boolean
): [backward: boolean, forward: boolean] {
    switch (drawing.tool) {
        case 'trendLine': {
            const { extendLeft, extendRight } = drawing.options;
            return leftFirst ? [extendLeft, extendRight] : [extendRight, extendLeft];
        }
        case 'ray':
            return [false, true];
        case 'extendedLine':
            return [true, true];
        case 'arrow':
            return [false, false];
    }
}

/**
 * The head of an arrow from `a` to `b` drawn with a line `width` wide: a triangle whose tip is at `b`, and the middle of
 * its base, where the line stops. An arrow shorter than its head has a smaller one; one with no length has none.
 */
function arrowHead(a: Placed, b: Placed, width: number): { xs: number[]; ys: number[]; base: { x: number; y: number } } | null {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) return null;
    const full = ARROW_LENGTH + ARROW_LENGTH_PER_WIDTH * width;
    const long = Math.min(full, length);
    const half = ((ARROW_HALF + ARROW_HALF_PER_WIDTH * width) * long) / full;
    const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const base = { x: b.x - dx * long, y: b.y - dy * long };
    return { xs: [b.x, base.x - dy * half, base.x + dy * half], ys: [b.y, base.y + dx * half, base.y - dx * half], base };
}

/**
 * An ellipse that touches the four sides of the box between its two anchors, filled and outlined. It is an ellipse on
 * screen on any scale. Its handles are the corners of the box, as a zone's are.
 */
function ellipse(
    drawing: DrawingOf<'ellipse'>,
    a: Placed,
    b: Placed,
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const { color, width, dash } = stroke(drawing, input, showing);
    const [cx, cy, rx, ry] = [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2];
    // Enough sides that none strays a tenth of a pixel from the curve, up to the most.
    const sides = Math.max(ELLIPSE_MIN_SIDES, Math.min(ELLIPSE_MAX_SIDES, Math.ceil(Math.PI * Math.sqrt(5 * Math.max(rx, ry)))));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < sides; i++) {
        const angle = (2 * Math.PI * i) / sides;
        xs.push(cx + rx * Math.cos(angle));
        ys.push(cy + ry * Math.sin(angle));
    }
    if (drawing.style.fill > 0) builder.fill(xs, ys, input.look.tint(color, drawing.style.fill));
    // One side past the start, so the outline's corners join there as everywhere else.
    builder.path([...xs, xs[0]!, xs[1]!], [...ys, ys[0]!, ys[1]!], color, width, dash);
    if (showing.selected) boxHandles(builder, a, b);
}

/** Handles at the corners of the box between two anchors: 0 and 1 at the anchors, 2 and 3 at the other two. */
function boxHandles(builder: Builder, a: Placed, b: Placed): void {
    builder.handle(a.x, a.y, 0);
    builder.handle(b.x, b.y, 1);
    builder.handle(a.x, b.y, 2);
    builder.handle(b.x, a.y, 3);
}

/** The four corners of the box between two points, clockwise from the first. */
function boxPoints(x1: number, y1: number, x2: number, y2: number): { xs: number[]; ys: number[] } {
    return { xs: [x1, x2, x2, x1], ys: [y1, y1, y2, y2] };
}

/** The outline of a box as four lines. */
function boxOutline(
    builder: Builder,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    width: number,
    dash: readonly number[] | null
): void {
    builder.line(x1, y1, x2, y1, color, width, dash);
    builder.line(x2, y1, x2, y2, color, width, dash);
    builder.line(x2, y2, x1, y2, color, width, dash);
    builder.line(x1, y2, x1, y1, color, width, dash);
}

/**
 * A zone: a box between its two anchors, filled at the drawing's fill strength and outlined, optionally running on to
 * the pane's right edge. A ruler: the same box tinted by direction (rising in `pos`, falling in `neg`), an arrow line
 * from the first anchor to the second, and a label of the price change and percent, the bars and the time between.
 */
function zoneOrRuler(
    drawing: DrawingOf<'zone'> | DrawingOf<'ruler'>,
    a: Placed,
    b: Placed,
    extend: boolean,
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const { look, projection } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const left = Math.min(a.x, b.x);
    const right = extend ? projection.width : Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    if (drawing.tool === 'zone') {
        const box = boxPoints(left, top, right, bottom);
        if (drawing.style.fill > 0) builder.fill(box.xs, box.ys, look.tint(color, drawing.style.fill));
        boxOutline(builder, left, top, right, bottom, color, width, dash);
    } else {
        const [start, end] = drawing.anchors as [DrawingAnchor, DrawingAnchor];
        const rising = end.price >= start.price;
        const tone = rising ? look.pos : look.neg;
        const box = boxPoints(left, top, right, bottom);
        builder.fill(box.xs, box.ys, look.tint(tone, Math.max(drawing.style.fill, 0.02)));
        builder.line(a.x, a.y, b.x, b.y, color, width, dash);
        const change = input.text.change(start.price, end.price);
        const bars = Math.round(b.slot - a.slot);
        const elapsed = formatDuration(Math.abs(end.time - start.time));
        const label = chipLabel(
            [
                `${change.amount}${change.percent === null ? '' : ` (${change.percent})`}`,
                `${bars} ${Math.abs(bars) === 1 ? 'bar' : 'bars'} · ${elapsed}`
            ],
            input,
            look.text
        );
        // Under a falling ruler's end, over a rising one's, so the label stays clear of the box.
        label.left = b.x - label.width / 2;
        label.top = rising ? b.y - LABEL_OFFSET - label.height : b.y + LABEL_OFFSET;
        keepInside(label, projection.width, projection.height);
        builder.text(label);
    }
    if (!showing.selected) return;
    if (drawing.tool === 'zone') boxHandles(builder, a, b);
    else {
        builder.handle(a.x, a.y, 0);
        builder.handle(b.x, b.y, 1);
    }
}

/**
 * A parallel channel: its base line through the first two anchors, a parallel line through the third, a dashed
 * midline halfway, and the space between filled. The offset is the third anchor's height above the base line where it
 * stands, taken in pixels, which on a log scale is a constant ratio of price. Its third handle sits at the middle of
 * the parallel line.
 */
function channel(
    drawing: DrawingOf<'parallelChannel'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const [a, b, c] = placed as [Placed, Placed, Placed];
    const { look, projection } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const dx = b.x - a.x;
    const slope = dx === 0 ? 0 : (b.y - a.y) / dx;
    const offset = c.y - (a.y + slope * (c.x - a.x));
    const leftFirst = a.x <= b.x;
    const { extendLeft, extendRight, midline } = drawing.options;
    const backward = leftFirst ? extendLeft : extendRight;
    const forward = leftFirst ? extendRight : extendLeft;
    const t0 = backward ? -Infinity : 0;
    const t1 = forward ? Infinity : 1;
    const { width: paneWidth, height } = projection;
    // Lines clipped to a band taller than the pane, so the fill between them keeps its corners where a line leaves the pane.
    const base = clipLine(a.x, a.y, b.x, b.y, t0, t1, paneWidth, height);
    const parallel = clipLine(a.x, a.y + offset, b.x, b.y + offset, t0, t1, paneWidth, height);
    if (drawing.style.fill > 0) {
        // The band between the lines over the run of slots they span, cut to the pane's width.
        const span = clipLine(a.x, 0, b.x, 0, t0, t1, paneWidth, 1);
        if (span) {
            const [x1, , x2] = span;
            const yAt = (x: number, shift: number): number => a.y + slope * (x - a.x) + shift;
            builder.fill(
                [x1, x2, x2, x1],
                [yAt(x1, 0), yAt(x2, 0), yAt(x2, offset), yAt(x1, offset)],
                look.tint(color, drawing.style.fill)
            );
        }
    }
    if (base) builder.line(base[0], base[1], base[2], base[3], color, width, dash);
    if (parallel) builder.line(parallel[0], parallel[1], parallel[2], parallel[3], color, width, dash);
    if (midline) {
        const middle = clipLine(a.x, a.y + offset / 2, b.x, b.y + offset / 2, t0, t1, paneWidth, height);
        if (middle)
            builder.line(
                middle[0],
                middle[1],
                middle[2],
                middle[3],
                color,
                drawing.style.width,
                resolveDash('dashed', drawing.style.width, `Drawing ${drawing.id}`)
            );
    }
    if (showing.selected) {
        builder.handle(a.x, a.y, 0);
        builder.handle(b.x, b.y, 1);
        builder.handle((a.x + b.x) / 2, (a.y + b.y) / 2 + offset, 2);
    }
}

/**
 * A regression channel: the line that best fits the closes of the bars between its two anchors' times (see
 * `RegressionFit`), dashed, a parallel line `deviations` standard deviations to either side, and the space between
 * filled. The anchors' prices are not read. Only bars that are loaded are fitted, so the channel ends at the last bar
 * there is, which during a replay is the bar at the cursor; one whose first bar is not loaded, or that starts after the
 * last one, is not drawn. One bar alone has a level line across it. Its handles sit on the line, at its ends.
 */
function regressionChannel(
    drawing: DrawingOf<'regressionChannel'>,
    a: Placed,
    b: Placed,
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const { projection, sources, look } = input;
    const { deviations, extendLeft, extendRight } = drawing.options;
    const from = Math.round(Math.min(a.slot, b.slot));
    const to = Math.round(Math.max(a.slot, b.slot));
    // Out of view by the slots alone, before anything is fitted.
    if (from < 0 || from > sources.lastSlot || !spansView(from, Math.min(to, sources.lastSlot), projection, extendLeft, extendRight))
        return;
    const fit = sources.regression(drawing, from, to);
    if (!fit || fit.lastBar < from) return;
    const last = fit.lastBar;
    const { color, width, dash } = stroke(drawing, input, showing);
    const [start, end] = last === from ? [from - 0.5, from + 0.5] : [from, last];
    const [x1, x2] = [projection.slotX(start), projection.slotX(end)];
    const yAt = (slot: number, away: number): number => projection.priceY(fit.price(slot, away));
    const levels = [deviations, 0, -deviations].map((away) => ({ away, y1: yAt(start, away), y2: yAt(end, away) }));
    if (!levels.every(({ y1, y2 }) => Number.isFinite(y1) && Number.isFinite(y2))) return;
    const [t0, t1] = [extendLeft ? -Infinity : 0, extendRight ? Infinity : 1];
    if (drawing.style.fill > 0) {
        const span = clipLine(x1, 0, x2, 0, t0, t1, projection.width, 1);
        if (span) {
            const [upper, , lower] = levels as [(typeof levels)[0], (typeof levels)[0], (typeof levels)[0]];
            const along = ({ y1, y2 }: { y1: number; y2: number }, x: number): number => y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
            const shape = clipConvex(
                [span[0], span[2], span[2], span[0]],
                [along(upper, span[0]), along(upper, span[2]), along(lower, span[2]), along(lower, span[0])],
                projection.width,
                projection.height
            );
            if (shape.xs.length > 0) builder.fill(shape.xs, shape.ys, look.tint(color, drawing.style.fill));
        }
    }
    const dashed = resolveDash('dashed', drawing.style.width, `Drawing ${drawing.id}`);
    for (const { away, y1, y2 } of levels) {
        const line = clipLine(x1, y1, x2, y2, t0, t1, projection.width, projection.height);
        if (line) builder.line(...line, color, away === 0 ? drawing.style.width : width, away === 0 ? dashed : dash);
    }
    if (showing.selected) {
        // An anchor past the last bar has its handle at the end of the line, where the channel stops.
        for (const [handle, anchor] of [a, b].entries()) {
            const slot = Math.min(last, Math.round(anchor.slot));
            builder.handle(projection.slotX(slot), yAt(slot, 0), handle);
        }
    }
}

/**
 * Andrews' pitchfork: a median line from the first anchor through the middle of the other two, a line parallel to it
 * from each of those, all to the pane's edge, a line joining the two, and the space between the outer lines filled.
 * `innerLines` adds a dashed line halfway between the median and each side. The middle is taken on screen, so on a log
 * scale the median still runs halfway between the sides. With the first anchor on that middle the lines have no
 * direction, and only the joining line is drawn.
 */
function pitchfork(
    drawing: DrawingOf<'pitchfork'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const [a, b, c] = placed as [Placed, Placed, Placed];
    const { projection, look } = input;
    const { width: paneWidth, height } = projection;
    const middle = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
    const [dx, dy] = [middle.x - a.x, middle.y - a.y];
    if (!spansView(Math.min(a.slot, b.slot, c.slot), Math.max(a.slot, b.slot, c.slot), projection, dx < 0, dx > 0)) return;
    const { color, width, dash } = stroke(drawing, input, showing);
    const run = (from: { x: number; y: number }, lineWidth: number, pattern: readonly number[] | null): void => {
        const line = clipLine(from.x, from.y, from.x + dx, from.y + dy, 0, Infinity, paneWidth, height);
        if (line) builder.line(...line, color, lineWidth, pattern);
    };
    const length = Math.hypot(dx, dy);
    if (length > 0) {
        if (drawing.style.fill > 0) {
            // Far enough along to leave the pane from wherever the outer lines start.
            const reach = (paneWidth + height + Math.hypot(b.x, b.y) + Math.hypot(c.x, c.y)) / length;
            const shape = clipConvex(
                [b.x, b.x + dx * reach, c.x + dx * reach, c.x],
                [b.y, b.y + dy * reach, c.y + dy * reach, c.y],
                paneWidth,
                height
            );
            if (shape.xs.length > 0) builder.fill(shape.xs, shape.ys, look.tint(color, drawing.style.fill));
        }
        run(a, width, dash);
        run(b, width, dash);
        run(c, width, dash);
        if (drawing.options.innerLines) {
            const dashed = resolveDash('dashed', drawing.style.width, `Drawing ${drawing.id}`);
            for (const side of [b, c]) run({ x: (side.x + middle.x) / 2, y: (side.y + middle.y) / 2 }, drawing.style.width, dashed);
        }
    }
    const joining = clipLine(b.x, b.y, c.x, c.y, 0, 1, paneWidth, height);
    if (joining) builder.line(...joining, color, width, dash);
    if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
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

/**
 * A Fibonacci retracement: a line across the two anchors' slots at each visible level, from the second anchor's price
 * (level 0) back towards the first's (level 1). A Fibonacci extension: the same levels laid off from its third anchor,
 * the pullback (level 0), by the move from the first anchor to the second (level 1 is a move as long), across the
 * slots of the second and third. A level whose price cannot be placed on the scale (at or below zero on a log scale) is
 * not drawn. With a fill, alternate bands between levels are tinted.
 *
 * With `labels`, each level's label is one piece on a background, "ratio  price". It sits left of the levels' left end,
 * centered on its line, when the whole label fits inside the pane there; otherwise just inside the left end, above its
 * line. Labels are placed 0 and 1 first, then the rest in the order of the level list, and one that would overlap a
 * label already kept (or lie wholly outside the pane) is left out, so no two ever overlap.
 */
function fibonacci(
    drawing: DrawingOf<'fibRetracement'> | DrawingOf<'fibExtension'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const { look, projection, text } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const { levels, extendRight, labels, spacing } = drawing.options;
    const priceAt = levelPrices(drawing);
    // Across the last two anchors: a retracement's only two, an extension's move's end and pullback.
    const [p, q] = placed.slice(-2) as [Placed, Placed];
    const left = Math.min(p.x, q.x);
    const right = extendRight ? projection.width : Math.max(p.x, q.x);
    const x1 = Math.max(0, left);
    const x2 = Math.min(projection.width, right);
    // The diagonal from each anchor to the next, faint and dashed, shows which way the move went.
    for (let i = 1; i < placed.length; i++) {
        const [from, to] = [placed[i - 1]!, placed[i]!];
        const diagonal = clipLine(from.x, from.y, to.x, to.y, 0, 1, projection.width, projection.height);
        if (diagonal) builder.line(...diagonal, look.tint(color, 0.5), 1, resolveDash('dashed', 1, `Drawing ${drawing.id}`));
    }
    const shown = levels
        .filter((level) => level.visible)
        .map((level) => ({ ratio: level.ratio, price: priceAt(level.ratio, spacing) }))
        .map((level) => ({ ...level, y: projection.priceY(level.price) }))
        .filter((level) => Number.isFinite(level.y));
    if (drawing.style.fill > 0 && x2 > x1) {
        const sorted = shown.slice().sort((p, q) => p.ratio - q.ratio);
        for (let i = 0; i + 1 < sorted.length; i += 2) {
            const yA = sorted[i]!.y;
            const yB = sorted[i + 1]!.y;
            builder.fill([x1, x2, x2, x1], [yA, yA, yB, yB], look.tint(color, drawing.style.fill));
        }
    }
    for (const level of shown) {
        if (x2 > x1 && level.y >= -width && level.y <= projection.height + width)
            builder.line(x1, level.y, x2, level.y, color, width, dash);
    }
    if (labels) {
        // The ends first, then the list's order; a label that would cover one placed is left out.
        const order = shown.slice().sort((p, q) => rank(p.ratio) - rank(q.ratio));
        const kept: TextPrimitive[] = [];
        for (const level of order) {
            const label = groundedLabel(
                `${ratioText(level.ratio)}  ${text.price(level.price)}`,
                input,
                look.ink(drawing.style.color),
                FIB_LABEL_SIZE
            );
            // Left of the levels, beside its line, when all of it fits in the pane there; otherwise inside, above its line.
            label.left = left - label.width - GROUNDED_LABEL_GAP;
            label.top = level.y - label.height / 2;
            if (!(label.left >= 0 && label.top >= 0 && label.top + label.height <= projection.height)) {
                label.left = left + GROUNDED_LABEL_GAP;
                label.top = level.y - width / 2 - GROUNDED_LABEL_GAP - label.height;
            }
            const off =
                label.top + label.height < 0 ||
                label.top > projection.height ||
                label.left + label.width < 0 ||
                label.left > projection.width;
            if (off || kept.some((other) => overlaps(other, label))) continue;
            kept.push(label);
            builder.text(label);
        }
    }
    if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
}

/** The price of a retracement's or an extension's level. */
function levelPrices(
    drawing: DrawingOf<'fibRetracement'> | DrawingOf<'fibExtension'>
): (ratio: number, spacing: 'price' | 'logPrice') => number {
    const prices = drawing.anchors.map((anchor) => anchor.price);
    if (drawing.tool === 'fibRetracement') {
        const [start, end] = prices as [number, number];
        return (ratio, spacing) => fibonacciPrice(start, end, ratio, spacing);
    }
    const [start, end, pullback] = prices as [number, number, number];
    return (ratio, spacing) => fibonacciExtensionPrice(start, end, pullback, ratio, spacing);
}

/** The order levels' labels are placed in: the move's ends (0 and 1) before the rest. */
const rank = (ratio: number): number => (ratio === 0 || ratio === 1 ? 0 : 1);

/** Whether two text boxes come within a pixel of each other. */
export function overlaps(p: TextPrimitive, q: TextPrimitive): boolean {
    return p.left < q.left + q.width + 1 && q.left < p.left + p.width + 1 && p.top < q.top + q.height + 1 && q.top < p.top + p.height + 1;
}

/** The words of a position's outcome, for its label. */
function outcomeText(outcome: PositionOutcome): string {
    switch (outcome.kind) {
        case 'pending':
            return 'Entry bar not loaded';
        case 'open':
            return outcome.expired ? 'Neither reached' : 'Open';
        case 'target':
            return 'Target first';
        case 'stop':
            return 'Stop first';
        case 'ambiguous':
            return 'Both in one bar: order unknown';
    }
}

/**
 * A position: the target zone (`pos`) and the stop zone (`neg`) from the entry to the right edge, the entry line in the
 * drawing's color, and labels: the target and the stop each with its price, distance and percent, and the
 * reward-to-risk ratio with what happened. What happened is read from the bars from the entry bar on (see
 * `positionOutcome`) and drawn so it reads at a glance: the part from the entry to the bar that decided it is tinted
 * again in the zone that was reached (both, for a bar that reached both), with a dashed line from the entry to where it
 * was reached; an open position is tinted again through the last bar read.
 */
function position(
    drawing: DrawingOf<'position'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): PositionOutcome | null {
    const { look, projection, sources } = input;
    const [entryAt, stopAt, targetAt] = placed as [Placed, Placed, Placed];
    const [entry, stop, target] = drawing.anchors as [DrawingAnchor, DrawingAnchor, DrawingAnchor];
    const { color, width, dash } = stroke(drawing, input, showing);
    const half = projection.slotWidth / 2;
    const left = entryAt.x - half;
    const right = Math.max(left + projection.slotWidth, stopAt.x + half);
    const fill = drawing.style.fill;
    const zone = (y: number, tone: string, opacity: number, to: number): void => {
        const box = boxPoints(left, entryAt.y, to, y);
        builder.fill(box.xs, box.ys, look.tint(tone, opacity));
    };
    zone(targetAt.y, look.pos, fill, right);
    zone(stopAt.y, look.neg, fill, right);
    const long = stop.price < entry.price;
    let outcome: PositionOutcome | null = null;
    const valid = stop.price !== entry.price && (long ? target.price > entry.price : target.price < entry.price);
    if (valid && drawing.options.outcome && sources.bars) {
        const entryBar = Math.round(entryAt.slot);
        const endBar = Math.max(entryBar, Math.round(stopAt.slot));
        outcome = positionOutcome(
            { side: long ? 'long' : 'short', entryBar, endBar, stop: stop.price, target: target.price },
            sources.bars
        );
        if (outcome.bar !== null) {
            const until = Math.min(right, projection.slotX(outcome.bar) + half);
            const realized = Math.min(0.5, fill * 1.6 + 0.04);
            if (outcome.kind === 'target' || outcome.kind === 'ambiguous') zone(targetAt.y, look.pos, realized, until);
            if (outcome.kind === 'stop' || outcome.kind === 'ambiguous') zone(stopAt.y, look.neg, realized, until);
            if (outcome.kind === 'open') {
                const close = sources.bars.close[outcome.bar]!;
                const closeY = projection.priceY(close);
                if (Number.isFinite(closeY)) zone(closeY, close >= entry.price === long ? look.pos : look.neg, realized, until);
            }
            if (outcome.kind === 'target' || outcome.kind === 'stop') {
                const reachedY = outcome.kind === 'target' ? targetAt.y : stopAt.y;
                builder.line(
                    entryAt.x,
                    entryAt.y,
                    projection.slotX(outcome.bar),
                    reachedY,
                    look.tint(look.text, 0.6),
                    1,
                    resolveDash('dashed', 1, `Drawing ${drawing.id}`)
                );
            }
        }
    }
    builder.line(left, entryAt.y, right, entryAt.y, color, width, dash);
    builder.line(left, targetAt.y, right, targetAt.y, look.tint(look.pos, 0.7), 1, null);
    builder.line(left, stopAt.y, right, stopAt.y, look.tint(look.neg, 0.7), 1, null);
    const distance = (price: number, name: string): string => {
        const change = input.text.change(entry.price, price);
        return `${name} ${input.text.price(price)} · ${change.amount}${change.percent === null ? '' : ` (${change.percent})`}`;
    };
    const targetLabel = chipLabel([distance(target.price, 'Target')], input, look.ink(drawing.style.color));
    const stopLabel = chipLabel([distance(stop.price, 'Stop')], input, look.ink(drawing.style.color));
    // Outside the box, beyond each level, where the bars are least likely to be.
    const outward = (label: TextPrimitive, y: number, above: boolean): void => {
        label.left = left;
        label.top = above ? y - label.height - 2 : y + 2;
        keepInside(label, projection.width, projection.height);
        builder.text(label);
    };
    outward(targetLabel, targetAt.y, targetAt.y < entryAt.y);
    outward(stopLabel, stopAt.y, stopAt.y < entryAt.y);
    if (valid) {
        const ratio = rewardToRisk(entry.price, stop.price, target.price);
        const summary = `R:R ${ratio.toFixed(2)}${outcome ? ` · ${outcomeText(outcome)}` : ''}`;
        const center = chipLabel([summary], input, look.text);
        center.left = right - center.width;
        // On the entry line, on the stop's side, inside the box where there is room.
        center.top = long ? entryAt.y + 2 : entryAt.y - center.height - 2;
        keepInside(center, projection.width, projection.height);
        builder.text(center);
    }
    if (showing.selected) {
        builder.handle(entryAt.x, entryAt.y, 0);
        builder.handle(left, stopAt.y, 1);
        builder.handle(left, targetAt.y, 2);
        builder.handle(right, entryAt.y, 3);
    }
    return outcome;
}

/**
 * An anchored VWAP: a line through the value at each slot in view from the anchor's bar to the last bar, with a tick at
 * the anchor. An anchor outside the loaded bars draws nothing until its bar loads: the value would be wrong without
 * every bar from the anchor on.
 *
 * With `label`, the value at the line's last drawn point is written in a label on a background ending at that point, or at the
 * pane's right edge where the line runs on past it. It sits above or below the line's last stretch, on the side with
 * more room, clear of the line there; a side whose label would leave the pane or cover the last-price tag's rows
 * (`DrawingSources.lastPriceBand`) gives way to the other, and where both do, the label keeps the roomier side, moved
 * inside the pane. While the drawing is selected or under the pointer, the latest value is also returned as a chip for
 * the price axis, so a resting chart keeps a quiet axis.
 */
function anchoredVwapLine(
    drawing: DrawingOf<'anchoredVwap'>,
    a: Placed,
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): DrawingPriceChip | null {
    const { projection, sources, look, text } = input;
    const anchorBar = Math.round(a.slot);
    const vwap = sources.vwap(drawing, anchorBar);
    if (!vwap || vwap.lastBar < anchorBar) return null;
    const { color, width, dash } = stroke(drawing, input, showing);
    const from = Math.max(anchorBar, Math.floor(projection.fromSlot));
    const to = Math.min(vwap.lastBar, Math.ceil(projection.toSlot));
    const xs: number[] = [];
    const ys: number[] = [];
    // Where bars are packed closer than a pixel, one point a pixel column is as much as the line can show.
    const step = Math.max(1, Math.floor(1 / projection.slotWidth));
    for (let bar = from; bar <= to; bar += step) {
        const y = projection.priceY(vwap.value(bar));
        if (!Number.isFinite(y)) continue;
        xs.push(projection.slotX(bar));
        ys.push(y);
    }
    const lastY = projection.priceY(vwap.value(to));
    if (to > from && (to - from) % step !== 0 && Number.isFinite(lastY)) {
        xs.push(projection.slotX(to));
        ys.push(lastY);
    }
    builder.path(xs, ys, color, width, dash);
    const startY = projection.priceY(vwap.value(anchorBar));
    if (Number.isFinite(startY)) builder.line(a.x, startY - 6, a.x, startY + 6, color, width, null);
    const count = xs.length;
    if (drawing.options.label && count > 0 && xs[count - 1]! >= 0) {
        const value = vwap.value(to);
        const label = groundedLabel(`VWAP ${text.price(value)}`, input, look.ink(drawing.style.color), VWAP_LABEL_SIZE);
        placeVwapLabel(label, xs, ys, width, projection, sources.lastPriceBand ?? null);
        builder.text(label);
    }
    if (showing.selected && Number.isFinite(startY)) builder.handle(a.x, startY, 0);
    const last = vwap.value(vwap.lastBar);
    if (!(showing.selected || showing.hot) || !Number.isFinite(projection.priceY(last))) return null;
    return { price: last, text: text.price(last), color };
}

/** Places an anchored VWAP's label by the line's last drawn point (see `anchoredVwapLine`). */
function placeVwapLabel(
    label: TextPrimitive,
    xs: readonly number[],
    ys: readonly number[],
    lineWidth: number,
    projection: DrawingProjection,
    band: { top: number; bottom: number } | null
): void {
    const { width: paneWidth, height } = projection;
    const right = Math.min(paneWidth, xs[xs.length - 1]!);
    label.left = Math.max(0, right - label.width);
    // The line's highest and lowest points under the label, which it keeps clear of: each stretch of the line that
    // runs under the label, cut at the label's edges.
    const labelRight = label.left + label.width;
    let high = Infinity;
    let low = -Infinity;
    const take = (y: number): void => {
        high = Math.min(high, y);
        low = Math.max(low, y);
    };
    for (let i = xs.length - 2; i >= 0; i--) {
        const x0 = xs[i]!;
        const x1 = xs[i + 1]!;
        if (x1 < label.left) break;
        if (x0 > labelRight) continue;
        const at = (x: number): number => ys[i]! + ((ys[i + 1]! - ys[i]!) * (x - x0)) / (x1 - x0);
        take(at(Math.max(x0, label.left)));
        take(at(Math.min(x1, labelRight)));
    }
    // A line of one point, in view, has only that point under the label.
    if (high > low) take(ys[ys.length - 1]!);
    const gap = lineWidth / 2 + GROUNDED_LABEL_GAP;
    const above = high - gap - label.height;
    const below = low + gap;
    const roomAbove = high;
    const roomBelow = height - low;
    const fits = (top: number): boolean =>
        top >= 0 && top + label.height <= height && !(band && top < band.bottom && top + label.height > band.top);
    const [first, second] = roomAbove >= roomBelow ? [above, below] : [below, above];
    label.top = fits(first) ? first : fits(second) ? second : first;
    keepInside(label, paneWidth, height);
}

/**
 * A callout: its text in a box whose top-left corner is the second anchor, sized to the text, joined to the first anchor
 * by a pointer line to the nearest point of the box. The box never yields to other labels.
 */
function callout(
    drawing: DrawingOf<'callout'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: Builder
): void {
    const [point, corner] = placed as [Placed, Placed];
    const { color, width, dash } = stroke(drawing, input, showing);
    const box = writtenBox(drawing, corner, input, input.look.text, color);
    const nearX = Math.max(box.left, Math.min(box.left + box.width, point.x));
    const nearY = Math.max(box.top, Math.min(box.top + box.height, point.y));
    if (nearX !== point.x || nearY !== point.y) builder.line(point.x, point.y, nearX, nearY, color, width, dash);
    builder.text(box);
    if (showing.selected) {
        builder.handle(point.x, point.y, 0);
        builder.handle(box.left, box.top, 1);
    }
}

/** The box of the text a person wrote, its top-left corner at `corner`, sized to the text. It never yields to other labels. */
function writtenBox(drawing: TextDrawing, corner: Placed, input: GeometryInput, ink: string, border: string | null): TextPrimitive {
    const { size, padX, padY } = drawingTextLayout(drawing);
    const style = { ink, background: input.look.bg, border, padX, padY, optional: false };
    const box = textBox(drawing.options.text.split('\n'), size, 'regular', input.text.measure, style);
    box.left = corner.x;
    box.top = corner.y;
    return box;
}

/**
 * A text note: its text in the drawing's color on the pane's background, with no outline and no pointer, its top-left
 * corner at the anchor. While it is hot it has an outline, so it reads as the one a press would take.
 */
function textNote(drawing: DrawingOf<'textNote'>, corner: Placed, input: GeometryInput, showing: DrawingShowing, builder: Builder): void {
    const { look, projection } = input;
    const { color } = stroke(drawing, input, showing);
    const box = writtenBox(drawing, corner, input, look.ink(drawing.style.color), showing.hot ? color : null);
    if (box.left > projection.width || box.left + box.width < 0 || box.top > projection.height || box.top + box.height < 0) return;
    builder.text(box);
    if (showing.selected) builder.handle(box.left, box.top, 0);
}

/** The box of a callout's or a text note's text in pane pixels, for an editor placed over it; null when it is not drawn. */
export function drawingTextBox(drawn: DrawnDrawing): { left: number; top: number; width: number; height: number } | null {
    if (!isTextDrawing(drawn.drawing)) return null;
    for (const primitive of drawn.primitives) {
        if (primitive.kind === 'text' && !primitive.optional)
            return { left: primitive.left, top: primitive.top, width: primitive.width, height: primitive.height };
    }
    return null;
}

/**
 * Keeps the labels of a frame's drawings clear of each other: going through the drawings in the order given (the
 * selected one first, then from the top of the drawing order down), a label that may be left out is removed where it
 * would cover a label kept before it. A callout's box and a text note are always kept and so keep labels off them. The drawings'
 * primitives are changed in place, so what is drawn and hit is what is kept.
 */
export function layOutDrawingLabels(drawn: readonly DrawnDrawing[]): void {
    const kept: TextPrimitive[] = [];
    for (const drawing of drawn) {
        for (const primitive of drawing.primitives) if (primitive.kind === 'text' && !primitive.optional) kept.push(primitive);
    }
    for (const drawing of drawn) {
        const { primitives } = drawing;
        let write = 0;
        for (let read = 0; read < primitives.length; read++) {
            const primitive = primitives[read]!;
            if (primitive.kind === 'text' && primitive.optional) {
                if (kept.some((other) => overlaps(other, primitive))) continue;
                kept.push(primitive);
            }
            primitives[write++] = primitive;
        }
        primitives.length = write;
    }
}
