import { BAR_STYLES, type BarStyle } from './behavior';
import {
    assertLayout,
    CHART_LAYOUT_LIMITS,
    layoutOf,
    readLayout,
    readPane,
    readPaneScale,
    readPaneSize,
    readStudy,
    readStudySeries,
    stateFailure,
    StateFields,
    type ChartLayout,
    type ChartPane,
    type ChartPaneScale,
    type ChartPaneSize,
    type Study,
    type StudySeries
} from './chartLayout';
import { readingDrawings, readPriceRanges, readTimeView, type ChartTimeView, type ChartViewState } from './chartState';
import { deepFreeze } from './deepFreeze';
import { applyDrawingCommand, parseDrawingCommand, type DrawingCommand } from './drawingCommands';
import { DRAWING_TOOLS, type DrawingDocument, type DrawingTool } from './drawingDocument';
import type { UnixSeconds } from './types';

/**
 * Every change to a chart's layout and drawings is a command, and everything else a toolbar, a key, an agent or a remote
 * control may ask of a chart is an action. Both are plain JSON.
 */

/** What an update may change of `T`: any field but those named by `TFixed`, the rest kept. Null takes an optional field off. */
export type ChartChanges<T, TFixed extends PropertyKey = never> = T extends unknown
    ? { readonly [K in Exclude<keyof T, TFixed>]?: T[K] | (undefined extends T[K] ? null : never) }
    : never;

/** Where a study goes: a place in a pane (on top when `index` is absent), or a new pane (at the bottom when `paneIndex` is absent). */
export type StudyPlace =
    | { readonly pane: string; readonly index?: number; readonly newPane?: never; readonly paneIndex?: never }
    | { readonly newPane: Omit<ChartPane, 'studies'>; readonly paneIndex?: number; readonly pane?: never; readonly index?: never };

/** One change to a chart's layout. A pane's index is its place from the top, where the main pane is 0 and stays. */
export type LayoutCommand =
    /** Changes how the main pane draws prices without changing its bars or studies. */
    | { readonly type: 'setBarStyle'; readonly style: BarStyle }
    | { readonly type: 'addPane'; readonly pane: ChartPane; readonly index?: number }
    | {
          readonly type: 'updatePane';
          readonly id: string;
          readonly changes: { readonly size?: ChartPaneSize; readonly scale?: ChartChanges<ChartPaneScale> };
      }
    | { readonly type: 'movePane'; readonly id: string; readonly index: number }
    /** Removes a pane with its studies. */
    | { readonly type: 'removePane'; readonly id: string }
    | ({ readonly type: 'addStudy'; readonly study: Study } & StudyPlace)
    /** Changes some of a study's fields. `params`, `series` and `levels` are replaced whole. */
    | { readonly type: 'updateStudy'; readonly id: string; readonly changes: ChartChanges<Study, 'id'> }
    /** Changes some fields of one series of a study. */
    | {
          readonly type: 'updateSeries';
          readonly study: string;
          readonly id: string;
          readonly changes: ChartChanges<StudySeries, 'id' | 'kind'>;
      }
    /** Moves a study within its pane or to another. A pane below the main one that this leaves empty goes away. */
    | ({ readonly type: 'moveStudy'; readonly id: string } & StudyPlace)
    /** Removes a study. A pane below the main one that this leaves empty goes away. */
    | { readonly type: 'removeStudy'; readonly id: string }
    /** Replaces every pane, as loading a template does. */
    | { readonly type: 'replaceLayout'; readonly layout: ChartLayout };

/** One change to the chart's drawings. */
export interface DrawingsCommand {
    readonly type: 'drawings';
    readonly command: DrawingCommand;
}

/** Several changes as one step of undo. When one cannot be made, none is. */
export interface BatchCommand {
    readonly type: 'batch';
    readonly commands: readonly (LayoutCommand | DrawingsCommand)[];
}

/** One change to what a chart holds, as `ChartEditor.dispatch` takes it: one step of undo. */
export type ChartCommand = LayoutCommand | DrawingsCommand | BatchCommand;

