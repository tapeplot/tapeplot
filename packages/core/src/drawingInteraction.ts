import type { DrawingCommand } from './drawingCommands';
import {
    DRAWING_ANCHOR_COUNTS,
    defaultDrawingOptions,
    defaultDrawingStyle,
    drawingToolAllowed,
    isTextDrawing,
    type Drawing,
    type DrawingDocument,
    type DrawingPane,
    type DrawingTool
} from './drawingDocument';
import {
    FINGER_LINE_MIN,
    FINGER_TAP_SLOP,
    PLACEMENT_POINTS,
    anchorUpdate,
    constrainPlacement,
    duplicateDrawing,
    inverts,
    locatePoint,
    locatedAnchors,
    moveDrawingBody,
    moveDrawingHandle,
    paneOf,
    placementAnchors,
    roundPrice,
    type DrawingSpace,
    type FingerPlacement,
    type Gesture,
    type InteractionEvent,
    type InteractionSettings,
    type InteractionState,
    type LocatedPoint,
    type Modifiers
} from './drawingHandleMove';
import { HANDLE_RADIUS, type DrawingHit, type PointerKind } from './drawingHitTest';

export {
    FINGER_LINE_MIN,
    FINGER_TAP_SLOP,
    IDLE_STATE,
    MAGNET_DISTANCE,
    MEASURE_ID,
    NO_MODIFIERS,
    PLACEMENT_POINTS,
    PREVIEW_ID,
    locatePoint,
    measureDrawing,
    moveDrawingHandle,
    placementDrawing
} from './drawingHandleMove';
export type {
    BarPrices,
    DrawingSpace,
    FingerPlacement,
    Gesture,
    InteractionEvent,
    InteractionSettings,
    InteractionState,
    LocatedPoint,
    Modifiers
} from './drawingHandleMove';

const NUDGE_SHIFT_FACTOR = 10;

interface StepContext {
    document: DrawingDocument;
    space: DrawingSpace | null;
    hit(x: number, y: number, pointer: PointerKind): DrawingHit | null;
    settings: InteractionSettings;
    canUndo: boolean;
    canRedo: boolean;
    newId(): string;
}

interface StepResult {
    state: InteractionState;
    command: DrawingCommand | null;
    history: 'undo' | 'redo' | null;
    handled: boolean;
}

const byId = (document: DrawingDocument, id: string | null): Drawing | null =>
    id === null ? null : (document.drawings.find((drawing) => drawing.id === id) ?? null);

function canPlace(gesture: Gesture, tool: DrawingTool, pane: DrawingPane): boolean {
    if (!drawingToolAllowed(tool, pane)) return false;
    return gesture.kind !== 'placing' || (!gesture.finger && gesture.points.length === 0) || (gesture.pane ?? 'price') === pane;
}

function hitInPane(context: StepContext, event: { x: number; y: number; pointer: PointerKind }): DrawingHit | null {
    if (!context.space) return null;
    const hit = context.hit(event.x, event.y, event.pointer);
    if (!hit) return null;
    const drawing = byId(context.document, hit.id);
    return drawing && !drawing.hidden && drawing.pane === paneOf(context.space) ? hit : null;
}

const placingNothing = (): Extract<Gesture, { kind: 'placing' }> => ({
    kind: 'placing',
    points: [],
    preview: null,
    pressed: false,
    finger: null
});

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

function endPolyline(state: InteractionState, points: readonly LocatedPoint[], context: StepContext, space: DrawingSpace): StepResult {
    if (points.length >= DRAWING_ANCHOR_COUNTS.polyline) return finishPlacement(state, 'polyline', points, context, space);
    return result(
        { ...state, gesture: { kind: 'placing', pane: paneOf(space), points: [...points], preview: null, pressed: false, finger: null } },
        true
    );
}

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

interface FingerInput {
    x: number;
    y: number;
    at: LocatedPoint;
    shift: boolean;
    space: DrawingSpace;
}

