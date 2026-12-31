import { deepFreeze } from './deepFreeze';
import type { DrawingCommand } from './drawingCommands';
import {
    DRAWING_ANCHOR_COUNTS,
    MAX_POLYLINE_ANCHORS,
    defaultDrawingOptions,
    defaultDrawingStyle,
    type Drawing,
    type DrawingAnchor,
    type DrawingPane,
    type DrawingTool
} from './drawingDocument';
import type { DrawingProjection } from './drawingGeometry';
import type { DrawingHit, PointerKind } from './drawingHitTest';
import type { UnixSeconds } from './types';

/** Where things are on the chart, in both directions, for turning a pointer into a point of data. */
export interface DrawingSpace extends DrawingProjection {
    /** The pane these coordinates belong to. Omit for the price pane. */
    pane?: DrawingPane;
    /** The chart's bar interval in seconds: anchors placed here are stored at it. */
    intervalSeconds: number;
    /** The slot at an x, fractional. */
    xToSlot(x: number): number;
    /** The price at a y. */
    yToPrice(y: number): number;
    /** The open time of a whole slot, carried on at the bar interval past either end of the bars (see `slotOpenTime`). */
    slotTime(slot: number): UnixSeconds;
    /** The open, high, low and close of the bar on a whole slot, or null where there is no bar. */
    bar(slot: number): BarPrices | null;
    /** How many decimals the pane writes. Placed values are rounded to them, and a nudge moves one step of them. */
    priceDecimals: number;
}

/** The open, high, low and close of one bar, which the magnet snaps a drawing's points to (`DrawingSpace.bar`). */
export interface BarPrices {
    open: number;
    high: number;
    low: number;
    close: number;
}

/** The keys held during a pointer or key event. */
export interface Modifiers {
    shift: boolean;
    alt: boolean;
    ctrl: boolean;
    meta: boolean;
}

export const NO_MODIFIERS: Readonly<Modifiers> = /* @__PURE__ */ deepFreeze({ shift: false, alt: false, ctrl: false, meta: false });

/** A point of data a pointer picked: a whole slot, its open time, and a price. */
export interface LocatedPoint {
    slot: number;
    time: UnixSeconds;
    price: number;
}

/** The magnet takes the price to the nearest of a bar's open, high, low and close within this many CSS pixels. */
export const MAGNET_DISTANCE = 12;
const DUPLICATE_OFFSET = 12;

/**
 * A finger that armed a tool and travels less than this in a straight line, in CSS pixels, is tapping: it draws nothing
 * until it is further from where it landed.
 */
export const FINGER_TAP_SLOP = 10;
/** A finger that lifts nearer than this to where it landed tapped, so nobody gets a tiny line they did not mean. */
export const FINGER_LINE_MIN = 16;

/**
 * How many points a pointer places for each tool; a tool's other anchors are worked out from them (`placementAnchors`).
 * A polyline takes this many at most and is finished sooner by its last point again or Enter (see `endsPolyline`).
 */
export const PLACEMENT_POINTS: Readonly<Record<DrawingTool, number>> = {
    trendLine: 2,
    ray: 2,
    extendedLine: 2,
    horizontalLine: 1,
    horizontalRay: 1,
    verticalLine: 1,
    arrow: 2,
    polyline: MAX_POLYLINE_ANCHORS,
    zone: 2,
    ellipse: 2,
    parallelChannel: 3,
    regressionChannel: 2,
    pitchfork: 3,
    fibRetracement: 2,
    fibExtension: 3,
    position: 2,
    anchoredVwap: 1,
    ruler: 2,
    callout: 2,
    textNote: 1
};

/** The id of the drawing shown while a tool places its points, and of the quick measure. Neither is ever in a document. */
export const PREVIEW_ID = '__placing';
export const MEASURE_ID = '__measure';

/**
 * A finger pressed while a tool is armed. It places nothing until it lifts, so a second finger, a canceled touch or Escape
 * can take it back.
 */
export interface FingerPlacement {
    /** Where it landed, in CSS pixels from the pane's top-left corner, and the point of data picked there. */
    x: number;
    y: number;
    landed: LocatedPoint;
    /**
     * Whether it is drawing: the press that places the first of two or more points has been dragged away from where it
     * landed. The shape then runs from `landed` to the preview under the finger.
     */
    drawing: boolean;
}

/**
 * What the pointer is doing with the drawings now, as `InteractionState.gesture`: nothing, placing, pressing, dragging,
 * editing or measuring.
 */
