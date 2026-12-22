import {
    parseChartState,
    parseChartView,
    type ChartState,
    type ChartViewState,
    type DrawingSwitches,
    type DrawingTool,
    type PlayMs,
    type StoryCall
} from '@tapeplot/core';
import { DRAWING_TOOLS, JsonFields, STORY_CALLS, describeJson } from '@tapeplot/core/internal';
import type { ChartTheme, StoryFormatName } from '@tapeplot/web';
import { readBarBlock, readOutputs, type BarBlock, type PackedValues } from './barBlock';
import { ProtocolError } from './protocolError';

/*
 * What the app and the chart's page say to each other. The app sends requests, each with an id, and the page answers every
 * one, with a result or an error. The page also sends events, which answer nothing. Both sides read what they are sent
 * strictly: a kind or a field the protocol does not have is refused, never skipped. Documents of the library itself (a chart
 * command, a study, a trade story, a behavior) are handed to the library's own parsers, which are as strict.
 */

/** Room to leave free at the chart's edges, in points: what a notch, a home indicator or a bar of the app covers. */
export interface ChartInsets {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
}

/** How the page draws, whatever it shows. */
export interface PageLook {
    readonly theme: ChartTheme;
    /** How much larger than usual the chart's text and marks are. */
    readonly textScale: number;
    readonly insets: ChartInsets;
}

/** A font face for the page, as a file's bytes in base64. */
export interface ChartFont {
    /** The family's name, as `JetBrains Mono`. */
    readonly family: string;
    /** The weight the file is for, or the range of a variable font: `400` or `100 900`. */
    readonly weight: string;
    /** The font file (WOFF2, WOFF, TrueType or OpenType) in base64. */
    readonly data: string;
}

/** The page's part of a chart's settings, as `createCanvasViewport` takes them. */
export interface PageChartSettings {
    readonly barIntervalSeconds: number;
    readonly timeZone: string;
    readonly priceDecimals: number | null;
    readonly label: string | null;
    readonly instrument: string | null;
    readonly interval: string | null;
    /** Checked by the viewport. */
    readonly behavior: Readonly<Record<string, unknown>>;
}

/** What a drawing control does that needs nothing but its name. */
const PLAIN_DRAWING_ACTIONS = ['removeSelection', 'duplicateSelection', 'editText', 'cancelText', 'finishPolyline'] as const;

/** What a drawing control does that is not a chart command. */
export type DrawingRequest =
    | { readonly action: (typeof PLAIN_DRAWING_ACTIONS)[number] }
    | { readonly action: 'commitText'; readonly text: string }
    | { readonly action: 'setSwitches'; readonly switches: Partial<DrawingSwitches> };

/** What the replay's controls do. */
export type ReplayRequest =
    | { readonly action: 'play' | 'pause' }
    | { readonly action: 'seek'; readonly time: PlayMs }
    | { readonly action: 'step'; readonly direction: 1 | -1 }
    | { readonly action: 'setSpeed'; readonly speed: number }
    /** The viewer's call in a blind replay, which then plays on as usual; and the way back to playing it blind. */
    | { readonly action: 'call'; readonly call: StoryCall }
    | { readonly action: 'replayBlind' };

/** What a picture is of: the chart as it is on screen, or a replay's composed still in one of its formats. */
export type PictureOf = 'screen' | StoryFormatName;

/** A picture of the chart, as a PNG. */
export interface ChartPicture {
    /** The file's bytes in base64. */
    readonly base64: string;
    /** Its size in pixels. */
    readonly width: number;
    readonly height: number;
    /** What it shows, in words, for its alternative text. */
    readonly description: string;
}

