import type { DrawingAnchor, DrawingOf, TextDrawing } from './drawingDocument';
import {
    GROUNDED_LABEL_GAP,
    HANDLE_EDGE_INSET,
    LABEL_OFFSET,
    boxHandles,
    boxOutline,
    boxPoints,
    chipLabel,
    clipConvex,
    clipLine,
    drawingTextLayout,
    fibonacciExtensionPrice,
    fibonacciPrice,
    groundedLabel,
    keepInside,
    overlaps,
    placeable,
    ratioText,
    spansView,
    stroke,
    textBox,
    type DrawingPriceChip,
    type DrawingProjection,
    type DrawingShowing,
    type DrawingTimeChip,
    type GeometryBuilder,
    type GeometryInput,
    type Placed,
    type TextPrimitive
} from './drawingGeometryTypes';
import { formatDuration } from './duration';
import { positionOutcome, rewardToRisk, type PositionOutcome } from './positionOutcome';
import { resolveDash, type TextSize } from './sceneStyle';

const ARROW_LENGTH = 7;
const ARROW_LENGTH_PER_WIDTH = 3;
const ARROW_HALF = 3;
const ARROW_HALF_PER_WIDTH = 1.5;
const ELLIPSE_MIN_SIDES = 24;
const ELLIPSE_MAX_SIDES = 720;
const FIB_LABEL_SIZE: TextSize = 'small';
const VWAP_LABEL_SIZE: TextSize = 'small';

export interface ToolGeometryResult {
    priceChip?: DrawingPriceChip | null;
    timeChip?: DrawingTimeChip | null;
    outcome?: PositionOutcome | null;
}

function measureLines(from: Placed, to: Placed, start: DrawingAnchor, end: DrawingAnchor, input: GeometryInput): string {
    const change = input.text.change(start.price, end.price);
    const bars = Math.round(to.slot - from.slot);
    return `${change.amount}${change.percent === null ? '' : ` (${change.percent})`} · ${bars} ${Math.abs(bars) === 1 ? 'bar' : 'bars'}`;
}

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

