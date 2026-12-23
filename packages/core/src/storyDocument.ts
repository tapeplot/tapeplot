import { describeJson, JsonFields, readJsonNumber, wholeSeconds } from './jsonFields';
import { barCloses } from './replay';
import { upperBound } from './search';
import { STORYBOARD_CHAPTER_KINDS, type StoryboardChapterKind } from './storyboard';
import { shareProblem } from './storyShareRules';
import { STORY_DECIMALS_MAX, STORY_TEXT_PART_KINDS, type StoryText, type StoryTextPart } from './storyText';
import type { UnixSeconds } from './types';

/**
 * A trade story: everything a replay of one trade needs, as one JSON document a host can save, send and load again.
 * `parseTradeStory` checks a document and throws a `TradeStoryError` naming the first field that is wrong; a document it
 * returns is safe to play. The schema, with a complete example, is in docs/replay.md under "The story document".
 *
 * Times are Unix seconds. Prices are in the instrument's own units, or indexed to 100 at the entry in a story shared with
 * indexed prices (`StoryShare`). Every field the schema does not name is refused, so a misspelled field fails loudly
 * instead of being ignored; `meta` on evidence is the place for anything else, in a private story.
 *
 * The text a host writes (labels, captions, a card's lines) is a `StoryText`: a string, or parts with typed numbers the
 * library writes (see `StoryText`). The types take the text's type as `Text`: a document's is `StoryText`, and a story made
 * ready to play (`prepareStory`) has every text written out, as strings.
 */

/** One bar: open time, open, high, low, close, volume. */
export type StoryBar = readonly [time: UnixSeconds, open: number, high: number, low: number, close: number, volume: number];

/**
 * What a fill or order did: `entry` opens the position (exactly one, the first fill), `scaleIn` adds to it,
 * `partialExit` takes some off, `exit` closes what is left (at most one, the last fill; none while the trade is open),
 * and `stop` moves the protective stop to `price` (the first stop at or before the entry bar's close is the initial
 * stop, from which the R-multiple is measured).
 */
export type ExecutionKind = 'entry' | 'scaleIn' | 'partialExit' | 'exit' | 'stop';

/** One fill of a trade story: its kind, time, price and, in a private story, its size. */
export interface StoryExecution {
    kind: ExecutionKind;
    /** Inside a bar, or exactly at its end. At the end it is on the bar that opens then, else on the bar that ends. */
    time: UnixSeconds;
    /** Above 0. An exit's may be 0, for an instrument that expired worthless. */
    price: number;
    /** Units filled. Give it on every fill or on none; a stop has none. Refused in a shared story. */
    quantity?: number;
    /** Names the execution for a chapter's spotlight; defaults to `execution-` and its place in the list, from 0. */
    id?: string;
}

/**
 * Why an item of evidence is in the story. `rule`: the strategy's own rule, the reason the trade was taken or closed;
 * only a system trade has rules. `context`: something around the trade that the rule did not use. The two are drawn
 * differently and labeled in words, so a reader can never take context for a rule.
 */
export type EvidenceRole = 'rule' | 'context';

/** A value a host attaches to evidence for its own use. */
export type EvidenceMetaValue = string | number | boolean | null;

/** The fields every kind of evidence has: its id, its role, its label and the decision card's text for it. */
export interface EvidenceCommon<Text extends StoryText = StoryText> {
    id: string;
    role: EvidenceRole;
    /** A few words, shown on the chart and the decision card. */
    label: Text;
    /** A sentence for the decision card. */
    detail?: Text;
    /** Short lines the decision card lists under the detail, in order: at most `EVIDENCE_CARD_LINES`. */
    lines?: Text[];
    /**
     * When it became known. Defaults to the close of the bar holding its latest anchor time, and may not be before that
     * time: evidence about a moment cannot be known before it.
     */
    knownFrom?: UnixSeconds;
    /** When it stopped being current, such as a level replaced by a new one; it is not shown from then on. */
    supersededAt?: UnixSeconds;
    /** The host's own values, never shown; refused in a shared story, which carries nothing the player does not show. */
    meta?: Record<string, EvidenceMetaValue>;
}

/**
 * A price level from a moment on, such as support or a prior high; drawn on to `until`, or to the cursor. With `pane` it
 * is a value in one of the story's lower panes instead, such as 30 on an RSI pane, and `price` is in that pane's unit.
 */
export interface LevelEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'level';
    time: UnixSeconds;
    /** Above 0 on the price pane; any number in a lower pane. */
    price: number;
    until?: UnixSeconds;
    /** The id of the lower pane it is drawn in (`TradeStory.panes`); the price pane when left out. */
    pane?: string;
}

/** A box of time and price, such as a consolidation before a breakout. `from` and `to` are bar open times, both included. */
export interface RangeEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'range';
    from: UnixSeconds;
    to: UnixSeconds;
    high: number;
    low: number;
}

/** A shape through points, such as a flag or a wedge, drawn as a line through them in order. */
export interface PatternEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'pattern';
    points: { time: UnixSeconds; price: number }[];
}

/**
 * An indicator's reading at a moment, such as "RSI 28". Its mark goes, by the first that applies: on the series named by
 * `seriesId`, at that series' value on the bar holding `time`, in the series' pane; at `value` in the lower pane named by
 * `pane`; at `price` on the price pane; else above the bar.
 */
export interface IndicatorEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'indicator';
    time: UnixSeconds;
    value: number;
    /** Where on the price pane to mark it. Not with `seriesId` or `pane`, which place the mark themselves. */
    price?: number;
    /**
     * The story's series the reading is of. The series must have a value on the bar holding `time` (and a forming value
     * there, when the evidence is known before that bar closes). A spotlight that lights this evidence lights the series.
     */
    seriesId?: string;
    /** The id of the lower pane the mark is in; with `seriesId` it must be the series' own pane. */
    pane?: string;
    /**
     * The unit of `value` when neither `seriesId` nor `pane` says it (they give the pane's unit): `price` for an amount in
     * the instrument's prices, as an ATR. Without it such a reading cannot be shared with indexed prices.
     */
    unit?: StoryUnit;
}

/** A state of the market from a moment on, such as a trend or high volatility, until `to` if it ended. */
export interface RegimeEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'regime';
    from: UnixSeconds;
    to?: UnixSeconds;
    state: Text;
}

/** Several items of evidence agreeing at a moment; `items` are their ids. */
export interface ConfluenceEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'confluence';
    time: UnixSeconds;
    price?: number;
    items: string[];
}

/** A score at a moment, such as a setup's quality, out of `max` when given. */
export interface ScoreEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'score';
    time: UnixSeconds;
    value: number;
    max?: number;
}

/** Any other kind of evidence: `name` says what it is, and it is drawn as a mark at its time (and price, when given). */
export interface CustomEvidence<Text extends StoryText = StoryText> extends EvidenceCommon<Text> {
    type: 'custom';
    name: string;
    time: UnixSeconds;
    price?: number;
}

/** The kinds of evidence a story can hold. New kinds come as new members; until then, `custom` holds any other. */
export type StoryEvidence<Text extends StoryText = StoryText> =
    | LevelEvidence<Text>
    | RangeEvidence<Text>
    | PatternEvidence<Text>
    | IndicatorEvidence<Text>
    | RegimeEvidence<Text>
    | ConfluenceEvidence<Text>
    | ScoreEvidence<Text>
    | CustomEvidence<Text>;

