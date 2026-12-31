import { describeJson, JsonFields, readJsonNumber, wholeSeconds } from './jsonFields';
import { STORY_DECIMALS_MAX, STORY_TEXT_PART_KINDS, type StoryText, type StoryTextPart } from './storyText';
import {
    EVIDENCE_CARD_LINES,
    EVIDENCE_TYPES,
    STORY_PANES_MAX,
    STORY_UNITS,
    TradeStoryError,
    type EvidenceCommon,
    type EvidenceMetaValue,
    type EvidenceType,
    type IndicatorEvidence,
    type StoryEvidence,
    type StoryPane,
    type StoryPrivacy,
    type StorySeries,
    type TradeStory
} from './storyTypes';

const describe = describeJson;

/** Makes the error for a field of a trade story. */
export const storyFailure = (path: string, problem: string): TradeStoryError => new TradeStoryError(path, problem);

/** Reads one JSON object's fields of a trade story, refusing any it was not asked for. */
export class StoryFields extends JsonFields {
    constructor(value: unknown, path: string) {
        super(value, path, storyFailure, 'a trade story');
    }
}

export function readStoryNumber(value: unknown, path: string, check?: (value: number) => string | null): number {
    return readJsonNumber(value, path, storyFailure, check);
}

export const positive = (value: number): string | null => (value > 0 ? null : `must be above 0, got ${value}`);
export const notNegative = (value: number): string | null => (value >= 0 ? null : `must be 0 or more, got ${value}`);

export function readStrings(value: unknown, path: string): string[] {
    if (!Array.isArray(value)) throw new TradeStoryError(path, `must be an array of ids, got ${describe(value)}`);
    return value.map((entry: unknown, i) => {
        if (typeof entry !== 'string' || entry === '')
            throw new TradeStoryError(`${path}[${i}]`, `must be a non-empty string, got ${describe(entry)}`);
        return entry;
    });
}

/** A text a host writes (see `StoryText`): a string with something in it, or a list of parts saying something. */
export function readText(value: unknown, path: string): StoryText {
    if (typeof value === 'string') {
        if (value.trim() === '')
            throw new TradeStoryError(path, `must be a non-empty string or a list of text parts, got ${describe(value)}`);
        return value;
    }
    if (!Array.isArray(value) || value.length === 0)
        throw new TradeStoryError(path, `must be a non-empty string or a list of text parts, got ${describe(value)}`);
    const parts = value.map((part: unknown, i) => readTextPart(part, `${path}[${i}]`));
    if (parts.every((part) => typeof part === 'string' && part.trim() === ''))
        throw new TradeStoryError(path, 'must say something: its parts are all blank');
    return parts;
}

/** Reads a text field (see `readText`). */
export const textField = (fields: StoryFields, key: string): StoryText => readText(fields.raw(key), fields.at(key));

function readTextPart(value: unknown, path: string): StoryTextPart {
    if (typeof value === 'string') {
        if (value === '') throw new TradeStoryError(path, 'must not be empty');
        return value;
    }
    const fields = new StoryFields(value, path);
    const kinds = STORY_TEXT_PART_KINDS.filter((kind) => fields.has(kind));
    if (kinds.length !== 1) {
        throw new TradeStoryError(
            path,
            `must be a string or an object with exactly one of ${STORY_TEXT_PART_KINDS.join(', ')}, got ${describe(value)}`
        );
    }
    const kind = kinds[0]!;
    let part: StoryTextPart;
    if (kind === 'time') {
        const style = fields.optional('style', (key) => fields.oneOf(key, ['time', 'date', 'dateTime'] as const));
        const seconds = fields.optional('seconds', (key) => fields.boolean(key));
        if (seconds !== undefined && style !== 'time' && style !== 'dateTime')
            throw new TradeStoryError(fields.at('seconds'), 'is given, but only a time written with style time or dateTime shows seconds');
        part = {
            time: fields.number('time', wholeSeconds),
            ...(style === undefined ? {} : { style }),
            ...(seconds === undefined ? {} : { seconds })
        };
    } else {
        const check = kind === 'price' || kind === 'volume' ? notNegative : undefined;
        const numberValue = fields.number(kind, check);
        const decimals = fields.optional('decimals', (key) => readDecimals(fields.raw(key), fields.at(key)));
        const grouping = fields.optional('grouping', (key) => fields.boolean(key));
        part = {
            [kind]: numberValue,
            ...(decimals === undefined ? {} : { decimals }),
            ...(grouping === undefined ? {} : { grouping })
        } as StoryTextPart;
    }
    fields.done();
    return part;
}

