import type { Drawing, DrawingDocument, DrawingSwitches, DrawingTool, Unsubscribe } from '@tapeplot/core';
import type { ChartDrawings, DrawingBox, DrawingTextEditRequest } from '@tapeplot/web';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useViewport } from './hooks';
import { sameContent } from './util';

/** What the drawing controls show: the drawings' document, selection, armed tool, switches and history. */
export interface DrawingsSnapshot {
    document: DrawingDocument;
    selection: string | null;
    /** The selected drawing as the document has it now; null with nothing selected. */
    selectedDrawing: Drawing | null;
    /** The armed tool; null for the pointer. */
    tool: DrawingTool | null;
    switches: DrawingSwitches;
    canUndo: boolean;
    canRedo: boolean;
    /** The callout or text note whose text is being edited, or null. */
    editing: string | null;
    /** The single-letter keys that arm tools, or null for none. */
    shortcuts: Readonly<Record<string, DrawingTool | 'pointer'>> | null;
}

const serverSnapshot = (): null => null;
const nothing = (): void => undefined;

function sameSnapshot(a: DrawingsSnapshot, drawings: ChartDrawings): boolean {
    const { switches } = drawings;
    return (
        a.document === drawings.document &&
        a.selection === drawings.selection &&
        a.selectedDrawing === drawings.selectedDrawing &&
        a.tool === drawings.tool &&
        a.switches.keepDrawing === switches.keepDrawing &&
        a.switches.magnet === switches.magnet &&
        a.switches.hideAll === switches.hideAll &&
        a.canUndo === drawings.canUndo &&
        a.canRedo === drawings.canRedo &&
        a.editing === drawings.editing &&
        a.shortcuts === drawings.shortcuts
    );
}

/**
 * The state of a chart's drawings, kept up to date; null while there are none (before the chart has a viewport, and on
 * the server). A component re-renders when the document, selection, tool, switches, history or editing change, not as
 * the pointer moves.
 */
export function useDrawings(drawings: ChartDrawings | null): DrawingsSnapshot | null {
    const cache = useRef<{ drawings: ChartDrawings; snapshot: DrawingsSnapshot } | null>(null);
    // Every change of the drawings goes through their view listeners; a snapshot read that finds nothing new is the same object.
    const subscribe = useCallback(
        (listener: () => void): Unsubscribe => (drawings ? drawings.onViewChange(listener) : nothing),
        [drawings]
    );
    const read = (): DrawingsSnapshot | null => {
        if (!drawings) return null;
        const cached = cache.current;
        if (cached && cached.drawings === drawings && sameSnapshot(cached.snapshot, drawings)) return cached.snapshot;
        const snapshot: DrawingsSnapshot = {
            document: drawings.document,
            selection: drawings.selection,
            selectedDrawing: drawings.selectedDrawing,
            tool: drawings.tool,
            switches: drawings.switches,
            canUndo: drawings.canUndo,
            canRedo: drawings.canRedo,
            editing: drawings.editing,
            shortcuts: drawings.shortcuts
        };
        cache.current = { drawings, snapshot };
        return snapshot;
    };
    return useSyncExternalStore(subscribe, read, serverSnapshot);
}

/** The armed tool and how far its placement has come, or null while no tool is armed or a drawing's text is being edited. */
export function usePlacement(drawings: ChartDrawings | null): { tool: DrawingTool; placed: number } | null {
    const subscribe = useCallback(
        (listener: () => void): Unsubscribe => (drawings ? drawings.onViewChange(listener) : nothing),
        [drawings]
    );
    const tool = useSyncExternalStore(subscribe, () => (drawings && drawings.editing === null ? drawings.tool : null), serverSnapshot);
    const placed = useSyncExternalStore(
        subscribe,
        () => {
            const gesture = drawings?.state.gesture;
            if (gesture?.kind !== 'placing') return 0;
            // While the press that placed a point is still down, its drag may place the next, so the step is not over.
            return Math.max(0, gesture.points.length - (gesture.pressed ? 1 : 0));
        },
        () => 0
    );
    return tool === null ? null : { tool, placed };
}

/** The drawings of the `<Chart>` a component is in; null before the chart has a viewport. */
export function useChartDrawings(): ChartDrawings | null {
    return useViewport()?.drawings ?? null;
}

/**
 * A value of the drawings read after each frame the chart draws, such as where the selection is; the component
 * re-renders only when its content changes.
 */
function useFramedValue<T>(drawings: ChartDrawings | null, read: (drawings: ChartDrawings) => T | null): T | null {
    const cache = useRef<{ value: T | null } | null>(null);
    const subscribe = useCallback(
        (listener: () => void): Unsubscribe => {
            if (!drawings) return nothing;
            const offFramed = drawings.onFramed(listener);
            const offView = drawings.onViewChange(listener);
            return () => {
                offFramed();
                offView();
            };
        },
        [drawings]
    );
    const snapshot = (): T | null => {
        const next = drawings ? read(drawings) : null;
        const previous = cache.current;
        if (previous && sameContent(previous.value, next)) return previous.value;
        cache.current = { value: next };
        return next;
    };
    return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** The box around the selected drawing as the chart last drew it, in chart CSS pixels; null when none is drawn. */
export function useSelectionBounds(drawings: ChartDrawings | null): DrawingBox | null {
    return useFramedValue(drawings, (d) => d.selectionBounds());
}

/** A docked bar only needs to know when a selection appears or disappears, not where it moves on every frame. */
export function useSelectionVisible(drawings: ChartDrawings): boolean {
    return useFramedValue(drawings, (d) => d.selectionBounds() !== null) === true;
}

/** The callout or text note being edited, with its text and box as the chart last drew it; null when none is being edited. */
export function useTextEditRequest(drawings: ChartDrawings | null): DrawingTextEditRequest | null {
    return useFramedValue(drawings, (d) => d.textEditRequest());
}
