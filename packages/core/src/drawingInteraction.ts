import type { DrawingCommand } from './drawingCommands';
import {
    DRAWING_ANCHOR_COUNTS,
    MAX_POLYLINE_ANCHORS,
    defaultDrawingOptions,
    defaultDrawingStyle,
    drawingToolAllowed,
    isTextDrawing,
    type Drawing,
    type DrawingAnchor,
    type DrawingDocument,
    type DrawingPane,
    type DrawingTool
} from './drawingDocument';
import type { DrawingProjection } from './drawingGeometry';
import { HANDLE_RADIUS, type DrawingHit, type PointerKind } from './drawingHitTest';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * How a pointer and keys make and change drawings: a pure step function from a state and an event to the next state,
 * with at most one command for the document (one step of history) and whether the chart handled the event. The web
 * layer turns pointer and key events into these events and applies what comes back; tests drive it with no DOM.
 *
 * States: idle; a tool armed, placing its points one by one with a preview following the pointer; a press on a drawing,
 * which selects it and may become a drag of its body or one of its handles; and a quick measure. Selection, the armed
 * tool and what is under the pointer are part of the state; the document is not, and is changed only by commands.
 */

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
/** A duplicate lands this many CSS pixels right of and below its original, at least one slot right. */
const DUPLICATE_OFFSET = 12;
/** A nudge with Shift held moves this many slots or price steps. */
const NUDGE_SHIFT_FACTOR = 10;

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
    /** After a placement, keep the tool armed rather than going back to the pointer. */
    keepDrawing: boolean;
    /** Snap prices to the bar's open, high, low or close (Ctrl or Cmd held turns it the other way for the gesture). */
    magnet: boolean;
    /** Single-letter keys that arm a tool, lower case; `pointer` disarms. Null for none, the default. */
    shortcuts: Readonly<Record<string, DrawingTool | 'pointer'>> | null;
}

interface StepContext {
    document: DrawingDocument;
    /** Null while the chart has no slots, when nothing can be placed. */
    space: DrawingSpace | null;
    /** The drawing under a point, from what the last frame drew. */
    hit(x: number, y: number, pointer: PointerKind): DrawingHit | null;
    settings: InteractionSettings;
    canUndo: boolean;
    canRedo: boolean;
    /** A new drawing id, unique in the document. */
    newId(): string;
}

interface StepResult {
    state: InteractionState;
    /** A change to the document: one step of history. */
    command: DrawingCommand | null;
    history: 'undo' | 'redo' | null;
    /** Whether the drawings took the event, so the chart must not act on it and a key's default is prevented. */
    handled: boolean;
}

const byId = (document: DrawingDocument, id: string | null): Drawing | null =>
    id === null ? null : (document.drawings.find((drawing) => drawing.id === id) ?? null);

const paneOf = (space: DrawingSpace): DrawingPane => space.pane ?? 'price';

/** The first point chooses the pane. Later points cannot reinterpret those values on another scale. */
function canPlace(gesture: Gesture, tool: DrawingTool, pane: DrawingPane): boolean {
    if (!drawingToolAllowed(tool, pane)) return false;
    return gesture.kind !== 'placing' || (!gesture.finger && gesture.points.length === 0) || (gesture.pane ?? 'price') === pane;
}

/** A host can still be showing the previous frame when a pane or its document changes. */
function hitInPane(context: StepContext, event: { x: number; y: number; pointer: PointerKind }): DrawingHit | null {
    if (!context.space) return null;
    const hit = context.hit(event.x, event.y, event.pointer);
    if (!hit) return null;
    const drawing = byId(context.document, hit.id);
    return drawing && !drawing.hidden && drawing.pane === paneOf(context.space) ? hit : null;
}

/** A price rounded to the pane's decimals, as it is stored. */
function roundPrice(price: number, decimals: number): number {
    return Number(price.toFixed(Math.max(0, Math.min(20, decimals))));
}

/** Whether a press or key is with Ctrl or Cmd, which turns the magnet the other way. */
const inverts = (modifiers: Modifiers): boolean => modifiers.ctrl || modifiers.meta;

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

/** The tools whose second point is the far end of a line, which Shift holds level with the first. */
const LINE_TOOLS: ReadonlySet<DrawingTool> = new Set(['trendLine', 'ray', 'extendedLine', 'arrow', 'ruler', 'parallelChannel']);