export function straightLineGeometry(
    drawing: DrawingOf<'trendLine'> | DrawingOf<'ray'> | DrawingOf<'extendedLine'> | DrawingOf<'arrow'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const [a, b] = placed as [Placed, Placed];
    const leftFirst = a.x <= b.x;
    const [backward, forward] = runsOn(drawing, leftFirst);
    const runsLeft = (leftFirst && backward) || (!leftFirst && forward) || a.slot === b.slot;
    const runsRight = (leftFirst && forward) || (!leftFirst && backward) || a.slot === b.slot;
    if (!spansView(a.slot, b.slot, input.projection, runsLeft, runsRight)) return false;
    const { color, width, dash } = stroke(drawing, input, showing);
    const head = drawing.tool === 'arrow' ? arrowHead(a, b, width) : null;
    const end = head ? head.base : b;
    const clipped = clipLine(
        { x1: a.x, y1: a.y, x2: end.x, y2: end.y },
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
    return true;
}

export function horizontalLineGeometry(
    drawing: DrawingOf<'horizontalLine'> | DrawingOf<'horizontalRay'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): ToolGeometryResult | null {
    const [a] = placed as [Placed];
    const { width: paneWidth, height } = input.projection;
    const isRay = drawing.tool === 'horizontalRay';
    if (!Number.isFinite(a.y) || a.y < -drawing.style.width || a.y > height + drawing.style.width || (isRay && a.x > paneWidth)) {
        return null;
    }
    const { color, width, dash } = stroke(drawing, input, showing);
    builder.line(isRay ? Math.max(0, a.x) : 0, a.y, paneWidth, a.y, color, width, dash);
    const priceChip = drawing.options.axisLabel
        ? { price: drawing.anchors[0]!.price, text: input.text.price(drawing.anchors[0]!.price), color }
        : null;
    if (showing.selected) {
        const handleX = isRay ? a.x : Math.max(HANDLE_EDGE_INSET, Math.min(paneWidth - HANDLE_EDGE_INSET, a.x));
        builder.handle(handleX, a.y, 0);
    }
    return { priceChip };
}

export function verticalLineGeometry(
    drawing: DrawingOf<'verticalLine'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): ToolGeometryResult | null {
    const [a] = placed as [Placed];
    const { width: paneWidth, height } = input.projection;
    if (a.x < -drawing.style.width || a.x > paneWidth + drawing.style.width) return null;
    const { color, width, dash } = stroke(drawing, input, showing);
    builder.line(a.x, 0, a.x, height, color, width, dash);
    const timeChip = drawing.options.axisLabel ? { x: a.x, text: input.text.time(drawing.anchors[0]!.time), color } : null;
    const y = Number.isFinite(a.y) ? a.y : height / 2;
    if (showing.selected) builder.handle(a.x, Math.max(HANDLE_EDGE_INSET, Math.min(height - HANDLE_EDGE_INSET, y)), 0);
    return { timeChip };
}

export function polylineGeometry(
    drawing: DrawingOf<'polyline'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const slots = placed.map((point) => point.slot);
    if (!spansView(Math.min(...slots), Math.max(...slots), input.projection, false, false)) return false;
    const { color, width, dash } = stroke(drawing, input, showing);
    builder.path(
        placed.map((point) => point.x),
        placed.map((point) => point.y),
        color,
        width,
        dash
    );
    if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
    return true;
}

export function ellipseGeometry(
    drawing: DrawingOf<'ellipse'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const [a, b] = placed as [Placed, Placed];
    if (!spansView(a.slot, b.slot, input.projection, false, false)) return false;
    const { color, width, dash } = stroke(drawing, input, showing);
    const [cx, cy, rx, ry] = [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2];
    const sides = Math.max(ELLIPSE_MIN_SIDES, Math.min(ELLIPSE_MAX_SIDES, Math.ceil(Math.PI * Math.sqrt(5 * Math.max(rx, ry)))));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < sides; i++) {
        const angle = (2 * Math.PI * i) / sides;
        xs.push(cx + rx * Math.cos(angle));
        ys.push(cy + ry * Math.sin(angle));
    }
    if (drawing.style.fill > 0) builder.fill(xs, ys, input.look.tint(color, drawing.style.fill));
    builder.path([...xs, xs[0]!, xs[1]!], [...ys, ys[0]!, ys[1]!], color, width, dash);
    if (showing.selected) boxHandles(builder, a, b);
    return true;
}

export function zoneOrRulerGeometry(
    drawing: DrawingOf<'zone'> | DrawingOf<'ruler'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const [a, b] = placed as [Placed, Placed];
    const extend = drawing.tool === 'zone' && drawing.options.extendRight;
    if (!spansView(a.slot, b.slot, input.projection, false, extend)) return false;

    const { look, projection } = input;
    const style = stroke(drawing, input, showing);
    const left = Math.min(a.x, b.x);
    const right = extend ? projection.width : Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    if (drawing.tool === 'zone') {
        const box = boxPoints(left, top, right, bottom);
        if (drawing.style.fill > 0) builder.fill(box.xs, box.ys, look.tint(style.color, drawing.style.fill));
        boxOutline(builder, { left, top, right, bottom }, style);
    } else {
        const [start, end] = drawing.anchors as [DrawingAnchor, DrawingAnchor];
        const rising = end.price >= start.price;
        const tone = rising ? look.pos : look.neg;
        const box = boxPoints(left, top, right, bottom);
        builder.fill(box.xs, box.ys, look.tint(tone, Math.max(drawing.style.fill, 0.02)));
        builder.line(a.x, a.y, b.x, b.y, style.color, style.width, style.dash);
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
        label.left = b.x - label.width / 2;
        label.top = rising ? b.y - LABEL_OFFSET - label.height : b.y + LABEL_OFFSET;
        keepInside(label, projection.width, projection.height);
        builder.text(label);
    }
    if (!showing.selected) return true;
    if (drawing.tool === 'zone') boxHandles(builder, a, b);
    else {
        builder.handle(a.x, a.y, 0);
        builder.handle(b.x, b.y, 1);
    }
    return true;
}