/** Something asked of a chart that changes nothing it holds, so it is not a step of undo. */
export type ChartAction =
    | { readonly type: 'undo' }
    | { readonly type: 'redo' }
    /** Moves along the time axis, sets the price ranges a person could drag (replacing them all), or both. */
    | { readonly type: 'setView'; readonly time?: ChartTimeView; readonly priceRanges?: ChartViewState['priceRanges'] }
    /** Selects a drawing, or none. */
    | { readonly type: 'selectDrawing'; readonly id: string | null }
    /** Arms a drawing tool, or the pointer with null. */
    | { readonly type: 'armTool'; readonly tool: DrawingTool | null }
    /** Shows a crosshair at a time, or takes it away with null. */
    | { readonly type: 'showCrosshair'; readonly time: UnixSeconds | null };

/** What commands change. */
export interface ChartContents {
    readonly layout: ChartLayout;
    readonly drawings: DrawingDocument;
}

/** The `type` of any command or action. */
export type ChartCommandType = ChartCommand['type'] | ChartAction['type'];

const COMMAND = 'a chart command';

const LAYOUT_TYPES: readonly LayoutCommand['type'][] = [
    'addPane',
    'updatePane',
    'movePane',
    'removePane',
    'addStudy',
    'updateStudy',
    'updateSeries',
    'moveStudy',
    'removeStudy',
    'setBarStyle',
    'replaceLayout'
];
const ACTION_TYPES: readonly ChartAction['type'][] = ['undo', 'redo', 'setView', 'selectDrawing', 'armTool', 'showCrosshair'];
/** Every type `parseChartCommand` reads. */
export const CHART_COMMAND_TYPES: readonly ChartCommandType[] = [...LAYOUT_TYPES, 'drawings', 'batch', ...ACTION_TYPES];

/** Whether a message is an action rather than a command. */
export const isAction = (message: ChartCommand | ChartAction): message is ChartAction =>
    ACTION_TYPES.includes(message.type as ChartAction['type']);

const whole = (value: number): string | null =>
    Number.isInteger(value) && value >= 0 ? null : `must be a whole number of 0 or more, got ${value}`;

/** Throws for a field that would set the prototype of an object it is merged into, and not a field of it. */
function assertNoProto(value: object, path: string): void {
    if (Object.hasOwn(value, '__proto__')) throw stateFailure(path, 'has a field named __proto__');
}

/** The changes of an update as they were given: an object, whose fields are checked against what they change when applied. */
function changesOf<T>(fields: StateFields): T {
    const value = fields.raw('changes');
    const changes = new StateFields(value, fields.at('changes'), COMMAND);
    for (const key of ['id', 'kind']) {
        if (changes.has(key)) throw stateFailure(changes.at(key), 'cannot be changed; remove it and add another');
    }
    assertNoProto(value as object, changes.path);
    return { ...(value as object) } as T;
}

function newPaneOf(fields: StateFields): Omit<ChartPane, 'studies'> {
    const value = fields.raw('newPane');
    const pane = new StateFields(value, fields.at('newPane'), COMMAND);
    if (pane.has('studies')) throw stateFailure(pane.at('studies'), 'is not given for a new pane, which starts with the study alone');
    const { id, size, scale } = readPane({ ...(value as object), studies: [] }, pane.path);
    return { id, size, scale };
}

function placeOf(fields: StateFields, command: 'addStudy' | 'moveStudy'): StudyPlace {
    if (fields.has('pane') === fields.has('newPane'))
        throw stateFailure(fields.path, `must say where the study goes: ${command} takes either a pane or a newPane`);
    return fields.has('pane')
        ? { pane: fields.id('pane'), ...fields.givenNumber('index', whole) }
        : { newPane: newPaneOf(fields), ...fields.givenNumber('paneIndex', whole) };
}

