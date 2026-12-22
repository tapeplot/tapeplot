import { BAR_STYLES, type BarStyle } from './behavior';
import { deepFreeze } from './deepFreeze';
import { DRAWING_COLOR_NAMES, HEX_COLOR, type DrawingColorName } from './drawingDocument';
import { describeJson, JsonFields } from './jsonFields';
import type { PriceScaleMode, ScalePadding } from './priceScale';
import type { DashStyle } from './sceneStyle';
import type { FlatBar, GapMode, LastValueMarks, LevelTitlePlacement, LevelTitleSide, PaneBand, PriceRange } from './viewport';

/**
 * What a chart shows, as JSON: its panes top to bottom and the studies in each. It says nothing about the instrument, so
 * one layout works on any of them, and it holds no values: a study names where its values come from, and the host
 * gives them (see `ChartEditor.setStudyData`).
 */

/** A color by name, drawn in the shade the chart's theme gives it. */
export type ChartColorName = DrawingColorName | 'green' | 'orchid' | 'up' | 'down' | 'pos' | 'neg' | 'accent';

/** A color of a layout: a name, which follows the theme, or six-digit hex, which is the same in every theme. */
export type ChartColor = ChartColorName | `#${string}`;

/** A color at an opacity from 0 to 1. */
export interface ChartPaint {
    readonly color: ChartColor;
    readonly opacity: number;
}

/** The stroke of a line: its color, its width in CSS pixels and its dash (solid when absent). */
export interface ChartStroke {
    readonly color: ChartColor;
    readonly width: number;
    readonly dash?: DashStyle;
}

/** A fill of one paint, or a vertical gradient from `top` to `bottom`. */
export type ChartFill = ChartPaint | { readonly top: ChartPaint; readonly bottom: ChartPaint };

/** What every kind of study series has. The fields mean what they do on `SeriesPlacement`. */
export interface StudySeriesBase {
    /** Unique within the study. */
    readonly id: string;
    /**
     * What the chart's description and the keyboard's inspection call the series. Absent, the only series of a study is
     * called by the study's name, and one of several is not read out.
     */
    readonly name?: string;
    /** False leaves the series out of the description and the inspection. True when absent. */
    readonly described?: boolean;
    readonly band?: PaneBand;
    /** Draws the series over the pane's scene bands; see `SeriesPlacement.overSceneBands`. */
    readonly overSceneBands?: boolean;
}

/** What a line and an area share. */
export interface StudyLineBase extends StudySeriesBase, ChartStroke {
    /** Which of the study's outputs it draws. */
    readonly output: string;
    readonly gaps?: GapMode;
    readonly lastValue?: LastValueMarks;
    readonly crosshairDot?: { readonly radius: number };
    readonly percentBase?: 'own';
}

/** A line through one of the study's outputs. */
export interface StudyLine extends StudyLineBase {
    readonly kind: 'line';
}

/** A line with the space under it filled; see `AreaStyle`. */
export interface StudyArea extends StudyLineBase {
    readonly kind: 'area';
    readonly fill: ChartFill;
    readonly base?: number;
    readonly belowBase?: { readonly color: ChartColor; readonly fill: ChartFill };
}

/** How a study's columns are colored; see `HistogramColors`. */
export type StudyColumnColors =
    | { readonly by: 'single'; readonly color: ChartPaint }
    | { readonly by: 'sign'; readonly above: ChartPaint; readonly below: ChartPaint }
    | { readonly by: 'barDirection'; readonly up: ChartPaint; readonly down: ChartPaint; readonly flat?: FlatBar };

/** Columns from a base to one of the study's outputs; see `HistogramStyle`. */
export interface StudyHistogram extends StudySeriesBase {
    readonly kind: 'histogram';
    readonly output: string;
    readonly colors: StudyColumnColors;
    readonly base?: number;
    readonly lastValue?: LastValueMarks;
}

/** The space between two of the study's outputs; see `RangeStyle`. */
export interface StudyRange extends StudySeriesBase {
    readonly kind: 'range';
    readonly outputs: readonly [first: string, second: string];
    readonly fill: ChartPaint;
    readonly fillBelow?: ChartPaint;
    readonly firstLine?: ChartStroke;
    readonly secondLine?: ChartStroke;
}

