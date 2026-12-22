import { describeJson, JsonFields, wholeSeconds } from './jsonFields';
import type { TextSize } from './sceneStyle';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * Lines, zones, levels and notes on price and indicator panes, kept as one JSON document a host can save and load.
 * An anchor pairs a time in Unix seconds with a value on its pane's scale, so a drawing stays on its bars and values
 * through pan, zoom, resize, a change of scale and a change of bar interval.
 * `parseDrawingDocument` checks a document and throws a `DrawingDocumentError` naming the first field that is wrong; a
 * document it returns is safe to draw, and its JSON parses back to an equal document.
 */

/** The tools. Each makes one kind of drawing; docs/drawings.md lists each one's anchors, options and labels. */
export type DrawingTool =
    | 'trendLine'
    | 'ray'
    | 'extendedLine'
    | 'horizontalLine'
    | 'horizontalRay'
    | 'verticalLine'
    | 'arrow'
    | 'polyline'
    | 'zone'
    | 'ellipse'
    | 'parallelChannel'
    | 'regressionChannel'
    | 'pitchfork'
    | 'fibRetracement'
    | 'fibExtension'
    | 'position'
    | 'anchoredVwap'
    | 'ruler'
    | 'callout'
    | 'textNote';

/** Every tool, in the order a tool rail offers them. */
export const DRAWING_TOOLS: readonly DrawingTool[] = /* @__PURE__ */ deepFreeze([
    'trendLine',
    'ray',
    'extendedLine',
    'horizontalLine',
    'horizontalRay',
    'verticalLine',
    'arrow',
    'polyline',
    'zone',
    'ellipse',
    'parallelChannel',
    'regressionChannel',
    'pitchfork',
    'fibRetracement',
    'fibExtension',
    'position',
    'anchoredVwap',
    'ruler',
    'callout',
    'textNote'
]);

/** Each tool's name in words, for buttons and screen readers. */
export const DRAWING_TOOL_NAMES: Readonly<Record<DrawingTool, string>> = /* @__PURE__ */ deepFreeze({
    trendLine: 'Trend line',
    ray: 'Ray',
    extendedLine: 'Extended line',
    horizontalLine: 'Horizontal line',
    horizontalRay: 'Horizontal ray',
    verticalLine: 'Vertical line',
    arrow: 'Arrow',
    polyline: 'Polyline',
    zone: 'Zone',
    ellipse: 'Ellipse',
    parallelChannel: 'Parallel channel',
    regressionChannel: 'Regression channel',
    pitchfork: 'Andrews pitchfork',
    fibRetracement: 'Fibonacci retracement',
    fibExtension: 'Fibonacci extension',
    position: 'Position',
    anchoredVwap: 'Anchored VWAP',
    ruler: 'Ruler',
    callout: 'Callout',
    textNote: 'Text note'
});

/** How many anchors each tool's drawing has. A polyline has at least its count, and at most `MAX_POLYLINE_ANCHORS`. */
export const DRAWING_ANCHOR_COUNTS: Readonly<Record<DrawingTool, number>> = /* @__PURE__ */ deepFreeze({
    trendLine: 2,
    ray: 2,
    extendedLine: 2,
    horizontalLine: 1,
    horizontalRay: 1,
    verticalLine: 1,
    arrow: 2,
    polyline: 2,
    zone: 2,
    ellipse: 2,
    parallelChannel: 3,
    regressionChannel: 2,
    pitchfork: 3,
    fibRetracement: 2,
    fibExtension: 3,
    position: 3,
    anchoredVwap: 1,
    ruler: 2,
    callout: 2,
    textNote: 1
});

/** The most points a polyline may have. Placing the last of them finishes it. */
export const MAX_POLYLINE_ANCHORS = 500;

