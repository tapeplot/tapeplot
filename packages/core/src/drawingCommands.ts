import {
    DrawingDocumentError,
    readDrawing,
    readDrawings,
    type Drawing,
    type DrawingAnchor,
    type DrawingDocument,
    type DrawingOptionsByTool,
    type DrawingStyle,
    type DrawingTool
} from './drawingDocument';
import { describeJson, JsonFields } from './jsonFields';

/**
 * Every change to a drawings document is a command: a plain, serializable object, applied by one pure function that
 * checks it as the document's parser checks a document. The pointer, the keyboard, a host's own controls and a future
 * agent or mobile host all change drawings this way, and undo and redo are commands too (each change's inverse).
 */

/** What an update may change of a drawing: any of these, the rest kept. `style` and `options` are merged field by field. */
export interface DrawingChanges {
    anchors?: DrawingAnchor[];
    style?: Partial<DrawingStyle>;
    options?: Partial<DrawingOptionsByTool[DrawingTool]>;
    intervalSeconds?: number;
    locked?: boolean;
    hidden?: boolean;
}

/**
 * One change to a drawing document, as `DrawingEditor.apply` takes it and undo records it. Applying one that names no
 * drawing of the document, or a drawing or index that is not valid, throws a `DrawingDocumentError` naming the field.
 */
export type DrawingCommand =
    /** Adds a drawing at `index` in drawing order (0 is drawn first, at the bottom), or on top when absent. */
    | { type: 'add'; drawing: Drawing; index?: number }
    /** Changes some of a drawing's fields. */
    | { type: 'update'; id: string; changes: DrawingChanges }
    | { type: 'remove'; id: string }
    /** Moves a drawing to `index` in drawing order. */
    | { type: 'reorder'; id: string; index: number }
    /** Replaces every drawing, as loading a document or removing all does. */
    | { type: 'replaceAll'; drawings: readonly Drawing[] };

type DrawingCommandType = DrawingCommand['type'];

const failure = (path: string, problem: string): DrawingDocumentError => new DrawingDocumentError(path, problem);

class Fields extends JsonFields {
    constructor(value: unknown, path: string) {
        super(value, path, failure, 'a drawing command');
    }
}

/** A change applied, with the command that undoes it exactly. */
interface AppliedCommand {
    document: DrawingDocument;
    inverse: DrawingCommand;
}

function indexOfId(document: DrawingDocument, id: string, path: string): number {
    const index = document.drawings.findIndex((drawing) => drawing.id === id);
    if (index < 0) throw failure(path, `is "${id}", which no drawing in the document has`);
    return index;
}

function checkIndex(index: number, size: number, path: string): void {
    if (!Number.isInteger(index) || index < 0 || index > size)
        throw failure(path, `must be a whole number from 0 to ${size}, got ${index}`);
}

/** The drawing with `changes` applied, checked as a document's drawings are. */
function changedDrawing(drawing: Drawing, changes: DrawingChanges, path = 'command.changes'): Drawing {
    const merged = {
        ...drawing,
        ...(changes.anchors === undefined ? {} : { anchors: changes.anchors }),
        ...(changes.intervalSeconds === undefined ? {} : { intervalSeconds: changes.intervalSeconds }),
        ...(changes.locked === undefined ? {} : { locked: changes.locked }),
        ...(changes.hidden === undefined ? {} : { hidden: changes.hidden }),
        style: changes.style === undefined ? drawing.style : { ...drawing.style, ...changes.style },
        options: changes.options === undefined ? drawing.options : { ...drawing.options, ...changes.options }
    };
    try {
        return readDrawing(merged, 'drawing');
    } catch (error) {
        // The drawing's own fields are reported where the command changed them.
        if (error instanceof DrawingDocumentError)
            throw failure(error.path.replace(/^drawing/, path), error.message.slice(error.path.length + 1));
        throw error;
    }
}

/** The changes that put back what `changes` replaced in `before`, so applying them after `changes` restores `before` exactly. */
function restoring(before: Drawing, changes: DrawingChanges): DrawingChanges {
    return {
        ...(changes.anchors === undefined ? {} : { anchors: before.anchors }),
        ...(changes.style === undefined ? {} : { style: before.style }),
        ...(changes.options === undefined ? {} : { options: before.options }),
        ...(changes.intervalSeconds === undefined ? {} : { intervalSeconds: before.intervalSeconds }),
        ...(changes.locked === undefined ? {} : { locked: before.locked }),
        ...(changes.hidden === undefined ? {} : { hidden: before.hidden })
    };
}

/**
 * Applies a command to a document and returns the new document with the command that undoes it, or throws a
 * `DrawingDocumentError` naming what is wrong: a drawing that would not parse, an id that is taken or missing, an
 * index out of range. The document given is never changed, and drawings the command leaves alone are kept as they
 * are (the same objects), so history holds little.
 */