function readDecimals(value: unknown, path: string): number | [number, number] {
    const count = (entry: unknown, at: string): number => {
        if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > STORY_DECIMALS_MAX)
            throw new TradeStoryError(at, `must be a whole number from 0 to ${STORY_DECIMALS_MAX}, got ${describe(entry)}`);
        return entry;
    };
    if (!Array.isArray(value)) return count(value, path);
    if (value.length !== 2) throw new TradeStoryError(path, `must be a count, or [least, most], got ${describe(value)}`);
    const least = count(value[0], `${path}[0]`);
    const most = count(value[1], `${path}[1]`);
    if (most < least) throw new TradeStoryError(`${path}[1]`, `is ${most}, fewer than the least, ${least}`);
    return [least, most];
}

function readValues(value: unknown, path: string, count: number): (number | null)[] {
    if (!Array.isArray(value)) throw new TradeStoryError(path, `must be an array of numbers or nulls, got ${describe(value)}`);
    if (value.length > count) throw new TradeStoryError(path, `has ${value.length} values for ${count} bars`);
    return value.map((entry: unknown, i) => (entry === null ? null : readStoryNumber(entry, `${path}[${i}]`)));
}

/** The story's lower panes: at most `STORY_PANES_MAX`, each with an id, a title and perhaps a fixed range. */
export function readPanes(list: unknown[], path: string): StoryPane[] {
    if (list.length > STORY_PANES_MAX)
        throw new TradeStoryError(path, `holds ${list.length} panes; a story has at most ${STORY_PANES_MAX} below its price pane`);
    return list.map((value, i) => {
        const fields = new StoryFields(value, `${path}[${i}]`);
        const id = fields.string('id');
        const title = textField(fields, 'title');
        const unit = fields.optional('unit', (key) => fields.oneOf(key, STORY_UNITS));
        const range = fields.optional('range', (key) => {
            const bounds = new StoryFields(fields.raw(key), fields.at(key));
            const min = bounds.number('min');
            const max = bounds.number('max');
            if (max <= min)
                throw new TradeStoryError(
                    bounds.at('max'),
                    max === min ? `is ${max}, the same as min, which leaves the range empty` : `is ${max}, below min ${min}`
                );
            bounds.done();
            return { min, max };
        });
        fields.done();
        return { id, title, ...(unit === undefined ? {} : { unit }), ...(range ? { range } : {}) };
    });
}

function readPaneId(fields: StoryFields, key: string, paneIds: ReadonlySet<string>): string {
    const id = fields.string(key);
    if (!paneIds.has(id))
        throw new TradeStoryError(
            fields.at(key),
            `is ${describe(id)}, which no pane has${paneIds.size === 0 ? '; the story declares no panes' : ''}`
        );
    return id;
}

const PANED_EVIDENCE: readonly EvidenceType[] = ['level', 'indicator'];

function readMeta(fields: StoryFields, key: string, privacy: StoryPrivacy): Record<string, EvidenceMetaValue> {
    if (privacy === 'shared')
        throw new TradeStoryError(fields.at(key), 'must be left out of a shared story, which carries nothing it does not show');
    const value = fields.raw(key);
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new TradeStoryError(fields.at(key), `must be an object, got ${describe(value)}`);
    const result: Record<string, EvidenceMetaValue> = {};
    for (const [name, entry] of Object.entries(value)) {
        const valid =
            entry === null ||
            typeof entry === 'string' ||
            typeof entry === 'boolean' ||
            (typeof entry === 'number' && Number.isFinite(entry));
        if (!valid) {
            throw new TradeStoryError(
                `${fields.at(key)}.${name}`,
                `must be a string, finite number, boolean or null, got ${describe(entry)}`
            );
        }
        result[name] = entry;
    }
    return result;
}