/** Every request, with what it carries and what a success answers. */
export interface PageRequests {
    look: { params: PageLook; result: null };
    fonts: { params: { readonly faces: readonly ChartFont[] }; result: null };
    openChart: { params: { readonly settings: PageChartSettings; readonly state: ChartState | null }; result: null };
    openStory: {
        params: {
            /** Checked by `parseTradeStory` in the page. */
            readonly story: unknown;
            readonly time: PlayMs | null;
            readonly speed: number;
            readonly playing: boolean;
            readonly reducedMotion: boolean;
            /** Whether it plays blind, and what becomes of a story that cannot: refused, or played as usual. */
            readonly blind: boolean;
            readonly blindFallback: 'refuse' | 'play';
            /** The call already made in a blind replay that is opened again; null before it. */
            readonly call: StoryCall | null;
            readonly companionsShown: boolean;
            /** Bar slots in view in each companion; the library's own number when null. */
            readonly companionBars: number | null;
        };
        result: null;
    };
    close: { params: Record<never, never>; result: null };
    setBars: { params: { readonly bars: BarBlock }; result: null };
    updateBars: { params: { readonly bars: BarBlock }; result: null };
    setBehavior: { params: { readonly changes: Readonly<Record<string, unknown>> }; result: null };
    setReducedMotion: { params: { readonly reduced: boolean }; result: null };
    setCompanionsShown: { params: { readonly shown: boolean }; result: null };
    /** Checked by `parseChartCommand` in the page. */
    dispatch: { params: { readonly command: unknown }; result: null };
    /** Answers whether the values were used (`ChartEditor.setStudyData`). */
    setStudyData: { params: { readonly study: unknown; readonly outputs: Readonly<Record<string, PackedValues>> }; result: boolean };
    setStudyValue: {
        params: { readonly id: string; readonly index: number; readonly values: Readonly<Record<string, number | null>> };
        result: boolean;
    };
    drawings: { params: DrawingRequest; result: null };
    replay: { params: ReplayRequest; result: null };
    picture: { params: { readonly of: PictureOf }; result: ChartPicture };
    /** The app went to the background (false) or came back. Answered at once, so it also shows whether the page is alive. */
    setActive: { params: { readonly active: boolean }; result: null };
}

export type RequestType = keyof PageRequests;

/** A request as the page reads it. */
export type PageRequest = {
    [K in RequestType]: { readonly id: number; readonly type: K; readonly params: PageRequests[K]['params'] };
}[RequestType];

/** A chart's state and what its controls need to know, sent after each change of either. */
export interface ChartReport {
    /** The layout and the drawings, without the view. */
    readonly state: ChartState;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    /** The tool the next touch draws with, or null. */
    readonly tool: DrawingTool | null;
    /** How many of that tool's points are placed. */
    readonly placed: number;
    /** The id of the selected drawing, or null. */
    readonly selection: string | null;
    readonly switches: DrawingSwitches;
    /** The ids of the studies without values for what they are now (`ChartEditor.pendingStudies`). */
    readonly pendingStudies: readonly string[];
}

/** A place in a replay worth a mark on the scrubber: where a chapter starts. */
export interface StoryMark {
    readonly time: PlayMs;
    /** The chapter's kind, such as `entry`, when it has one. */
    readonly kind: string | null;
    /** The chapter's title; empty for a chapter that a blind replay has not come to yet. */
    readonly title: string;
}

/** A story as it plays now: how long, and where its chapters start. Until the viewer's call, a blind replay's end at the decision. */
export interface StoryReport {
    readonly duration: PlayMs;
    readonly marks: readonly StoryMark[];
    /** The replay's name for a screen reader, as `ACME trade replay`. */
    readonly label: string;
}

/** Where a blind replay stands with its viewer. */
export interface BlindReport {
    /** Whether it has come to the decision and waits for the call. */
    readonly asking: boolean;
    /** The call made; null while the replay is blind. */
    readonly call: StoryCall | null;
    /** The call beside how the trade went, in words, once it is made. */
    readonly text: string | null;
}

/** The companion charts of the story that is open. */
export interface CompanionsReport {
    /** Each one's instrument and interval, as `ACME · 1D`. */
    readonly titles: readonly string[];
    /** Whether they are wanted (`TapeplotSession.setCompanionsShown`). */
    readonly shown: boolean;
    /** Whether they fit under the story's chart; without room none is drawn. */
    readonly room: boolean;
}

/** The decision a chapter is about, in words. */
export interface StoryDecisionReport {
    readonly role: 'rule' | 'context';
    readonly label: string;
    readonly detail: string | null;
    readonly lines: readonly string[];
}

/** The value of a lower pane at the replay's time. */
export interface StoryReading {
    readonly title: string;
    readonly value: string | null;
    readonly color: string | null;
}

/** What a replay shows now, in words, for the controls around it. */
export interface ReplayReport {
    readonly time: PlayMs;
    readonly playing: boolean;
    readonly speed: number;
    /** The chapter playing, from 0. */
    readonly chapter: number;
    readonly caption: string;
    /** The instrument, the interval, the side and the strategy. */
    readonly name: readonly string[];
    /** What indexed prices are measured from; null for real prices. */
    readonly basis: string | null;
    readonly headline: { readonly text: string; readonly color: string };
    readonly facts: readonly string[];
    readonly decision: StoryDecisionReport | null;
    readonly readings: readonly StoryReading[];
    /** Null for a story played as usual. */
    readonly blind: BlindReport | null;
}