/** One thing a study draws from its values. */
export type StudySeries = StudyLine | StudyArea | StudyHistogram | StudyRange;

/** A fixed horizontal line of a study, such as the 30 and 70 of an RSI. The other fields mean what they do on `LevelLine`. */
export interface StudyLevel {
    /** Unique within the study. */
    readonly id: string;
    readonly value: number;
    readonly color: ChartColor;
    readonly style: DashStyle;
    /** From 0 to 1; 1 when absent. */
    readonly opacity?: number;
    readonly width?: number;
    readonly title?: string;
    readonly titlePlacement?: LevelTitlePlacement;
    readonly titleSide?: LevelTitleSide;
    readonly axisLabel?: boolean;
    readonly autoFit?: boolean;
}

/** A value JSON can hold. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/**
 * One thing a person adds to a chart or takes off it: a moving average, an RSI, volume, a compared instrument. It groups
 * the series and levels that belong together. Tapeplot computes no studies: `source` and `params` are the host's own
 * words for what the study is, kept and never read. A study with no series draws nothing itself; a host may draw it in
 * the pane's scene.
 */
export interface Study {
    /** Unique within the layout. */
    readonly id: string;
    /** What a legend calls it, such as `SMA 20`. */
    readonly name: string;
    readonly source: string;
    readonly params: { readonly [key: string]: JsonValue };
    /** Whether it is kept but not drawn. */
    readonly hidden: boolean;
    /** In drawing order, the first at the bottom. */
    readonly series: readonly StudySeries[];
    readonly levels: readonly StudyLevel[];
}

/** A pane's height: a share of what the fixed panes leave, or CSS pixels. */
export type ChartPaneSize = { readonly weight: number } | { readonly height: number };

/** How a pane's values are written when plain decimals are not enough; see `PriceFormat`, whose functions JSON cannot hold. */
export type ChartPaneFormat =
    | { readonly kind: 'compact'; readonly decimals?: number }
    | { readonly kind: 'percent'; readonly decimals: number };

/** A pane's price scale. The fields mean what they do on `PriceScaleOptions`. */
export interface ChartPaneScale {
    readonly mode: PriceScaleMode;
    /**
     * `auto`, or the range the pane always starts from, such as 0 to 100 for an RSI. A range a person drags is part of the
     * view, not of this; a double click on the axis goes back to this one.
     */
    readonly range: 'auto' | Readonly<PriceRange>;
    /** The chart's own number of decimals when absent. */
    readonly decimals?: number;
    readonly format?: ChartPaneFormat;
    readonly padding?: Readonly<ScalePadding>;
    readonly floor?: number;
    readonly fitScene?: boolean;
}

/** One pane: its height, its price scale and its studies in drawing order, the first at the bottom. */
export interface ChartPane {
    /** Unique within the layout. */
    readonly id: string;
    readonly size: ChartPaneSize;
    readonly scale: ChartPaneScale;
    readonly studies: readonly Study[];
}

/** The panes of a chart, top to bottom. The first is the main pane: it holds the bars, and cannot be moved or removed. */
export interface ChartLayout {
    readonly version: 1;
    readonly panes: readonly ChartPane[];
    /** The main pane's price bars. Omitted for the default filled candles. */
    readonly barStyle?: BarStyle;
}

/** How much a layout may hold, so that one from an untrusted place cannot stall a page. */
export const CHART_LAYOUT_LIMITS = /* @__PURE__ */ deepFreeze({
    panes: 16,
    /** Studies in the whole layout. */
    studies: 128,
    /** Series in one study. */
    series: 32,
    /** Levels in one study. */
    levels: 32,
    /** Characters in an id, a source or the name of an output. */
    idLength: 128,
    /** Characters in a name or a title. */
    textLength: 200,
    /** Characters of a study's `params` written as JSON. */
    paramsLength: 10_000,
    /** Commands in one batch. */
    batch: 256
} as const);

/** The named colors, in no particular order. */
export const CHART_COLOR_NAMES: readonly ChartColorName[] = /* @__PURE__ */ deepFreeze([
    ...DRAWING_COLOR_NAMES,
    'green',
    'orchid',
    'up',
    'down',
    'pos',
    'neg',
    'accent'
]);

