import type { StoryboardChapterKind } from './storyboard';
import type { StoryText } from './storyText';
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

export type EvidenceType = StoryEvidence['type'];

export const EVIDENCE_TYPES: readonly EvidenceType[] = [
    'level',
    'range',
    'pattern',
    'indicator',
    'regime',
    'confluence',
    'score',
    'custom'
];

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

export const STORY_UNITS: readonly StoryUnit[] = ['price', 'unitless', 'volume'];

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
 * The least a companion bar may open after the one before, as a share of its interval. A bar ends where the next opens
 * when that comes before its open plus the interval, so a calendar bar shorter than the interval is accepted: a week of
 * 167 hours under a 168-hour interval, a month of 28 days under a 31-day one (0.90). Half refuses what is not a shorter
 * bar but a mistake (rows given twice a period apart, or an interval naming a longer period than the bars have), and
 * leaves a bar at least half its interval long, so its finer bars and its slot keep their meaning.
 */
export const COMPANION_MIN_SPACING = 0.5;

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