/** The fewest and the most anchors a tool's drawing may have, one number for every tool but the polyline. */
export function drawingAnchorLimits(tool: DrawingTool): { readonly least: number; readonly most: number } {
    const least = DRAWING_ANCHOR_COUNTS[tool];
    return { least, most: tool === 'polyline' ? MAX_POLYLINE_ANCHORS : least };
}

/**
 * A point of a drawing in data space: the open time of the slot it is on, in whole Unix seconds (a time past the last
 * bar is a slot the chart's axis carries on to at the bar interval), and a value on the pane's scale. See `anchorSlot` for how a time is
 * put on a slot of a chart, of the interval it was drawn on or another.
 */
export interface DrawingAnchor {
    time: UnixSeconds;
    /** A price on the main pane, or an indicator value on a lower pane. */
    price: number;
}

/**
 * A drawing's color: one of the named colors, which each theme draws in a shade that reads on its background (`neutral`,
 * the default, is the theme's quiet pencil gray; `ink` is its text color), or any six-digit hex color.
 */
export type DrawingColor = DrawingColorName | `#${string}`;

/** The named colors, in the order a palette offers them. None is near the accent or the bar colors. */
export type DrawingColorName = 'neutral' | 'ink' | 'blue' | 'violet' | 'pink';

export const DRAWING_COLOR_NAMES: readonly DrawingColorName[] = /* @__PURE__ */ deepFreeze(['neutral', 'ink', 'blue', 'violet', 'pink']);

/** How a drawing's lines are drawn. */
export type DrawingDash = 'solid' | 'dashed' | 'dotted';

export const DRAWING_DASHES: readonly DrawingDash[] = /* @__PURE__ */ deepFreeze(['solid', 'dashed', 'dotted']);

/** The widths a drawing's lines can take, in CSS pixels. */
export const DRAWING_WIDTHS: readonly number[] = /* @__PURE__ */ deepFreeze([1, 2, 3, 4]);

/** How a drawing looks: its color, line width, dash and fill strength. */
export interface DrawingStyle {
    color: DrawingColor;
    /** The width of its lines in CSS pixels: 1, 2, 3 or 4. */
    width: number;
    dash: DrawingDash;
    /** The strength of its fills, from 0 (none) to 1 (solid), for tools that fill: zone, ellipse, channels, pitchfork, Fibonacci bands, position, ruler. */
    fill: number;
}

/** A trend line's options. `measure` labels its end with the change in price, in percent and in bars. */
export interface TrendLineOptions {
    extendLeft: boolean;
    extendRight: boolean;
    measure: boolean;
}

/** A ray runs from its first anchor through its second to the pane's edge. */
export interface RayOptions {
    measure: boolean;
}

/** An extended line runs through its two anchors to the pane's edge both ways. */
export interface ExtendedLineOptions {
    measure: boolean;
}

/** `axisLabel` shows the line's price in a chip on the price axis. */
export interface HorizontalLineOptions {
    axisLabel: boolean;
}

/** A horizontal ray runs from its anchor to the pane's right edge. `axisLabel` shows its price in a chip on the price axis. */
export interface HorizontalRayOptions {
    axisLabel: boolean;
}

/** `axisLabel` shows the line's time in a chip on the time axis. */
export interface VerticalLineOptions {
    axisLabel: boolean;
}

/** An arrow points from its first anchor to its second. `measure` labels its end as a trend line's does. */
export interface ArrowOptions {
    measure: boolean;
}

/** A polyline has no options. */
export type PolylineOptions = Record<string, never>;

/** `extendRight` runs the zone on to the pane's right edge. */
export interface ZoneOptions {
    extendRight: boolean;
}

/** An ellipse has no options. */
export type EllipseOptions = Record<string, never>;

/** `midline` draws a dashed line halfway between the two sides. */
export interface ParallelChannelOptions {
    extendLeft: boolean;
    extendRight: boolean;
    midline: boolean;
}

/**
 * `deviations` is how many standard deviations of the closes from the fitted line each side stands from it, above 0 and
 * at most 10.
 */