export function applyDrawingCommand(document: DrawingDocument, command: DrawingCommand): AppliedCommand {
    const { drawings } = document;
    switch (command.type) {
        case 'add': {
            const drawing = readDrawing(command.drawing, 'command.drawing');
            if (drawings.some((other) => other.id === drawing.id))
                throw failure('command.drawing.id', `is "${drawing.id}", which another drawing already has`);
            const index = command.index ?? drawings.length;
            checkIndex(index, drawings.length, 'command.index');
            const next = drawings.slice();
            next.splice(index, 0, drawing);
            return { document: { version: 1, drawings: next }, inverse: { type: 'remove', id: drawing.id } };
        }
        case 'update': {
            const index = indexOfId(document, command.id, 'command.id');
            const before = drawings[index]!;
            const after = changedDrawing(before, command.changes);
            const next = drawings.slice();
            next[index] = after;
            return {
                document: { version: 1, drawings: next },
                inverse: { type: 'update', id: command.id, changes: restoring(before, command.changes) }
            };
        }
        case 'remove': {
            const index = indexOfId(document, command.id, 'command.id');
            const next = drawings.slice();
            const [removed] = next.splice(index, 1);
            return { document: { version: 1, drawings: next }, inverse: { type: 'add', drawing: removed!, index } };
        }
        case 'reorder': {
            const from = indexOfId(document, command.id, 'command.id');
            checkIndex(command.index, drawings.length - 1, 'command.index');
            const next = drawings.slice();
            const [moved] = next.splice(from, 1);
            next.splice(command.index, 0, moved!);
            return { document: { version: 1, drawings: next }, inverse: { type: 'reorder', id: command.id, index: from } };
        }
        case 'replaceAll': {
            const next = readDrawings(command.drawings, 'command.drawings');
            return { document: { version: 1, drawings: next }, inverse: { type: 'replaceAll', drawings } };
        }
    }
    const unknown: unknown = command;
    throw failure(
        'command.type',
        `must be add, update, remove, reorder or replaceAll, got ${describeJson((unknown as { type?: unknown }).type)}`
    );
}

export const DRAWING_COMMAND_TYPES: readonly DrawingCommandType[] = ['add', 'update', 'remove', 'reorder', 'replaceAll'];

function readId(fields: Fields): string {
    const id = fields.raw('id');
    if (typeof id !== 'string' || id === '') throw failure(fields.at('id'), `must be a non-empty string, got ${describeJson(id)}`);
    return id;
}

function readIndex(fields: Fields): number {
    return fields.number('index', (value) =>
        Number.isInteger(value) && value >= 0 ? null : `must be a whole number of 0 or more, got ${value}`
    );
}

/** The changes of an update read from JSON: only the fields `DrawingChanges` names, each checked when it is applied. */
function readChanges(value: unknown, path: string): DrawingChanges {
    const fields = new Fields(value, path);
    const changes: DrawingChanges = {};
    const anchors = fields.optional('anchors', (key) => fields.array(key));
    if (anchors !== undefined) changes.anchors = anchors as DrawingAnchor[];
    const style = fields.optional('style', (key) => fields.raw(key));
    if (style !== undefined) {
        if (typeof style !== 'object' || style === null || Array.isArray(style))
            throw failure(fields.at('style'), `must be an object, got ${describeJson(style)}`);
        changes.style = style as Partial<DrawingStyle>;
    }
    const options = fields.optional('options', (key) => fields.raw(key));
    if (options !== undefined) {
        if (typeof options !== 'object' || options === null || Array.isArray(options)) {
            throw failure(fields.at('options'), `must be an object, got ${describeJson(options)}`);
        }
        changes.options = options as DrawingChanges['options'];
    }
    const interval = fields.optional('intervalSeconds', (key) => fields.number(key));
    if (interval !== undefined) changes.intervalSeconds = interval;
    const locked = fields.optional('locked', (key) => fields.boolean(key));
    if (locked !== undefined) changes.locked = locked;
    const hidden = fields.optional('hidden', (key) => fields.boolean(key));
    if (hidden !== undefined) changes.hidden = hidden;
    fields.done();
    return changes;
}

/**
 * Checks a command read from JSON, as an agent or another host sends one, and returns it typed; throws a
 * `DrawingDocumentError` naming the first field that is wrong. The drawings it carries are checked as a document's are;
 * an update's changes are checked against the drawing when it is applied.
 */
export function parseDrawingCommand(value: unknown): DrawingCommand {
    const fields = new Fields(value, 'command');
    const type = fields.oneOf('type', DRAWING_COMMAND_TYPES);
    let command: DrawingCommand;
    switch (type) {
        case 'add': {
            const drawing = readDrawing(fields.raw('drawing'), 'command.drawing');
            const index = fields.optional('index', () => readIndex(fields));
            command = index === undefined ? { type, drawing } : { type, drawing, index };
            break;
        }
        case 'update':
            command = { type, id: readId(fields), changes: readChanges(fields.raw('changes'), fields.at('changes')) };
            break;
        case 'remove':
            command = { type, id: readId(fields) };
            break;
        case 'reorder':
            command = { type, id: readId(fields), index: readIndex(fields) };
            break;
        case 'replaceAll':
            command = { type, drawings: readDrawings(fields.raw('drawings'), 'command.drawings') };
            break;
    }
    fields.done();
    return command;
}
