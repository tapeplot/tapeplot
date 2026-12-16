import type { ChartEditor, ChartLayout, DrawingDocument, Study, Unsubscribe } from '@tapeplot/core';
import { use, useCallback, useRef, useSyncExternalStore } from 'react';
import { EditorContext } from './context';

/** What a chart's controls show of its editor: everything but the view, which changes with every frame of a pan. */
export interface EditorSnapshot {
    layout: ChartLayout;
    drawings: DrawingDocument;
    canUndo: boolean;
    canRedo: boolean;
    /** The studies shown that still need values (see `ChartEditor.pendingStudies`). */
    pendingStudies: readonly Study[];
}

/** The editor of the `<EditorChart>` a component is in. Throws outside one. */
export function useChartEditor(): ChartEditor {
    const editor = use(EditorContext);
    if (!editor) throw new Error('useChartEditor must be used inside an <EditorChart>');
    return editor;
}

/**
 * An editor's layout, drawings, history and pending studies, kept up to date, for a component inside its chart or
 * anywhere else. A component re-renders when one of them changes, and not for a pan, a zoom or a live value.
 */
export function useEditorState(editor: ChartEditor): EditorSnapshot {
    const cache = useRef<{ editor: ChartEditor; revision: number; snapshot: EditorSnapshot } | null>(null);
    const subscribe = useCallback(
        (listener: () => void): Unsubscribe => {
            const offChange = editor.onChange(listener);
            const offData = editor.onStudyDataChange(({ index }) => {
                // Values at one bar leave every study as pending as it was.
                if (index === null) listener();
            });
            return () => {
                offChange();
                offData();
            };
        },
        [editor]
    );
    const read = (): EditorSnapshot => {
        const cached = cache.current;
        if (cached && cached.editor === editor && cached.revision === editor.revision) return cached.snapshot;
        const { layout, drawings, canUndo, canRedo, pendingStudies } = editor;
        const snapshot: EditorSnapshot = { layout, drawings, canUndo, canRedo, pendingStudies };
        cache.current = { editor, revision: editor.revision, snapshot };
        return snapshot;
    };
    return useSyncExternalStore(subscribe, read, read);
}