export interface RegressionChannelOptions {
    deviations: number;
    extendLeft: boolean;
    extendRight: boolean;
}

/** `innerLines` draws a dashed line halfway between the median line and each side. */
export interface PitchforkOptions {
    innerLines: boolean;
}

/** One level of a Fibonacci retracement or extension: the ratio of the move, and whether it is drawn. */
export interface FibonacciLevel {
    ratio: number;
    visible: boolean;
}

/**
 * The levels of a Fibonacci retracement or extension, kept in the drawing; `labels` writes each level's ratio and price; `spacing`
 * says how a level's price is worked out: `price` (the default) in equal steps of price, `logPrice` in equal steps of
 * the price's logarithm, which is how the levels fall evenly on a log scale.
 */
export interface FibonacciOptions {
    levels: FibonacciLevel[];
    extendRight: boolean;
    labels: boolean;
    spacing: 'price' | 'logPrice';
}

/** The default levels of a retracement. */
export const FIBONACCI_LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

/** The default levels of an extension. */
export const FIBONACCI_EXTENSION_LEVELS: readonly number[] = [0, 0.382, 0.618, 1, 1.272, 1.618, 2.618];

/** `outcome` reads the bars after the entry and says what happened (see `positionOutcome`). */
export interface PositionOptions {
    outcome: boolean;
}

/** `label` writes the line's latest value at its right end. */
export interface AnchoredVwapOptions {
    label: boolean;
}

/** A ruler has no options. */
export type RulerOptions = Record<string, never>;

/** A callout's text: one or more lines, not blank. */
export interface CalloutOptions {
    text: string;
}

/** A text note's text, one or more lines and not blank, and its size. */
export interface TextNoteOptions {
    text: string;
    size: TextSize;
}

/** The sizes a text note can take. */
export const TEXT_NOTE_SIZES: readonly TextSize[] = /* @__PURE__ */ deepFreeze(['small', 'medium', 'large']);

/** The options of each tool's drawing. */
export interface DrawingOptionsByTool {
    trendLine: TrendLineOptions;
    ray: RayOptions;
    extendedLine: ExtendedLineOptions;
    horizontalLine: HorizontalLineOptions;
    horizontalRay: HorizontalRayOptions;
    verticalLine: VerticalLineOptions;
    arrow: ArrowOptions;
    polyline: PolylineOptions;
    zone: ZoneOptions;
    ellipse: EllipseOptions;
    parallelChannel: ParallelChannelOptions;
    regressionChannel: RegressionChannelOptions;
    pitchfork: PitchforkOptions;
    fibRetracement: FibonacciOptions;
    fibExtension: FibonacciOptions;
    position: PositionOptions;
    anchoredVwap: AnchoredVwapOptions;
    ruler: RulerOptions;
    callout: CalloutOptions;
    textNote: TextNoteOptions;
}

/** The main price pane or a named lower pane. Use `indicatorPane(id)` for the latter. */
export type DrawingPane = 'price' | `pane:${string}`;

/** One tool's drawing. */
export interface DrawingOf<T extends DrawingTool> {
    /** Unique in its document. */
    id: string;
    tool: T;
    pane: DrawingPane;
    /** The bar interval of the chart it was drawn on, in seconds, which decides the slot its anchors sit on elsewhere. */
    intervalSeconds: number;
    /** As many as the tool has (`DRAWING_ANCHOR_COUNTS`). */
    anchors: DrawingAnchor[];
    style: DrawingStyle;
    options: DrawingOptionsByTool[T];
    /** A locked drawing can be selected, but not moved or reshaped. */
    locked: boolean;
    /** A hidden drawing is not drawn and cannot be pointed at. */
    hidden: boolean;
}

/** Any drawing. */
export type Drawing = { [T in DrawingTool]: DrawingOf<T> }[DrawingTool];

/** The drawings whose text a person writes: a callout and a text note. */
export type TextDrawing = DrawingOf<'callout'> | DrawingOf<'textNote'>;