type EvidenceType = StoryEvidence['type'];

const EVIDENCE_TYPES: readonly EvidenceType[] = ['level', 'range', 'pattern', 'indicator', 'regime', 'confluence', 'score', 'custom'];

/**
 * Values over the bars, one for each bar or a null where there is none. A value is the one known when its bar closed;
 * `formingValues`, when given, are the values while each bar was still forming (shown on the forming bar only). A
 * series as a whole can be a snapshot known from one time and replaced at another, as a model's forecast is.
 */
export interface StorySeries<Text extends StoryText = StoryText> {
    id: string;
    /** Written at the line's right-hand end, with its role. */
    label: Text;
    role: EvidenceRole;
    values: (number | null)[];
    formingValues?: (number | null)[];
    knownFrom?: UnixSeconds;
    supersededAt?: UnixSeconds;
    /** The id of the lower pane it is drawn in (`TradeStory.panes`); the price pane, over the bars, when left out. */
    pane?: string;
    /** `line` (the default), or `histogram`, columns from 0, in a lower pane only. */
    kind?: StorySeriesKind;
}

/** How a story's series is drawn. */
export type StorySeriesKind = 'line' | 'histogram';

/**
 * What a lower pane's values are measured in: `price`, amounts in the instrument's prices (a MACD, an ATR), which indexed
 * prices scale with the bars; `unitless`, values no price change moves (an RSI, a z-score), kept as they are; `volume`,
 * traded volume. The price pane is in price.
 */
export type StoryUnit = 'price' | 'unitless' | 'volume';

const STORY_UNITS: readonly StoryUnit[] = ['price', 'unitless', 'volume'];

/**
 * A pane below the price pane, on the same time axis, for values on a scale of their own: an oscillator such as RSI, or
 * volume. Series, `level` and `indicator` evidence name it to be drawn in it.
 */
export interface StoryPane<Text extends StoryText = StoryText> {
    /** Unique among every id of the story. */
    id: string;
    /** Shown in the pane's title chip, such as "RSI 14". */
    title: Text;
    /** What its values are measured in; a story shared with indexed prices must say it for every pane. */
    unit?: StoryUnit;
    /**
     * The pane's scale, held still, such as 0 to 100 for RSI; `min` below `max`. Without it the scale fits the values
     * shown so far, as the price pane's fits the bars shown.
     */
    range?: { min: number; max: number };
}

/** The most lower panes a story can have: each takes a share of the chart's height from the price pane. */
export const STORY_PANES_MAX = 2;

/** The most lines an item of evidence gives its decision card, which stays short over the chart. */
export const EVIDENCE_CARD_LINES = 6;

/**
 * The bar the trade was decided on, as the host recorded it: `time`, inside that bar, at or before the entry's bar.
 * `decidedAt`, when the decision was made while that bar was still forming: after the bar opens, before it closes and
 * no later than the entry. The default storyboard plays the bar as the signal chapter, stopping at `decidedAt` when
 * given, so the replay never shows the bar complete at the moment of the decision.
 */
export interface StorySignal {
    time: UnixSeconds;
    decidedAt?: UnixSeconds;
}

/** What a host says in one chapter of the default storyboard, in place of what it would make from the story. */
export interface StoryChapterText<Text extends StoryText = StoryText> {
    /** Told once the chapter's last bar has closed, as every caption is. */
    caption?: Text;
    /**
     * The id of the evidence whose decision card shows while the chapter plays. It is always in the chapter's spotlight,
     * which it makes when the chapter has none.
     */
    card?: string;
}

/** How fast a chapter plays: give one of the two. */
export interface StoryChapterPace {
    durationMs?: number;
    barsPerSecond?: number;
}

/** A chapter of a story's own storyboard, by time: it plays the market from `from` to `to`. */
export interface StoryChapter<Text extends StoryText = StoryText> extends StoryChapterPace {
    title: Text;
    /** Told once the chapter's last bar has closed. */
    caption: Text;
    /** Shown while the chapter plays, before the caption; it must tell nothing of what is to come. */
    lead?: Text;
    from: UnixSeconds;
    to: UnixSeconds;
    pauseMs?: number;
    /**
     * Ids of executions, evidence and series the chapter is about; everything else is dimmed. An `indicator` named here
     * lights the series its `seriesId` names too.
     */
    spotlight?: string[];
    /** The id of the evidence whose decision card shows while the chapter plays; it is always in the spotlight. */
    card?: string;
}

/**
 * How the trade came out. Every field is optional: what is left out is worked out from the bars and fills (see
 * `storyOutcome`), and what is given wins.
 */
export interface StoryOutcome {
    /** Profit as a percentage of the money put in, negative for a loss. */
    resultPercent?: number;
    /** Profit in the account's currency. Refused in a shared story. */
    resultMoney?: number;
    rMultiple?: number;
    /** The worst the open trade went against the entry, as a percentage of the entry price: 0 or below. */
    maePercent?: number;
    /** The best it went in favor: 0 or above. */
    mfePercent?: number;
    holdingSeconds?: number;
}

/** `private`: everything shown. `shared`: no money and no position size in the document at all (see `StoryShare`). */
export type StoryPrivacy = 'private' | 'shared';

/**
 * What a shared story shows, as `shareStory` made it, stated in the document so the parser holds it to it:
 *
 * - `strategy`: `hidden`, no strategy's name or exit rule;
 * - `rules`: `hidden`, nothing of why the trade was taken: no evidence at all, no series with the rule role, no pane left
 *   with no series, and no host caption for the signal chapter;
 * - `prices`: `indexed`, every price indexed to 100 at the entry's fill, so the player writes it as a percent from the
 *   entry: the entry's price is exactly 100, every lower pane and every reading off a series and a pane states its
 *   unit, each set of bars has its largest volume at 100 (or none), another instrument's companion is at 100 at the
 *   entry, and no string holds a numeral (`holdsNumeral`) but the instrument's and interval's labels.
 *
 * Money and position size are never in a shared story. A shared story without settings shows everything else, in real
 * prices.
 */
export interface StoryShare {
    strategy: 'shown' | 'hidden';
    rules: 'shown' | 'hidden';
    prices: 'real' | 'indexed';
}

/** Smaller bars inside a chart's bars, from which a bar still forming is built (see `fitFinerBars`). */
export interface StoryFinerBars {
    /** The length of one finer bar in seconds, shorter than the chart's. */
    intervalSeconds: number;
    bars: StoryBar[];
}

/** Whether a companion shows the story's own instrument (at a longer interval) or another one, such as an index. */
export type StoryCompanionRelation = 'own' | 'other';

/**
 * A chart shown beside the story's own and played on its clock: the market as it stood at the story's cursor time, in
 * a longer interval of the same instrument or in another instrument. It carries its own bars, so a shared story stays
 * whole.
 *
 * No look-ahead: a companion bar is shown closed once the cursor's time reaches its open plus its interval, or the
 * next bar's open when that comes first: the interval is a bar's nominal (longest) length, and a bar ends early when
 * the next opens, as a calendar week across a change of the clocks (167 or 169 hours) or a calendar month under an
 * interval of 31 days does. The next open counts only once the cursor reaches it, so nothing after the cursor is read.
 * The bar forming at the cursor is drawn only from finer bars that have closed by then and that agree with it
 * (`fitFinerBars`), never along an illustrative path; without such finer bars a companion shows its closed bars alone.
 */