function pressFinger(state: InteractionState, tool: DrawingTool, pane: DrawingPane, input: FingerInput): StepResult {
    const gesture = state.gesture.kind === 'placing' ? state.gesture : placingNothing();
    const landed = constrainPlacement(tool, gesture.points, input.at, input.shift);
    const ends = endsPolyline(tool, gesture.points, { x: input.x, y: input.y, pointer: 'touch' }, landed, input.space);
    return result(
        {
            ...state,
            hot: null,
            captured: true,
            gesture: {
                ...gesture,
                pane,
                preview: ends ? null : landed,
                pressed: false,
                finger: { x: input.x, y: input.y, landed, drawing: false }
            }
        },
        true
    );
}

const startsShape = (tool: DrawingTool, points: readonly LocatedPoint[]): boolean => points.length === 0 && PLACEMENT_POINTS[tool] > 1;

function moveFinger(
    state: InteractionState,
    tool: DrawingTool,
    gesture: Extract<Gesture, { kind: 'placing' }>,
    finger: FingerPlacement,
    input: FingerInput
): InteractionState {
    if (!startsShape(tool, gesture.points)) {
        const point = constrainPlacement(tool, gesture.points, input.at, input.shift);
        const ends = endsPolyline(tool, gesture.points, { x: input.x, y: input.y, pointer: 'touch' }, point, input.space);
        return { ...state, gesture: { ...gesture, preview: ends ? null : point } };
    }
    const drawing = finger.drawing || Math.hypot(input.x - finger.x, input.y - finger.y) >= FINGER_TAP_SLOP;
    if (!drawing) return state;
    return {
        ...state,
        gesture: { ...gesture, preview: constrainPlacement(tool, [finger.landed], input.at, input.shift), finger: { ...finger, drawing } }
    };
}