export const isTextDrawing = (drawing: Drawing): drawing is TextDrawing => drawing.tool === 'callout' || drawing.tool === 'textNote';

/** The document a host saves. */
export interface DrawingDocument {
    readonly version: 1;
    /** In drawing order: the first is drawn at the bottom. */
    readonly drawings: readonly Drawing[];
}

/** A document with no drawings. */
export const EMPTY_DRAWING_DOCUMENT: DrawingDocument = /* @__PURE__ */ deepFreeze({ version: 1, drawings: [] });

/** A document that is not a drawings document this library reads. `path` names the field, as `document.drawings[2].anchors[0].time`. */
export class DrawingDocumentError extends Error {
    readonly path: string;

    constructor(path: string, problem: string) {
        super(`${path} ${problem}`);
        this.name = 'DrawingDocumentError';
        this.path = path;
    }
}

const failure = (path: string, problem: string): DrawingDocumentError => new DrawingDocumentError(path, problem);

class Fields extends JsonFields {
    constructor(value: unknown, path: string) {
        super(value, path, failure, 'a drawing');
    }
}

/** The longest id and text a drawing may have, in characters. */
export const MAX_ID_LENGTH = 128;
export const MAX_DRAWING_TEXT = 2000;
/** The most standard deviations a regression channel's sides may stand from its line. */
export const MAX_DEVIATIONS = 10;
/** The most levels a retracement or an extension may have. */
export const MAX_FIBONACCI_LEVELS = 24;
/** How a retracement's or an extension's levels may be spaced; see `FibonacciOptions`. */
export const FIBONACCI_SPACINGS: readonly FibonacciOptions['spacing'][] = ['price', 'logPrice'];

/**
 * The drawing address for a lower pane, independent of its position. Throws a `DrawingDocumentError` for a
 * blank id, one over 128 characters, or the reserved id `__proto__`.
 */
export function indicatorPane(id: string): DrawingPane {
    return namedPane(id, 'pane.id');
}

function namedPane(id: unknown, path: string): DrawingPane {
    if (typeof id !== 'string' || id.trim() === '' || id.length > MAX_ID_LENGTH || id === '__proto__') {
        throw failure(
            path,
            `must name a pane with a non-blank id of at most ${MAX_ID_LENGTH} characters other than __proto__, got ${describeJson(id)}`
        );
    }
    return `pane:${id}`;
}

function readPane(value: unknown, path: string): DrawingPane {
    if (value === 'price') return value;
    if (typeof value === 'string' && value.startsWith('pane:')) return namedPane(value.slice(5), path);
    throw failure(path, `must be "price" or "pane:<id>", got ${describeJson(value)}`);
}

/** Positions, anchored VWAP and regression channels use the price bars themselves. Other tools use the selected pane's own scale. */
export function drawingToolAllowed(tool: DrawingTool, pane: DrawingPane): boolean {
    return pane === 'price' || (tool !== 'position' && tool !== 'anchoredVwap' && tool !== 'regressionChannel');
}

const positiveWholeSeconds = (value: number): string | null => (value > 0 ? wholeSeconds(value) : `must be above 0, got ${value}`);

/** A color written as six-digit hex. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Whether a value is a color a drawing can take: a named color or six-digit hex. */
function isDrawingColor(value: unknown): value is DrawingColor {
    return typeof value === 'string' && (DRAWING_COLOR_NAMES.includes(value as DrawingColorName) || HEX_COLOR.test(value));
}

function readStyle(value: unknown, path: string): DrawingStyle {
    const fields = new Fields(value, path);
    const color = fields.raw('color');
    if (!isDrawingColor(color)) {
        throw failure(
            fields.at('color'),
            `must be one of ${DRAWING_COLOR_NAMES.join(', ')} or a #RRGGBB color, got ${describeJson(color)}`
        );
    }
    const width = fields.number('width', (w) =>
        DRAWING_WIDTHS.includes(w) ? null : `must be one of ${DRAWING_WIDTHS.join(', ')}, got ${w}`
    );
    const dash = fields.oneOf('dash', DRAWING_DASHES);
    const fill = fields.number('fill', (f) => (f >= 0 && f <= 1 ? null : `must be from 0 to 1, got ${f}`));
    fields.done();
    return { color, width, dash, fill };
}