export interface StoryCompanion {
    /** Unique among the story's executions, evidence, series and companions. */
    id: string;
    instrument: {
        /** Shown in the companion's title, such as a ticker. */
        label: string;
        /** Digits after the point when prices are written; defaults to 2. */
        decimals?: number;
    };
    interval: {
        /** The length of one of its bars in seconds: at least the story's, and longer for the story's own instrument. */
        seconds: number;
        /** Shown in its title, such as "1D". */
        label?: string;
    };
    relation: StoryCompanionRelation;
    /**
     * `[time, open, high, low, close, volume]` rows in ascending time, each opening at least half the interval after the
     * one before (`COMPANION_MIN_SPACING`): a bar ends at its open plus the interval or where the next opens, whichever
     * comes first, so bars closer than the interval are calendar bars of varying length, not overlapping ones; further
     * apart, the bars have a gap between them. They must hold the story's first bar's open: the first opens at or before
     * it, the last closes after it.
     */
    bars: StoryBar[];
    /**
     * Smaller bars inside its bars, from which the bar forming at the cursor is built; or `"story"`, for a companion of
     * the story's own instrument, to build it from the story's own bars, every one of which must then lie inside one of
     * the companion's. Without them the companion shows only its closed bars.
     */
    finerBars?: StoryFinerBars | 'story';
}

/**
 * A trade story document, version 1: the trade, its bars and the evidence for it, as a host stores and shares it. Read
 * one with `parseTradeStory`, which checks every field; replay it with `prepareStory`.
 */
export interface TradeStory<Text extends StoryText = StoryText> {
    version: 1;
    instrument: {
        /** Shown in the player, such as a ticker. */
        label: string;
        /** Digits after the point when prices are written; defaults to 2. */
        decimals?: number;
    };
    interval: {
        /** The length of one bar in seconds. */
        seconds: number;
        /** Shown in the player, such as "5m". */
        label?: string;
    };
    /** The IANA time zone the market's times are shown in, such as "America/New_York". */
    timeZone: string;
    side: 'long' | 'short';
    /** `system`: a strategy took the trade by its rules. `discretionary`: a person did; such a story has no rules. */
    origin: 'system' | 'discretionary';
    bars: StoryBar[];
    /** Smaller bars that make up the chart's bars exactly, so a forming bar is real rather than illustrative. */
    finerBars?: StoryFinerBars;
    executions: StoryExecution[];
    evidence?: StoryEvidence<Text>[];
    series?: StorySeries<Text>[];
    /** Panes below the price pane, top to bottom, at most `STORY_PANES_MAX`. */
    panes?: StoryPane<Text>[];
    /** Charts beside the story's own, played on its clock (see `StoryCompanion`), in the order they are shown. */
    companions?: StoryCompanion[];
    /** The chapters to play; without them the default storyboard is used (see `STORYBOARD`). */
    storyboard?: { chapters: StoryChapter<Text>[] };
    /**
     * The bar the trade was decided on, for the default storyboard's signal chapter. Left out, the bar before the entry
     * plays as the signal; null when the host knows of none, so there is no signal chapter.
     */
    signal?: StorySignal | null;
    /**
     * The default storyboard's chapters as the host tells them, by kind (`StoryboardChapterKind`): each kind given must
     * be played (`prepareStory` refuses one that is not). Refused with a storyboard of the story's own.
     */
    defaultChapters?: Partial<Record<StoryboardChapterKind, StoryChapterText<Text>>>;
    strategy?: { name: Text; exitRule?: Text };
    outcome?: StoryOutcome;
    privacy: StoryPrivacy;
    /** What a shared story shows; refused in a private one. */
    share?: StoryShare;
    /** One line for a preview, such as "Breakout long held 75 minutes". */
    summary?: Text;
}

/** A document that is not a trade story this library can play. `path` names the field, as `story.executions[2].price`. */
export class TradeStoryError extends Error {
    readonly path: string;

    constructor(path: string, problem: string) {
        super(`${path} ${problem}`);
        this.name = 'TradeStoryError';
        this.path = path;
    }
}

const describe = describeJson;

/** Makes the error for a field of a trade story. */
const storyFailure = (path: string, problem: string): TradeStoryError => new TradeStoryError(path, problem);

/** Reads one JSON object's fields of a trade story, refusing any it was not asked for. */
class Fields extends JsonFields {
    constructor(value: unknown, path: string) {
        super(value, path, storyFailure, 'a trade story');
    }
}

function readNumber(value: unknown, path: string, check?: (value: number) => string | null): number {
    return readJsonNumber(value, path, storyFailure, check);
}

const positive = (value: number): string | null => (value > 0 ? null : `must be above 0, got ${value}`);
const notNegative = (value: number): string | null => (value >= 0 ? null : `must be 0 or more, got ${value}`);

function readBars(value: unknown, path: string): StoryBar[] {
    if (!Array.isArray(value) || value.length === 0)
        throw new TradeStoryError(path, `must be an array of at least one bar, got ${describe(value)}`);
    const bars: StoryBar[] = [];
    for (const [i, entry] of value.entries()) {
        const at = `${path}[${i}]`;
        if (!Array.isArray(entry) || entry.length !== 6) {
            throw new TradeStoryError(at, `must be [time, open, high, low, close, volume], got ${describe(entry)}`);
        }
        const [time, open, high, low, close, volume] = entry.map((part: unknown, k) => readNumber(part, `${at}[${k}]`)) as [
            number,
            number,
            number,
            number,
            number,
            number
        ];
        if (!Number.isInteger(time)) throw new TradeStoryError(`${at}[0]`, `must be a whole number of seconds, got ${time}`);
        if (!(low <= Math.min(open, close) && high >= Math.max(open, close))) {
            throw new TradeStoryError(
                at,
                `has open ${open}, high ${high}, low ${low}, close ${close}; the high and low must contain the open and close`
            );
        }
        if (volume < 0) throw new TradeStoryError(`${at}[5]`, `must be 0 or more, got ${volume}`);
        const previous = bars[i - 1];
        if (previous && time <= previous[0])
            throw new TradeStoryError(`${at}[0]`, `must be after the bar before it at ${previous[0]}, got ${time}`);
        bars.push([time, open, high, low, close, volume]);
    }
    return bars;
}

function readStrings(value: unknown, path: string): string[] {
    if (!Array.isArray(value)) throw new TradeStoryError(path, `must be an array of ids, got ${describe(value)}`);
    return value.map((entry: unknown, i) => {
        if (typeof entry !== 'string' || entry === '')
            throw new TradeStoryError(`${path}[${i}]`, `must be a non-empty string, got ${describe(entry)}`);
        return entry;
    });
}

/** A text a host writes (see `StoryText`): a string with something in it, or a list of parts saying something. */
function readText(value: unknown, path: string): StoryText {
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

/** One part of a text: a non-empty string, or an object with exactly one typed number. */
function readTextPart(value: unknown, path: string): StoryTextPart {
    if (typeof value === 'string') {
        if (value === '') throw new TradeStoryError(path, 'must not be empty');
        return value;
    }
    const fields = new Fields(value, path);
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
        const value = fields.number(kind, check);
        const decimals = fields.optional('decimals', (key) => readDecimals(fields.raw(key), fields.at(key)));
        const grouping = fields.optional('grouping', (key) => fields.boolean(key));
        part = {
            [kind]: value,
            ...(decimals === undefined ? {} : { decimals }),
            ...(grouping === undefined ? {} : { grouping })
        } as StoryTextPart;
    }
    fields.done();
    return part;
}