export type Gesture =
    | { kind: 'none' }
    /**
     * A tool is armed. `points` are the points placed for good. `pressed`: a mouse or pen press placed the last point, and
     * a drag from it places the next on release. `finger`: the finger that will place what it shows when it lifts.
     */
    | {
          kind: 'placing';
          pane?: DrawingPane;
          points: LocatedPoint[];
          preview: LocatedPoint | null;
          pressed: boolean;
          finger: FingerPlacement | null;
      }
    /** A press on a drawing, taken by the drawings, not yet a drag. */
    | { kind: 'pressed'; id: string; handle: number | null; x: number; y: number }
    | { kind: 'dragging'; id: string; handle: number | null; x: number; y: number; original: Drawing; draft: Drawing }
    /** A press the drawings took that does nothing more until it ends: a drag of a locked drawing, or one canceled. */
    | { kind: 'held' }
    /** A quick measure: Shift and a drag on an empty chart. `active` while the drag runs; after it, shown until the next press. */
    | { kind: 'measuring'; pane?: DrawingPane; from: LocatedPoint; to: LocatedPoint; active: boolean };

/**
 * The drawings' pointer and key state, as `DrawingEditor.state` gives it: the armed tool, the selection, what is hot and
 * the gesture under way. Read it; the editor changes it.
 */
export interface InteractionState {
    /** The armed tool, or null for the pointer. */
    tool: DrawingTool | null;
    selection: string | null;
    /** What is under the pointer, shown hot. */
    hot: DrawingHit | null;
    gesture: Gesture;
    /** Whether the current press belongs to the drawings, so its drag and click do not reach the chart. */
    captured: boolean;
    /** The callout or text note whose text is being edited. */
    editing: string | null;
}

export const IDLE_STATE: InteractionState = {
    tool: null,
    selection: null,
    hot: null,
    gesture: { kind: 'none' },
    captured: false,
    editing: null
};

/** Pointer coordinates are CSS pixels from the drawing pane's top-left corner. */
export type InteractionEvent =
    | { type: 'hover'; x: number; y: number; pointer: PointerKind; modifiers: Modifiers }
    | { type: 'leave' }
    | { type: 'press'; x: number; y: number; pointer: PointerKind; modifiers: Modifiers }
    | { type: 'click'; x: number; y: number; pointer: PointerKind; modifiers: Modifiers }
    | { type: 'doubleClick'; x: number; y: number; pointer: PointerKind }
    | {
          type: 'drag';
          phase: 'start' | 'move' | 'end';
          x: number;
          y: number;
          pointer: PointerKind;
          modifiers: Modifiers;
          /** On `end`: the browser canceled the pointer, or a second finger landed on a press that was placing a point. */
          canceled: boolean;
      }
    /** `key` as a keyboard event names it. */
    | { type: 'key'; key: string; modifiers: Modifiers }
    /** A tool chosen from outside, as a rail does; null for the pointer. */
    | { type: 'arm'; tool: DrawingTool | null }
    | { type: 'select'; id: string | null };

/** The switches that change how the step behaves. */
export interface InteractionSettings {
    keepDrawing: boolean;
    magnet: boolean;
    shortcuts: Readonly<Record<string, DrawingTool | 'pointer'>> | null;
}

export const paneOf = (space: DrawingSpace): DrawingPane => space.pane ?? 'price';
export const inverts = (modifiers: Modifiers): boolean => modifiers.ctrl || modifiers.meta;
export const toAnchor = (point: LocatedPoint): DrawingAnchor => ({ time: point.time, price: point.price });

export function roundPrice(price: number, decimals: number): number {
    return Number(price.toFixed(Math.max(0, Math.min(20, decimals))));
}

/**
 * The point a pointer at (x, y) picks: its time snapped to the nearest slot, always, and its price either where the
 * pointer is (rounded to the pane's decimals) or, with the magnet on, the nearest of that slot's bar's open, high, low
 * and close if one is within `MAGNET_DISTANCE` pixels.
 */
export function locatePoint(space: DrawingSpace, x: number, y: number, magnet: boolean): LocatedPoint {
    const slot = Math.round(space.xToSlot(x));
    const time = space.slotTime(slot);
    let price = roundPrice(space.yToPrice(y), space.priceDecimals);
    if (magnet && paneOf(space) === 'price') {
        const bar = space.bar(slot);
        if (bar) {
            let nearest = MAGNET_DISTANCE;
            for (const value of [bar.open, bar.high, bar.low, bar.close]) {
                const distance = Math.abs(space.priceY(value) - y);
                if (distance <= nearest) {
                    nearest = distance;
                    price = value;
                }
            }
        }
    }
    return { slot, time, price };
}

const LINE_TOOLS: ReadonlySet<DrawingTool> = new Set(['trendLine', 'ray', 'extendedLine', 'arrow', 'ruler', 'parallelChannel']);