/** A layout, view, state or command that is not valid. `path` names the field, as `layout.panes[1].scale.mode`. */
export class ChartStateError extends Error {
    readonly path: string;

    constructor(path: string, problem: string) {
        super(`${path} ${problem}`);
        this.name = 'ChartStateError';
        this.path = path;
    }
}

export const stateFailure = (path: string, problem: string): ChartStateError => new ChartStateError(path, problem);

export const PRICE_SCALE_MODES: readonly PriceScaleMode[] = ['linear', 'log', 'percent'];
export const DASHES: readonly DashStyle[] = ['solid', 'dashed', 'dotted', 'longDashed'];
export const SERIES_KINDS: readonly StudySeries['kind'][] = ['line', 'area', 'histogram', 'range'];
export const GAP_MODES: readonly GapMode[] = ['break', 'join'];
export const PERCENT_BASES: readonly NonNullable<StudyLineBase['percentBase']>[] = ['own'];
export const FLAT_BARS: readonly FlatBar[] = ['up', 'down'];
export const TITLE_PLACEMENTS: readonly LevelTitlePlacement[] = ['left', 'right', 'tag'];
export const TITLE_SIDES: readonly LevelTitleSide[] = ['above', 'below'];
export const MAX_DECIMALS = 12;
export const MAX_LINE_WIDTH = 100;

/** The furthest from zero a price of a layout or a view is: past any price, and well inside what drawing it can work out. */
export const MAX_PRICE = 1e100;
/** The largest weight or height a pane has, which keeps the sums of them exact enough to share out. */
export const MAX_PANE_SIZE = 1e6;

const paneSize = (value: number): string | null =>
    value > 0 && value <= MAX_PANE_SIZE ? null : `must be above 0 and at most ${MAX_PANE_SIZE}, got ${value}`;
const price = (value: number): string | null =>
    Math.abs(value) <= MAX_PRICE ? null : `must be from -${MAX_PRICE} to ${MAX_PRICE}, got ${value}`;
const fraction = (value: number): string | null => (value >= 0 && value <= 1 ? null : `must be from 0 to 1, got ${value}`);
const lineWidth = (value: number): string | null =>
    value > 0 && value <= MAX_LINE_WIDTH ? null : `must be above 0 and at most ${MAX_LINE_WIDTH}, got ${value}`;
const decimals = (value: number): string | null =>
    Number.isInteger(value) && value >= 0 && value <= MAX_DECIMALS
        ? null
        : `must be a whole number from 0 to ${MAX_DECIMALS}, got ${value}`;

/** Reads the fields of one object of a layout, view, state or command. Every reader returns a new object, its fields in the order the types list them. */
export class StateFields extends JsonFields {
    constructor(value: unknown, path: string, documentName = 'a chart layout') {
        super(value, path, stateFailure, documentName);
    }

    /** An id or the name of an output. Not `__proto__`, which no plain object can hold a price range or values under. */
    id(key: string): string {
        const value = this.text(key, CHART_LAYOUT_LIMITS.idLength);
        if (value === '__proto__') throw stateFailure(this.at(key), 'cannot be __proto__');
        return value;
    }

    text(key: string, longest: number): string {
        const value = this.string(key);
        if (value.length > longest) throw stateFailure(this.at(key), `must be at most ${longest} characters, got ${value.length}`);
        return value;
    }

    /** A list of at most `most` items, each read with its own path. */
    list<T>(key: string, most: number, read: (value: unknown, path: string) => T): T[] {
        const values = this.array(key);
        if (values.length > most) throw stateFailure(this.at(key), `holds ${values.length}; the most is ${most}`);
        return values.map((value, index) => read(value, `${this.at(key)}[${index}]`));
    }

    /** The field read by `read` as the one field of an object, or nothing when absent: for spreading into a result. */
    given<K extends string, T>(key: K, read: (key: K) => T): { [P in K]?: T } {
        this.raw(key);
        return this.has(key) ? ({ [key]: read(key) } as { [P in K]?: T }) : {};
    }

    givenNumber<K extends string>(key: K, check?: (value: number) => string | null): { [P in K]?: number } {
        return this.given(key, () => this.number(key, check));
    }