/** A typed number's `decimals` (`StoryNumberStyle`): a whole count, or a least and a most. */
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
    return value.map((entry: unknown, i) => (entry === null ? null : readNumber(entry, `${path}[${i}]`)));
}

/** Where the bars put a time: the bar holding it, or null in a gap between bars or outside them. */
function barHolding(times: readonly number[], interval: number, time: number): number | null {
    let low = 0;
    let high = times.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (times[middle]! <= time) low = middle + 1;
        else high = middle;
    }
    const index = low - 1;
    return index >= 0 && time < times[index]! + interval ? index : null;
}

/**
 * The bar an execution at `time` is on: the bar holding it, or the bar that ends exactly then when none opens at that
 * moment, as a fill at the session's close is on the session's last bar. Null in a gap between bars or outside them.
 */
export function executionBar(times: ArrayLike<number>, interval: number, time: number): number | null {
    const index = upperBound(times, time) - 1;
    return index >= 0 && time <= times[index]! + interval ? index : null;
}

/** Checks a document and returns it as a trade story; throws a `TradeStoryError` naming the first field that is wrong. */
export function parseTradeStory(document: unknown): TradeStory {
    const story = new Fields(document, 'story');
    const version = story.raw('version');
    if (version !== 1)
        throw new TradeStoryError('story.version', `must be 1, the only version this library reads, got ${describe(version)}`);

    const instrumentFields = new Fields(story.raw('instrument'), 'story.instrument');
    const decimals = instrumentFields.optional('decimals', (key) =>
        instrumentFields.number(key, (value) =>
            Number.isInteger(value) && value >= 0 && value <= 12 ? null : `must be a whole number from 0 to 12, got ${value}`
        )
    );
    const instrument = { label: instrumentFields.string('label'), ...(decimals === undefined ? {} : { decimals }) };
    instrumentFields.done();

    const intervalFields = new Fields(story.raw('interval'), 'story.interval');
    const seconds = intervalFields.number('seconds', (value) => positive(value) ?? wholeSeconds(value));
    const intervalLabel = intervalFields.optional('label', (key) => intervalFields.string(key));
    intervalFields.done();
    const interval = { seconds, ...(intervalLabel === undefined ? {} : { label: intervalLabel }) };

    const timeZone = story.string('timeZone');
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
    } catch {
        throw new TradeStoryError('story.timeZone', `must be an IANA time zone such as "America/New_York", got ${describe(timeZone)}`);
    }
    const side = story.oneOf('side', ['long', 'short'] as const);
    const origin = story.oneOf('origin', ['system', 'discretionary'] as const);
    const privacy = story.oneOf('privacy', ['private', 'shared'] as const);

    const bars = readBars(story.raw('bars'), 'story.bars');
    const times = bars.map((bar) => bar[0]);
    const firstTime = times[0]!;
    const end = times[times.length - 1]! + seconds;
    const placed = (bar: number | null, time: number, path: string): void => {
        if (bar === null) {
            throw new TradeStoryError(
                path,
                `is ${time}, which is not inside any bar (the bars run from ${firstTime} to ${end}, each ${seconds} s long)`
            );
        }
    };
    const inBars = (time: number, path: string): void => placed(barHolding(times, seconds, time), time, path);
    const onBar = (time: number, path: string): void => placed(executionBar(times, seconds, time), time, path);
    const closeOf = (time: number): number => times[barHolding(times, seconds, time)!]! + seconds;

    const finerBars = story.optional('finerBars', (key) => {
        const finer = readFinerBars(story.raw(key), story.at(key), seconds);
        // Each lies inside one of the story's bars, which it helps form; one outside every bar forms none.
        const outside = firstOutside(
            finer.bars.map((bar) => bar[0]),
            finer.intervalSeconds,
            times,
            barCloses(times, seconds)
        );
        if (outside >= 0)
            throw new TradeStoryError(
                `${story.at(key)}.bars[${outside}][0]`,
                `is ${finer.bars[outside]![0]}, a finer bar that lies in none of the story's bars`
            );
        return finer;
    });

    const panes = story.optional('panes', (key) => readPanes(story.array(key), story.at(key)));
    const paneIds = new Set((panes ?? []).map((pane) => pane.id));
    const executions = readExecutions(story.array('executions'), privacy, onBar);
    const evidence = story.optional('evidence', (key) => readEvidence(story.array(key), origin, privacy, inBars, closeOf, paneIds));
    const series = story.optional('series', (key) => readSeries(story.array(key), origin, bars.length, paneIds));

    const companions = story.optional('companions', (key) => readCompanions(story.array(key), story.at(key), times, seconds));

    const ids = new Set<string>();
    const claim = (id: string, path: string): void => {
        if (ids.has(id))
            throw new TradeStoryError(path, `is ${describe(id)}, which another execution, evidence, series, companion or pane already has`);
        ids.add(id);
    };
    for (const [i, execution] of executions.entries()) claim(executionId(execution, i), `story.executions[${i}].id`);
    for (const [i, item] of (evidence ?? []).entries()) claim(item.id, `story.evidence[${i}].id`);
    for (const [i, item] of (series ?? []).entries()) claim(item.id, `story.series[${i}].id`);
    // A chapter's spotlight names what is drawn on the story's chart, which a companion is not.
    const spotlightIds = new Set(ids);
    for (const [i, item] of (companions ?? []).entries()) claim(item.id, `story.companions[${i}].id`);
    for (const [i, item] of (panes ?? []).entries()) claim(item.id, `story.panes[${i}].id`);
    for (const [i, item] of (evidence ?? []).entries()) {
        if (item.type === 'confluence') {
            for (const [k, id] of item.items.entries()) {
                if (!(evidence ?? []).some((other) => other.id === id))
                    throw new TradeStoryError(`story.evidence[${i}].items[${k}]`, `is ${describe(id)}, which no evidence has`);
            }
        }
        if (item.type === 'indicator' && item.seriesId !== undefined) {
            const owner = (series ?? []).find((entry) => entry.id === item.seriesId);
            if (!owner) throw new TradeStoryError(`story.evidence[${i}].seriesId`, `is ${describe(item.seriesId)}, which no series has`);
            assertOnSeries(item, owner, `story.evidence[${i}]`, times, seconds);
        }
    }

    const storyboard = story.optional('storyboard', (key) => {
        const board = new Fields(story.raw(key), story.at(key));
        const result = {
            chapters: readChapters(
                board.array('chapters'),
                firstTime,
                end,
                firstTime + seconds,
                spotlightIds,
                new Set((evidence ?? []).map((item) => item.id))
            )
        };
        board.done();
        return result;
    });

    const entryTime = executions.find((execution) => execution.kind === 'entry')!.time;
    const signal = story.optional('signal', (key) => readSignal(story.raw(key), story.at(key), times, seconds, inBars, entryTime));
    const defaultChapters = story.optional('defaultChapters', (key) => {
        if (storyboard)
            throw new TradeStoryError(
                story.at(key),
                'must be left out of a story with its own storyboard, which tells every chapter itself'
            );
        return readChapterTexts(story.raw(key), story.at(key), new Set((evidence ?? []).map((item) => item.id)));
    });

    const strategy = story.optional('strategy', (key) => {
        const fields = new Fields(story.raw(key), story.at(key));
        const exitRule = fields.optional('exitRule', (key) => textField(fields, key));
        const result = { name: textField(fields, 'name'), ...(exitRule === undefined ? {} : { exitRule }) };
        fields.done();
        return result;
    });

    const outcome = story.optional('outcome', (key) => readOutcome(story.raw(key), privacy));
    const summary = story.optional('summary', (key) => textField(story, key));
    const share = story.optional('share', (key) => {
        if (privacy === 'private')
            throw new TradeStoryError(story.at(key), 'must be left out of a private story; share it with shareStory');
        const fields = new Fields(story.raw(key), story.at(key));
        const result: StoryShare = {
            strategy: fields.oneOf('strategy', ['shown', 'hidden'] as const),
            rules: fields.oneOf('rules', ['shown', 'hidden'] as const),
            prices: fields.oneOf('prices', ['real', 'indexed'] as const)
        };
        fields.done();
        return result;
    });
    story.done();

    const parsed: TradeStory = {
        version: 1,
        instrument,
        interval,
        timeZone,
        side,
        origin,
        bars,
        ...(finerBars ? { finerBars } : {}),
        executions,
        ...(evidence ? { evidence } : {}),
        ...(series ? { series } : {}),
        ...(panes ? { panes } : {}),
        ...(companions ? { companions } : {}),
        ...(storyboard ? { storyboard } : {}),
        ...(signal === undefined ? {} : { signal }),
        ...(defaultChapters ? { defaultChapters } : {}),
        ...(strategy ? { strategy } : {}),
        ...(outcome ? { outcome } : {}),
        privacy,
        ...(share ? { share } : {}),
        ...(summary === undefined ? {} : { summary })
    };
    if (share) {
        const problem = shareProblem(parsed, share);
        if (problem) throw new TradeStoryError(problem.path, problem.problem);
    }
    return parsed;
}

