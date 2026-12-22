import { describe, expect, test } from 'bun:test';
import { DRAWING_COLOR_NAMES } from '../src/drawingDocument';
import { DrawingEditor, type Drawing, type DrawingCommand, type DrawingDocument } from '../src/index';
import { UNDO_DEPTH, UndoHistory } from '../src/undoHistory';
import { applyDrawingCommand } from '../src/drawingCommands';
import { at, documentOf, everyTool, generator } from './drawingFixtures';

/** A random command that applies to the document: add, update, remove, reorder or replace all. */
function randomCommand(document: DrawingDocument, random: () => number, fresh: () => string): DrawingCommand {
    const { drawings } = document;
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const kind = drawings.length === 0 ? 0 : Math.floor(random() * 6);
    const template = pick(everyTool());
    switch (kind) {
        case 0:
            return { type: 'add', drawing: { ...template, id: fresh() } as Drawing, index: Math.floor(random() * (drawings.length + 1)) };
        case 1: {
            const target = pick(drawings);
            return {
                type: 'update',
                id: target.id,
                changes: { style: { color: pick(DRAWING_COLOR_NAMES), width: 1 + Math.floor(random() * 4) }, locked: random() < 0.5 }
            };
        }
        case 2: {
            const target = pick(drawings);
            // One shift for every anchor, so a position's stop and target keep sharing its right edge.
            const shift = 60 * Math.floor(random() * 5);
            const anchors = target.anchors.map((anchor) => ({ time: anchor.time + shift, price: anchor.price }));
            return { type: 'update', id: target.id, changes: { anchors, hidden: random() < 0.3 } };
        }
        case 3:
            return { type: 'remove', id: pick(drawings).id };
        case 4:
            return { type: 'reorder', id: pick(drawings).id, index: Math.floor(random() * drawings.length) };
        default:
            return random() < 0.5 ? { type: 'replaceAll', drawings: [] } : { type: 'replaceAll', drawings: everyTool().slice(0, 3) };
    }
}

describe('drawing commands', () => {
    test('each command’s inverse gives back exactly the document before it', () => {
        const start = documentOf(everyTool());
        const commands: DrawingCommand[] = [
            { type: 'add', drawing: { ...everyTool()[0]!, id: 'new' } as Drawing, index: 3 },
            { type: 'update', id: 'zone', changes: { style: { fill: 0.5 }, options: { extendRight: true } } },
            { type: 'update', id: 'ray', changes: { anchors: [at(1, 90), at(2, 91)], locked: true } },
            { type: 'remove', id: 'position' },
            { type: 'reorder', id: 'trendLine', index: 10 },
            { type: 'replaceAll', drawings: [] }
        ];
        for (const command of commands) {
            const { document, inverse } = applyDrawingCommand(start, command);
            expect(document).not.toEqual(start);
            expect(applyDrawingCommand(document, inverse).document).toEqual(start);
        }
    });

    test('a command leaves the document it was given alone, and keeps drawings it does not touch', () => {
        const start = documentOf(everyTool());
        const copy = structuredClone(start);
        const { document } = applyDrawingCommand(start, { type: 'update', id: 'zone', changes: { locked: true } });
        expect(start).toEqual(copy);
        expect(document.drawings[0]).toBe(start.drawings[0]!);
    });

    test('a command that does not apply throws with the path of what is wrong', () => {
        const start = documentOf(everyTool());
        expect(() => applyDrawingCommand(start, { type: 'remove', id: 'nope' })).toThrow(/^command\.id /);
        expect(() => applyDrawingCommand(start, { type: 'add', drawing: start.drawings[0]! })).toThrow(/^command\.drawing\.id /);
        expect(() => applyDrawingCommand(start, { type: 'reorder', id: 'ray', index: everyTool().length })).toThrow(/^command\.index /);
        expect(() => applyDrawingCommand(start, { type: 'update', id: 'ray', changes: { anchors: [at(0, 1)] } })).toThrow(
            /^command\.changes\.anchors /
        );
        expect(() => applyDrawingCommand(start, { type: 'update', id: 'ray', changes: { style: { width: 9 } } })).toThrow(
            /^command\.changes\.style\.width /
        );
    });
});