function liftFinger(
    state: InteractionState,
    tool: DrawingTool,
    gesture: Extract<Gesture, { kind: 'placing' }>,
    finger: FingerPlacement,
    input: FingerInput,
    context: StepContext
): StepResult {
    const first = startsShape(tool, gesture.points);
    const drew = first && Math.hypot(input.x - finger.x, input.y - finger.y) >= FINGER_LINE_MIN;
    const placed = first ? finger.landed : constrainPlacement(tool, gesture.points, input.at, input.shift);
    if (endsPolyline(tool, gesture.points, { x: input.x, y: input.y, pointer: 'touch' }, placed, input.space))
        return endPolyline({ ...state, captured: false }, gesture.points, context, input.space);
    const one = placePoint(state, tool, placed, false, context, input.space);
    return drew ? placePoint(one.state, tool, constrainPlacement(tool, [placed], input.at, input.shift), false, context, input.space) : one;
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

function onEscapeKey(state: InteractionState): StepResult {
    const { gesture } = state;
    if (gesture.kind === 'dragging') return result({ ...state, gesture: { kind: 'held' } }, true);
    if (gesture.kind === 'measuring') return result({ ...state, gesture: { kind: 'none' }, captured: false }, true);
    if (gesture.kind === 'placing' && (gesture.points.length > 0 || gesture.finger))
        return result({ ...state, gesture: placingNothing(), captured: false }, true);
    if (state.tool !== null) return result(armed(state, null), true);
    if (state.selection !== null) return result({ ...state, selection: null }, true);
    return result(state, false);
}

function onHistoryKey(state: InteractionState, lower: string, modifiers: Modifiers, context: StepContext): StepResult | null {
    const command = modifiers.ctrl || modifiers.meta;
    if (command && !modifiers.alt && lower === 'z') {
        if (modifiers.shift) return context.canRedo ? result(state, true, null, 'redo') : result(state, false);
        return context.canUndo ? result(state, true, null, 'undo') : result(state, false);
    }
    if (modifiers.ctrl && !modifiers.meta && !modifiers.alt && !modifiers.shift && lower === 'y')
        return context.canRedo ? result(state, true, null, 'redo') : result(state, false);
    return null;
}

function onArrowNudge(state: InteractionState, key: string, shift: boolean, selected: Drawing, space: DrawingSpace): StepResult {
    if (selected.locked) return result(state, true);
    const factor = shift ? NUDGE_SHIFT_FACTOR : 1;
    const horizontal = key === 'ArrowLeft' ? -factor : key === 'ArrowRight' ? factor : 0;
    const vertical = selected.tool === 'regressionChannel' ? 0 : key === 'ArrowUp' ? factor : key === 'ArrowDown' ? -factor : 0;
    const step = 10 ** -space.priceDecimals;
    const anchors = locatedAnchors(selected, space).map((point) => ({
        time: space.slotTime(point.slot + horizontal),
        price: roundPrice(point.price + vertical * step, space.priceDecimals)
    }));
    return result(state, true, anchorUpdate(selected, anchors, space));
}

function onPlainKey(state: InteractionState, key: string, lower: string, modifiers: Modifiers, context: StepContext): StepResult {
    const { document, space } = context;
    const selected = byId(document, state.selection);
    if ((key === 'Delete' || key === 'Backspace') && selected) {
        return result({ ...state, selection: null, hot: null, gesture: { kind: 'none' }, captured: false }, true, {
            type: 'remove',
            id: selected.id
        });
    }
    if (key.startsWith('Arrow') && selected && space && selected.pane === paneOf(space) && state.gesture.kind === 'none') {
        return onArrowNudge(state, key, modifiers.shift, selected, space);
    }
    const shortcuts = context.settings.shortcuts;
    if (shortcuts && key.length === 1 && !modifiers.shift && Object.hasOwn(shortcuts, lower)) {
        const choice = shortcuts[lower]!;
        return result(armed(state, choice === 'pointer' ? null : choice), true);
    }
    return result(state, false);
}

function onPolylineEnter(state: InteractionState, context: StepContext): StepResult | null {
    const { gesture } = state;
    if (state.tool !== 'polyline' || gesture.kind !== 'placing' || gesture.points.length === 0) return null;
    const { space } = context;
    if (gesture.pressed || gesture.finger || !space || (gesture.pane ?? 'price') !== paneOf(space)) return result(state, true);
    return endPolyline(state, gesture.points, context, space);
}

function onDuplicateKey(state: InteractionState, context: StepContext): StepResult {
    const { document, space } = context;
    const selected = byId(document, state.selection);
    if (!selected || !space || selected.pane !== paneOf(space)) return result(state, false);
    const copy = duplicateDrawing(selected, context.newId(), space);
    const index = document.drawings.indexOf(selected) + 1;
    return result({ ...state, selection: copy.id }, true, { type: 'add', drawing: copy, index });
}

function onKey(state: InteractionState, key: string, modifiers: Modifiers, context: StepContext): StepResult {
    const command = modifiers.ctrl || modifiers.meta;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    if (key === 'Escape') return onEscapeKey(state);
    const history = onHistoryKey(state, lower, modifiers, context);
    if (history) return history;
    if (key === 'Enter' && !command && !modifiers.alt) {
        const entered = onPolylineEnter(state, context);
        if (entered) return entered;
    }
    if (command && !modifiers.alt && !modifiers.shift && lower === 'd') return onDuplicateKey(state, context);
    if (command || modifiers.alt) return result(state, false);
    return onPlainKey(state, key, lower, modifiers, context);
}

const takesPress = (state: InteractionState, hit: DrawingHit, pointer: PointerKind): boolean =>
    pointer !== 'touch' || hit.id === state.selection;

function onHover(state: InteractionState, event: Extract<InteractionEvent, { type: 'hover' }>, context: StepContext): StepResult {
    const { space, settings } = context;
    const { gesture, tool } = state;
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
    const same = hit === state.hot || (hit !== null && state.hot !== null && hit.id === state.hot.id && hit.handle === state.hot.handle);
    return result(same ? state : { ...state, hot: hit }, false);
}

function onPress(state: InteractionState, event: Extract<InteractionEvent, { type: 'press' }>, context: StepContext): StepResult {
    const { space, settings } = context;
    const { gesture, tool } = state;
    const cleared: InteractionState = gesture.kind === 'measuring' && !gesture.active ? { ...state, gesture: { kind: 'none' } } : state;
    if (tool !== null) {
        if (!space || !canPlace(gesture, tool, paneOf(space))) return result(cleared, false);
        const point = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
        if (event.pointer === 'touch') {
            return pressFinger(cleared, tool, paneOf(space), { x: event.x, y: event.y, at: point, shift: event.modifiers.shift, space });
        }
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
            { ...cleared, captured: true, gesture: { kind: 'measuring', pane: paneOf(space), from: point, to: point, active: true } },
            true
        );
    }
    return result({ ...cleared, captured: false }, false);
}