    givenBoolean<K extends string>(key: K): { [P in K]?: boolean } {
        return this.given(key, () => this.boolean(key));
    }

    givenOneOf<K extends string, T extends string>(key: K, options: readonly T[]): { [P in K]?: T } {
        return this.given(key, () => this.oneOf(key, options));
    }

    color(key: string): ChartColor {
        const value = this.raw(key);
        if (typeof value === 'string' && (HEX_COLOR.test(value) || CHART_COLOR_NAMES.includes(value as ChartColorName)))
            return value as ChartColor;
        throw stateFailure(this.at(key), `must be ${CHART_COLOR_NAMES.join(', ')} or #RRGGBB, got ${describeJson(value)}`);
    }
}

/** Throws for the first item whose id an earlier one has. */
export function assertUnique(items: readonly { readonly id: string }[], path: string, what: string): void {
    const seen = new Set<string>();
    for (const [index, { id }] of items.entries()) {
        if (seen.has(id)) throw stateFailure(`${path}[${index}].id`, `is "${id}", which an earlier ${what} already has`);
        seen.add(id);
    }
}

function readPaint(value: unknown, path: string): ChartPaint {
    const fields = new StateFields(value, path);
    const paint = { color: fields.color('color'), opacity: fields.number('opacity', fraction) };
    fields.done();
    return paint;
}

function readFill(value: unknown, path: string): ChartFill {
    const fields = new StateFields(value, path);
    if (!fields.has('top') && !fields.has('bottom')) return readPaint(value, path);
    const fill = { top: readPaint(fields.raw('top'), fields.at('top')), bottom: readPaint(fields.raw('bottom'), fields.at('bottom')) };
    fields.done();
    return fill;
}

const strokeOf = (fields: StateFields): ChartStroke => ({
    color: fields.color('color'),
    width: fields.number('width', lineWidth),
    ...fields.givenOneOf('dash', DASHES)
});

function readStroke(value: unknown, path: string): ChartStroke {
    const fields = new StateFields(value, path);
    const stroke = strokeOf(fields);
    fields.done();
    return stroke;
}

function readBand(value: unknown, path: string): PaneBand {
    const fields = new StateFields(value, path);
    const band = { top: fields.number('top', fraction), bottom: fields.number('bottom', fraction) };
    if (!(band.bottom > band.top)) throw stateFailure(fields.at('bottom'), `must be below the top, ${band.top}, got ${band.bottom}`);
    fields.done();
    return band;
}

function readLastValue(value: unknown, path: string): LastValueMarks {
    const fields = new StateFields(value, path);
    const marks: LastValueMarks = {
        ...fields.givenBoolean('tag'),
        ...fields.givenBoolean('line'),
        ...fields.given('title', (key) => fields.text(key, CHART_LAYOUT_LIMITS.textLength))
    };
    if (marks.title !== undefined && !marks.tag) throw stateFailure(fields.at('title'), 'is shown with the tag, so tag must be true');
    fields.done();
    return marks;
}

function readCrosshairDot(value: unknown, path: string): { radius: number } {
    const fields = new StateFields(value, path);
    const dot = { radius: fields.number('radius', lineWidth) };
    fields.done();
    return dot;
}

const seriesBaseOf = (fields: StateFields): StudySeriesBase => ({
    id: fields.id('id'),
    ...fields.given('name', (key) => fields.text(key, CHART_LAYOUT_LIMITS.textLength)),
    ...fields.givenBoolean('described'),
    ...fields.given('band', (key) => readBand(fields.raw(key), fields.at(key))),
    ...fields.givenBoolean('overSceneBands')
});

function lineOf(fields: StateFields): StudyLineBase {
    const line: StudyLineBase = {
        ...seriesBaseOf(fields),
        output: fields.id('output'),
        ...strokeOf(fields),
        ...fields.givenOneOf('gaps', GAP_MODES),
        ...fields.given('lastValue', (key) => readLastValue(fields.raw(key), fields.at(key))),
        ...fields.given('crosshairDot', (key) => readCrosshairDot(fields.raw(key), fields.at(key))),
        ...fields.givenOneOf('percentBase', PERCENT_BASES)
    };
    if (line.percentBase !== undefined && line.band !== undefined)
        throw stateFailure(fields.at('percentBase'), 'cannot be set on a series in a band, which has a hidden scale of its own');
    return line;
}