describe('history', () => {
    test('property: over random command sequences, undo gives each earlier document exactly and redo each later one', () => {
        for (let seed = 1; seed <= 40; seed++) {
            const random = generator(seed);
            let counter = 0;
            const editor = new DrawingEditor({ document: documentOf(everyTool()) });
            const seen: DrawingDocument[] = [editor.document];
            const steps = 5 + Math.floor(random() * 30);
            for (let i = 0; i < steps; i++) {
                editor.apply(randomCommand(editor.document, random, () => `r${seed}-${counter++}`));
                seen.push(editor.document);
            }
            for (let i = seen.length - 2; i >= 0; i--) {
                editor.undo();
                expect(editor.document).toEqual(seen[i]!);
            }
            expect(editor.canUndo).toBe(false);
            for (let i = 1; i < seen.length; i++) {
                editor.redo();
                expect(editor.document).toEqual(seen[i]!);
            }
            expect(editor.canRedo).toBe(false);
            // Part way back, a new change clears what could be redone.
            const back = Math.min(3, seen.length - 1);
            for (let i = 0; i < back; i++) editor.undo();
            expect(editor.canRedo).toBe(back > 0);
            editor.apply({ type: 'replaceAll', drawings: [] });
            expect(editor.canRedo).toBe(false);
        }
    });

    test('history keeps the stated depth and forgets the oldest step', () => {
        expect(UNDO_DEPTH).toBe(100);
        const editor = new DrawingEditor({ historyDepth: 3 });
        const drawing = everyTool()[2]!;
        for (let i = 0; i < 5; i++) editor.apply({ type: 'add', drawing: { ...drawing, id: `h${i}` } as Drawing });
        editor.undo();
        editor.undo();
        editor.undo();
        expect(editor.canUndo).toBe(false);
        expect(editor.document.drawings.map((d) => d.id)).toEqual(['h0', 'h1']);
        expect(() => editor.undo()).toThrow(/nothing to undo/);
        expect(() => new UndoHistory(0)).toThrow(/depth/);
    });

    test('selection is not part of history', () => {
        const editor = new DrawingEditor({ document: documentOf(everyTool()) });
        editor.apply({ type: 'update', id: 'zone', changes: { locked: true } });
        editor.select('ray');
        editor.undo();
        expect(editor.selection).toBe('ray');
        editor.apply({ type: 'remove', id: 'ray' });
        expect(editor.selection).toBeNull();
    });

    test('removing all is one step that undo puts back', () => {
        const start = documentOf(everyTool());
        const editor = new DrawingEditor({ document: start });
        editor.removeAll();
        expect(editor.document.drawings).toEqual([]);
        editor.undo();
        expect(editor.document).toEqual(start);
    });
});

describe('a controlled editor', () => {
    test('proposes each change and takes it when the host passes the same document back', () => {
        const start = documentOf(everyTool());
        const editor = new DrawingEditor({ document: start, controlled: true });
        const proposals: DrawingDocument[] = [];
        editor.onDocumentChange((document) => proposals.push(document));
        editor.apply({ type: 'remove', id: 'ray' });
        expect(proposals).toHaveLength(1);
        expect(editor.document).toBe(start);
        editor.setDocument(proposals[0]!);
        expect(editor.document).toBe(proposals[0]!);
        expect(editor.canUndo).toBe(true);
        editor.undo();
        expect(proposals).toHaveLength(2);
        expect(proposals[1]).toEqual(start);
        editor.setDocument(proposals[1]!);
        expect(editor.canRedo).toBe(true);
    });

    test('two changes before the host answers both apply, in order', () => {
        const editor = new DrawingEditor({ document: documentOf(everyTool()), controlled: true });
        const proposals: DrawingDocument[] = [];
        editor.onDocumentChange((document) => proposals.push(document));
        editor.apply({ type: 'remove', id: 'ray' });
        editor.apply({ type: 'remove', id: 'zone' });
        expect(proposals[1]!.drawings.map((d) => d.id)).not.toContain('ray');
        editor.setDocument(proposals[1]!);
        expect(editor.document.drawings).toHaveLength(everyTool().length - 2);
        editor.undo();
        editor.setDocument(proposals[2]!);
        expect(editor.document.drawings.map((d) => d.id)).toContain('zone');
        expect(editor.document.drawings.map((d) => d.id)).not.toContain('ray');
    });

    test('a document from elsewhere replaces the document and clears history', () => {
        const editor = new DrawingEditor({ document: documentOf(everyTool()), controlled: true });
        editor.onDocumentChange(() => undefined);
        editor.apply({ type: 'remove', id: 'ray' });
        editor.setDocument(documentOf([]));
        expect(editor.canUndo).toBe(false);
        expect(() => editor.setDocument({ version: 1, drawings: [{ id: 'x' }] } as unknown as DrawingDocument)).toThrow(
            /document\.drawings\[0\]/
        );
    });
});