function onDragPlacing(
    state: InteractionState,
    event: Extract<InteractionEvent, { type: 'drag' }>,
    gesture: Extract<Gesture, { kind: 'placing' }>,
    context: StepContext,
    space: DrawingSpace
): StepResult {
    const ending = event.phase === 'end';
    const released = (next: InteractionState): InteractionState => (ending ? { ...next, captured: false } : next);
    const tool = state.tool!;
    const { finger } = gesture;
    if (finger && ending && event.canceled)
        return result(released({ ...state, gesture: { ...gesture, preview: null, finger: null } }), true);
    if (!gesture.pressed && !finger) return result(released(state), true);
    if (ending && event.canceled) return result(released(armed(state, tool)), true);

    const at = locatePoint(space, event.x, event.y, context.settings.magnet !== inverts(event.modifiers));
    const { shift } = event.modifiers;
    if (finger) {
        const input: FingerInput = { x: event.x, y: event.y, at, shift, space };
        return ending
            ? liftFinger(state, tool, gesture, finger, input, context)
            : result(moveFinger(state, tool, gesture, finger, input), true);
    }
    const point = constrainPlacement(tool, gesture.points, at, shift);
    const back = endsPolyline(tool, gesture.points, event, point, space);
    if (!ending) return result({ ...state, gesture: { ...gesture, preview: back ? null : point } }, true);
    if (back) return result({ ...state, gesture: { ...gesture, preview: null, pressed: false }, captured: false }, true);
    const placed = placePoint({ ...state, gesture: { ...gesture, pressed: false } }, tool, point, false, context, space);
    return { ...placed, state: { ...placed.state, captured: false } };
}

function onDragDrawing(
    state: InteractionState,
    event: Extract<InteractionEvent, { type: 'drag' }>,
    gesture: Extract<Gesture, { kind: 'pressed' | 'dragging' }>,
    context: StepContext
): StepResult {
    const ending = event.phase === 'end';
    const released = (next: InteractionState): InteractionState => (ending ? { ...next, captured: false } : next);
    const { document, space, settings } = context;
    const current = byId(document, gesture.id);
    const drawing = gesture.kind === 'dragging' ? gesture.original : current;
    const invalid =
        !drawing ||
        !space ||
        !current ||
        current.locked ||
        current.hidden ||
        current.pane !== drawing.pane ||
        drawing.pane !== paneOf(space);
    if (invalid) return result(released({ ...state, gesture: ending ? { kind: 'none' } : { kind: 'held' } }), true);
    if (ending && event.canceled) return result(released({ ...state, gesture: { kind: 'none' } }), true);

    const anchors =
        gesture.handle === null
            ? moveDrawingBody(drawing, Math.round(space.xToSlot(event.x) - space.xToSlot(gesture.x)), event.y - gesture.y, space)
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
            gesture: { kind: 'dragging', id: drawing.id, handle: gesture.handle, x: gesture.x, y: gesture.y, original: drawing, draft }
        },
        true
    );
}