export function parallelChannelGeometry(
    drawing: DrawingOf<'parallelChannel'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const [a, b, c] = placed as [Placed, Placed, Placed];
    const { extendLeft, extendRight, midline } = drawing.options;
    if (!spansView(a.slot, b.slot, input.projection, extendLeft || a.slot === b.slot, extendRight || a.slot === b.slot)) return false;

    const { look, projection } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const dx = b.x - a.x;
    const slope = dx === 0 ? 0 : (b.y - a.y) / dx;
    const offset = c.y - (a.y + slope * (c.x - a.x));
    const leftFirst = a.x <= b.x;
    const t0 = (leftFirst ? extendLeft : extendRight) ? -Infinity : 0;
    const t1 = (leftFirst ? extendRight : extendLeft) ? Infinity : 1;
    const { width: paneWidth, height } = projection;

    const base = clipLine({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }, t0, t1, paneWidth, height);
    const parallel = clipLine({ x1: a.x, y1: a.y + offset, x2: b.x, y2: b.y + offset }, t0, t1, paneWidth, height);
    if (drawing.style.fill > 0) {
        const span = clipLine({ x1: a.x, y1: 0, x2: b.x, y2: 0 }, t0, t1, paneWidth, 1);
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
        const middle = clipLine({ x1: a.x, y1: a.y + offset / 2, x2: b.x, y2: b.y + offset / 2 }, t0, t1, paneWidth, height);
        if (middle) {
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
    }
    if (showing.selected) {
        builder.handle(a.x, a.y, 0);
        builder.handle(b.x, b.y, 1);
        builder.handle((a.x + b.x) / 2, (a.y + b.y) / 2 + offset, 2);
    }
    return true;
}

export function regressionChannelGeometry(
    drawing: DrawingOf<'regressionChannel'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): void {
    const [a, b] = placed as [Placed, Placed];
    const { projection, sources, look } = input;
    const { deviations, extendLeft, extendRight } = drawing.options;
    const from = Math.round(Math.min(a.slot, b.slot));
    const to = Math.round(Math.max(a.slot, b.slot));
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
        const span = clipLine({ x1, y1: 0, x2, y2: 0 }, t0, t1, projection.width, 1);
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
        const line = clipLine({ x1, y1, x2, y2 }, t0, t1, projection.width, projection.height);
        if (line) builder.line(...line, color, away === 0 ? drawing.style.width : width, away === 0 ? dashed : dash);
    }
    if (showing.selected) {
        for (const [handle, anchor] of [a, b].entries()) {
            const slot = Math.min(last, Math.round(anchor.slot));
            builder.handle(projection.slotX(slot), yAt(slot, 0), handle);
        }
    }
}