function readBelowBase(value: unknown, path: string): NonNullable<StudyArea['belowBase']> {
    const fields = new StateFields(value, path);
    const below = { color: fields.color('color'), fill: readFill(fields.raw('fill'), fields.at('fill')) };
    fields.done();
    return below;
}

function readColumnColors(value: unknown, path: string): StudyColumnColors {
    const fields = new StateFields(value, path);
    const by = fields.oneOf('by', ['single', 'sign', 'barDirection'] as const);
    const paint = (key: string): ChartPaint => readPaint(fields.raw(key), fields.at(key));
    const colors: StudyColumnColors =
        by === 'single'
            ? { by, color: paint('color') }
            : by === 'sign'
              ? { by, above: paint('above'), below: paint('below') }
              : { by, up: paint('up'), down: paint('down'), ...fields.givenOneOf('flat', FLAT_BARS) };
    fields.done();
    return colors;
}

function readOutputs(fields: StateFields): [string, string] {
    const outputs = fields.list('outputs', 2, (output, path) => {
        if (typeof output !== 'string' || output.trim() === '' || output.length > CHART_LAYOUT_LIMITS.idLength || output === '__proto__')
            throw stateFailure(path, `must be the name of an output, got ${describeJson(output)}`);
        return output;
    });
    const [first, second] = outputs;
    if (first === undefined || second === undefined)
        throw stateFailure(fields.at('outputs'), `must name two outputs, got ${outputs.length}`);
    return [first, second];
}

/** Checks one series of a study. */
export function readStudySeries(value: unknown, path: string): StudySeries {
    const fields = new StateFields(value, path);
    const kind = fields.oneOf('kind', SERIES_KINDS);
    const read = (): StudySeries => {
        switch (kind) {
            case 'line':
                return { kind, ...lineOf(fields) };
            case 'area': {
                const area: StudyArea = {
                    kind,
                    ...lineOf(fields),
                    fill: readFill(fields.raw('fill'), fields.at('fill')),
                    ...fields.givenNumber('base', price),
                    ...fields.given('belowBase', (key) => readBelowBase(fields.raw(key), fields.at(key)))
                };
                if (area.belowBase !== undefined && area.base === undefined)
                    throw stateFailure(fields.at('belowBase'), 'needs a base to be below; set base as well');
                return area;
            }
            case 'histogram':
                return {
                    kind,
                    ...seriesBaseOf(fields),
                    output: fields.id('output'),
                    colors: readColumnColors(fields.raw('colors'), fields.at('colors')),
                    ...fields.givenNumber('base', price),
                    ...fields.given('lastValue', (key) => readLastValue(fields.raw(key), fields.at(key)))
                };
            case 'range':
                return {
                    kind,
                    ...seriesBaseOf(fields),
                    outputs: readOutputs(fields),
                    fill: readPaint(fields.raw('fill'), fields.at('fill')),
                    ...fields.given('fillBelow', (key) => readPaint(fields.raw(key), fields.at(key))),
                    ...fields.given('firstLine', (key) => readStroke(fields.raw(key), fields.at(key))),
                    ...fields.given('secondLine', (key) => readStroke(fields.raw(key), fields.at(key)))
                };
        }
    };
    const series = read();
    fields.done();
    return series;
}

function readLevel(value: unknown, path: string): StudyLevel {
    const fields = new StateFields(value, path);
    const level: StudyLevel = {
        id: fields.id('id'),
        value: fields.number('value', price),
        color: fields.color('color'),
        style: fields.oneOf('style', DASHES),
        ...fields.givenNumber('opacity', fraction),
        ...fields.givenNumber('width', lineWidth),
        ...fields.given('title', (key) => fields.text(key, CHART_LAYOUT_LIMITS.textLength)),
        ...fields.givenOneOf('titlePlacement', TITLE_PLACEMENTS),
        ...fields.givenOneOf('titleSide', TITLE_SIDES),
        ...fields.givenBoolean('axisLabel'),
        ...fields.givenBoolean('autoFit')
    };
    if (level.titlePlacement === 'tag' && level.axisLabel !== true)
        throw stateFailure(fields.at('titlePlacement'), 'sets the title with the price, so axisLabel must be true');
    fields.done();
    return level;
}