function readPaneChanges(fields: StateFields): Extract<LayoutCommand, { type: 'updatePane' }>['changes'] {
    const changes = new StateFields(fields.raw('changes'), fields.at('changes'), COMMAND);
    const read = {
        ...changes.given('size', (key) => readPaneSize(changes.raw(key), changes.at(key))),
        ...changes.given('scale', (key) => {
            const scale = changes.raw(key);
            new StateFields(scale, changes.at(key), COMMAND);
            assertNoProto(scale as object, changes.at(key));
            return { ...(scale as ChartChanges<ChartPaneScale>) };
        })
    };
    changes.done();
    return read;
}

function readLayoutCommand(fields: StateFields, type: LayoutCommand['type']): LayoutCommand {
    switch (type) {
        case 'setBarStyle':
            return { type, style: fields.oneOf('style', BAR_STYLES) };
        case 'addPane':
            return { type, pane: readPane(fields.raw('pane'), fields.at('pane')), ...fields.givenNumber('index', whole) };
        case 'updatePane':
            return { type, id: fields.id('id'), changes: readPaneChanges(fields) };
        case 'movePane':
            return { type, id: fields.id('id'), index: fields.number('index', whole) };
        case 'removePane':
        case 'removeStudy':
            return { type, id: fields.id('id') };
        case 'addStudy':
            return { type, study: readStudy(fields.raw('study'), fields.at('study')), ...placeOf(fields, type) };
        case 'updateStudy':
            return { type, id: fields.id('id'), changes: changesOf(fields) };
        case 'updateSeries':
            return { type, study: fields.id('study'), id: fields.id('id'), changes: changesOf(fields) };
        case 'moveStudy':
            return { type, id: fields.id('id'), ...placeOf(fields, type) };
        case 'replaceLayout':
            return { type, layout: readLayout(fields.raw('layout'), fields.at('layout')) };
    }
}

function readAction(fields: StateFields, type: ChartAction['type']): ChartAction {
    switch (type) {
        case 'undo':
        case 'redo':
            return { type };
        case 'setView':
            return {
                type,
                ...fields.given('time', (key) => readTimeView(fields.raw(key), fields.at(key))),
                ...fields.given('priceRanges', (key) => readPriceRanges(fields.raw(key), fields.at(key)))
            };
        case 'selectDrawing':
            return { type, id: fields.raw('id') === null ? null : fields.id('id') };
        case 'armTool':
            return { type, tool: fields.raw('tool') === null ? null : fields.oneOf('tool', DRAWING_TOOLS) };
        case 'showCrosshair':
            return { type, time: fields.raw('time') === null ? null : fields.number('time') };
    }
}

const isOneOf = <T extends string>(types: readonly T[], type: string): type is T => types.includes(type as T);

function readMessage(value: unknown, path: string, types: readonly ChartCommandType[]): ChartCommand | ChartAction {
    const fields = new StateFields(value, path, COMMAND);
    const type = fields.oneOf('type', types);
    const read = (): ChartCommand | ChartAction => {
        if (isOneOf(LAYOUT_TYPES, type)) return readLayoutCommand(fields, type);
        if (isOneOf(ACTION_TYPES, type)) return readAction(fields, type);
        if (type === 'drawings') {
            const at = fields.at('command');
            return { type, command: readingDrawings('command', at, () => parseDrawingCommand(fields.raw('command'))) };
        }
        const commands = fields.list('commands', CHART_LAYOUT_LIMITS.batch, (command, at) =>
            readMessage(command, at, BATCHED_COMMAND_TYPES)
        );
        return { type: 'batch', commands: commands as BatchCommand['commands'] };
    };
    const message = read();
    fields.done();
    return message;
}

/** What a batch holds: changes, and no batch of its own. */
export const BATCHED_COMMAND_TYPES: readonly ChartCommandType[] = [...LAYOUT_TYPES, 'drawings'];

/**
 * Checks a command or an action read from JSON, as an agent or a remote control sends one, and returns it typed; throws a
 * `ChartStateError` naming the first field that is wrong. The fields an update changes are checked when it is applied,
 * against what they change. `ChartEditor.dispatch` makes all of these checks itself.
 */