export function pitchforkGeometry(
    drawing: DrawingOf<'pitchfork'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const [a, b, c] = placed as [Placed, Placed, Placed];
    const { projection, look } = input;
    const { width: paneWidth, height } = projection;
    const middle = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
    const [dx, dy] = [middle.x - a.x, middle.y - a.y];
    if (!spansView(Math.min(a.slot, b.slot, c.slot), Math.max(a.slot, b.slot, c.slot), projection, dx < 0, dx > 0)) return false;
    const { color, width, dash } = stroke(drawing, input, showing);
    const run = (from: { x: number; y: number }, lineWidth: number, pattern: readonly number[] | null): void => {
        const line = clipLine({ x1: from.x, y1: from.y, x2: from.x + dx, y2: from.y + dy }, 0, Infinity, paneWidth, height);
        if (line) builder.line(...line, color, lineWidth, pattern);
    };
    const length = Math.hypot(dx, dy);
    if (length > 0) {
        if (drawing.style.fill > 0) {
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
    const joining = clipLine({ x1: b.x, y1: b.y, x2: c.x, y2: c.y }, 0, 1, paneWidth, height);
    if (joining) builder.line(...joining, color, width, dash);
    if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
    return true;
}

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

const rank = (ratio: number): number => (ratio === 0 || ratio === 1 ? 0 : 1);

function placeFibonacciLabels(
    drawing: DrawingOf<'fibRetracement'> | DrawingOf<'fibExtension'>,
    shown: readonly { ratio: number; price: number; y: number }[],
    left: number,
    width: number,
    input: GeometryInput,
    builder: GeometryBuilder
): void {
    const { look, projection, text } = input;
    const order = shown.slice().sort((p, q) => rank(p.ratio) - rank(q.ratio));
    const kept: TextPrimitive[] = [];
    for (const level of order) {
        const label = groundedLabel(
            `${ratioText(level.ratio)}  ${text.price(level.price)}`,
            input,
            look.ink(drawing.style.color),
            FIB_LABEL_SIZE
        );
        label.left = left - label.width - GROUNDED_LABEL_GAP;
        label.top = level.y - label.height / 2;
        if (!(label.left >= 0 && label.top >= 0 && label.top + label.height <= projection.height)) {
            label.left = left + GROUNDED_LABEL_GAP;
            label.top = level.y - width / 2 - GROUNDED_LABEL_GAP - label.height;
        }
        const off =
            label.top + label.height < 0 || label.top > projection.height || label.left + label.width < 0 || label.left > projection.width;
        if (off || kept.some((other) => overlaps(other, label))) continue;
        kept.push(label);
        builder.text(label);
    }
}

export function fibonacciGeometry(
    drawing: DrawingOf<'fibRetracement'> | DrawingOf<'fibExtension'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const slots = placed.map((point) => point.slot);
    if (!spansView(Math.min(...slots), Math.max(...slots), input.projection, false, drawing.options.extendRight)) return false;

    const { look, projection } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const { levels, extendRight, labels, spacing } = drawing.options;
    const priceAt = levelPrices(drawing);
    const [p, q] = placed.slice(-2) as [Placed, Placed];
    const left = Math.min(p.x, q.x);
    const right = extendRight ? projection.width : Math.max(p.x, q.x);
    const x1 = Math.max(0, left);
    const x2 = Math.min(projection.width, right);

    for (let i = 1; i < placed.length; i++) {
        const [from, to] = [placed[i - 1]!, placed[i]!];
        const diagonal = clipLine({ x1: from.x, y1: from.y, x2: to.x, y2: to.y }, 0, 1, projection.width, projection.height);
        if (diagonal) builder.line(...diagonal, look.tint(color, 0.5), 1, resolveDash('dashed', 1, `Drawing ${drawing.id}`));
    }
    const shown = levels
        .filter((level) => level.visible)
        .map((level) => ({ ratio: level.ratio, price: priceAt(level.ratio, spacing) }))
        .map((level) => ({ ...level, y: projection.priceY(level.price) }))
        .filter((level) => Number.isFinite(level.y));
    if (drawing.style.fill > 0 && x2 > x1) {
        const sorted = shown.slice().sort((first, second) => first.ratio - second.ratio);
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
    if (labels) placeFibonacciLabels(drawing, shown, left, width, input, builder);
    if (showing.selected) for (const [i, point] of placed.entries()) builder.handle(point.x, point.y, i);
    return true;
}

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

interface PositionContext {
    drawing: DrawingOf<'position'>;
    entryAt: Placed;
    stopAt: Placed;
    targetAt: Placed;
    entry: DrawingAnchor;
    stop: DrawingAnchor;
    target: DrawingAnchor;
    left: number;
    right: number;
    half: number;
    long: boolean;
    input: GeometryInput;
    builder: GeometryBuilder;
}

function fillPositionZone(ctx: PositionContext, y: number, tone: string, opacity: number, to: number): void {
    const box = boxPoints(ctx.left, ctx.entryAt.y, to, y);
    ctx.builder.fill(box.xs, box.ys, ctx.input.look.tint(tone, opacity));
}

function drawPositionOutcome(ctx: PositionContext): PositionOutcome | null {
    const { drawing, entryAt, stopAt, targetAt, entry, stop, target, right, half, long, input, builder } = ctx;
    const { look, projection, sources } = input;
    if (!drawing.options.outcome || !sources.bars) return null;
    const entryBar = Math.round(entryAt.slot);
    const endBar = Math.max(entryBar, Math.round(stopAt.slot));
    const outcome = positionOutcome(
        { side: long ? 'long' : 'short', entryBar, endBar, stop: stop.price, target: target.price },
        sources.bars
    );
    if (outcome.bar === null) return outcome;
    const until = Math.min(right, projection.slotX(outcome.bar) + half);
    const realized = Math.min(0.5, drawing.style.fill * 1.6 + 0.04);
    if (outcome.kind === 'target' || outcome.kind === 'ambiguous') fillPositionZone(ctx, targetAt.y, look.pos, realized, until);
    if (outcome.kind === 'stop' || outcome.kind === 'ambiguous') fillPositionZone(ctx, stopAt.y, look.neg, realized, until);
    if (outcome.kind === 'open') {
        const close = sources.bars.close[outcome.bar]!;
        const closeY = projection.priceY(close);
        if (Number.isFinite(closeY)) fillPositionZone(ctx, closeY, close >= entry.price === long ? look.pos : look.neg, realized, until);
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
    return outcome;
}

function drawPositionLabels(ctx: PositionContext, valid: boolean, outcome: PositionOutcome | null): void {
    const { drawing, entryAt, stopAt, targetAt, entry, stop, target, left, right, long, input, builder } = ctx;
    const { look, projection } = input;
    const distance = (price: number, name: string): string => {
        const change = input.text.change(entry.price, price);
        return `${name} ${input.text.price(price)} · ${change.amount}${change.percent === null ? '' : ` (${change.percent})`}`;
    };
    const outward = (label: TextPrimitive, y: number, above: boolean): void => {
        label.left = left;
        label.top = above ? y - label.height - 2 : y + 2;
        keepInside(label, projection.width, projection.height);
        builder.text(label);
    };
    outward(chipLabel([distance(target.price, 'Target')], input, look.ink(drawing.style.color)), targetAt.y, targetAt.y < entryAt.y);
    outward(chipLabel([distance(stop.price, 'Stop')], input, look.ink(drawing.style.color)), stopAt.y, stopAt.y < entryAt.y);
    if (!valid) return;
    const ratio = rewardToRisk(entry.price, stop.price, target.price);
    const summary = `R:R ${ratio.toFixed(2)}${outcome ? ` · ${outcomeText(outcome)}` : ''}`;
    const center = chipLabel([summary], input, look.text);
    center.left = right - center.width;
    center.top = long ? entryAt.y + 2 : entryAt.y - center.height - 2;
    keepInside(center, projection.width, projection.height);
    builder.text(center);
}

export function positionGeometry(
    drawing: DrawingOf<'position'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): ToolGeometryResult | null {
    if (!placeable(placed)) return null;
    const [entryAt, stopAt, targetAt] = placed as [Placed, Placed, Placed];
    if (!spansView(entryAt.slot, stopAt.slot, input.projection, false, false)) return null;
    const [entry, stop, target] = drawing.anchors as [DrawingAnchor, DrawingAnchor, DrawingAnchor];
    const { look, projection } = input;
    const { color, width, dash } = stroke(drawing, input, showing);
    const half = projection.slotWidth / 2;
    const left = entryAt.x - half;
    const right = Math.max(left + projection.slotWidth, stopAt.x + half);
    const long = stop.price < entry.price;
    const ctx: PositionContext = { drawing, entryAt, stopAt, targetAt, entry, stop, target, left, right, half, long, input, builder };

    fillPositionZone(ctx, targetAt.y, look.pos, drawing.style.fill, right);
    fillPositionZone(ctx, stopAt.y, look.neg, drawing.style.fill, right);
    const valid = stop.price !== entry.price && (long ? target.price > entry.price : target.price < entry.price);
    const outcome = valid ? drawPositionOutcome(ctx) : null;

    builder.line(left, entryAt.y, right, entryAt.y, color, width, dash);
    builder.line(left, targetAt.y, right, targetAt.y, look.tint(look.pos, 0.7), 1, null);
    builder.line(left, stopAt.y, right, stopAt.y, look.tint(look.neg, 0.7), 1, null);
    drawPositionLabels(ctx, valid, outcome);
    if (showing.selected) {
        builder.handle(entryAt.x, entryAt.y, 0);
        builder.handle(left, stopAt.y, 1);
        builder.handle(left, targetAt.y, 2);
        builder.handle(right, entryAt.y, 3);
    }
    return { outcome };
}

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
    if (high > low) take(ys[ys.length - 1]!);
    const gap = lineWidth / 2 + GROUNDED_LABEL_GAP;
    const above = high - gap - label.height;
    const below = low + gap;
    const fits = (top: number): boolean =>
        top >= 0 && top + label.height <= height && !(band && top < band.bottom && top + label.height > band.top);
    const [first, second] = high >= height - low ? [above, below] : [below, above];
    label.top = fits(first) ? first : fits(second) ? second : first;
    keepInside(label, paneWidth, height);
}

export function anchoredVwapGeometry(
    drawing: DrawingOf<'anchoredVwap'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): ToolGeometryResult | null {
    const [a] = placed as [Placed];
    const { projection, sources, look, text } = input;
    if (a.slot > projection.toSlot + 0.5 || sources.lastSlot < projection.fromSlot - 0.5) return null;
    const anchorBar = Math.round(a.slot);
    const vwap = sources.vwap(drawing, anchorBar);
    if (!vwap || vwap.lastBar < anchorBar) return null;
    const { color, width, dash } = stroke(drawing, input, showing);
    const from = Math.max(anchorBar, Math.floor(projection.fromSlot));
    const to = Math.min(vwap.lastBar, Math.ceil(projection.toSlot));
    const xs: number[] = [];
    const ys: number[] = [];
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
    if (drawing.options.label && xs.length > 0 && xs[xs.length - 1]! >= 0) {
        const value = vwap.value(to);
        const label = groundedLabel(`VWAP ${text.price(value)}`, input, look.ink(drawing.style.color), VWAP_LABEL_SIZE);
        placeVwapLabel(label, xs, ys, width, projection, sources.lastPriceBand ?? null);
        builder.text(label);
    }
    if (showing.selected && Number.isFinite(startY)) builder.handle(a.x, startY, 0);
    const last = vwap.value(vwap.lastBar);
    const priceChip =
        (showing.selected || showing.hot) && Number.isFinite(projection.priceY(last))
            ? { price: last, text: text.price(last), color }
            : null;
    return { priceChip };
}

function writtenBox(drawing: TextDrawing, corner: Placed, input: GeometryInput, ink: string, border: string | null): TextPrimitive {
    const { size, padX, padY } = drawingTextLayout(drawing);
    const style = { ink, background: input.look.bg, border, padX, padY, optional: false };
    const box = textBox(drawing.options.text.split('\n'), size, 'regular', input.text.measure, style);
    box.left = corner.x;
    box.top = corner.y;
    return box;
}

export function calloutGeometry(
    drawing: DrawingOf<'callout'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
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
    return true;
}

export function textNoteGeometry(
    drawing: DrawingOf<'textNote'>,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
): boolean {
    if (!placeable(placed)) return false;
    const corner = placed[0]!;
    const { look, projection } = input;
    const { color } = stroke(drawing, input, showing);
    const box = writtenBox(drawing, corner, input, look.ink(drawing.style.color), showing.hot ? color : null);
    if (box.left > projection.width || box.left + box.width < 0 || box.top > projection.height || box.top + box.height < 0) return true;
    builder.text(box);
    if (showing.selected) builder.handle(box.left, box.top, 0);
    return true;
}
