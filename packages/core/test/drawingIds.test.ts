import { afterEach, describe, expect, test } from 'bun:test';
import { DRAWING_ID_PREFIX, DrawingEditor, createDrawing, newDrawingId, parseDrawingDocument, type DrawingDocument } from '../src/index';
import { DRAWING_ID_RANDOM_LENGTH, isNumberedDrawingId } from '../src/drawingIds';
import { at } from './drawingFixtures';

const ID_FORM = new RegExp(`^${DRAWING_ID_PREFIX}[0-9a-z]{${DRAWING_ID_RANDOM_LENGTH}}$`);

const documentWith = (...ids: string[]): DrawingDocument => ({
    version: 1,
    drawings: ids.map((id, index) => createDrawing('horizontalLine', id, [at(index, 100 + index)], 60))
});

describe('newDrawingId', () => {
    test('a short ASCII id of the prefix and random characters, never a numbered one', () => {
        for (let i = 0; i < 1000; i++) {
            const id = newDrawingId();
            expect(id).toMatch(ID_FORM);
            expect(id.length).toBeLessThanOrEqual(128);
            expect(isNumberedDrawingId(id)).toBe(false);
        }
        expect(parseDrawingDocument(documentWith(newDrawingId(), newDrawingId())).drawings).toHaveLength(2);
    });

    test('does not repeat', () => {
        const ids = new Set<string>();
        for (let i = 0; i < 100_000; i++) ids.add(newDrawingId());
        expect(ids.size).toBe(100_000);
    });

    test('numbered ids are told apart', () => {
        for (const id of ['d1', 'd23', 'd0']) expect(isNumberedDrawingId(id)).toBe(true);
        for (const id of ['d', 'd1a', 'D1', 'x1', 'tp-d1', 'level']) expect(isNumberedDrawingId(id)).toBe(false);
    });

    describe('where Web Crypto is absent', () => {
        const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
        afterEach(() => {
            if (!original) throw new Error('This platform has no globalThis.crypto to put back');
            Object.defineProperty(globalThis, 'crypto', original);
        });

        test('throws rather than make an id that might repeat, and an editor with its own generator still works', () => {
            Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
            expect(() => newDrawingId()).toThrow('pass the drawing editor a newId generator of your own');
            expect(() => new DrawingEditor().newId()).toThrow('Web Crypto');
            let next = 0;
            expect(new DrawingEditor({ newId: () => `own-${++next}` }).newId()).toBe('own-1');
        });
    });
});

describe("the editor's new ids", () => {
    test('by default, two editors of the same document never make the same id', () => {
        const start = documentWith('d1', 'd2');
        const one = new DrawingEditor({ document: start });
        const two = new DrawingEditor({ document: start });
        const made = new Set<string>();
        for (let i = 0; i < 200; i++) {
            for (const id of [one.newId(), two.newId()]) {
                expect(id).toMatch(ID_FORM);
                made.add(id);
            }
        }
        expect(made.size).toBe(400);
    });

    test('by default, an id is never used again after its drawing is deleted', () => {
        // Drawings with simple sequential ids, where counting on from the highest would hand out a deleted drawing's id again.
        const editor = new DrawingEditor({ document: documentWith('d1', 'd2', 'd3') });
        editor.apply({ type: 'remove', id: 'd3' });
        expect(editor.newId()).not.toBe('d3');

        const id = editor.newId();
        editor.apply({ type: 'add', drawing: createDrawing('zone', id, [at(1, 100), at(4, 101)], 60) });
        editor.apply({ type: 'remove', id });
        for (let i = 0; i < 100; i++) expect(editor.newId()).not.toBe(id);
    });

    test('a generator of its own: its ids, skipping any the document has, and an error when it gives no new one', () => {
        let counter = 0;
        const editor = new DrawingEditor({ document: documentWith('d2'), newId: () => `d${++counter}` });
        expect(editor.newId()).toBe('d1');
        expect(editor.newId()).toBe('d3');
        const stuck = new DrawingEditor({ document: documentWith('same'), newId: () => 'same' });
        expect(() => stuck.newId()).toThrow('only ids the document already has');
    });
});