/** Each anchor on the chart as it is now: its slot, and the open time of that slot. */
function locatedAnchors(drawing: Drawing, space: DrawingSpace): LocatedPoint[] {
    return drawing.anchors.map((anchor) => {
        const slot = space.anchorSlot(anchor, drawing.intervalSeconds);
        return { slot, time: space.slotTime(slot), price: anchor.price };
    });
}

const toAnchor = (point: LocatedPoint): DrawingAnchor => ({ time: point.time, price: point.price });

/** The price `pixels` below a price on the pane, rounded; the price itself where the scale cannot place it. */
function priceBelow(space: DrawingSpace, price: number, pixels: number): number {
    const y = space.priceY(price);
    if (!Number.isFinite(y)) return price;
    const moved = space.yToPrice(y + pixels);
    return Number.isFinite(moved) ? roundPrice(moved, space.priceDecimals) : price;
}

/** The slot of `point` moved to `slot`, with its time. */
const atSlot = (space: DrawingSpace, point: LocatedPoint, slot: number): LocatedPoint => ({
    slot,
    time: space.slotTime(slot),
    price: point.price
});

/**
 * A tool's anchors from the points a pointer placed (at least one; the last may be the preview). Missing points take
 * the last one. A position's second point sets its right edge and its target; its stop starts on the other side of the
 * entry at half the target's distance in pixels, so its reward to risk starts at 2. A second point on or left of the
 * entry's slot puts the edge a few bars right of it; one within 4 pixels of the entry price puts the target 40 pixels
 * above it. A polyline has an anchor for each point and no others.
 */