/** Finer bars of a chart whose bars are `chartSeconds` long: `{ intervalSeconds, bars }`, the interval shorter. */
function readFinerBars(value: unknown, path: string, chartSeconds: number): StoryFinerBars {
    const finer = new Fields(value, path);
    const intervalSeconds = finer.number(
        'intervalSeconds',
        (seconds) =>
            positive(seconds) ??
            wholeSeconds(seconds) ??
            (seconds < chartSeconds ? null : `must be shorter than a chart bar (${chartSeconds} s), got ${seconds}`)
    );
    const result = { intervalSeconds, bars: readBars(finer.raw('bars'), finer.at('bars')) };
    finer.done();
    return result;
}

/** Throws for a bar that opens before the one before it closes: bars of a fixed interval follow one another. */
function assertApart(bars: readonly StoryBar[], interval: number, path: string): void {
    for (let i = 1; i < bars.length; i++) {
        const close = bars[i - 1]![0] + interval;
        if (bars[i]![0] < close) {
            throw new TradeStoryError(
                `${path}[${i}][0]`,
                `is ${bars[i]![0]}, before the bar before it closes at ${close}; bars of ${interval} s must not overlap`
            );
        }
    }
}

/**
 * The least a companion bar may open after the one before, as a share of its interval. A bar ends where the next opens
 * when that comes before its open plus the interval, so a calendar bar shorter than the interval is accepted: a week of
 * 167 hours under a 168-hour interval, a month of 28 days under a 31-day one (0.90). Half refuses what is not a shorter
 * bar but a mistake (rows given twice a period apart, or an interval naming a longer period than the bars have), and
 * leaves a bar at least half its interval long, so its finer bars and its slot keep their meaning.
 */
export const COMPANION_MIN_SPACING = 0.5;

/** Throws for a companion bar opening less than `COMPANION_MIN_SPACING` of the interval after the one before. */
function assertCompanionSpacing(bars: readonly StoryBar[], interval: number, path: string): void {
    const least = interval * COMPANION_MIN_SPACING;
    for (let i = 1; i < bars.length; i++) {
        const after = bars[i]![0] - bars[i - 1]![0];
        if (after < least) {
            throw new TradeStoryError(
                `${path}[${i}][0]`,
                `is ${bars[i]![0]}, ${after} s after the bar before it at ${bars[i - 1]![0]}; a companion's bars open at least half their ` +
                    `interval (${least} s of ${interval} s) apart: a bar ends where the next opens, so a shorter bar is accepted, but not ` +
                    'one under half the interval'
            );
        }
    }
}

/**
 * The first of the bars opening at `opens` (each `interval` long) that lies in none of the chart's bars opening at
 * `chart` and closing at `closes`: opening outside every one, or running past the close of the one it opens in. -1
 * when every one lies inside.
 */
function firstOutside(opens: readonly number[], interval: number, chart: readonly number[], closes: ArrayLike<number>): number {
    return opens.findIndex((open) => {
        const owner = upperBound(chart, open) - 1;
        return owner < 0 || open + interval > closes[owner]!;
    });
}

/**
 * The story's companions (see `StoryCompanion`). `storyTimes` are the story's bar opens and `storySeconds` its
 * interval: a companion is at least as long (longer for the story's own instrument), holds the story's first bar's open,
 * and its finer bars, or the story's bars it is formed from, lie inside its bars.
 */
function readCompanions(list: unknown[], path: string, storyTimes: readonly number[], storySeconds: number): StoryCompanion[] {
    const storyStart = storyTimes[0]!;
    return list.map((value, i) => {
        const fields = new Fields(value, `${path}[${i}]`);
        const id = fields.string('id');
        const instrumentFields = new Fields(fields.raw('instrument'), fields.at('instrument'));
        const decimals = instrumentFields.optional('decimals', (key) =>
            instrumentFields.number(key, (number) =>
                Number.isInteger(number) && number >= 0 && number <= 12 ? null : `must be a whole number from 0 to 12, got ${number}`
            )
        );
        const instrument = { label: instrumentFields.string('label'), ...(decimals === undefined ? {} : { decimals }) };
        instrumentFields.done();
        const relation = fields.oneOf('relation', ['own', 'other'] as const);
        const intervalFields = new Fields(fields.raw('interval'), fields.at('interval'));
        const seconds = intervalFields.number(
            'seconds',
            (number) =>
                positive(number) ??
                wholeSeconds(number) ??
                (relation === 'own' && number <= storySeconds
                    ? `is ${number}, not longer than the story's own bars (${storySeconds} s); a companion of the story's instrument shows a longer interval`
                    : number < storySeconds
                      ? `is ${number}, shorter than the story's bars (${storySeconds} s); a companion's bars are at least as long`
                      : null)
        );
        const intervalLabel = intervalFields.optional('label', (key) => intervalFields.string(key));
        intervalFields.done();
        const interval = { seconds, ...(intervalLabel === undefined ? {} : { label: intervalLabel }) };

        const bars = readBars(fields.raw('bars'), fields.at('bars'));
        assertCompanionSpacing(bars, seconds, fields.at('bars'));
        const times = bars.map((bar) => bar[0]);
        const closes = barCloses(times, seconds, true);
        if (!(times[0]! <= storyStart && storyStart < times.at(-1)! + seconds)) {
            throw new TradeStoryError(
                fields.at('bars'),
                `run from ${times[0]} to ${times.at(-1)! + seconds}, which does not hold the story's first bar's open at ${storyStart}`
            );
        }

        const finerBars = fields.optional('finerBars', (key): StoryFinerBars | 'story' => {
            const raw = fields.raw(key);
            if (raw === 'story') {
                if (relation !== 'own') {
                    throw new TradeStoryError(
                        fields.at(key),
                        'is "story", but this companion is another instrument; the story\'s bars cannot form its bars, so give its own finer bars'
                    );
                }
                const outside = firstOutside(storyTimes, storySeconds, times, closes);
                if (outside >= 0) {
                    throw new TradeStoryError(
                        fields.at(key),
                        `is "story", but story bar ${outside} at ${storyTimes[outside]} lies in none of this companion's bars`
                    );
                }
                return 'story';
            }
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
                throw new TradeStoryError(fields.at(key), `must be "story" or { intervalSeconds, bars }, got ${describe(raw)}`);
            const finer = readFinerBars(raw, fields.at(key), seconds);
            assertApart(finer.bars, finer.intervalSeconds, `${fields.at(key)}.bars`);
            const outside = firstOutside(
                finer.bars.map((bar) => bar[0]),
                finer.intervalSeconds,
                times,
                closes
            );
            if (outside >= 0) {
                throw new TradeStoryError(
                    `${fields.at(key)}.bars[${outside}][0]`,
                    `is ${finer.bars[outside]![0]}, a finer bar that lies in none of this companion's bars`
                );
            }
            return finer;
        });
        fields.done();
        return { id, instrument, interval, relation, bars, ...(finerBars === undefined ? {} : { finerBars }) };
    });
}