function readAnchors(value: unknown, path: string, tool: DrawingTool): DrawingAnchor[] {
    const { least, most } = drawingAnchorLimits(tool);
    if (!Array.isArray(value) || value.length < least || value.length > most) {
        const wanted = most > least ? `${least} to ${most} anchors` : least === 1 ? 'one anchor' : `${least} anchors`;
        throw failure(path, `must be ${wanted} for a ${tool}, got ${describeJson(value)}`);
    }
    return value.map((entry: unknown, i) => {
        const fields = new Fields(entry, `${path}[${i}]`);
        const time = fields.number('time', wholeSeconds);
        const price = fields.number('price');
        fields.done();
        return { time, price };
    });
}

function readLevels(value: unknown, path: string): FibonacciLevel[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FIBONACCI_LEVELS) {
        throw failure(path, `must be an array of 1 to ${MAX_FIBONACCI_LEVELS} levels, got ${describeJson(value)}`);
    }
    const seen = new Set<number>();
    return value.map((entry: unknown, i) => {
        const fields = new Fields(entry, `${path}[${i}]`);
        const ratio = fields.number('ratio');
        if (seen.has(ratio)) throw failure(fields.at('ratio'), `is ${ratio}, which an earlier level already has`);
        seen.add(ratio);
        const visible = fields.boolean('visible');
        fields.done();
        return { ratio, visible };
    });
}

function readText(fields: Fields): string {
    const text = fields.raw('text');
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_DRAWING_TEXT) {
        throw failure(
            fields.at('text'),
            `must be text that is not blank, at most ${MAX_DRAWING_TEXT} characters, got ${describeJson(text)}`
        );
    }
    return text;
}

/** Reads a tool's options, every field required, in the order the type lists them. */
function readOptions<T extends DrawingTool>(tool: T, value: unknown, path: string): DrawingOptionsByTool[T] {
    const fields = new Fields(value, path);
    const read = (): DrawingOptionsByTool[DrawingTool] => {
        switch (tool) {
            case 'trendLine':
                return {
                    extendLeft: fields.boolean('extendLeft'),
                    extendRight: fields.boolean('extendRight'),
                    measure: fields.boolean('measure')
                };
            case 'ray':
            case 'extendedLine':
            case 'arrow':
                return { measure: fields.boolean('measure') };
            case 'horizontalLine':
            case 'horizontalRay':
            case 'verticalLine':
                return { axisLabel: fields.boolean('axisLabel') };
            case 'zone':
                return { extendRight: fields.boolean('extendRight') };
            case 'parallelChannel':
                return {
                    extendLeft: fields.boolean('extendLeft'),
                    extendRight: fields.boolean('extendRight'),
                    midline: fields.boolean('midline')
                };
            case 'regressionChannel':
                return {
                    deviations: fields.number('deviations', (count) =>
                        count > 0 && count <= MAX_DEVIATIONS ? null : `must be above 0 and at most ${MAX_DEVIATIONS}, got ${count}`
                    ),
                    extendLeft: fields.boolean('extendLeft'),
                    extendRight: fields.boolean('extendRight')
                };
            case 'pitchfork':
                return { innerLines: fields.boolean('innerLines') };
            case 'fibRetracement':
            case 'fibExtension':
                return {
                    levels: readLevels(fields.raw('levels'), fields.at('levels')),
                    extendRight: fields.boolean('extendRight'),
                    labels: fields.boolean('labels'),
                    spacing: fields.oneOf('spacing', FIBONACCI_SPACINGS)
                };
            case 'position':
                return { outcome: fields.boolean('outcome') };
            case 'anchoredVwap':
                return { label: fields.boolean('label') };
            case 'ruler':
            case 'polyline':
            case 'ellipse':
                return {};
            case 'callout':
                return { text: readText(fields) };
            case 'textNote':
                return { text: readText(fields), size: fields.oneOf('size', TEXT_NOTE_SIZES) };
        }
        throw failure(path, `belongs to an unknown tool ${describeJson(tool)}`);
    };
    const options = read();
    fields.done();
    return options as DrawingOptionsByTool[T];
}