export function parseChartCommand(value: unknown): ChartCommand | ChartAction {
    return readMessage(value, 'command', CHART_COMMAND_TYPES);
}

function without<T>(items: readonly T[], index: number): T[] {
    const next = items.slice();
    next.splice(index, 1);
    return next;
}

function withItem<T>(items: readonly T[], index: number, item: T): T[] {
    const next = items.slice();
    next.splice(index, 0, item);
    return next;
}

function replaced<T>(items: readonly T[], index: number, item: T): T[] {
    const next = items.slice();
    next[index] = item;
    return next;
}

function checkIndex(index: number, first: number, last: number, path: string): void {
    if (index < first || index > last)
        throw stateFailure(
            path,
            last < first ? 'has no place to name: there is only the main pane' : `must be from ${first} to ${last}, got ${index}`
        );
}

/** An object with `changes` made, where null takes a field off. It is checked as a whole by whoever asked. */
function merged(before: object, changes: object): unknown {
    const next: Record<string, unknown> = { ...before };
    for (const [key, value] of Object.entries(changes)) {
        if (value === null) delete next[key];
        else if (value !== undefined) next[key] = value;
    }
    return next;
}

function paneIndex(panes: readonly ChartPane[], id: string, path: string): number {
    const index = panes.findIndex((pane) => pane.id === id);
    if (index < 0) throw stateFailure(path, `is "${id}", which no pane has`);
    return index;
}

/** The index of a pane a command may move or remove: any but the main one. */
function lowerPaneIndex(panes: readonly ChartPane[], id: string, path: string): number {
    const index = paneIndex(panes, id, path);
    if (index === 0) throw stateFailure(path, `is "${id}", the main pane, which cannot be moved or removed`);
    return index;
}

interface FoundStudy {
    readonly pane: number;
    readonly index: number;
    readonly study: Study;
}

function findStudy(panes: readonly ChartPane[], id: string, path: string): FoundStudy {
    for (const [pane, { studies }] of panes.entries()) {
        const index = studies.findIndex((study) => study.id === id);
        if (index >= 0) return { pane, index, study: studies[index]! };
    }
    throw stateFailure(path, `is "${id}", which no study has`);
}

/** The panes with one study changed. */
function withStudy(panes: readonly ChartPane[], { pane, index }: FoundStudy, study: Study): ChartPane[] {
    const holder = panes[pane]!;
    return replaced(panes, pane, { ...holder, studies: replaced(holder.studies, index, study) });
}

/** The panes with a study taken out, and the pane left empty by it gone unless it is the main one or `keep`. */
function takenOut(panes: readonly ChartPane[], { pane, index }: FoundStudy, keep?: string): ChartPane[] {
    const holder = panes[pane]!;
    const studies = without(holder.studies, index);
    if (pane > 0 && studies.length === 0 && holder.id !== keep) return without(panes, pane);
    return replaced(panes, pane, { ...holder, studies });
}

/** The panes with a study put where a command says. */
function putIn(panes: readonly ChartPane[], study: Study, place: StudyPlace, path: string): ChartPane[] {
    if (place.newPane !== undefined) {
        const index = place.paneIndex ?? panes.length;
        checkIndex(index, 1, panes.length, `${path}.paneIndex`);
        return withItem(panes, index, { ...place.newPane, studies: [study] });
    }
    const at = paneIndex(panes, place.pane, `${path}.pane`);
    const pane = panes[at]!;
    const index = place.index ?? pane.studies.length;
    checkIndex(index, 0, pane.studies.length, `${path}.index`);
    return replaced(panes, at, { ...pane, studies: withItem(pane.studies, index, study) });
}