/** The story's signal (see `StorySignal`), or null when the host records none. */
function readSignal(
    value: unknown,
    path: string,
    times: readonly number[],
    seconds: number,
    inBars: (time: number, path: string) => void,
    entryTime: number
): StorySignal | null {
    if (value === null) return null;
    const fields = new Fields(value, path);
    const time = fields.number('time', wholeSeconds);
    inBars(time, fields.at('time'));
    const bar = barHolding(times, seconds, time)!;
    const entryBar = executionBar(times, seconds, entryTime)!;
    if (bar > entryBar) {
        throw new TradeStoryError(
            fields.at('time'),
            `is ${time}, in bar ${bar}, after the entry's bar ${entryBar}; a trade is decided before it is entered`
        );
    }
    const decidedAt = fields.optional('decidedAt', (key) => fields.number(key, wholeSeconds));
    if (decidedAt !== undefined) {
        const open = times[bar]!;
        if (!(decidedAt > open && decidedAt < open + seconds)) {
            throw new TradeStoryError(
                fields.at('decidedAt'),
                `is ${decidedAt}, outside the signal's bar, which opens at ${open} and closes at ${open + seconds}; give it only for a decision made while that bar was forming`
            );
        }
        if (decidedAt > entryTime)
            throw new TradeStoryError(
                fields.at('decidedAt'),
                `is ${decidedAt}, after the entry at ${entryTime}; a trade is decided before it is entered`
            );
    }
    fields.done();
    return { time, ...(decidedAt === undefined ? {} : { decidedAt }) };
}

/**
 * Throws unless an indicator's mark can stand on its series: in the series' pane, on a bar where the series has a value,
 * and, when the reading is known before that bar closes, a forming value there too.
 */
function assertOnSeries(item: IndicatorEvidence, owner: StorySeries, path: string, times: readonly number[], seconds: number): void {
    if (item.pane !== undefined && item.pane !== owner.pane) {
        throw new TradeStoryError(
            `${path}.pane`,
            `is ${describe(item.pane)}, but its series ${describe(owner.id)} is drawn ${owner.pane === undefined ? 'on the price pane' : `in pane ${describe(owner.pane)}`}; the mark goes on the series`
        );
    }
    const bar = barHolding(times, seconds, item.time)!;
    if ((owner.values[bar] ?? null) === null) {
        throw new TradeStoryError(
            `${path}.seriesId`,
            `is ${describe(owner.id)}, which has no value on bar ${bar}, the bar holding the reading's time; the mark stands on the series' value there`
        );
    }
    const close = times[bar]! + seconds;
    if (item.knownFrom !== undefined && item.knownFrom < close && (owner.formingValues?.[bar] ?? null) === null) {
        throw new TradeStoryError(
            `${path}.knownFrom`,
            `is ${item.knownFrom}, while bar ${bar} still forms, but series ${describe(owner.id)} has no forming value there for the mark to stand on`
        );
    }
}