function placementAnchors(tool: DrawingTool, points: readonly LocatedPoint[], space: DrawingSpace): DrawingAnchor[] {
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

/** A tool armed and nothing placed yet. */
const placingNothing = (): Extract<Gesture, { kind: 'placing' }> => ({
    kind: 'placing',
    points: [],
    preview: null,
    pressed: false,
    finger: null
});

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

/**
 * The point being placed, held level with the first point when Shift is down and the tool draws a line, and with the
 * point before it for a polyline.
 */
function constrainPlacement(tool: DrawingTool, points: readonly LocatedPoint[], point: LocatedPoint, shift: boolean): LocatedPoint {
    if (!shift || points.length === 0) return point;
    if (tool === 'polyline') return { ...point, price: points[points.length - 1]!.price };
    return points.length === 1 && LINE_TOOLS.has(tool) ? { ...point, price: points[0]!.price } : point;
}

/**
 * Whether a pointer that picked `point` is on the last point of the polyline being placed, which finishes it: on the
 * same slot and as near in height as a handle is found, or that near the last point itself.
 */
function endsPolyline(
    tool: DrawingTool,
    points: readonly LocatedPoint[],
    at: { x: number; y: number; pointer: PointerKind },
    point: LocatedPoint,
    space: DrawingSpace
): boolean {
    const last = points[points.length - 1];
    if (tool !== 'polyline' || !last) return false;
    const reach = HANDLE_RADIUS[at.pointer];
    const y = space.priceY(last.price);
    if (point.slot === last.slot && (point.price === last.price || Math.abs(space.priceY(point.price) - y) <= reach)) return true;
    return Math.hypot(at.x - space.slotX(last.slot), at.y - y) <= reach;
}

/** A polyline finished with the points it has. With one point there is no line yet, and the placement goes on as it was. */
function endPolyline(state: InteractionState, points: readonly LocatedPoint[], context: StepContext, space: DrawingSpace): StepResult {
    if (points.length >= DRAWING_ANCHOR_COUNTS.polyline) return finishPlacement(state, 'polyline', points, context, space);
    return result(
        { ...state, gesture: { kind: 'placing', pane: paneOf(space), points: [...points], preview: null, pressed: false, finger: null } },
        true
    );
}

/**
 * A drawing's anchors after its handle `handle` is dragged to `point`, all at the chart's interval. What each handle
 * does:
 * - two-point lines, ruler, callout, Fibonacci, pitchfork, polyline: each moves the anchor of its number;
 * - horizontal line: its price; vertical line: its time; anchored VWAP: its bar; horizontal ray, text note: its anchor;
 * - regression channel: 0 and 1 the bars its span starts and ends at;
 * - zone, ellipse: 0 and 1 the corners at the anchors, 2 and 3 the other two corners;
 * - channel: 0 and 1 the ends of the base line (the parallel line keeps passing through the third anchor), 2 the third
 *   anchor, so the offset;
 * - position: 0 the entry (its price stays between stop and target), 1 the stop and 2 the target (each stays on its
 *   side of the entry), 3 the right edge (kept right of the entry).
 * With `shift`, an end of a line (trend line, ray, extended line, arrow, ruler, channel base) is held level with its other
 * end, and a point of a polyline with the one before it (the first with the second).
 */
export function moveDrawingHandle(
    drawing: Drawing,
    handle: number,
    point: LocatedPoint,
    space: DrawingSpace,
    shift: boolean
): DrawingAnchor[] {
    const points = locatedAnchors(drawing, space);
    const set = (index: number, next: LocatedPoint): void => {
        points[index] = next;
    };
    switch (drawing.tool) {
        case 'trendLine':
        case 'ray':
        case 'extendedLine':
        case 'arrow':
        case 'ruler':
        case 'fibRetracement':
        case 'callout':
        case 'parallelChannel': {
            if (handle === 2 && drawing.tool === 'parallelChannel') {
                set(2, point);
                break;
            }
            if (handle !== 0 && handle !== 1) throw new Error(`A ${drawing.tool} has no handle ${handle}`);
            const other = points[1 - handle]!;
            set(handle, shift && LINE_TOOLS.has(drawing.tool) ? { ...point, price: other.price } : point);
            break;
        }
        case 'horizontalLine':
            set(0, { ...points[0]!, price: point.price });
            break;
        case 'verticalLine':
            set(0, { ...point, price: points[0]!.price });
            break;
        case 'anchoredVwap':
        case 'horizontalRay':
        case 'textNote':
            set(0, point);
            break;
        case 'fibExtension':
        case 'pitchfork':
        case 'polyline': {
            if (!points[handle]) throw new Error(`A ${drawing.tool} of ${points.length} points has no handle ${handle}`);
            const level = shift && drawing.tool === 'polyline';
            set(handle, level ? { ...point, price: points[handle === 0 ? 1 : handle - 1]!.price } : point);
            break;
        }
        case 'regressionChannel': {
            const end = points[handle];
            if (!end) throw new Error(`A regression channel has no handle ${handle}`);
            set(handle, { ...point, price: end.price });
            break;
        }
        case 'zone':
        case 'ellipse': {
            const [a, b] = points as [LocatedPoint, LocatedPoint];
            // Corner 2 is at the first anchor's time and the second's price; corner 3 the other way round.
            if (handle === 0) set(0, point);
            else if (handle === 1) set(1, point);
            else if (handle === 2) {
                set(0, { slot: point.slot, time: point.time, price: a.price });
                set(1, { ...b, price: point.price });
            } else if (handle === 3) {
                set(1, { slot: point.slot, time: point.time, price: b.price });
                set(0, { ...a, price: point.price });
            } else throw new Error(`A ${drawing.tool} has no handle ${handle}`);
            break;
        }
        case 'position': {
            const [entry, stop, target] = points as [LocatedPoint, LocatedPoint, LocatedPoint];
            const long = stop.price < entry.price;
            const between = (price: number): boolean =>
                long ? price > stop.price && price < target.price : price < stop.price && price > target.price;
            if (handle === 0) {
                const price = between(point.price) ? point.price : entry.price;
                set(0, { slot: point.slot, time: point.time, price });
                if (point.slot >= stop.slot) {
                    const edge = atSlot(space, stop, point.slot + 1);
                    set(1, edge);
                    set(2, { ...edge, price: target.price });
                }
            } else if (handle === 1) {
                if (long ? point.price < entry.price : point.price > entry.price) set(1, { ...stop, price: point.price });
            } else if (handle === 2) {
                if (long ? point.price > entry.price : point.price < entry.price) set(2, { ...target, price: point.price });
            } else if (handle === 3) {
                const slot = Math.max(entry.slot + 1, point.slot);
                set(1, atSlot(space, stop, slot));
                set(2, atSlot(space, target, slot));
            } else throw new Error(`A position has no handle ${handle}`);
            break;
        }
    }
    return points.map(toAnchor);
}

/**
 * A drawing's anchors moved `slots` slots and `dy` pixels down, all at the chart's interval. Each price moves by the
 * pixels on the pane's scale, so the drawing keeps its shape on screen on a log scale too. A regression channel moves only
 * through time: its height is its bars'.
 */
function moveDrawingBody(drawing: Drawing, slots: number, dy: number, space: DrawingSpace): DrawingAnchor[] {
    return locatedAnchors(drawing, space).map((point) => ({
        time: space.slotTime(point.slot + slots),
        price: dy === 0 || drawing.tool === 'regressionChannel' ? point.price : priceBelow(space, point.price, dy)
    }));
}

/** A copy of a drawing under a new id, `DUPLICATE_OFFSET` pixels right and down, and unlocked. */
function duplicateDrawing(drawing: Drawing, id: string, space: DrawingSpace): Drawing {
    const slots = Math.max(1, Math.round(DUPLICATE_OFFSET / space.slotWidth));
    return {
        ...drawing,
        id,
        anchors: moveDrawingBody(drawing, slots, DUPLICATE_OFFSET, space),
        intervalSeconds: space.intervalSeconds,
        locked: false
    } as Drawing;
}

/** The update that gives a drawing new anchors, at the chart's interval. Null when nothing would change. */
function anchorUpdate(drawing: Drawing, anchors: DrawingAnchor[], space: DrawingSpace): DrawingCommand | null {
    const same =
        drawing.intervalSeconds === space.intervalSeconds &&
        anchors.every((anchor, i) => anchor.time === drawing.anchors[i]!.time && anchor.price === drawing.anchors[i]!.price);
    if (same) return null;
    return { type: 'update', id: drawing.id, changes: { anchors, intervalSeconds: space.intervalSeconds } };
}

const result = (
    state: InteractionState,
    handled: boolean,
    command: DrawingCommand | null = null,
    history: 'undo' | 'redo' | null = null
): StepResult => ({
    state,
    command,
    history,
    handled
});

/** A drawing made from finished placement points: added, selected, and the tool kept or put down. */
function finishPlacement(
    state: InteractionState,
    tool: DrawingTool,
    points: readonly LocatedPoint[],
    context: StepContext,
    space: DrawingSpace
): StepResult {
    const id = context.newId();
    const drawing = {
        id,
        tool,
        pane: paneOf(space),
        intervalSeconds: space.intervalSeconds,
        anchors: placementAnchors(tool, points, space),
        style: defaultDrawingStyle(tool),
        options: defaultDrawingOptions(tool),
        locked: false,
        hidden: false
    } as Drawing;
    const keep = context.settings.keepDrawing;
    const next: InteractionState = {
        ...state,
        tool: keep ? tool : null,
        selection: id,
        hot: null,
        gesture: keep ? placingNothing() : { kind: 'none' },
        editing: isTextDrawing(drawing) ? id : state.editing
    };
    return result(next, true, { type: 'add', drawing });
}

/** A point placed by a press or a tap: the placement goes on, or finishes with it. */
function placePoint(
    state: InteractionState,
    tool: DrawingTool,
    point: LocatedPoint,
    pressed: boolean,
    context: StepContext,
    space: DrawingSpace
): StepResult {
    const gesture = state.gesture.kind === 'placing' ? state.gesture : placingNothing();
    const points = [...gesture.points, constrainPlacement(tool, gesture.points, point, false)];
    if (points.length >= PLACEMENT_POINTS[tool]) return finishPlacement({ ...state, captured: pressed }, tool, points, context, space);
    return result(
        { ...state, captured: pressed, gesture: { kind: 'placing', pane: paneOf(space), points, preview: null, pressed, finger: null } },
        true
    );
}

/**
 * A finger went down while a tool is armed: its point shows under it at once, and is placed when it lifts (see
 * `liftFinger`). The press that places the first of several points shows where it landed and, dragged, draws from there.
 */
function pressFinger(
    state: InteractionState,
    tool: DrawingTool,
    pane: DrawingPane,
    x: number,
    y: number,
    at: LocatedPoint,
    shift: boolean,
    space: DrawingSpace
): StepResult {
    const gesture = state.gesture.kind === 'placing' ? state.gesture : placingNothing();
    const landed = constrainPlacement(tool, gesture.points, at, shift);
    const ends = endsPolyline(tool, gesture.points, { x, y, pointer: 'touch' }, landed, space);
    return result(
        {
            ...state,
            hot: null,
            captured: true,
            gesture: { ...gesture, pane, preview: ends ? null : landed, pressed: false, finger: { x, y, landed, drawing: false } }
        },
        true
    );
}

/** Whether a press is the first of a tool with several points, which a drag may draw from. */
const startsShape = (tool: DrawingTool, points: readonly LocatedPoint[]): boolean => points.length === 0 && PLACEMENT_POINTS[tool] > 1;

/** The finger moved: the preview follows it, from where it landed once it is far enough away to be drawing. */
function moveFinger(
    state: InteractionState,
    tool: DrawingTool,
    gesture: Extract<Gesture, { kind: 'placing' }>,
    finger: FingerPlacement,
    event: { x: number; y: number },
    at: LocatedPoint,
    shift: boolean,
    space: DrawingSpace
): InteractionState {
    if (!startsShape(tool, gesture.points)) {
        const point = constrainPlacement(tool, gesture.points, at, shift);
        const ends = endsPolyline(tool, gesture.points, { x: event.x, y: event.y, pointer: 'touch' }, point, space);
        return { ...state, gesture: { ...gesture, preview: ends ? null : point } };
    }
    const drawing = finger.drawing || Math.hypot(event.x - finger.x, event.y - finger.y) >= FINGER_TAP_SLOP;
    if (!drawing) return state;
    return {
        ...state,
        gesture: { ...gesture, preview: constrainPlacement(tool, [finger.landed], at, shift), finger: { ...finger, drawing } }
    };
}

/**
 * The finger lifted, which places what it showed: the point under it, or, for the first press of a tool with several
 * points, the point where it landed and, when it was dragged at least `FINGER_LINE_MIN` away, the one under it too. On a
 * polyline's last point it finishes the line.
 */
function liftFinger(
    state: InteractionState,
    tool: DrawingTool,
    gesture: Extract<Gesture, { kind: 'placing' }>,
    finger: FingerPlacement,
    event: { x: number; y: number },
    at: LocatedPoint,
    shift: boolean,
    context: StepContext,
    space: DrawingSpace
): StepResult {
    const first = startsShape(tool, gesture.points);
    const drew = first && Math.hypot(event.x - finger.x, event.y - finger.y) >= FINGER_LINE_MIN;
    const placed = first ? finger.landed : constrainPlacement(tool, gesture.points, at, shift);
    if (endsPolyline(tool, gesture.points, { x: event.x, y: event.y, pointer: 'touch' }, placed, space))
        return endPolyline({ ...state, captured: false }, gesture.points, context, space);
    const one = placePoint(state, tool, placed, false, context, space);
    return drew ? placePoint(one.state, tool, constrainPlacement(tool, [placed], at, shift), false, context, space) : one;
}

function armed(state: InteractionState, tool: DrawingTool | null): InteractionState {
    return {
        ...state,
        tool,
        hot: null,
        editing: null,
        gesture: tool === null ? { kind: 'none' } : placingNothing(),
        captured: false
    };
}

function onKey(state: InteractionState, key: string, modifiers: Modifiers, context: StepContext): StepResult {
    const { document, space } = context;
    const command = modifiers.ctrl || modifiers.meta;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    const { gesture } = state;
    if (key === 'Escape') {
        if (gesture.kind === 'dragging') return result({ ...state, gesture: { kind: 'held' } }, true);
        if (gesture.kind === 'measuring') return result({ ...state, gesture: { kind: 'none' }, captured: false }, true);
        if (gesture.kind === 'placing' && (gesture.points.length > 0 || gesture.finger))
            return result({ ...state, gesture: placingNothing(), captured: false }, true);
        if (state.tool !== null) return result(armed(state, null), true);
        if (state.selection !== null) return result({ ...state, selection: null }, true);
        return result(state, false);
    }
    if (command && !modifiers.alt && lower === 'z') {
        if (modifiers.shift) return context.canRedo ? result(state, true, null, 'redo') : result(state, false);
        return context.canUndo ? result(state, true, null, 'undo') : result(state, false);
    }
    if (modifiers.ctrl && !modifiers.meta && !modifiers.alt && !modifiers.shift && lower === 'y')
        return context.canRedo ? result(state, true, null, 'redo') : result(state, false);
    if (
        key === 'Enter' &&
        !command &&
        !modifiers.alt &&
        state.tool === 'polyline' &&
        gesture.kind === 'placing' &&
        gesture.points.length > 0
    ) {
        // While a press is down the next point is still being placed, and the press ends it.
        if (gesture.pressed || gesture.finger || !space || (gesture.pane ?? 'price') !== paneOf(space)) return result(state, true);
        return endPolyline(state, gesture.points, context, space);
    }
    const selected = byId(document, state.selection);
    if (command && !modifiers.alt && !modifiers.shift && lower === 'd') {
        if (!selected || !space || selected.pane !== paneOf(space)) return result(state, false);
        const copy = duplicateDrawing(selected, context.newId(), space);
        const index = document.drawings.indexOf(selected) + 1;
        return result({ ...state, selection: copy.id }, true, { type: 'add', drawing: copy, index });
    }
    if (command || modifiers.alt) return result(state, false);
    if ((key === 'Delete' || key === 'Backspace') && selected) {
        return result({ ...state, selection: null, hot: null, gesture: { kind: 'none' }, captured: false }, true, {
            type: 'remove',
            id: selected.id
        });
    }
    if (key.startsWith('Arrow') && selected && space && selected.pane === paneOf(space) && state.gesture.kind === 'none') {
        if (selected.locked) return result(state, true);
        const factor = modifiers.shift ? NUDGE_SHIFT_FACTOR : 1;
        const horizontal = key === 'ArrowLeft' ? -factor : key === 'ArrowRight' ? factor : 0;
        // A regression channel's height is its bars', so there is nothing to nudge up or down.
        const vertical = selected.tool === 'regressionChannel' ? 0 : key === 'ArrowUp' ? factor : key === 'ArrowDown' ? -factor : 0;
        const step = 10 ** -space.priceDecimals;
        const anchors = locatedAnchors(selected, space).map((point) => ({
            time: space.slotTime(point.slot + horizontal),
            price: roundPrice(point.price + vertical * step, space.priceDecimals)
        }));
        return result(state, true, anchorUpdate(selected, anchors, space));
    }
    const shortcuts = context.settings.shortcuts;
    if (shortcuts && key.length === 1 && !modifiers.shift && Object.hasOwn(shortcuts, lower)) {
        const choice = shortcuts[lower]!;
        return result(armed(state, choice === 'pointer' ? null : choice), true);
    }
    return result(state, false);
}

/** Whether a press on this drawing may move it: a touch takes only the selected drawing, so a touch drag elsewhere pans. */
const takesPress = (state: InteractionState, hit: DrawingHit, pointer: PointerKind): boolean =>
    pointer !== 'touch' || hit.id === state.selection;

/**
 * The next state after an event, with the command it makes and whether it was handled. Pure: the document and the
 * pane's coordinates come in through `context`, and nothing outside the result changes.
 */
export function stepDrawings(state: InteractionState, event: InteractionEvent, context: StepContext): StepResult {
    const { document, space, settings } = context;
    const { gesture, tool } = state;
    switch (event.type) {
        case 'arm':
            return result(armed(state, event.tool), true);
        case 'select': {
            if (event.id !== null && !byId(document, event.id)) throw new Error(`No drawing has the id "${event.id}"`);
            return result({ ...state, selection: event.id, editing: event.id === state.editing ? state.editing : null }, true);
        }
        case 'key':
            return onKey(state, event.key, event.modifiers, context);
        case 'leave': {
            // With points placed, the shape stays as the pointer left it, so the next point can be put back where it was;
            // with none, the shape that followed the pointer goes with it.
            const preview =
                gesture.kind === 'placing' && !gesture.pressed && !gesture.finger && gesture.points.length === 0
                    ? { ...gesture, preview: null }
                    : gesture;
            return result({ ...state, hot: null, gesture: preview }, false);
        }
        case 'hover': {
            if (gesture.kind === 'placing' && tool !== null && space) {
                if (!canPlace(gesture, tool, paneOf(space))) {
                    if (gesture.points.length || gesture.finger || !gesture.preview) return result(state, false);
                    return result({ ...state, gesture: placingNothing() }, false);
                }
                if (gesture.points.length === 0 && event.pointer === 'touch') return result(state, false);
                const located = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
                const point = constrainPlacement(tool, gesture.points, located, event.modifiers.shift);
                const preview = endsPolyline(tool, gesture.points, event, point, space) ? null : point;
                return result({ ...state, hot: null, gesture: { ...gesture, pane: paneOf(space), preview } }, false);
            }
            if (gesture.kind !== 'none' && gesture.kind !== 'measuring') return result(state, false);
            const hit = hitInPane(context, event);
            const same =
                hit === state.hot || (hit !== null && state.hot !== null && hit.id === state.hot.id && hit.handle === state.hot.handle);
            return result(same ? state : { ...state, hot: hit }, false);
        }
        case 'press': {
            const cleared: InteractionState =
                gesture.kind === 'measuring' && !gesture.active ? { ...state, gesture: { kind: 'none' } } : state;
            if (tool !== null) {
                if (!space || !canPlace(gesture, tool, paneOf(space))) return result(cleared, false);
                const point = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
                if (event.pointer === 'touch')
                    return pressFinger(cleared, tool, paneOf(space), event.x, event.y, point, event.modifiers.shift, space);
                const placing = cleared.gesture.kind === 'placing' ? cleared.gesture : null;
                const constrained = placing ? constrainPlacement(tool, placing.points, point, event.modifiers.shift) : point;
                if (placing && endsPolyline(tool, placing.points, event, constrained, space))
                    return endPolyline({ ...cleared, captured: true }, placing.points, context, space);
                return placePoint(cleared, tool, constrained, true, context, space);
            }
            const hit = hitInPane(context, event);
            if (hit && takesPress(cleared, hit, event.pointer)) {
                return result(
                    {
                        ...cleared,
                        selection: hit.id,
                        hot: hit,
                        editing: null,
                        captured: true,
                        gesture: { kind: 'pressed', id: hit.id, handle: hit.handle, x: event.x, y: event.y }
                    },
                    true
                );
            }
            if (!hit && event.modifiers.shift && event.pointer !== 'touch' && space) {
                const point = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
                return result(
                    {
                        ...cleared,
                        captured: true,
                        gesture: { kind: 'measuring', pane: paneOf(space), from: point, to: point, active: true }
                    },
                    true
                );
            }
            return result({ ...cleared, captured: false }, false);
        }
        case 'drag': {
            if (!state.captured) return result(state, false);
            const ending = event.phase === 'end';
            const released = (next: InteractionState): InteractionState => (ending ? { ...next, captured: false } : next);
            if ((gesture.kind === 'placing' || gesture.kind === 'measuring') && (!space || (gesture.pane ?? 'price') !== paneOf(space)))
                return result(armed(state, tool), true);
            // A finger's press that places nothing takes back only itself; the points placed before it stay.
            if (gesture.kind === 'placing' && gesture.finger && ending && event.canceled)
                return result(released({ ...state, gesture: { ...gesture, preview: null, finger: null } }), true);
            if (gesture.kind === 'placing' && tool !== null && space) {
                const { finger } = gesture;
                if (!gesture.pressed && !finger) return result(released(state), true);
                if (ending && event.canceled) return result(released(armed(state, tool)), true);
                const at = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
                const { shift } = event.modifiers;
                if (finger)
                    return ending
                        ? liftFinger(state, tool, gesture, finger, event, at, shift, context, space)
                        : result(moveFinger(state, tool, gesture, finger, event, at, shift, space), true);
                const point = constrainPlacement(tool, gesture.points, at, shift);
                // A drag that comes back to the polyline's last point, which its press placed, adds nothing.
                const back = endsPolyline(tool, gesture.points, event, point, space);
                if (!ending) return result({ ...state, gesture: { ...gesture, preview: back ? null : point } }, true);
                if (back) return result({ ...state, gesture: { ...gesture, preview: null, pressed: false }, captured: false }, true);
                const placed = placePoint({ ...state, gesture: { ...gesture, pressed: false } }, tool, point, false, context, space);
                return { ...placed, state: { ...placed.state, captured: false } };
            }
            if (gesture.kind === 'pressed' || gesture.kind === 'dragging') {
                const current = byId(document, gesture.id);
                const drawing = gesture.kind === 'dragging' ? gesture.original : current;
                if (
                    !drawing ||
                    !space ||
                    !current ||
                    current.locked ||
                    current.hidden ||
                    current.pane !== drawing.pane ||
                    drawing.pane !== paneOf(space)
                )
                    return result(released({ ...state, gesture: ending ? { kind: 'none' } : { kind: 'held' } }), true);
                if (ending && event.canceled) return result(released({ ...state, gesture: { kind: 'none' } }), true);
                const anchors =
                    gesture.handle === null
                        ? moveDrawingBody(
                              drawing,
                              Math.round(space.xToSlot(event.x) - space.xToSlot(gesture.x)),
                              event.y - gesture.y,
                              space
                          )
                        : moveDrawingHandle(
                              drawing,
                              gesture.handle,
                              locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers)),
                              space,
                              event.modifiers.shift
                          );
                if (ending) return result(released({ ...state, gesture: { kind: 'none' } }), true, anchorUpdate(drawing, anchors, space));
                const draft = { ...drawing, anchors, intervalSeconds: space.intervalSeconds } as Drawing;
                return result(
                    {
                        ...state,
                        hot: null,
                        gesture: {
                            kind: 'dragging',
                            id: drawing.id,
                            handle: gesture.handle,
                            x: gesture.x,
                            y: gesture.y,
                            original: drawing,
                            draft
                        }
                    },
                    true
                );
            }
            if (gesture.kind === 'measuring' && gesture.active && space) {
                const to = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
                if (ending && event.canceled) return result(released({ ...state, gesture: { kind: 'none' } }), true);
                return result(released({ ...state, gesture: { ...gesture, to, active: !ending } }), true);
            }
            if (gesture.kind === 'held' && ending) return result({ ...state, gesture: { kind: 'none' }, captured: false }, true);
            return result(released(state), true);
        }
        case 'click': {
            if (tool !== null) {
                // A finger's press that was taken ends as a drag, so a finger's click is of a press made before the tool was armed.
                const placing = gesture.kind === 'placing' ? { ...gesture, pressed: false } : gesture;
                return result({ ...state, gesture: placing, captured: false }, true);
            }
            if (state.captured) {
                const next = gesture.kind === 'pressed' || gesture.kind === 'held' ? { kind: 'none' as const } : gesture;
                return result({ ...state, gesture: next, captured: false }, true);
            }
            // A click the drawings did not take on press: a tap selects what it is on, anywhere else clears the selection.
            const hit = hitInPane(context, event);
            if (hit) return result({ ...state, selection: hit.id, hot: event.pointer === 'touch' ? null : hit, editing: null }, true);
            if (state.selection !== null || state.editing !== null) return result({ ...state, selection: null, editing: null }, false);
            return result(state, false);
        }
        case 'doubleClick': {
            if (tool !== null) return result(state, true);
            const hit = hitInPane(context, event);
            if (!hit) return result(state, false);
            const drawing = byId(document, hit.id);
            if (drawing && isTextDrawing(drawing) && !drawing.locked)
                return result({ ...state, selection: drawing.id, editing: drawing.id }, true);
            return result(state, true);
        }
    }
}

/**
 * The cursor the pointer should show over the chart, or null to leave it to the chart: a crosshair while a tool is
 * armed or a measure runs, a closed hand while dragging, an open hand over a handle, a move cursor over a drawing's body
 * and a pointing hand over a locked drawing.
 */
export function drawingCursor(state: InteractionState, document: DrawingDocument): string | null {
    const { gesture } = state;
    if (gesture.kind === 'dragging') return 'grabbing';
    if (state.tool !== null || (gesture.kind === 'measuring' && gesture.active)) return 'crosshair';
    if (gesture.kind === 'held') return 'default';
    const hot = state.hot;
    if (!hot) return null;
    const drawing = byId(document, hot.id);
    if (!drawing) return null;
    if (drawing.locked) return 'pointer';
    return hot.handle === null ? 'move' : 'grab';
}