export function locatedAnchors(drawing: Drawing, space: DrawingSpace): LocatedPoint[] {
    return drawing.anchors.map((anchor) => {
        const slot = space.anchorSlot(anchor, drawing.intervalSeconds);
        return { slot, time: space.slotTime(slot), price: anchor.price };
    });
}

function priceBelow(space: DrawingSpace, price: number, pixels: number): number {
    const y = space.priceY(price);
    if (!Number.isFinite(y)) return price;
    const moved = space.yToPrice(y + pixels);
    return Number.isFinite(moved) ? roundPrice(moved, space.priceDecimals) : price;
}

const atSlot = (space: DrawingSpace, point: LocatedPoint, slot: number): LocatedPoint => ({
    slot,
    time: space.slotTime(slot),
    price: point.price
});

export function placementAnchors(tool: DrawingTool, points: readonly LocatedPoint[], space: DrawingSpace): DrawingAnchor[] {
    if (points.length === 0) throw new Error('A placement needs at least one point');
    const count = tool === 'polyline' ? points.length : DRAWING_ANCHOR_COUNTS[tool];
    if (tool === 'position') {
        const entry = points[0]!;
        const far = points[1] ?? entry;
        const edgeSlot = far.slot > entry.slot ? far.slot : entry.slot + Math.max(1, Math.round(60 / space.slotWidth));
        const edge = space.slotTime(edgeSlot);
        const entryY = space.priceY(entry.price);
        let targetY = space.priceY(far.price);
        if (!Number.isFinite(entryY) || !Number.isFinite(targetY) || Math.abs(targetY - entryY) < 4) targetY = entryY - 40;
        const target = roundPrice(space.yToPrice(targetY), space.priceDecimals);
        const stop = roundPrice(space.yToPrice(entryY + (entryY - targetY) / 2), space.priceDecimals);
        return [toAnchor(entry), { time: edge, price: stop }, { time: edge, price: target }];
    }
    const anchors: DrawingAnchor[] = [];
    for (let i = 0; i < count; i++) anchors.push(toAnchor(points[Math.min(i, points.length - 1)]!));
    return anchors;
}

/** The drawing a placement in progress shows: its placed points and the preview. Null before the first point. */
export function placementDrawing(state: InteractionState, space: DrawingSpace): Drawing | null {
    const { gesture, tool } = state;
    if (gesture.kind !== 'placing' || tool === null || (gesture.pane ?? 'price') !== paneOf(space)) return null;
    const points = [...gesture.points];
    if (gesture.finger?.drawing) points.push(gesture.finger.landed);
    if (gesture.preview) points.push(gesture.preview);
    if (points.length === 0) return null;
    return {
        id: PREVIEW_ID,
        tool,
        pane: paneOf(space),
        intervalSeconds: space.intervalSeconds,
        anchors: placementAnchors(tool, points, space),
        style: defaultDrawingStyle(tool),
        options: defaultDrawingOptions(tool),
        locked: false,
        hidden: false
    } as Drawing;
}

/** The ruler a quick measure shows, or null when there is none. */
export function measureDrawing(state: InteractionState, space: DrawingSpace): Drawing | null {
    const { gesture } = state;
    if (gesture.kind !== 'measuring' || (gesture.pane ?? 'price') !== paneOf(space)) return null;
    return {
        id: MEASURE_ID,
        tool: 'ruler',
        pane: paneOf(space),
        intervalSeconds: space.intervalSeconds,
        anchors: [toAnchor(gesture.from), toAnchor(gesture.to)],
        style: defaultDrawingStyle('ruler'),
        options: {},
        locked: false,
        hidden: false
    };
}

export function constrainPlacement(tool: DrawingTool, points: readonly LocatedPoint[], point: LocatedPoint, shift: boolean): LocatedPoint {
    if (!shift || points.length === 0) return point;
    if (tool === 'polyline') return { ...point, price: points[points.length - 1]!.price };
    return points.length === 1 && LINE_TOOLS.has(tool) ? { ...point, price: points[0]!.price } : point;
}

function moveTwoPointHandle(points: LocatedPoint[], tool: DrawingTool, handle: number, point: LocatedPoint, shift: boolean): void {
    if (handle === 2 && tool === 'parallelChannel') {
        points[2] = point;
        return;
    }
    if (handle !== 0 && handle !== 1) throw new Error(`A ${tool} has no handle ${handle}`);
    const other = points[1 - handle]!;
    points[handle] = shift && LINE_TOOLS.has(tool) ? { ...point, price: other.price } : point;
}

function moveBoxHandle(points: LocatedPoint[], tool: DrawingTool, handle: number, point: LocatedPoint): void {
    const [a, b] = points as [LocatedPoint, LocatedPoint];
    if (handle === 0) points[0] = point;
    else if (handle === 1) points[1] = point;
    else if (handle === 2) {
        points[0] = { slot: point.slot, time: point.time, price: a.price };
        points[1] = { ...b, price: point.price };
    } else if (handle === 3) {
        points[1] = { slot: point.slot, time: point.time, price: b.price };
        points[0] = { ...a, price: point.price };
    } else {
        throw new Error(`A ${tool} has no handle ${handle}`);
    }
}