/** Deeper nesting than any setting needs, and shallow enough to copy without running out of stack. */
export const MAX_PARAMS_DEPTH = 16;

/** A copy of a JSON value, so nothing the host changes later changes the layout. */
function copyJson(value: unknown, path: string, depth: number): JsonValue {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'object') throw stateFailure(path, `must be a value JSON can hold, got ${typeof value}`);
    if (depth === 0) throw stateFailure(path, `is nested more than ${MAX_PARAMS_DEPTH} deep`);
    if (Array.isArray(value)) return value.map((item, index) => copyJson(item, `${path}[${index}]`, depth - 1));
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw stateFailure(path, 'must be a plain object, as JSON holds');
    const copy: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
        // Assigning it would set the copy's prototype instead of a field.
        if (key === '__proto__') throw stateFailure(path, 'has a field named __proto__');
        if (item !== undefined) copy[key] = copyJson(item, `${path}.${key}`, depth - 1);
    }
    return copy;
}

function readParams(value: unknown, path: string): Study['params'] {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw stateFailure(path, `must be an object, got ${describeJson(value)}`);
    const params = copyJson(value, path, MAX_PARAMS_DEPTH) as Study['params'];
    const { length } = JSON.stringify(params);
    if (length > CHART_LAYOUT_LIMITS.paramsLength)
        throw stateFailure(path, `is ${length} characters as JSON; the most is ${CHART_LAYOUT_LIMITS.paramsLength}`);
    return params;
}

/** Checks one study. */
export function readStudy(value: unknown, path: string): Study {
    const fields = new StateFields(value, path);
    const study: Study = {
        id: fields.id('id'),
        name: fields.text('name', CHART_LAYOUT_LIMITS.textLength),
        source: fields.id('source'),
        params: readParams(fields.raw('params'), fields.at('params')),
        hidden: fields.boolean('hidden'),
        series: fields.list('series', CHART_LAYOUT_LIMITS.series, readStudySeries),
        levels: fields.list('levels', CHART_LAYOUT_LIMITS.levels, readLevel)
    };
    fields.done();
    assertUnique(study.series, fields.at('series'), 'series');
    assertUnique(study.levels, fields.at('levels'), 'level');
    return study;
}

export function readPaneSize(value: unknown, path: string): ChartPaneSize {
    const fields = new StateFields(value, path);
    if (fields.has('weight') === fields.has('height')) throw stateFailure(path, 'must have either a weight or a height');
    const size = fields.has('weight') ? { weight: fields.number('weight', paneSize) } : { height: fields.number('height', paneSize) };
    fields.done();
    return size;
}

/** Checks a range of prices: two finite numbers, the second above the first. */
export function readPriceRange(value: unknown, path: string): PriceRange {
    const fields = new StateFields(value, path);
    const range = { min: fields.number('min', price), max: fields.number('max', price) };
    if (!(range.max > range.min)) throw stateFailure(fields.at('max'), `must be above the min, ${range.min}, got ${range.max}`);
    fields.done();
    return range;
}

function readFormat(value: unknown, path: string): ChartPaneFormat {
    const fields = new StateFields(value, path);
    const kind = fields.oneOf('kind', ['compact', 'percent'] as const);
    const format: ChartPaneFormat =
        kind === 'compact'
            ? { kind, ...fields.givenNumber('decimals', decimals) }
            : { kind, decimals: fields.number('decimals', decimals) };
    fields.done();
    return format;
}

function readPadding(value: unknown, path: string): ScalePadding {
    const fields = new StateFields(value, path);
    const padding = { above: fields.number('above', fraction), below: fields.number('below', fraction) };
    if (!(padding.above + padding.below < 1))
        throw stateFailure(path, 'leaves no room for the values: above and below must add up to less than 1');
    fields.done();
    return padding;
}