function onDrag(state: InteractionState, event: Extract<InteractionEvent, { type: 'drag' }>, context: StepContext): StepResult {
    if (!state.captured) return result(state, false);
    const { space, settings } = context;
    const { gesture, tool } = state;
    const ending = event.phase === 'end';
    const released = (next: InteractionState): InteractionState => (ending ? { ...next, captured: false } : next);

    if ((gesture.kind === 'placing' || gesture.kind === 'measuring') && (!space || (gesture.pane ?? 'price') !== paneOf(space)))
        return result(armed(state, tool), true);
    if (gesture.kind === 'placing' && tool !== null && space) return onDragPlacing(state, event, gesture, context, space);
    if (gesture.kind === 'pressed' || gesture.kind === 'dragging') return onDragDrawing(state, event, gesture, context);
    if (gesture.kind === 'measuring' && gesture.active && space) {
        const to = locatePoint(space, event.x, event.y, settings.magnet !== inverts(event.modifiers));
        if (ending && event.canceled) return result(released({ ...state, gesture: { kind: 'none' } }), true);
        return result(released({ ...state, gesture: { ...gesture, to, active: !ending } }), true);
    }
    if (gesture.kind === 'held' && ending) return result({ ...state, gesture: { kind: 'none' }, captured: false }, true);
    return result(released(state), true);
}

function onClick(state: InteractionState, event: Extract<InteractionEvent, { type: 'click' }>, context: StepContext): StepResult {
    const { gesture, tool } = state;
    if (tool !== null) {
        const placing = gesture.kind === 'placing' ? { ...gesture, pressed: false } : gesture;
        return result({ ...state, gesture: placing, captured: false }, true);
    }
    if (state.captured) {
        const next = gesture.kind === 'pressed' || gesture.kind === 'held' ? { kind: 'none' as const } : gesture;
        return result({ ...state, gesture: next, captured: false }, true);
    }
    const hit = hitInPane(context, event);
    if (hit) return result({ ...state, selection: hit.id, hot: event.pointer === 'touch' ? null : hit, editing: null }, true);
    if (state.selection !== null || state.editing !== null) return result({ ...state, selection: null, editing: null }, false);
    return result(state, false);
}

function onDoubleClick(
    state: InteractionState,
    event: Extract<InteractionEvent, { type: 'doubleClick' }>,
    context: StepContext
): StepResult {
    if (state.tool !== null) return result(state, true);
    const hit = hitInPane(context, event);
    if (!hit) return result(state, false);
    const drawing = byId(context.document, hit.id);
    if (drawing && isTextDrawing(drawing) && !drawing.locked) return result({ ...state, selection: drawing.id, editing: drawing.id }, true);
    return result(state, true);
}

/**
 * The next state after an event, with the command it makes and whether it was handled. Pure: the document and the
 * pane's coordinates come in through `context`, and nothing outside the result changes.
 */
export function stepDrawings(state: InteractionState, event: InteractionEvent, context: StepContext): StepResult {
    switch (event.type) {
        case 'arm':
            return result(armed(state, event.tool), true);
        case 'select': {
            if (event.id !== null && !byId(context.document, event.id)) throw new Error(`No drawing has the id "${event.id}"`);
            return result({ ...state, selection: event.id, editing: event.id === state.editing ? state.editing : null }, true);
        }
        case 'key':
            return onKey(state, event.key, event.modifiers, context);
        case 'leave': {
            const { gesture } = state;
            const preview =
                gesture.kind === 'placing' && !gesture.pressed && !gesture.finger && gesture.points.length === 0
                    ? { ...gesture, preview: null }
                    : gesture;
            return result({ ...state, hot: null, gesture: preview }, false);
        }
        case 'hover':
            return onHover(state, event, context);
        case 'press':
            return onPress(state, event, context);
        case 'drag':
            return onDrag(state, event, context);
        case 'click':
            return onClick(state, event, context);
        case 'doubleClick':
            return onDoubleClick(state, event, context);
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