/** Throws for a position whose stop and target are not either side of its entry, or whose stop and target do not share the right edge. */
function checkPosition(anchors: readonly DrawingAnchor[], path: string): void {
    const [entry, stop, target] = anchors as [DrawingAnchor, DrawingAnchor, DrawingAnchor];
    if (stop.time !== target.time) {
        throw failure(`${path}[2].time`, `is ${target.time}, but a position's stop and target share its right edge, ${stop.time}`);
    }
    if (stop.price === entry.price)
        throw failure(`${path}[1].price`, `is the entry price ${entry.price}; a stop must be above or below it`);
    const long = stop.price < entry.price;
    if (long ? !(target.price > entry.price) : !(target.price < entry.price)) {
        throw failure(
            `${path}[2].price`,
            `is ${target.price}, but with the stop ${long ? 'below' : 'above'} the entry at ${entry.price} the target must be ${long ? 'above' : 'below'} it`
        );
    }
}

/**
 * Checks one drawing and returns it in canonical form (its fields in the order the types list them, nothing else), or
 * throws a `DrawingDocumentError` whose path starts with `path`.
 */
export function readDrawing(value: unknown, path: string): Drawing {
    const fields = new Fields(value, path);
    const id = fields.raw('id');
    if (typeof id !== 'string' || id === '' || id.length > MAX_ID_LENGTH) {
        throw failure(fields.at('id'), `must be a non-empty string of at most ${MAX_ID_LENGTH} characters, got ${describeJson(id)}`);
    }
    const tool = fields.raw('tool');
    if (!DRAWING_TOOLS.includes(tool as DrawingTool)) {
        throw failure(fields.at('tool'), `must be one of ${DRAWING_TOOLS.join(', ')}, got ${describeJson(tool)}`);
    }
    const known = tool as DrawingTool;
    const pane = readPane(fields.raw('pane'), fields.at('pane'));
    if (!drawingToolAllowed(known, pane)) throw failure(fields.at('pane'), `must be "price" for ${known}`);
    const intervalSeconds = fields.number('intervalSeconds', positiveWholeSeconds);
    const anchors = readAnchors(fields.raw('anchors'), fields.at('anchors'), known);
    if (known === 'position') checkPosition(anchors, fields.at('anchors'));
    const style = readStyle(fields.raw('style'), fields.at('style'));
    const options = readOptions(known, fields.raw('options'), fields.at('options'));
    const locked = fields.boolean('locked');
    const hidden = fields.boolean('hidden');
    fields.done();
    return { id, tool: known, pane, intervalSeconds, anchors, style, options, locked, hidden } as Drawing;
}

/** Checks a list of drawings, each as `readDrawing`, and that no two share an id. */
export function readDrawings(value: unknown, path: string): Drawing[] {
    if (!Array.isArray(value)) throw failure(path, `must be an array of drawings, got ${describeJson(value)}`);
    const ids = new Set<string>();
    return value.map((entry: unknown, i) => {
        const drawing = readDrawing(entry, `${path}[${i}]`);
        if (ids.has(drawing.id)) throw failure(`${path}[${i}].id`, `is "${drawing.id}", which an earlier drawing already has`);
        ids.add(drawing.id);
        return drawing;
    });
}