/** The panes after one command. Those it leaves alone are the same objects, so undo holds little and drawing compares little. */
function changedPanes(
    panes: readonly ChartPane[],
    command: Exclude<LayoutCommand, { type: 'setBarStyle' | 'replaceLayout' }>,
    path: string
): readonly ChartPane[] {
    switch (command.type) {
        case 'addPane': {
            const index = command.index ?? panes.length;
            checkIndex(index, 1, panes.length, `${path}.index`);
            return withItem(panes, index, command.pane);
        }
        case 'updatePane': {
            const index = paneIndex(panes, command.id, `${path}.id`);
            const pane = panes[index]!;
            const { size = pane.size, scale } = command.changes;
            const changed = scale === undefined ? pane.scale : readPaneScale(merged(pane.scale, scale), `${path}.changes.scale`);
            return replaced(panes, index, { ...pane, size, scale: changed });
        }
        case 'movePane': {
            const from = lowerPaneIndex(panes, command.id, `${path}.id`);
            checkIndex(command.index, 1, panes.length - 1, `${path}.index`);
            return withItem(without(panes, from), command.index, panes[from]!);
        }
        case 'removePane':
            return without(panes, lowerPaneIndex(panes, command.id, `${path}.id`));
        case 'addStudy':
            return putIn(panes, command.study, command, path);
        case 'updateStudy': {
            const found = findStudy(panes, command.id, `${path}.id`);
            return withStudy(panes, found, readStudy(merged(found.study, command.changes), `${path}.changes`));
        }
        case 'updateSeries': {
            const found = findStudy(panes, command.study, `${path}.study`);
            const { series } = found.study;
            const index = series.findIndex((item) => item.id === command.id);
            if (index < 0) throw stateFailure(`${path}.id`, `is "${command.id}", which no series of "${command.study}" has`);
            const changed = readStudySeries(merged(series[index]!, command.changes), `${path}.changes`);
            return withStudy(panes, found, { ...found.study, series: replaced(series, index, changed) });
        }
        case 'moveStudy': {
            const found = findStudy(panes, command.id, `${path}.id`);
            if (command.newPane !== undefined) {
                // Put in first, so `paneIndex` counts the panes as the sender sees them.
                const placed = putIn(panes, found.study, command, path);
                const pane = placed.indexOf(panes[found.pane]!);
                return takenOut(placed, { ...found, pane });
            }
            paneIndex(panes, command.pane, `${path}.pane`);
            return putIn(takenOut(panes, found, command.pane), found.study, command, path);
        }
        case 'removeStudy':
            return takenOut(panes, findStudy(panes, command.id, `${path}.id`));
    }
}

function applyOne(contents: ChartContents, command: LayoutCommand | DrawingsCommand, path: string): ChartContents {
    if (command.type === 'drawings') {
        const { document } = readingDrawings('command', `${path}.command`, () => applyDrawingCommand(contents.drawings, command.command));
        return { layout: contents.layout, drawings: document };
    }
    if (command.type === 'replaceLayout') return { layout: command.layout, drawings: contents.drawings };
    const layout =
        command.type === 'setBarStyle'
            ? layoutOf(contents.layout.panes, command.style)
            : layoutOf(changedPanes(contents.layout.panes, command, path), contents.layout.barStyle);
    assertLayout(layout, 'layout');
    return { layout: deepFreeze(layout), drawings: contents.drawings };
}

/** Whether two layouts are the same, written out. Panes a command left alone are the same objects, so few are written. */
const sameLayout = (a: ChartLayout, b: ChartLayout): boolean =>
    a === b ||
    (a.barStyle === b.barStyle &&
        a.panes.length === b.panes.length &&
        a.panes.every((pane, index) => pane === b.panes[index] || JSON.stringify(pane) === JSON.stringify(b.panes[index])));

/**
 * What a chart holds after a command that `parseChartCommand` has checked, or a `ChartStateError` naming what is wrong. What
 * it is given is never changed, so a command that fails changes nothing and the contents before are there to go back to. A
 * layout that comes out as it was is the same object.
 */
export function applyChartCommand(contents: ChartContents, command: ChartCommand): ChartContents {
    let next = contents;
    if (command.type !== 'batch') next = applyOne(contents, command, 'command');
    else for (const [index, item] of command.commands.entries()) next = applyOne(next, item, `command.commands[${index}]`);
    return sameLayout(contents.layout, next.layout) ? { layout: contents.layout, drawings: next.drawings } : next;
}