/** Every event, with what it carries. */
export interface PageEvents {
    chart: ChartReport;
    view: ChartViewState;
    /** The chart's description for a screen reader. */
    description: string;
    story: StoryReport;
    replay: ReplayReport;
    companions: CompanionsReport;
    /** A callout's or a text note's text to edit; null when the editing ended. */
    textEdit: { readonly text: string } | null;
    /** Whether a touch now down is the chart's, so nothing around it may scroll. */
    touch: boolean;
}

type EventType = keyof PageEvents;

/** A message from the page, as the app reads it. */
export type PageMessage =
    | { readonly kind: 'ready' }
    | { readonly kind: 'reply'; readonly id: number; readonly result: unknown }
    | { readonly kind: 'refusal'; readonly id: number; readonly error: { readonly name: string; readonly message: string } }
    | { [K in EventType]: { readonly kind: 'event'; readonly type: K; readonly data: PageEvents[K] } }[EventType]
    /** Something went wrong in the page that answers no request. */
    | { readonly kind: 'fault'; readonly error: { readonly name: string; readonly message: string } };

const failure = (path: string, problem: string): ProtocolError => new ProtocolError(path, problem);

const fieldsOf = (value: unknown, path: string): JsonFields => new JsonFields(value, path, failure, "the bridge's protocol");

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new ProtocolError('message', `is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Reads an object whose every field is read by `read`; a field it does not read is refused. */
function readObject<T>(value: unknown, path: string, read: (fields: JsonFields) => T): T {
    const fields = fieldsOf(value, path);
    const result = read(fields);
    fields.done();
    return result;
}

/** A text that may be empty. */
function readText(fields: JsonFields, key: string): string {
    const value = fields.raw(key);
    if (typeof value !== 'string') throw failure(fields.at(key), `must be text, got ${describeJson(value)}`);
    return value;
}

function readNullable<T>(fields: JsonFields, key: string, read: (key: string) => T): T | null {
    return fields.raw(key) === null ? null : read(key);
}

function readList<T>(fields: JsonFields, key: string, read: (value: unknown, path: string) => T): T[] {
    return fields.array(key).map((value, i) => read(value, `${fields.at(key)}[${i}]`));
}

function textEntry(value: unknown, path: string): string {
    if (typeof value !== 'string') throw failure(path, `must be text, got ${describeJson(value)}`);
    return value;
}

/** An object handed on to a parser of the library's own, which checks what is in it. */
function readOpaque(fields: JsonFields, key: string): Readonly<Record<string, unknown>> {
    const value = fields.raw(key);
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw failure(fields.at(key), `must be an object, got ${describeJson(value)}`);
    return value as Record<string, unknown>;
}

const positive = (value: number): string | null => (value > 0 ? null : `must be above 0, got ${value}`);
const notNegative = (value: number): string | null => (value >= 0 ? null : `must be 0 or more, got ${value}`);
const whole = (value: number): string | null =>
    Number.isInteger(value) && value >= 0 ? null : `must be a whole number of 0 or more, got ${value}`;

const COLOR = /^#[0-9a-f]{6}$/i;
const THEME_COLORS = [
    'bg',
    'panel',
    'line',
    'grid',
    'text',
    'muted',
    'up',
    'down',
    'accent',
    'onAccent',
    'pos',
    'neg',
    'label',
    'chipLine'
] as const;

function readColor(fields: JsonFields, key: string): string {
    const value = fields.string(key);
    if (!COLOR.test(value)) throw failure(fields.at(key), `must be a six-digit hex color, got ${describeJson(value)}`);
    return value;
}

/** Checks a theme: every color of `ChartTheme`, each six-digit hex. */
export function readTheme(value: unknown, path: string): ChartTheme {
    return readObject(value, path, (fields) => {
        const colors = Object.fromEntries(THEME_COLORS.map((key) => [key, readColor(fields, key)])) as Record<
            (typeof THEME_COLORS)[number],
            string
        >;
        const crosshairLine = fields.optional('crosshairLine', (key) => readColor(fields, key));
        return { ...colors, ...(crosshairLine === undefined ? {} : { crosshairLine }) };
    });
}

/** The most a chart's text may be scaled, either way. */
export const TEXT_SCALE_LIMITS = { min: 0.5, max: 3 } as const;

const REQUEST_READERS: { readonly [K in RequestType]: (fields: JsonFields) => PageRequests[K]['params'] } = {
    look: (fields) => ({
        theme: readTheme(fields.raw('theme'), fields.at('theme')),
        textScale: fields.number('textScale', (scale) =>
            scale >= TEXT_SCALE_LIMITS.min && scale <= TEXT_SCALE_LIMITS.max
                ? null
                : `must be from ${TEXT_SCALE_LIMITS.min} to ${TEXT_SCALE_LIMITS.max}, got ${scale}`
        ),
        insets: readObject(fields.raw('insets'), fields.at('insets'), (insets) => ({
            top: insets.number('top', notNegative),
            right: insets.number('right', notNegative),
            bottom: insets.number('bottom', notNegative),
            left: insets.number('left', notNegative)
        }))
    }),
    fonts: (fields) => ({
        faces: readList(fields, 'faces', (value, path) =>
            readObject(value, path, (face) => ({ family: face.string('family'), weight: face.string('weight'), data: face.string('data') }))
        )
    }),
    openChart: (fields) => ({
        settings: readObject(fields.raw('settings'), fields.at('settings'), (settings) => ({
            barIntervalSeconds: settings.number('barIntervalSeconds', positive),
            timeZone: settings.string('timeZone'),
            priceDecimals: readNullable(settings, 'priceDecimals', (key) => settings.number(key, whole)),
            label: readNullable(settings, 'label', (key) => settings.string(key)),
            instrument: readNullable(settings, 'instrument', (key) => settings.string(key)),
            interval: readNullable(settings, 'interval', (key) => settings.string(key)),
            behavior: readOpaque(settings, 'behavior')
        })),
        state: readNullable(fields, 'state', (key) => parseChartState(fields.raw(key)))
    }),
    openStory: (fields) => ({
        story: readOpaque(fields, 'story'),
        time: readNullable(fields, 'time', (key) => fields.number(key, notNegative)),
        speed: fields.number('speed', positive),
        playing: fields.boolean('playing'),
        reducedMotion: fields.boolean('reducedMotion'),
        blind: fields.boolean('blind'),
        blindFallback: fields.oneOf('blindFallback', ['refuse', 'play'] as const),
        call: readNullable(fields, 'call', (key) => fields.oneOf(key, STORY_CALLS)),
        companionsShown: fields.boolean('companionsShown'),
        companionBars: readNullable(fields, 'companionBars', (key) => fields.number(key, whole))
    }),
    close: () => ({}),
    setBars: (fields) => ({ bars: readBarBlock(fields.raw('bars'), fields.at('bars')) }),
    updateBars: (fields) => ({ bars: readBarBlock(fields.raw('bars'), fields.at('bars')) }),
    setBehavior: (fields) => ({ changes: readOpaque(fields, 'changes') }),
    setReducedMotion: (fields) => ({ reduced: fields.boolean('reduced') }),
    setCompanionsShown: (fields) => ({ shown: fields.boolean('shown') }),
    dispatch: (fields) => ({ command: readOpaque(fields, 'command') }),
    setStudyData: (fields) => {
        // Checked as it is unpacked, where it is used; here only that it is an object.
        const outputs = readOpaque(fields, 'outputs') as Record<string, PackedValues>;
        const study = fields.raw('study');
        return { study: typeof study === 'string' ? fields.string('study') : readOpaque(fields, 'study'), outputs };
    },
    setStudyValue: (fields) => ({
        id: fields.string('id'),
        index: fields.number('index', whole),
        values: readObject(fields.raw('values'), fields.at('values'), (values) =>
            Object.fromEntries(
                Object.keys(fields.raw('values') as object).map((name) => [name, readNullable(values, name, (key) => values.number(key))])
            )
        )
    }),
    drawings: (fields) => {
        const action = fields.oneOf('action', [...PLAIN_DRAWING_ACTIONS, 'commitText', 'setSwitches'] as const);
        if (action === 'commitText') return { action, text: readText(fields, 'text') };
        if (action === 'setSwitches') {
            const switches = readObject(fields.raw('switches'), fields.at('switches'), (given) =>
                Object.fromEntries(
                    SWITCHES.flatMap((name) => {
                        const value = given.optional(name, (key) => given.boolean(key));
                        return value === undefined ? [] : [[name, value]];
                    })
                )
            );
            return { action, switches };
        }
        return { action };
    },
    replay: (fields) => {
        const action = fields.oneOf('action', ['play', 'pause', 'seek', 'step', 'setSpeed', 'call', 'replayBlind'] as const);
        switch (action) {
            case 'seek':
                return { action, time: fields.number('time', notNegative) };
            case 'step':
                return {
                    action,
                    direction: fields.number('direction', (value) => (value === 1 || value === -1 ? null : 'must be 1 or -1')) as 1 | -1
                };
            case 'setSpeed':
                return { action, speed: fields.number('speed', positive) };
            case 'call':
                return { action, call: fields.oneOf('call', STORY_CALLS) };
            default:
                return { action };
        }
    },
    picture: (fields) => ({ of: fields.oneOf('of', ['screen', 'preview', 'portrait', 'landscape'] as const) }),
    setActive: (fields) => ({ active: fields.boolean('active') })
};

const SWITCHES = ['keepDrawing', 'magnet', 'hideAll'] as const satisfies readonly (keyof DrawingSwitches)[];

const REQUEST_TYPES = Object.keys(REQUEST_READERS) as readonly RequestType[];

/** Writes a request for the page. */
export function writeRequest<K extends RequestType>(id: number, type: K, params: PageRequests[K]['params']): string {
    return JSON.stringify({ id, type, params });
}

/**
 * A request the page cannot take: the id it came with, so that it is answered, and what is wrong with it. `id` is null when
 * not even that can be read.
 */
export interface BadRequest {
    readonly id: number | null;
    readonly error: Error;
}

/** Reads a request in the page, or says what is wrong with it. */
export function readRequest(text: string): PageRequest | BadRequest {
    let id: number | null = null;
    try {
        return readObject(parseJson(text), 'request', (fields) => {
            const given = fields.number('id', whole);
            id = given;
            const type = fields.oneOf('type', REQUEST_TYPES);
            const params = readObject<PageRequests[RequestType]['params']>(fields.raw('params'), type, REQUEST_READERS[type]);
            return { id: given, type, params } as PageRequest;
        });
    } catch (error) {
        return { id, error: error instanceof Error ? error : new Error(String(error)) };
    }
}

/** Checks the outputs of a `setStudyData` request. */
export const readStudyOutputs = (outputs: Readonly<Record<string, PackedValues>>): ReturnType<typeof readOutputs> =>
    readOutputs(outputs, 'setStudyData.outputs');

const readTool = (fields: JsonFields, key: string): DrawingTool => fields.oneOf(key, DRAWING_TOOLS);

const EVENT_READERS: { readonly [K in EventType]: (message: JsonFields, key: string) => PageEvents[K] } = {
    chart: (message, key) =>
        readObject(message.raw(key), 'chart', (fields) => ({
            state: parseChartState(fields.raw('state')),
            canUndo: fields.boolean('canUndo'),
            canRedo: fields.boolean('canRedo'),
            tool: readNullable(fields, 'tool', (name) => readTool(fields, name)),
            placed: fields.number('placed', whole),
            selection: readNullable(fields, 'selection', (name) => fields.string(name)),
            switches: readObject(fields.raw('switches'), fields.at('switches'), (switches) => ({
                keepDrawing: switches.boolean('keepDrawing'),
                magnet: switches.boolean('magnet'),
                hideAll: switches.boolean('hideAll')
            })),
            pendingStudies: readList(fields, 'pendingStudies', textEntry)
        })),
    view: (message, key) => parseChartView(message.raw(key)),
    description: (message, key) => readText(message, key),
    story: (message, key) =>
        readObject(message.raw(key), 'story', (fields) => ({
            duration: fields.number('duration', notNegative),
            marks: readList(fields, 'marks', (value, path) =>
                readObject(value, path, (mark) => ({
                    time: mark.number('time', notNegative),
                    kind: readNullable(mark, 'kind', (name) => mark.string(name)),
                    title: readText(mark, 'title')
                }))
            ),
            label: fields.string('label')
        })),
    replay: (message, key) =>
        readObject(message.raw(key), 'replay', (fields) => ({
            time: fields.number('time', notNegative),
            playing: fields.boolean('playing'),
            speed: fields.number('speed', positive),
            chapter: fields.number('chapter', whole),
            caption: readText(fields, 'caption'),
            name: readList(fields, 'name', textEntry),
            basis: readNullable(fields, 'basis', (name) => readText(fields, name)),
            headline: readObject(fields.raw('headline'), fields.at('headline'), (headline) => ({
                text: readText(headline, 'text'),
                color: readColor(headline, 'color')
            })),
            facts: readList(fields, 'facts', textEntry),
            decision: readNullable(fields, 'decision', (name) =>
                readObject(fields.raw(name), fields.at(name), (decision) => ({
                    role: decision.oneOf('role', ['rule', 'context'] as const),
                    label: readText(decision, 'label'),
                    detail: readNullable(decision, 'detail', (part) => readText(decision, part)),
                    lines: readList(decision, 'lines', textEntry)
                }))
            ),
            readings: readList(fields, 'readings', (value, path) =>
                readObject(value, path, (reading) => ({
                    title: readText(reading, 'title'),
                    value: readNullable(reading, 'value', (name) => readText(reading, name)),
                    color: readNullable(reading, 'color', (name) => readColor(reading, name))
                }))
            ),
            blind: readNullable(fields, 'blind', (name) =>
                readObject(fields.raw(name), fields.at(name), (blind) => ({
                    asking: blind.boolean('asking'),
                    call: readNullable(blind, 'call', (part) => blind.oneOf(part, STORY_CALLS)),
                    text: readNullable(blind, 'text', (part) => readText(blind, part))
                }))
            )
        })),
    companions: (message, key) =>
        readObject(message.raw(key), 'companions', (fields) => ({
            titles: readList(fields, 'titles', textEntry),
            shown: fields.boolean('shown'),
            room: fields.boolean('room')
        })),
    textEdit: (message, key) =>
        readNullable(message, key, () => readObject(message.raw(key), 'textEdit', (fields) => ({ text: readText(fields, 'text') }))),
    touch: (message, key) => message.boolean(key)
};

const EVENT_TYPES = Object.keys(EVENT_READERS) as readonly EventType[];

function readError(value: unknown, path: string): { name: string; message: string } {
    return readObject(value, path, (fields) => ({ name: fields.string('name'), message: readText(fields, 'message') }));
}

/** Reads a message from the page. Throws a `ProtocolError`, or the library's error for one of its documents. */
export function readPageMessage(text: string): PageMessage {
    return readObject(parseJson(text), 'message', (fields): PageMessage => {
        const kind = fields.oneOf('kind', ['ready', 'reply', 'refusal', 'event', 'fault'] as const);
        switch (kind) {
            case 'ready':
                return { kind };
            case 'reply':
                return { kind, id: fields.number('id', whole), result: fields.raw('result') };
            case 'refusal':
                return { kind, id: fields.number('id', whole), error: readError(fields.raw('error'), fields.at('error')) };
            case 'fault':
                return { kind, error: readError(fields.raw('error'), fields.at('error')) };
            case 'event': {
                const type = fields.oneOf('type', EVENT_TYPES);
                return { kind, type, data: EVENT_READERS[type](fields, 'data') } as PageMessage;
            }
        }
    });
}

const readNothing = (value: unknown, path: string): null => {
    if (value !== null) throw failure(path, `must be null, got ${describeJson(value)}`);
    return null;
};
const readFlag = (value: unknown, path: string): boolean => {
    if (typeof value !== 'boolean') throw failure(path, `must be true or false, got ${describeJson(value)}`);
    return value;
};

const RESULT_READERS: { readonly [K in RequestType]: (value: unknown, path: string) => PageRequests[K]['result'] } = {
    look: readNothing,
    fonts: readNothing,
    openChart: readNothing,
    openStory: readNothing,
    close: readNothing,
    setBars: readNothing,
    updateBars: readNothing,
    setBehavior: readNothing,
    setReducedMotion: readNothing,
    setCompanionsShown: readNothing,
    dispatch: readNothing,
    setStudyData: readFlag,
    setStudyValue: readFlag,
    drawings: readNothing,
    replay: readNothing,
    picture: (value, path) =>
        readObject(value, path, (fields) => ({
            base64: fields.string('base64'),
            width: fields.number('width', positive),
            height: fields.number('height', positive),
            description: readText(fields, 'description')
        })),
    setActive: readNothing
};

/** Checks the result of a request against its type. */
export function readResult<K extends RequestType>(type: K, result: unknown): PageRequests[K]['result'] {
    return RESULT_READERS[type](result, `${type}.result`);
}

/** Writes a message from the page. */
export function writePageMessage(message: PageMessage): string {
    return JSON.stringify(message);
}