function movePositionHandle(points: LocatedPoint[], handle: number, point: LocatedPoint, space: DrawingSpace): void {
    const [entry, stop, target] = points as [LocatedPoint, LocatedPoint, LocatedPoint];
    const long = stop.price < entry.price;
    const between = (price: number): boolean =>
        long ? price > stop.price && price < target.price : price < stop.price && price > target.price;
    if (handle === 0) {
        const price = between(point.price) ? point.price : entry.price;
        points[0] = { slot: point.slot, time: point.time, price };
        if (point.slot >= stop.slot) {
            const edge = atSlot(space, stop, point.slot + 1);
            points[1] = edge;
            points[2] = { ...edge, price: target.price };
        }
        return;
    }
    if (handle === 1) {
        if (long ? point.price < entry.price : point.price > entry.price) points[1] = { ...stop, price: point.price };
        return;
    }
    if (handle === 2) {
        if (long ? point.price > entry.price : point.price < entry.price) points[2] = { ...target, price: point.price };
        return;
    }
    if (handle === 3) {
        const slot = Math.max(entry.slot + 1, point.slot);
        points[1] = atSlot(space, stop, slot);
        points[2] = atSlot(space, target, slot);
        return;
    }
    throw new Error(`A position has no handle ${handle}`);
}

const TWO_POINT_TOOLS: ReadonlySet<DrawingTool> = new Set([
    'trendLine',
    'ray',
    'extendedLine',
    'arrow',
    'ruler',
    'fibRetracement',
    'callout',
    'parallelChannel'
]);

/** A drawing's anchors after its handle `handle` is dragged to `point`, all at the chart's interval. */
export function moveDrawingHandle(
    drawing: Drawing,
    handle: number,
    point: LocatedPoint,
    space: DrawingSpace,
    shift: boolean
): DrawingAnchor[] {
    const points = locatedAnchors(drawing, space);
    const { tool } = drawing;
    if (TWO_POINT_TOOLS.has(tool)) {
        moveTwoPointHandle(points, tool, handle, point, shift);
    } else if (tool === 'horizontalLine') {
        points[0] = { ...points[0]!, price: point.price };
    } else if (tool === 'verticalLine') {
        points[0] = { ...point, price: points[0]!.price };
    } else if (tool === 'anchoredVwap' || tool === 'horizontalRay' || tool === 'textNote') {
        points[0] = point;
    } else if (tool === 'fibExtension' || tool === 'pitchfork' || tool === 'polyline') {
        if (!points[handle]) throw new Error(`A ${tool} of ${points.length} points has no handle ${handle}`);
        const level = shift && tool === 'polyline';
        points[handle] = level ? { ...point, price: points[handle === 0 ? 1 : handle - 1]!.price } : point;
    } else if (tool === 'regressionChannel') {
        const end = points[handle];
        if (!end) throw new Error(`A regression channel has no handle ${handle}`);
        points[handle] = { ...point, price: end.price };
    } else if (tool === 'zone' || tool === 'ellipse') {
        moveBoxHandle(points, tool, handle, point);
    } else {
        movePositionHandle(points, handle, point, space);
    }
    return points.map(toAnchor);
}

export function moveDrawingBody(drawing: Drawing, slots: number, dy: number, space: DrawingSpace): DrawingAnchor[] {
    return locatedAnchors(drawing, space).map((point) => ({
        time: space.slotTime(point.slot + slots),
        price: dy === 0 || drawing.tool === 'regressionChannel' ? point.price : priceBelow(space, point.price, dy)
    }));
}

export function duplicateDrawing(drawing: Drawing, id: string, space: DrawingSpace): Drawing {
    const slots = Math.max(1, Math.round(DUPLICATE_OFFSET / space.slotWidth));
    return {
        ...drawing,
        id,
        anchors: moveDrawingBody(drawing, slots, DUPLICATE_OFFSET, space),
        intervalSeconds: space.intervalSeconds,
        locked: false
    } as Drawing;
}

export function anchorUpdate(drawing: Drawing, anchors: DrawingAnchor[], space: DrawingSpace): DrawingCommand | null {
    const same =
        drawing.intervalSeconds === space.intervalSeconds &&
        anchors.every((anchor, i) => anchor.time === drawing.anchors[i]!.time && anchor.price === drawing.anchors[i]!.price);
    if (same) return null;
    return { type: 'update', id: drawing.id, changes: { anchors, intervalSeconds: space.intervalSeconds } };
}