function readCommon(
    fields: StoryFields,
    origin: TradeStory['origin'],
    privacy: StoryPrivacy
): Omit<EvidenceCommon, 'knownFrom' | 'supersededAt'> {
    const id = fields.string('id');
    const role = fields.oneOf('role', ['rule', 'context'] as const);
    if (role === 'rule' && origin === 'discretionary') {
        throw new TradeStoryError(fields.at('role'), 'is rule, but a discretionary trade follows no strategy rule; mark it context');
    }
    const label = textField(fields, 'label');
    const detail = fields.optional('detail', (key) => textField(fields, key));
    const lines = fields.optional('lines', (key) => {
        const list = fields.array(key);
        if (list.length === 0 || list.length > EVIDENCE_CARD_LINES)
            throw new TradeStoryError(fields.at(key), `must hold 1 to ${EVIDENCE_CARD_LINES} lines, got ${list.length}`);
        return list.map((line: unknown, i) => readText(line, `${fields.at(key)}[${i}]`));
    });
    const meta = fields.optional('meta', (key) => readMeta(fields, key, privacy));
    return { id, role, label, ...(detail === undefined ? {} : { detail }), ...(lines ? { lines } : {}), ...(meta ? { meta } : {}) };
}

interface EvidenceContext {
    fields: StoryFields;
    common: Omit<EvidenceCommon, 'knownFrom' | 'supersededAt'>;
    pane: string | undefined;
    time: (key: string) => number;
    price: (key: string) => number;
    inBars: (time: number, path: string) => void;
}

interface ParsedEvidenceBody {
    item: StoryEvidence;
    anchors: number[];
}

function readLevelEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const until = ctx.fields.optional('until', ctx.time);
    const item: StoryEvidence = {
        type: 'level',
        ...ctx.common,
        time: ctx.time('time'),
        // A value in a lower pane may be any number, as an oscillator's zero line is.
        price: ctx.pane === undefined ? ctx.price('price') : ctx.fields.number('price'),
        ...(until === undefined ? {} : { until }),
        ...(ctx.pane === undefined ? {} : { pane: ctx.pane })
    };
    if (until !== undefined && until < item.time)
        throw new TradeStoryError(ctx.fields.at('until'), `is ${until}, before the level's time ${item.time}`);
    return { item, anchors: [item.time] };
}

function readRangeEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const item: StoryEvidence = {
        type: 'range',
        ...ctx.common,
        from: ctx.time('from'),
        to: ctx.time('to'),
        high: ctx.price('high'),
        low: ctx.price('low')
    };
    if (item.to < item.from) throw new TradeStoryError(ctx.fields.at('to'), `is ${item.to}, before the range's start ${item.from}`);
    if (item.high < item.low) throw new TradeStoryError(ctx.fields.at('high'), `is ${item.high}, below the range's low ${item.low}`);
    return { item, anchors: [item.to] };
}

function readPatternEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const points = ctx.fields.array('points').map((point, k) => {
        const pointFields = new StoryFields(point, `${ctx.fields.at('points')}[${k}]`);
        const at = pointFields.number('time', wholeSeconds);
        ctx.inBars(at, pointFields.at('time'));
        const result = { time: at, price: pointFields.number('price', positive) };
        pointFields.done();
        return result;
    });
    if (points.length < 2) throw new TradeStoryError(ctx.fields.at('points'), `must hold at least two points, got ${points.length}`);
    return { item: { type: 'pattern', ...ctx.common, points }, anchors: points.map((point) => point.time) };
}

function readIndicatorEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const at = ctx.fields.optional('price', ctx.price);
    const seriesId = ctx.fields.optional('seriesId', (key) => ctx.fields.string(key));
    if (at !== undefined && (seriesId !== undefined || ctx.pane !== undefined)) {
        const reason =
            seriesId !== undefined ? 'seriesId: the mark stands on the series' : 'pane: the mark stands at the value in the pane';
        throw new TradeStoryError(ctx.fields.at('price'), `must be left out with ${reason}`);
    }
    const unit = ctx.fields.optional('unit', (key) => {
        if (seriesId !== undefined || ctx.pane !== undefined) {
            throw new TradeStoryError(
                ctx.fields.at(key),
                `must be left out with ${seriesId !== undefined ? 'seriesId' : 'pane'}, whose pane gives the value's unit`
            );
        }
        return ctx.fields.oneOf(key, STORY_UNITS);
    });
    const item: IndicatorEvidence = {
        type: 'indicator',
        ...ctx.common,
        time: ctx.time('time'),
        value: ctx.fields.number('value'),
        ...(at === undefined ? {} : { price: at }),
        ...(seriesId === undefined ? {} : { seriesId }),
        ...(ctx.pane === undefined ? {} : { pane: ctx.pane }),
        ...(unit === undefined ? {} : { unit })
    };
    return { item, anchors: [item.time] };
}

function readRegimeEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const to = ctx.fields.optional('to', ctx.time);
    const item: StoryEvidence = {
        type: 'regime',
        ...ctx.common,
        from: ctx.time('from'),
        state: textField(ctx.fields, 'state'),
        ...(to === undefined ? {} : { to })
    };
    if (to !== undefined && to < item.from)
        throw new TradeStoryError(ctx.fields.at('to'), `is ${to}, before the regime's start ${item.from}`);
    return { item, anchors: [item.from] };
}

function readConfluenceEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const at = ctx.fields.optional('price', ctx.price);
    const items = readStrings(ctx.fields.raw('items'), ctx.fields.at('items'));
    if (items.length < 2)
        throw new TradeStoryError(ctx.fields.at('items'), `must name at least two items of evidence, got ${items.length}`);
    const item: StoryEvidence = {
        type: 'confluence',
        ...ctx.common,
        time: ctx.time('time'),
        items,
        ...(at === undefined ? {} : { price: at })
    };
    return { item, anchors: [item.time] };
}

function readScoreEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const max = ctx.fields.optional('max', (key) => ctx.fields.number(key, positive));
    const item: StoryEvidence = {
        type: 'score',
        ...ctx.common,
        time: ctx.time('time'),
        value: ctx.fields.number('value'),
        ...(max === undefined ? {} : { max })
    };
    if (max !== undefined && item.value > max) throw new TradeStoryError(ctx.fields.at('value'), `is ${item.value}, above its max ${max}`);
    return { item, anchors: [item.time] };
}

function readCustomEvidence(ctx: EvidenceContext): ParsedEvidenceBody {
    const at = ctx.fields.optional('price', ctx.price);
    const item: StoryEvidence = {
        type: 'custom',
        ...ctx.common,
        name: ctx.fields.string('name'),
        time: ctx.time('time'),
        ...(at === undefined ? {} : { price: at })
    };
    return { item, anchors: [item.time] };
}

const EVIDENCE_READERS: Record<EvidenceType, (ctx: EvidenceContext) => ParsedEvidenceBody> = {
    level: readLevelEvidence,
    range: readRangeEvidence,
    pattern: readPatternEvidence,
    indicator: readIndicatorEvidence,
    regime: readRegimeEvidence,
    confluence: readConfluenceEvidence,
    score: readScoreEvidence,
    custom: readCustomEvidence
};