/** The story's lower panes: at most `STORY_PANES_MAX`, each with an id, a title and perhaps a fixed range. */
function readPanes(list: unknown[], path: string): StoryPane[] {
    if (list.length > STORY_PANES_MAX)
        throw new TradeStoryError(path, `holds ${list.length} panes; a story has at most ${STORY_PANES_MAX} below its price pane`);
    return list.map((value, i) => {
        const fields = new Fields(value, `${path}[${i}]`);
        const id = fields.string('id');
        const title = textField(fields, 'title');
        const unit = fields.optional('unit', (key) => fields.oneOf(key, STORY_UNITS));
        const range = fields.optional('range', (key) => {
            const bounds = new Fields(fields.raw(key), fields.at(key));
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

/** Reads a field naming one of the story's lower panes. */
function readPaneId(fields: Fields, key: string, paneIds: ReadonlySet<string>): string {
    const id = fields.string(key);
    if (!paneIds.has(id))
        throw new TradeStoryError(
            fields.at(key),
            `is ${describe(id)}, which no pane has${paneIds.size === 0 ? '; the story declares no panes' : ''}`
        );
    return id;
}

/** The evidence that can be drawn in a lower pane. */
const PANED_EVIDENCE: readonly EvidenceType[] = ['level', 'indicator'];

/** What the host says in the default storyboard's chapters, by kind; a card must name evidence. */
function readChapterTexts(
    value: unknown,
    path: string,
    evidenceIds: ReadonlySet<string>
): Partial<Record<StoryboardChapterKind, StoryChapterText>> {
    const fields = new Fields(value, path);
    const result: Partial<Record<StoryboardChapterKind, StoryChapterText>> = {};
    for (const kind of STORYBOARD_CHAPTER_KINDS) {
        const text = fields.optional(kind, (key) => {
            const entry = new Fields(fields.raw(key), fields.at(key));
            const caption = entry.optional('caption', (name) => textField(entry, name));
            const card = entry.optional('card', (name) => entry.string(name));
            if (card !== undefined && !evidenceIds.has(card))
                throw new TradeStoryError(entry.at('card'), `is ${describe(card)}, which no evidence has`);
            entry.done();
            return { ...(caption === undefined ? {} : { caption }), ...(card === undefined ? {} : { card }) };
        });
        if (text) result[kind] = text;
    }
    fields.done();
    return result;
}

/** An execution's id: its own, or `execution-` and its place in the story's list. */
export function executionId(execution: StoryExecution, index: number): string {
    return execution.id ?? `execution-${index}`;
}

const FILL_KINDS: readonly ExecutionKind[] = ['entry', 'scaleIn', 'partialExit', 'exit'];

function readExecutions(list: unknown[], privacy: StoryPrivacy, onBar: (time: number, path: string) => void): StoryExecution[] {
    const executions: StoryExecution[] = [];
    let entered = false;
    let exited = false;
    let withQuantity: boolean | null = null;
    let open = 0;
    for (const [i, value] of list.entries()) {
        const fields = new Fields(value, `story.executions[${i}]`);
        const kind = fields.oneOf('kind', ['entry', 'scaleIn', 'partialExit', 'exit', 'stop'] as const);
        const time = fields.number('time', wholeSeconds);
        onBar(time, fields.at('time'));
        // Only an exit can be at 0: what was held expired worthless. The entry's price is the base of every percent.
        const price = fields.number('price', kind === 'exit' ? notNegative : positive);
        const quantity = fields.optional('quantity', (key) => fields.number(key, positive));
        const id = fields.optional('id', (key) => fields.string(key));
        fields.done();
        const previous = executions[i - 1];
        if (previous && time < previous.time)
            throw new TradeStoryError(
                fields.at('time'),
                `is ${time}, before the execution listed before it at ${previous.time}; list them in time order`
            );
        if (exited) throw new TradeStoryError(fields.path, `comes after the exit; nothing follows it`);
        const fill = FILL_KINDS.includes(kind);
        if (kind === 'stop') {
            if (quantity !== undefined)
                throw new TradeStoryError(fields.at('quantity'), 'must be left out: a stop moves a price and fills nothing');
        } else {
            if (!entered && kind !== 'entry')
                throw new TradeStoryError(fields.at('kind'), `is ${kind}, but the first fill must be the entry`);
            if (entered && kind === 'entry')
                throw new TradeStoryError(fields.at('kind'), 'is entry, but the story has an entry already; add to it with scaleIn');
            if (quantity !== undefined && privacy === 'shared' && kind === 'entry' && quantity !== 1)
                throw new TradeStoryError(
                    fields.at('quantity'),
                    `is ${quantity}, but a shared story, which hides position size, gives each fill as a share of the entry's, at 1`
                );
            if (withQuantity === null) withQuantity = quantity !== undefined;
            else if (withQuantity !== (quantity !== undefined))
                throw new TradeStoryError(fields.at('quantity'), 'must be given on every fill or on none');
        }
        if (fill && quantity !== undefined) {
            if (kind === 'entry' || kind === 'scaleIn') open += quantity;
            else if (kind === 'partialExit') {
                if (quantity >= open)
                    throw new TradeStoryError(
                        fields.at('quantity'),
                        `is ${quantity}, but only ${open} is open; a partial exit leaves some, an exit closes it all`
                    );
                open -= quantity;
            } else if (Math.abs(quantity - open) > 1e-9 * open) {
                throw new TradeStoryError(fields.at('quantity'), `is ${quantity}, but ${open} is open; the exit closes all of it`);
            }
        }
        if (kind === 'entry') entered = true;
        if (kind === 'exit') exited = true;
        executions.push({ kind, time, price, ...(quantity === undefined ? {} : { quantity }), ...(id === undefined ? {} : { id }) });
    }
    if (!entered) throw new TradeStoryError('story.executions', 'must hold the entry');
    return executions;
}

/** Reads a text field (see `readText`). */
const textField = (fields: Fields, key: string): StoryText => readText(fields.raw(key), fields.at(key));

function readCommon(
    fields: Fields,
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
    const meta = fields.optional('meta', (key) => {
        if (privacy === 'shared')
            throw new TradeStoryError(fields.at(key), 'must be left out of a shared story, which carries nothing it does not show');
        const value = fields.raw(key);
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            throw new TradeStoryError(fields.at(key), `must be an object, got ${describe(value)}`);
        const result: Record<string, EvidenceMetaValue> = {};
        for (const [name, entry] of Object.entries(value)) {
            if (
                entry !== null &&
                typeof entry !== 'string' &&
                typeof entry !== 'boolean' &&
                !(typeof entry === 'number' && Number.isFinite(entry))
            ) {
                throw new TradeStoryError(
                    `${fields.at(key)}.${name}`,
                    `must be a string, finite number, boolean or null, got ${describe(entry)}`
                );
            }
            result[name] = entry;
        }
        return result;
    });
    return { id, role, label, ...(detail === undefined ? {} : { detail }), ...(lines ? { lines } : {}), ...(meta ? { meta } : {}) };
}

function readEvidence(
    list: unknown[],
    origin: TradeStory['origin'],
    privacy: StoryPrivacy,
    inBars: (time: number, path: string) => void,
    closeOf: (time: number) => number,
    paneIds: ReadonlySet<string>
): StoryEvidence[] {
    return list.map((value, i) => {
        const fields = new Fields(value, `story.evidence[${i}]`);
        const type = fields.raw('type');
        if (!EVIDENCE_TYPES.includes(type as EvidenceType)) {
            throw new TradeStoryError(
                fields.at('type'),
                `must be one of ${EVIDENCE_TYPES.join(', ')}, got ${describe(type)}; for another kind use custom with a name`
            );
        }
        const common = readCommon(fields, origin, privacy);
        if (fields.has('pane') && !PANED_EVIDENCE.includes(type as EvidenceType)) {
            throw new TradeStoryError(
                fields.at('pane'),
                `is given, but ${String(type)} evidence is drawn on the price pane; only ${PANED_EVIDENCE.join(' and ')} evidence can be in a lower pane`
            );
        }
        const pane = fields.optional('pane', (key) => readPaneId(fields, key, paneIds));
        const time = (key: string): number => {
            const at = fields.number(key, wholeSeconds);
            inBars(at, fields.at(key));
            return at;
        };
        const price = (key: string): number => fields.number(key, positive);
        let item: StoryEvidence;
        let anchors: number[];
        switch (type as EvidenceType) {
            case 'level': {
                const until = fields.optional('until', time);
                item = {
                    type: 'level',
                    ...common,
                    time: time('time'),
                    // A value in a lower pane may be any number, as an oscillator's zero line is.
                    price: pane === undefined ? price('price') : fields.number('price'),
                    ...(until === undefined ? {} : { until }),
                    ...(pane === undefined ? {} : { pane })
                };
                anchors = [item.time];
                if (until !== undefined && until < item.time)
                    throw new TradeStoryError(fields.at('until'), `is ${until}, before the level's time ${item.time}`);
                break;
            }
            case 'range': {
                item = { type: 'range', ...common, from: time('from'), to: time('to'), high: price('high'), low: price('low') };
                if (item.to < item.from) throw new TradeStoryError(fields.at('to'), `is ${item.to}, before the range's start ${item.from}`);
                if (item.high < item.low)
                    throw new TradeStoryError(fields.at('high'), `is ${item.high}, below the range's low ${item.low}`);
                anchors = [item.to];
                break;
            }
            case 'pattern': {
                const points = fields.array('points').map((point, k) => {
                    const pointFields = new Fields(point, `${fields.at('points')}[${k}]`);
                    const at = pointFields.number('time', wholeSeconds);
                    inBars(at, pointFields.at('time'));
                    const result = { time: at, price: pointFields.number('price', positive) };
                    pointFields.done();
                    return result;
                });
                if (points.length < 2)
                    throw new TradeStoryError(fields.at('points'), `must hold at least two points, got ${points.length}`);
                item = { type: 'pattern', ...common, points };
                anchors = points.map((point) => point.time);
                break;
            }
            case 'indicator': {
                const at = fields.optional('price', price);
                const seriesId = fields.optional('seriesId', (key) => fields.string(key));
                if (at !== undefined && (seriesId !== undefined || pane !== undefined)) {
                    throw new TradeStoryError(
                        fields.at('price'),
                        `must be left out with ${seriesId !== undefined ? 'seriesId: the mark stands on the series' : 'pane: the mark stands at the value in the pane'}`
                    );
                }
                const unit = fields.optional('unit', (key) => {
                    if (seriesId !== undefined || pane !== undefined)
                        throw new TradeStoryError(
                            fields.at(key),
                            `must be left out with ${seriesId !== undefined ? 'seriesId' : 'pane'}, whose pane gives the value's unit`
                        );
                    return fields.oneOf(key, STORY_UNITS);
                });
                item = {
                    type: 'indicator',
                    ...common,
                    time: time('time'),
                    value: fields.number('value'),
                    ...(at === undefined ? {} : { price: at }),
                    ...(seriesId === undefined ? {} : { seriesId }),
                    ...(pane === undefined ? {} : { pane }),
                    ...(unit === undefined ? {} : { unit })
                };
                anchors = [item.time];
                break;
            }
            case 'regime': {
                const to = fields.optional('to', time);
                item = {
                    type: 'regime',
                    ...common,
                    from: time('from'),
                    state: textField(fields, 'state'),
                    ...(to === undefined ? {} : { to })
                };
                if (to !== undefined && to < item.from)
                    throw new TradeStoryError(fields.at('to'), `is ${to}, before the regime's start ${item.from}`);
                anchors = [item.from];
                break;
            }
            case 'confluence': {
                const at = fields.optional('price', price);
                const items = readStrings(fields.raw('items'), fields.at('items'));
                if (items.length < 2)
                    throw new TradeStoryError(fields.at('items'), `must name at least two items of evidence, got ${items.length}`);
                item = { type: 'confluence', ...common, time: time('time'), items, ...(at === undefined ? {} : { price: at }) };
                anchors = [item.time];
                break;
            }
            case 'score': {
                const max = fields.optional('max', (key) => fields.number(key, positive));
                item = {
                    type: 'score',
                    ...common,
                    time: time('time'),
                    value: fields.number('value'),
                    ...(max === undefined ? {} : { max })
                };
                if (max !== undefined && item.value > max)
                    throw new TradeStoryError(fields.at('value'), `is ${item.value}, above its max ${max}`);
                anchors = [item.time];
                break;
            }
            case 'custom': {
                const at = fields.optional('price', price);
                item = {
                    type: 'custom',
                    ...common,
                    name: fields.string('name'),
                    time: time('time'),
                    ...(at === undefined ? {} : { price: at })
                };
                anchors = [item.time];
                break;
            }
        }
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
    });
}

function readSeries(list: unknown[], origin: TradeStory['origin'], count: number, paneIds: ReadonlySet<string>): StorySeries[] {
    return list.map((value, i) => {
        const fields = new Fields(value, `story.series[${i}]`);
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

function readChapters(
    list: unknown[],
    start: number,
    end: number,
    firstClose: number,
    ids: ReadonlySet<string>,
    evidenceIds: ReadonlySet<string>
): StoryChapter[] {
    if (list.length === 0) throw new TradeStoryError('story.storyboard.chapters', 'must hold at least one chapter');
    const chapters: StoryChapter[] = [];
    for (const [i, value] of list.entries()) {
        const fields = new Fields(value, `story.storyboard.chapters[${i}]`);
        const within = (key: string): number =>
            fields.number(
                key,
                (time) =>
                    wholeSeconds(time) ??
                    (time >= start && time <= end ? null : `must be from ${start} to ${end}, the bars' span, got ${time}`)
            );
        const from = within('from');
        const to = within('to');
        if (to < from) throw new TradeStoryError(fields.at('to'), `is ${to}, before the chapter's start ${from}`);
        const previous = chapters[i - 1];
        if (previous && from !== previous.to)
            throw new TradeStoryError(
                fields.at('from'),
                `is ${from}, but the chapter before ends at ${previous.to}; chapters follow on without gaps`
            );
        const durationMs = fields.optional('durationMs', (key) => fields.number(key, notNegative));
        const barsPerSecond = fields.optional('barsPerSecond', (key) => fields.number(key, positive));
        if ((durationMs === undefined) === (barsPerSecond === undefined))
            throw new TradeStoryError(fields.path, 'must give one of durationMs and barsPerSecond');
        const pauseMs = fields.optional('pauseMs', (key) => fields.number(key, notNegative));
        const spotlight = fields.optional('spotlight', (key) => readStrings(fields.raw(key), fields.at(key)));
        for (const [k, id] of (spotlight ?? []).entries()) {
            if (!ids.has(id))
                throw new TradeStoryError(
                    `${fields.at('spotlight')}[${k}]`,
                    `is ${describe(id)}, which no execution, evidence or series has`
                );
        }
        const card = fields.optional('card', (key) => fields.string(key));
        const lead = fields.optional('lead', (key) => textField(fields, key));
        if (card !== undefined && !evidenceIds.has(card))
            throw new TradeStoryError(fields.at('card'), `is ${describe(card)}, which no evidence has`);
        chapters.push({
            title: textField(fields, 'title'),
            caption: textField(fields, 'caption'),
            ...(lead === undefined ? {} : { lead }),
            from,
            to,
            ...(durationMs === undefined ? {} : { durationMs }),
            ...(barsPerSecond === undefined ? {} : { barsPerSecond }),
            ...(pauseMs === undefined ? {} : { pauseMs }),
            ...(spotlight ? { spotlight } : {}),
            ...(card === undefined ? {} : { card })
        });
        fields.done();
    }
    // A replay opens on the bars closed at the first chapter's start, so it must not open on an empty pane while
    // there are bars to show before its first chapter's end.
    const first = chapters[0]!;
    if (first.from < firstClose && first.to > firstClose) {
        throw new TradeStoryError(
            'story.storyboard.chapters[0].from',
            `is ${first.from}, before the first bar closes at ${firstClose}; the replay would open on an empty chart, so start the first chapter once a bar has closed`
        );
    }
    return chapters;
}

function readOutcome(value: unknown, privacy: StoryPrivacy): StoryOutcome {
    const fields = new Fields(value, 'story.outcome');
    const outcome: StoryOutcome = {};
    const resultPercent = fields.optional('resultPercent', (key) => fields.number(key));
    if (resultPercent !== undefined) outcome.resultPercent = resultPercent;
    const resultMoney = fields.optional('resultMoney', (key) => fields.number(key));
    if (resultMoney !== undefined) {
        if (privacy === 'shared')
            throw new TradeStoryError(fields.at('resultMoney'), 'must be left out of a shared story, which hides money');
        outcome.resultMoney = resultMoney;
    }
    const rMultiple = fields.optional('rMultiple', (key) => fields.number(key));
    if (rMultiple !== undefined) outcome.rMultiple = rMultiple;
    const mae = fields.optional('maePercent', (key) =>
        fields.number(key, (v) => (v <= 0 ? null : `must be 0 or below, the worst move against the trade, got ${v}`))
    );
    if (mae !== undefined) outcome.maePercent = mae;
    const mfe = fields.optional('mfePercent', (key) => fields.number(key, notNegative));
    if (mfe !== undefined) outcome.mfePercent = mfe;
    const holding = fields.optional('holdingSeconds', (key) => fields.number(key, notNegative));
    if (holding !== undefined) outcome.holdingSeconds = holding;
    fields.done();
    return outcome;
}