export function readPaneScale(value: unknown, path: string): ChartPaneScale {
    const fields = new StateFields(value, path);
    const range = fields.raw('range');
    const scale: ChartPaneScale = {
        mode: fields.oneOf('mode', PRICE_SCALE_MODES),
        range: range === 'auto' ? 'auto' : readPriceRange(range, fields.at('range')),
        ...fields.givenNumber('decimals', decimals),
        ...fields.given('format', (key) => readFormat(fields.raw(key), fields.at(key))),
        ...fields.given('padding', (key) => readPadding(fields.raw(key), fields.at(key))),
        ...fields.givenNumber('floor', price),
        ...fields.givenBoolean('fitScene')
    };
    fields.done();
    return scale;
}

export function readPane(value: unknown, path: string): ChartPane {
    const fields = new StateFields(value, path);
    const pane: ChartPane = {
        id: fields.id('id'),
        size: readPaneSize(fields.raw('size'), fields.at('size')),
        scale: readPaneScale(fields.raw('scale'), fields.at('scale')),
        studies: fields.list('studies', CHART_LAYOUT_LIMITS.studies, readStudy)
    };
    fields.done();
    return pane;
}

/** Throws unless a layout's panes and studies are few enough and no two share an id. */
export function assertLayout(layout: ChartLayout, path: string): void {
    const { panes } = layout;
    if (panes.length > CHART_LAYOUT_LIMITS.panes)
        throw stateFailure(`${path}.panes`, `holds ${panes.length}; the most is ${CHART_LAYOUT_LIMITS.panes}`);
    assertUnique(panes, `${path}.panes`, 'pane');
    const studies = new Set<string>();
    for (const [index, pane] of panes.entries()) {
        for (const [position, { id }] of pane.studies.entries()) {
            const at = `${path}.panes[${index}].studies`;
            if (studies.has(id)) throw stateFailure(`${at}[${position}].id`, `is "${id}", which an earlier study already has`);
            studies.add(id);
            if (studies.size > CHART_LAYOUT_LIMITS.studies)
                throw stateFailure(at, `brings the studies to more than ${CHART_LAYOUT_LIMITS.studies}, the most a layout holds`);
        }
    }
}

/** Throws for any version but the one this library writes. */
export function readVersion(fields: StateFields): 1 {
    const version = fields.raw('version');
    if (version === 1) return 1;
    const newer = typeof version === 'number' && version > 1 ? '; a newer version of Tapeplot may have written it' : '';
    throw stateFailure(fields.at('version'), `must be 1, the only version this library reads, got ${describeJson(version)}${newer}`);
}

/** Keep the original version 1 representation for ordinary candles, including when switching back to them. */
export function layoutOf(panes: readonly ChartPane[], barStyle: BarStyle = 'candles'): ChartLayout {
    return barStyle === 'candles' ? { version: 1, panes } : { version: 1, panes, barStyle };
}

/** Checks a layout as `parseChartLayout`, with error paths that start with `path`. */
export function readLayout(value: unknown, path: string): ChartLayout {
    const fields = new StateFields(value, path);
    readVersion(fields);
    const panes = fields.list('panes', CHART_LAYOUT_LIMITS.panes, readPane);
    const layout = layoutOf(panes, fields.givenOneOf('barStyle', BAR_STYLES).barStyle);
    fields.done();
    if (layout.panes.length === 0) throw stateFailure(fields.at('panes'), 'must hold at least the main pane');
    assertLayout(layout, path);
    return deepFreeze(layout);
}

/**
 * Checks a layout read from JSON and returns a frozen copy, or throws a `ChartStateError` naming the first field that is
 * wrong. It refuses any version but 1, any field the types do not name, ids that repeat, and more of anything than
 * `CHART_LAYOUT_LIMITS` allows. What it returns, written as JSON and read again, is equal to it.
 */
export function parseChartLayout(value: unknown): ChartLayout {
    return readLayout(value, 'layout');
}

/** A chart with its bars and nothing else: one main pane, named `main`, on a linear scale that fits what is in view. */
export const EMPTY_CHART_LAYOUT: ChartLayout = /* @__PURE__ */ deepFreeze({
    version: 1,
    panes: [{ id: 'main', size: { weight: 1 }, scale: { mode: 'linear', range: 'auto' }, studies: [] }]
} as const);