/**
 * Checks a drawings document and returns it, or throws a `DrawingDocumentError` naming the first field that is wrong.
 * It refuses any version but 1, any tool it does not know, any field the schema does not name, a wrong number of
 * anchors, a number that is not finite, a time that is not whole seconds, a level list that is empty, too long or
 * repeats a ratio, and two drawings with one id. What it returns, written as JSON and read again, is equal to it.
 */
export function parseDrawingDocument(document: unknown): DrawingDocument {
    const fields = new Fields(document, 'document');
    const version = fields.raw('version');
    if (version !== 1) {
        throw failure('document.version', `must be 1, the only version this library reads, got ${describeJson(version)}`);
    }
    const drawings = readDrawings(fields.raw('drawings'), 'document.drawings');
    fields.done();
    return { version: 1, drawings };
}

/** The style a new drawing of a tool starts with: the quiet neutral color, one pixel, solid, and a faint fill where it fills. */
export function defaultDrawingStyle(tool: DrawingTool): DrawingStyle {
    const fill = DEFAULT_FILLS[tool];
    return { color: 'neutral', width: 1, dash: 'solid', fill };
}

/** How strongly each tool fills by default: faint enough that bars read through it. */
const DEFAULT_FILLS: Readonly<Record<DrawingTool, number>> = {
    trendLine: 0,
    ray: 0,
    extendedLine: 0,
    horizontalLine: 0,
    horizontalRay: 0,
    verticalLine: 0,
    arrow: 0,
    polyline: 0,
    zone: 0.12,
    ellipse: 0.12,
    parallelChannel: 0.08,
    regressionChannel: 0.08,
    pitchfork: 0.08,
    fibRetracement: 0,
    fibExtension: 0,
    position: 0.14,
    anchoredVwap: 0,
    ruler: 0.12,
    callout: 0,
    textNote: 0
};

/** The options a new drawing of a tool starts with. */
export function defaultDrawingOptions<T extends DrawingTool>(tool: T): DrawingOptionsByTool[T] {
    const options: DrawingOptionsByTool = {
        trendLine: { extendLeft: false, extendRight: false, measure: false },
        ray: { measure: false },
        extendedLine: { measure: false },
        horizontalLine: { axisLabel: true },
        horizontalRay: { axisLabel: true },
        verticalLine: { axisLabel: true },
        arrow: { measure: false },
        polyline: {},
        zone: { extendRight: false },
        ellipse: {},
        parallelChannel: { extendLeft: false, extendRight: false, midline: true },
        regressionChannel: { deviations: 2, extendLeft: false, extendRight: false },
        pitchfork: { innerLines: false },
        fibRetracement: {
            levels: FIBONACCI_LEVELS.map((ratio) => ({ ratio, visible: true })),
            extendRight: false,
            labels: true,
            spacing: 'price'
        },
        fibExtension: {
            levels: FIBONACCI_EXTENSION_LEVELS.map((ratio) => ({ ratio, visible: true })),
            extendRight: true,
            labels: true,
            spacing: 'price'
        },
        position: { outcome: true },
        anchoredVwap: { label: true },
        ruler: {},
        callout: { text: 'Note' },
        textNote: { text: 'Note', size: 'medium' }
    };
    return options[tool];
}

/**
 * A drawing with default style and options, on price unless given an `indicatorPane(id)`. Throws a
 * `DrawingDocumentError` for invalid fields or a price-only tool on a lower pane.
 */
export function createDrawing(
    tool: DrawingTool,
    id: string,
    anchors: readonly DrawingAnchor[],
    intervalSeconds: number,
    pane: DrawingPane = 'price'
): Drawing {
    return readDrawing(
        {
            id,
            tool,
            pane,
            intervalSeconds,
            anchors: anchors.map((anchor) => ({ time: anchor.time, price: anchor.price })),
            style: defaultDrawingStyle(tool),
            options: defaultDrawingOptions(tool),
            locked: false,
            hidden: false
        },
        'drawing'
    );
}
