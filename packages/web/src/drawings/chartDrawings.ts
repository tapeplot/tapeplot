import {
    DrawingEditor,
    type DrawingEditorOptions,
    type DrawingHit,
    type DrawingPane,
    type DrawingSpace,
    type Unsubscribe
} from '@tapeplot/core';
import { NO_MODIFIERS, isTextDrawing } from '@tapeplot/core/internal';

/** A box in CSS pixels from the chart's top-left corner. */
export interface DrawingBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * The text of a callout or a text note to edit: the host shows an editor of its own over `box` (the text's box as drawn) with
 * `text` in it, and calls `commitText` or `cancelText` on the drawings when the person is done. The chart has no text
 * editor of its own.
 */
export interface DrawingTextEditRequest {
    id: string;
    text: string;
    box: DrawingBox;
}

/** What the latest frame drew of the drawings, for placing things by them. */
export interface DrawingView {
    /** The box around everything a drawing drew, in chart CSS pixels, or null when it is not drawn. */
    bounds(id: string): DrawingBox | null;
    /** The box of a callout's or a text note's text as drawn, in chart CSS pixels, or null when it is not drawn. */
    calloutBox(id: string): DrawingBox | null;
    /** The coordinates of a pane: the selected drawing's when none is named, or the price pane's without a selection. Null without a scale or slots. */
    space(pane?: DrawingPane): DrawingSpace | null;
}

const noHit = (): DrawingHit | null => null;

/**
 * The drawings of a chart, as `viewport.drawings` gives them: the core's `DrawingEditor` (the document, history,
 * selection, armed tool, switches and commands), and what only a drawn chart knows: where the selection is on screen,
 * for a toolbar placed by it, and the box of a text being edited, for a text editor placed over it. A host without
 * React offers every tool through this object alone.
 */
export class ChartDrawings extends DrawingEditor {
    private view: DrawingView | null = null;
    private readonly framedListeners = new Set<() => void>();

    constructor(options: DrawingEditorOptions = {}) {
        super(options);
    }

    /** Called by the viewport that draws these drawings, so the boxes below follow its frames. */
    attachView(view: DrawingView): void {
        if (this.view) throw new Error('These drawings are already drawn by a viewport');
        this.view = view;
    }

    /**
     * Puts a copy of the selected drawing just right of and below it, on top of it in drawing order, and selects the
     * copy: what Cmd/Ctrl+D does. Throws with nothing selected or before the chart has drawn its slots.
     */
    duplicateSelection(): void {
        if (this.selection === null) throw new Error('No drawing is selected to duplicate');
        const space = this.view?.space() ?? null;
        if (!space) throw new Error('The drawings are not on a chart with slots, so a copy has nowhere to go');
        // The keyboard's own command, so a button and the key make the same copy.
        this.handle({ type: 'key', key: 'd', modifiers: { ...NO_MODIFIERS, ctrl: true } }, space, noHit);
    }

    /** Removes the selected drawing, as one step of history: what Delete does. Throws with nothing selected. */
    removeSelection(): void {
        const id = this.selection;
        if (id === null) throw new Error('No drawing is selected to remove');
        this.handle({ type: 'key', key: 'Delete', modifiers: NO_MODIFIERS }, this.view?.space() ?? null, noHit);
    }

    /**
     * Finishes the polyline being placed with the points it has, for a button beside the chart: what Enter does. Throws with no polyline
     * under way or one of a single point. While a press on the chart is still placing a point, that press goes on.
     */
    finishPolyline(): void {
        const { gesture } = this.state;
        if (this.tool !== 'polyline' || gesture.kind !== 'placing' || gesture.points.length < 2)
            throw new Error('No polyline with two points or more is being placed');
        this.handle({ type: 'key', key: 'Enter', modifiers: NO_MODIFIERS }, this.view?.space(gesture.pane ?? 'price') ?? null, noHit);
    }

    /** The box around the selected drawing as the latest frame drew it, in chart CSS pixels; null when none is drawn. */
    selectionBounds(): DrawingBox | null {
        const id = this.selection;
        return id === null || !this.view ? null : this.view.bounds(id);
    }

    /**
     * The callout or text note whose text is being edited, with its text and its box as the latest frame drew it; null when none is
     * being edited or it is not drawn (out of view). Read it again after each frame to follow the chart as it moves.
     */
    textEditRequest(): DrawingTextEditRequest | null {
        const id = this.editing;
        if (id === null || !this.view) return null;
        const drawing = this.selectedDrawing;
        if (!drawing || drawing.id !== id || !isTextDrawing(drawing)) return null;
        const box = this.view.calloutBox(id);
        return box ? { id, text: drawing.options.text, box } : null;
    }

    /**
     * Called when a callout's or a text note's text is to be edited, with the request (see `textEditRequest`), and with null when the
     * editing ends. A request whose box is not drawn yet comes after the next frame.
     */
    onTextEditRequest(listener: (request: DrawingTextEditRequest | null) => void): Unsubscribe {
        let waiting = false;
        const offEditing = this.onEditingChange((id) => {
            waiting = id !== null;
            const request = this.textEditRequest();
            if (id === null || request) {
                waiting = false;
                listener(request);
            }
        });
        const offView = this.onFramed(() => {
            if (!waiting) return;
            const request = this.textEditRequest();
            if (request) {
                waiting = false;
                listener(request);
            }
        });
        return () => {
            offEditing();
            offView();
        };
    }

    /** Called by the viewport after each frame it draws. */
    framed(): void {
        for (const listener of [...this.framedListeners]) listener();
    }

    /** Called after each frame the viewport draws, for placing things by the drawings. */
    onFramed(listener: () => void): Unsubscribe {
        this.framedListeners.add(listener);
        return () => {
            this.framedListeners.delete(listener);
        };
    }
}