function readOneEvidence(
    value: unknown,
    index: number,
    origin: TradeStory['origin'],
    privacy: StoryPrivacy,
    inBars: (time: number, path: string) => void,
    closeOf: (time: number) => number,
    paneIds: ReadonlySet<string>
): StoryEvidence {
    const fields = new StoryFields(value, `story.evidence[${index}]`);
    const type = fields.raw('type');
    if (!EVIDENCE_TYPES.includes(type as EvidenceType)) {
        throw new TradeStoryError(
            fields.at('type'),
            `must be one of ${EVIDENCE_TYPES.join(', ')}, got ${describe(type)}; for another kind use custom with a name`
        );
    }
    const evidenceType = type as EvidenceType;
    const common = readCommon(fields, origin, privacy);
    if (fields.has('pane') && !PANED_EVIDENCE.includes(evidenceType)) {
        throw new TradeStoryError(
            fields.at('pane'),
            `is given, but ${evidenceType} evidence is drawn on the price pane; only ${PANED_EVIDENCE.join(' and ')} evidence can be in a lower pane`
        );
    }
    const pane = fields.optional('pane', (key) => readPaneId(fields, key, paneIds));
    const time = (key: string): number => {
        const at = fields.number(key, wholeSeconds);
        inBars(at, fields.at(key));
        return at;
    };
    const price = (key: string): number => fields.number(key, positive);
    const { item, anchors } = EVIDENCE_READERS[evidenceType]({ fields, common, pane, time, price, inBars });

    const latest = Math.max(...anchors);
    const knownFrom = fields.optional('knownFrom', (key) => fields.number(key, wholeSeconds));
    if (knownFrom !== undefined && knownFrom < latest) {
        throw new TradeStoryError(
            fields.at('knownFrom'),
            `is ${knownFrom}, before ${latest}, the latest time it is about; nothing is known before it happens`
        );
    }
    const supersededAt = fields.optional('supersededAt', (key) => fields.number(key, wholeSeconds));
    const known = knownFrom ?? closeOf(latest);
    if (supersededAt !== undefined && supersededAt <= known) {
        throw new TradeStoryError(fields.at('supersededAt'), `is ${supersededAt}, not after it became known at ${known}`);
    }
    fields.done();
    return { ...item, ...(knownFrom === undefined ? {} : { knownFrom }), ...(supersededAt === undefined ? {} : { supersededAt }) };
}

export function readEvidence(
    list: unknown[],
    origin: TradeStory['origin'],
    privacy: StoryPrivacy,
    inBars: (time: number, path: string) => void,
    closeOf: (time: number) => number,
    paneIds: ReadonlySet<string>
): StoryEvidence[] {
    return list.map((value, i) => readOneEvidence(value, i, origin, privacy, inBars, closeOf, paneIds));
}

export function readSeries(list: unknown[], origin: TradeStory['origin'], count: number, paneIds: ReadonlySet<string>): StorySeries[] {
    return list.map((value, i) => {
        const fields = new StoryFields(value, `story.series[${i}]`);
        const id = fields.string('id');
        const label = textField(fields, 'label');
        const role = fields.oneOf('role', ['rule', 'context'] as const);
        if (role === 'rule' && origin === 'discretionary') {
            throw new TradeStoryError(fields.at('role'), 'is rule, but a discretionary trade follows no strategy rule; mark it context');
        }
        const values = readValues(fields.raw('values'), fields.at('values'), count);
        const formingValues = fields.optional('formingValues', (key) => readValues(fields.raw(key), fields.at(key), count));
        const knownFrom = fields.optional('knownFrom', (key) => fields.number(key, wholeSeconds));
        const supersededAt = fields.optional('supersededAt', (key) => fields.number(key, wholeSeconds));
        if (knownFrom !== undefined && supersededAt !== undefined && supersededAt <= knownFrom) {
            throw new TradeStoryError(fields.at('supersededAt'), `is ${supersededAt}, not after it became known at ${knownFrom}`);
        }
        const pane = fields.optional('pane', (key) => readPaneId(fields, key, paneIds));
        const kind = fields.optional('kind', (key) => fields.oneOf(key, ['line', 'histogram'] as const));
        if (kind === 'histogram' && pane === undefined)
            throw new TradeStoryError(fields.at('kind'), 'is histogram, which is drawn only in a lower pane; name one with pane');
        fields.done();
        return {
            id,
            label,
            role,
            values,
            ...(formingValues ? { formingValues } : {}),
            ...(knownFrom === undefined ? {} : { knownFrom }),
            ...(supersededAt === undefined ? {} : { supersededAt }),
            ...(pane === undefined ? {} : { pane }),
            ...(kind === undefined ? {} : { kind })
        };
    });
}
