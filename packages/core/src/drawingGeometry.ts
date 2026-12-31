import { isTextDrawing, type Drawing, type DrawingOf, type DrawingTool } from './drawingDocument';
import {
    GeometryBuilder,
    overlaps,
    placeAnchors,
    type DrawingShowing,
    type DrawnDrawing,
    type GeometryInput,
    type Placed,
    type TextPrimitive
} from './drawingGeometryTypes';
import {
    anchoredVwapGeometry,
    calloutGeometry,
    ellipseGeometry,
    fibonacciGeometry,
    horizontalLineGeometry,
    parallelChannelGeometry,
    pitchforkGeometry,
    polylineGeometry,
    positionGeometry,
    regressionChannelGeometry,
    straightLineGeometry,
    textNoteGeometry,
    verticalLineGeometry,
    zoneOrRulerGeometry,
    type ToolGeometryResult
} from './drawingToolsGeometry';

export { clipLine, drawingTextLayout, fibonacciExtensionPrice, fibonacciPrice, overlaps, ratioText } from './drawingGeometryTypes';
export type {
    DrawingLook,
    DrawingPriceChip,
    DrawingPrimitive,
    DrawingProjection,
    DrawingShowing,
    DrawingSources,
    DrawingText,
    DrawingTextLayout,
    DrawingTimeChip,
    DrawnDrawing,
    FillPrimitive,
    GeometryInput,
    HandlePrimitive,
    LinePrimitive,
    PathPrimitive,
    TextPrimitive
} from './drawingGeometryTypes';

type ToolBuilder = (
    drawing: Drawing,
    placed: readonly Placed[],
    input: GeometryInput,
    showing: DrawingShowing,
    builder: GeometryBuilder
) => ToolGeometryResult | null;

const okResult = (ok: boolean): ToolGeometryResult | null => (ok ? {} : null);

const TOOL_BUILDERS: Record<DrawingTool, ToolBuilder> = {
    trendLine: (d, p, i, s, b) => okResult(straightLineGeometry(d as DrawingOf<'trendLine'>, p, i, s, b)),
    ray: (d, p, i, s, b) => okResult(straightLineGeometry(d as DrawingOf<'ray'>, p, i, s, b)),
    extendedLine: (d, p, i, s, b) => okResult(straightLineGeometry(d as DrawingOf<'extendedLine'>, p, i, s, b)),
    arrow: (d, p, i, s, b) => okResult(straightLineGeometry(d as DrawingOf<'arrow'>, p, i, s, b)),
    horizontalLine: (d, p, i, s, b) => horizontalLineGeometry(d as DrawingOf<'horizontalLine'>, p, i, s, b),
    horizontalRay: (d, p, i, s, b) => horizontalLineGeometry(d as DrawingOf<'horizontalRay'>, p, i, s, b),
    verticalLine: (d, p, i, s, b) => verticalLineGeometry(d as DrawingOf<'verticalLine'>, p, i, s, b),
    polyline: (d, p, i, s, b) => okResult(polylineGeometry(d as DrawingOf<'polyline'>, p, i, s, b)),
    ellipse: (d, p, i, s, b) => okResult(ellipseGeometry(d as DrawingOf<'ellipse'>, p, i, s, b)),
    zone: (d, p, i, s, b) => okResult(zoneOrRulerGeometry(d as DrawingOf<'zone'>, p, i, s, b)),
    ruler: (d, p, i, s, b) => okResult(zoneOrRulerGeometry(d as DrawingOf<'ruler'>, p, i, s, b)),
    parallelChannel: (d, p, i, s, b) => okResult(parallelChannelGeometry(d as DrawingOf<'parallelChannel'>, p, i, s, b)),
    regressionChannel: (d, p, i, s, b) => {
        regressionChannelGeometry(d as DrawingOf<'regressionChannel'>, p, i, s, b);
        return {};
    },
    pitchfork: (d, p, i, s, b) => okResult(pitchforkGeometry(d as DrawingOf<'pitchfork'>, p, i, s, b)),
    fibRetracement: (d, p, i, s, b) => okResult(fibonacciGeometry(d as DrawingOf<'fibRetracement'>, p, i, s, b)),
    fibExtension: (d, p, i, s, b) => okResult(fibonacciGeometry(d as DrawingOf<'fibExtension'>, p, i, s, b)),
    position: (d, p, i, s, b) => positionGeometry(d as DrawingOf<'position'>, p, i, s, b),
    anchoredVwap: (d, p, i, s, b) => anchoredVwapGeometry(d as DrawingOf<'anchoredVwap'>, p, i, s, b),
    callout: (d, p, i, s, b) => okResult(calloutGeometry(d as DrawingOf<'callout'>, p, i, s, b)),
    textNote: (d, p, i, s, b) => okResult(textNoteGeometry(d as DrawingOf<'textNote'>, p, i, s, b))
};

/**
 * A drawing as a frame draws it, or null when it is hidden, cannot be placed on this scale (an anchor at or below zero
 * on a log scale), or lies wholly out of view, which is found from its anchors' slots alone.
 */
export function drawingGeometry(drawing: Drawing, input: GeometryInput, showing: DrawingShowing): DrawnDrawing | null {
    if (drawing.hidden) return null;
    const placed = placeAnchors(drawing, input.projection);
    const builder = new GeometryBuilder();
    const result = TOOL_BUILDERS[drawing.tool](drawing, placed, input, showing, builder);
    if (!result) return null;
    const priceChip = result.priceChip ?? null;
    const timeChip = result.timeChip ?? null;
    const outcome = result.outcome ?? null;
    if (builder.primitives.length === 0 && !priceChip && !timeChip) return null;
    const { left, top, right, bottom } = builder;
    return { id: drawing.id, drawing, primitives: builder.primitives, priceChip, timeChip, left, top, right, bottom, outcome };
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
