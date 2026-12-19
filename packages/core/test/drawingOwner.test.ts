import { describe, expect, test } from 'bun:test';
import { ChartEditor, createDrawing, DrawingEditor, type DrawingOwner } from '../src/index';

const line = (id: string) => createDrawing('horizontalLine', id, [{ time: 60, price: 1 }], 60);

const ownerOf = (editor: ChartEditor): DrawingOwner => ({
    get document() {
        return editor.drawings;
    },
    get canUndo() {
        return editor.canUndo;
    },
    get canRedo() {
        return editor.canRedo;
    },
    apply: (command) => editor.dispatch({ type: 'drawings', command }),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    onChange: (listener) => editor.onChange(listener)
});

describe('drawings with an owner', () => {
    test('transient selections and tools do not transfer between owners that reuse ids', () => {
        const document = { version: 1 as const, drawings: [line('same-id')] };
        const drawings = new DrawingEditor({ document });
        drawings.select('same-id');
        drawings.arm('trendLine');
        drawings.setOwner(ownerOf(new ChartEditor({ drawings: document })));
        expect(drawings.selection).toBeNull();
        expect(drawings.tool).toBeNull();
        drawings.select('same-id');
        drawings.setOwner(null);
        expect(drawings.selection).toBeNull();
        expect(drawings.document.drawings).toEqual(document.drawings);
    });

    test('take its document, and send it every change and undo', () => {
        const editor = new ChartEditor({ drawings: { version: 1, drawings: [line('kept')] } });
        const drawings = new DrawingEditor({ document: { version: 1, drawings: [line('dropped')] } });
        const documents: unknown[] = [];
        drawings.setOwner(ownerOf(editor));
        drawings.onDocumentChange((document) => documents.push(document));
        expect(drawings.document).toBe(editor.drawings);
        expect(drawings.canUndo).toBe(false);
        drawings.apply({ type: 'add', drawing: line('new') });
        expect(editor.drawings.drawings.map(({ id }) => id)).toEqual(['kept', 'new']);
        expect(drawings.document).toBe(editor.drawings);
        expect(documents).toEqual([editor.drawings]);
        drawings.select('new');
        drawings.undo();
        expect(drawings.selection).toBeNull();
        expect(drawings.canRedo).toBe(true);
        drawings.redo();
        expect(editor.drawings.drawings).toHaveLength(2);
    });

    test('tell their controls when a change of something else can be undone', () => {
        const editor = new ChartEditor();
        const drawings = new DrawingEditor();
        drawings.setOwner(ownerOf(editor));
        let views = 0;
        drawings.onViewChange(() => views++);
        editor.dispatch({ type: 'updatePane', id: 'main', changes: { scale: { mode: 'log' } } });
        expect(drawings.canUndo).toBe(true);
        expect(views).toBe(1);
    });

    test('keep the document and start a history of their own once let go', () => {
        const editor = new ChartEditor();
        const drawings = new DrawingEditor();
        drawings.setOwner(ownerOf(editor));
        drawings.apply({ type: 'add', drawing: line('a') });
        expect(() => drawings.setDocument({ version: 1, drawings: [] })).toThrow('have an owner');
        expect(() => drawings.setOwner(ownerOf(editor))).toThrow('already have an owner');
        drawings.setOwner(null);
        expect(drawings.document.drawings).toHaveLength(1);
        expect(drawings.canUndo).toBe(false);
        drawings.removeAll();
        expect(editor.drawings.drawings).toHaveLength(1);
        const controlled = new DrawingEditor({ controlled: true });
        expect(() => controlled.setOwner(ownerOf(editor))).toThrow('controlled');
    });
});
