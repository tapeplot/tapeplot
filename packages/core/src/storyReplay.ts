import { SECONDS_PER_DAY, ZoneClock } from './calendar';
import { formatPrice, type PriceFormat } from './priceFormat';
import {
    FINER_BAR_TOLERANCE,
    fitFinerBars,
    ReplaySource,
    type FinerBars,
    type FinerBarSummary,
    type ReplayItem,
    type ReplaySeriesInput,
    type ReplayView
} from './replay';
import { ReplayTimeline, type ReplayCamera, type ReplayChapter } from './replayTimeline';
import { upperBound } from './search';
import {
    defaultStoryboard,
    readingPauseMs,
    STORYBOARD,
    STORYBOARD_CHAPTER_KINDS,
    type StoryboardChapterKind,
    type StoryboardSignal
} from './storyboard';
import {
    executionBar,
    executionId,
    TradeStoryError,
    type ExecutionKind,
    type StoryCompanion,
    type StoryEvidence,
    type IndicatorEvidence,
    type StoryExecution,
    type StoryOutcome,
    type StoryUnit,
    type TradeStory
} from './storyDocument';
import { INDEX_BASE, storyBarOf } from './storyShareRules';
import {
    mapStoryTexts,
    signedPercent,
    storyPaneValueText,
    storyReadingText,
    storyTimeText,
    storyValueText,
    decimalsText,
    writeStoryText,
    type StoryNumberStyle,
    type StoryTextWriter
} from './storyText';
import type { Bar, UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * A trade story made ready to play: its bars and finer bars as `Bar`s, a `ReplaySource` holding its executions and
 * evidence as items known from their times, its chapters on a timeline, and the outcome worked out where the document
 * left it out.
 */

/** An item of a story as a replay shows it: an execution once filled, or evidence once known. */
export type StoryItem =
    | { readonly kind: 'execution'; readonly id: string; readonly execution: StoryExecution; readonly index: number; readonly bar: number }
    | { readonly kind: 'evidence'; readonly id: string; readonly evidence: StoryEvidence<string> };

/** How a story's prices are written: in the instrument's prices, or as percents from the entry (see `StoryShare`). */
export type StoryPrices = 'real' | 'indexed';

/** An outcome with everything worked out that can be. */
export interface ResolvedOutcome {
    /** Null only for an open trade whose document gives none. */
    resultPercent: number | null;
    resultMoney: number | null;
    /** Null without an initial stop. */
    rMultiple: number | null;
    maePercent: number;
    mfePercent: number;
    holdingSeconds: number;
    /** Whether the trade is still open, so the figures run to the last bar's close rather than an exit. */
    open: boolean;
}

/** The result while a story plays: flat before the entry, open while held, closed (and locked) from the exit. */
export type LiveResult =
    | { readonly state: 'flat' }
    | { readonly state: 'open'; readonly percent: number; readonly basis: number; readonly price: number }
    | { readonly state: 'closed'; readonly percent: number; readonly money: number | null; readonly basis: number; readonly price: number };

/**
 * Something of the trade a companion shows once the story's cursor reaches its time: each fill on a companion of the
 * story's own instrument, at its price; the entry and the exit on another instrument, at their times alone.
 */
export interface CompanionMark {
    /** The execution's id. */
    readonly id: string;
    readonly kind: Exclude<ExecutionKind, 'stop'>;
    readonly time: UnixSeconds;
    /** The fill's price on a companion of the story's own instrument; null on another instrument, which the trade has no price in. */
    readonly price: number | null;
    /** The exit's: whether the trade made money (a result of 0 or more) or lost it, as its locked result says; null for the rest. */
    readonly outcome: 'profit' | 'loss' | null;
}

/** A companion made ready to play: its bars, and a source revealing them and the trade's marks by market time. */
export interface PreparedCompanion {
    readonly companion: StoryCompanion;
    readonly bars: readonly Bar[];
    /** The bars its forming bar is built from: its own finer bars, the story's bars (`finerBars: "story"`), or null. */
    readonly finerBars: readonly Bar[] | null;
    /**
     * Its bars, finer bars and marks. Move a cursor on it with `seekTime` to the story's cursor time; its bars never form
     * along a path (`formsAlongPath` is false). A bar forms from its finer bars when its first one opens within the
     * tolerance of its own open (`agreement: "open"`), decided at its open, so whether it is drawn, and how, at a time
     * reads nothing after that time.
     */
    readonly source: ReplaySource<CompanionMark>;
    /** Writes a price: with the companion instrument's decimals, or as a percent from its price at the entry when indexed. */
    readonly price: (value: number) => string;
    /** How its prices are written: as its story's are. */
    readonly prices: StoryPrices;
    /** The format its chart's price axis takes for indexed prices (see `PreparedStory.priceFormat`); null for real ones. */
    readonly priceFormat: PriceFormat | null;
}

/**
 * A trade story ready to replay, as `prepareStory` returns it: its bars, replay source, timeline, outcome and how its
 * prices and values are written.
 */
export interface PreparedStory {
    /** The story, with every text written out (see `StoryText`). */
    readonly story: TradeStory<string>;
    /** How its prices are written: `indexed` for a story shared with indexed prices, whose prices are 100 at the entry. */
    readonly prices: StoryPrices;
    readonly bars: readonly Bar[];
    readonly finerBars: readonly Bar[] | null;
    readonly source: ReplaySource<StoryItem>;
    readonly chapters: readonly ReplayChapter[];
    readonly timeline: ReplayTimeline;
    /** The bar the entry is on, and the exit's (null while open). */
    readonly entryBar: number;
    readonly exitBar: number | null;
    /** The time of the entry and of the exit (null while open). */
    readonly entryTime: UnixSeconds;
    readonly exitTime: UnixSeconds | null;
    readonly outcome: ResolvedOutcome;
    /**
     * How many of the bars the replay plays (those forming between the timeline's start and end) form from finer bars,
     * and the largest difference between those finer bars and the chart bars they form, as a fraction of the price;
     * null for a story without finer bars.
     */
    readonly finer: FinerBarSummary | null;
    /** The story's companions, in its order; empty when it has none. */
    readonly companions: readonly PreparedCompanion[];
    /** Writes a price: with the instrument's decimals, or, indexed, as a signed percent from the entry (`+1.27%`). */
    readonly price: (value: number) => string;
    /**
     * The format the price axis, its tags and the crosshair take for indexed prices: each a percent from the entry, as
     * `price` writes it, and a change between two prices in percentage points of the entry; null for real prices,
     * which the chart writes with the instrument's decimals. The same object for the story's life, so a chart given it
     * keeps it.
     */
    readonly priceFormat: PriceFormat | null;
    /**
     * What an indexed story's prices are measured from, for the player to say once in its own chrome (`STORY_PRICE_BASIS`
     * `.entry`), since a bare "+0.62%" on the axis or a flag reads as a result; null for real prices.
     */
    readonly priceBasis: string | null;
    /**
     * How values of a unit are written: as a reading on a label or a pane's title chip (`storyReadingText`), or on a
     * pane's axis (`storyPaneValueText`). Indexed, an amount in price is a percent of the entry's price and a volume a
     * percent of the story's largest bar's, so either is written with a percent sign; a value of no unit (or of none
     * given) as it is. The same function for the same unit and style, so an axis given it keeps its format.
     */
    valueText(unit: StoryUnit | undefined, style: 'reading' | 'axis'): (value: number) => string;
    /**
     * Writes an indicator's reading, as its label shows it: on the price pane to at most two decimals, in a lower pane as
     * `storyReadingText` writes it; indexed, a reading of a line on the price pane is a price, and any other is written
     * by its unit (`value`).
     */
    reading(evidence: IndicatorEvidence<string>): string;
    /** The unit of a lower pane's values; undefined for a pane that gives none. */
    paneUnit(paneId: string): StoryUnit | undefined;
}

const toBar = storyBarOf;

/** The bar holding `time`, by the bars' open times; throws when it falls in no bar. */
function barOf(times: ArrayLike<number>, interval: number, time: number): number {
    const index = upperBound(times, time) - 1;
    if (index < 0 || time >= times[index]! + interval) throw new Error(`Time ${time} is inside none of the story's bars`);
    return index;
}

/** The bar an execution is on (`executionBar`); throws when it is on none, which the parser refuses. */
function barOfExecution(times: ArrayLike<number>, interval: number, execution: StoryExecution): number {
    const index = executionBar(times, interval, execution.time);
    if (index === null) throw new Error(`The ${execution.kind} at ${execution.time} is on none of the story's bars`);
    return index;
}

/** The place in `executions` of the initial stop: the first at or before the entry bar's close; -1 for none. */
function initialStopIndex(story: TradeStory, times: ArrayLike<number>, entryBar: number): number {
    const interval = story.interval.seconds;
    const close = times[entryBar]! + interval;
    return story.executions.findIndex(
        (execution) => execution.kind === 'stop' && (execution.time < close || barOfExecution(times, interval, execution) === entryBar)
    );
}

const openTimes = (bars: readonly Bar[]): Float64Array => Float64Array.from(bars, (bar) => bar.time);

/**
 * The replay position at which `time` has been reached: the bars closed by then, and the part of the bar holding it
 * that has passed. A time in a gap between bars is the start of the next bar.
 */
export function storyPosition(times: ArrayLike<number>, interval: number, time: number): number {
    const index = upperBound(times, time) - 1;
    if (index < 0) return 0;
    const into = (time - times[index]!) / interval;
    return into >= 1 ? index + 1 : index + into;
}

const sideSign = (story: TradeStory): number => (story.side === 'long' ? 1 : -1);

const fills = (story: TradeStory): StoryExecution[] => story.executions.filter((execution) => execution.kind !== 'stop');

/** The time and price of the entry, and of the exit if there is one. */
function entryAndExit(story: TradeStory): { entry: StoryExecution; exit: StoryExecution | null } {
    const entry = story.executions.find((execution) => execution.kind === 'entry');
    if (!entry) throw new Error('A trade story needs an entry');
    return { entry, exit: story.executions.find((execution) => execution.kind === 'exit') ?? null };
}

/**
 * The result of the fills known at `time` with the market at `price`, as a percentage of the money put in.
 *
 * With quantities: realized profit plus the open quantity's profit at `price`, over the cost of everything bought (for a
 * long; sold, for a short), the same whether the quantities are real or, as in a shared story, shares of the entry's.
 * Without quantities: the move from the entry price to `price`, so scale-ins and partial exits are marked on the chart
 * but change nothing here. Once the exit is known the result is locked: the
 * document's `resultPercent` when it gives one, else the same rule at the exit price. `basis` is the average entry price
 * the result is measured from, so a host can shade from it to the price. The money of a closed trade, in a private
 * story only, is the document's `resultMoney`, else the profit worked out from the quantities when the document gives no
 * result of its own; null otherwise.
 */
export function storyResultAt(story: TradeStory, time: UnixSeconds, price: number): LiveResult {
    const sign = sideSign(story);
    const known = fills(story).filter((execution) => execution.time <= time);
    if (known.length === 0) return { state: 'flat' };
    const exit = known.find((execution) => execution.kind === 'exit');
    const at = exit ? exit.price : price;
    const { percent, basis, money } = resultOf(known, sign, at);
    if (!exit) return { state: 'open', percent, basis, price };
    return {
        state: 'closed',
        percent: story.outcome?.resultPercent ?? percent,
        money: story.privacy === 'private' ? closedMoney(story.outcome, money) : null,
        basis,
        price: exit.price
    };
}

/**
 * The money a closed trade made: the document's own, else the profit worked out from the quantities, unless the document
 * gives its own percent without money, which the fills alone might not agree with (fees, for one).
 */
function closedMoney(given: StoryOutcome | undefined, worked: number | null): number | null {
    if (given?.resultMoney !== undefined) return given.resultMoney;
    return given?.resultPercent === undefined ? worked : null;
}

/** The result of `known` fills at `price`: percent, the average entry price, and the profit when there are quantities. */
function resultOf(known: readonly StoryExecution[], sign: number, price: number): { percent: number; basis: number; money: number | null } {
    const entry = known[0]!;
    if (entry.quantity === undefined)
        return { percent: ((sign * (price - entry.price)) / entry.price) * 100, basis: entry.price, money: null };
    let open = 0;
    let cost = 0;
    let invested = 0;
    let realized = 0;
    // The average price of what is open; once the exit closes it all, what it was just before.
    let average = entry.price;
    for (const fill of known) {
        const quantity = fill.quantity!;
        if (fill.kind === 'entry' || fill.kind === 'scaleIn') {
            open += quantity;
            cost += quantity * fill.price;
            invested += quantity * fill.price;
            average = cost / open;
        } else {
            realized += sign * (fill.price - average) * quantity;
            cost -= average * quantity;
            open -= quantity;
        }
    }
    const money = realized + sign * (price - average) * open;
    return { percent: (money / invested) * 100, basis: average, money };
}

function outcomePriceExtrema(
    story: TradeStory,
    bars: readonly Bar[],
    times: Float64Array,
    entry: StoryExecution,
    exit: StoryExecution | null,
    finerTolerance: number
): { high: number; low: number; entryBar: number } {
    const interval = story.interval.seconds;
    const finer = finerOf(story, finerTolerance);
    const fit = finer ? fitFinerBars(bars, interval, finer) : null;
    let high = Math.max(entry.price, exit?.price ?? -Infinity);
    let low = Math.min(entry.price, exit?.price ?? Infinity);
    const take = (bar: Bar): void => {
        high = Math.max(high, bar.high);
        low = Math.min(low, bar.low);
    };
    const entryBar = barOfExecution(times, interval, entry);
    const lastBar = exit ? barOfExecution(times, interval, exit) : bars.length - 1;
    const firstBar = entry.time < times[entryBar]! + interval ? entryBar : entryBar + 1;
    for (let i = firstBar; i <= lastBar; i++) {
        const count = fit?.counts[i] ?? 0;
        if (count === 0) {
            take(bars[i]!);
            continue;
        }
        const start = fit!.starts[i]!;
        for (let k = start; k < start + count; k++) {
            const fine = finer!.bars[k]!;
            if (fine.time + finer!.intervalSeconds <= entry.time || (exit !== null && fine.time > exit.time)) continue;
            take(fine);
        }
    }
    return { high, low, entryBar };
}

/**
 * The outcome with what the document leaves out worked out from its bars and fills:
 *
 * - `resultPercent`: by `storyResultAt` at the exit; null for an open trade (whose result moves with the market).
 * - `maePercent` and `mfePercent`: the lowest low and highest high (for a long; the other way for a short) while the
 *   trade was open, as a percentage of the entry price, the adverse move 0 or below and the favorable 0 or above. In a
 *   chart bar whose finer bars agree with it (`fitFinerBars`, within `finerTolerance`) only the finer bars from the one
 *   holding the entry fill to the one holding the exit fill count, so the part of the entry and exit bars outside the
 *   trade is left out (but for the finer bars holding the fills, which count whole); a chart bar without such finer
 *   bars counts whole, which can overstate both. The entry and exit prices count too.
 * - `rMultiple`: the result over the initial risk, the distance from the entry price to the initial stop (the first stop
 *   at or before the entry bar's close) as a percentage of the entry price; null without such a stop.
 * - `holdingSeconds`: the exit's time less the entry's; for an open trade, to the last bar's close.
 */
export function storyOutcome(story: TradeStory, finerTolerance = FINER_BAR_TOLERANCE): ResolvedOutcome {
    const { entry, exit } = entryAndExit(story);
    const interval = story.interval.seconds;
    const bars = story.bars.map(toBar);
    const times = openTimes(bars);
    const end = exit ? exit.time : bars[bars.length - 1]!.time + interval;
    const sign = sideSign(story);
    const given: StoryOutcome = story.outcome ?? {};
    const atExit = exit ? resultOf(fills(story), sign, exit.price) : null;
    const resultPercent = given.resultPercent ?? atExit?.percent ?? null;
    const { high, low, entryBar } = outcomePriceExtrema(story, bars, times, entry, exit, finerTolerance);
    const favorable = sign > 0 ? high : low;
    const adverse = sign > 0 ? low : high;
    const mfe = Math.max(0, ((sign * (favorable - entry.price)) / entry.price) * 100) + 0;
    const mae = Math.min(0, ((sign * (adverse - entry.price)) / entry.price) * 100) + 0;
    const stop = story.executions[initialStopIndex(story, times, entryBar)];
    const risk = stop ? (Math.abs(entry.price - stop.price) / entry.price) * 100 : 0;
    return {
        resultPercent,
        resultMoney: story.privacy === 'private' ? closedMoney(given, atExit?.money ?? null) : null,
        rMultiple: given.rMultiple ?? (resultPercent !== null && risk > 0 ? resultPercent / risk : null),
        maePercent: given.maePercent ?? mae,
        mfePercent: given.mfePercent ?? mfe,
        holdingSeconds: given.holdingSeconds ?? end - entry.time,
        open: exit === null
    };
}

/** A story's finer bars as a replay takes them, with the tolerance they must agree with their chart bars within. */
function finerOf(story: TradeStory, tolerance: number): FinerBars | null {
    if (!story.finerBars) return null;
    return { bars: story.finerBars.bars.map(toBar), intervalSeconds: story.finerBars.intervalSeconds, tolerance };
}

/** When an item of evidence becomes known: its own `knownFrom`, else the close of the bar holding its latest time. */
export function evidenceKnownFrom(evidence: StoryEvidence, times: ArrayLike<number>, interval: number): UnixSeconds {
    if (evidence.knownFrom !== undefined) return evidence.knownFrom;
    const latest = Math.max(...evidenceTimes(evidence));
    return times[barOf(times, interval, latest)]! + interval;
}

/** The times an item of evidence is anchored at. */
export function evidenceTimes(evidence: StoryEvidence): number[] {
    switch (evidence.type) {
        case 'range':
            return [evidence.from, evidence.to];
        case 'pattern':
            return evidence.points.map((point) => point.time);
        case 'regime':
            return [evidence.from];
        default:
            return [evidence.time];
    }
}

/** Changes `prepareStory` may make to a story's replay: the camera of its chapters and the finer bars' tolerance. */
export interface PrepareStoryOptions {
    /**
     * The camera every chapter uses (see `ReplayCamera`): its fewest and most bars in view and its empty slots after
     * the cursor, by default `STORYBOARD`'s `span`, `maxSpan` and `room`. Its anchor is always `STORYBOARD.contextBars`
     * before the first chapter's start.
     */
    camera?: { span?: number; maxSpan?: number; room?: number };
    /**
     * How far a chart bar's finer bars may be from it, as a fraction of its price, and still form it while it forms
     * (open, high, low and close; volume is not compared). `FINER_BAR_TOLERANCE` by default. A closed bar is always the
     * chart's own; a bar whose finer bars are further off forms along its illustrative path.
     */
    finerTolerance?: number;
}

/** What an indexed replay's prices are measured from, as the player says it: the entry's fill, or a blind replay's decision. */
export const STORY_PRICE_BASIS = /* @__PURE__ */ deepFreeze({
    entry: 'Prices: % from entry',
    decision: 'Prices: % from decision'
} as const);

function createStoryTextFormatters(document: TradeStory, prices: StoryPrices, decimals: number) {
    const price = storyPriceText(prices, decimals);
    const percentOf = {
        reading: (number: number): string => `${storyReadingText(number)}%`,
        axis: (number: number): string => `${storyPaneValueText(number)}%`
    };
    const valueText = (unit: StoryUnit | undefined, style: 'reading' | 'axis'): ((value: number) => string) => {
        if (prices === 'indexed' && (unit === 'price' || unit === 'volume')) return percentOf[style];
        return style === 'reading' ? storyReadingText : storyPaneValueText;
    };
    const clock = new ZoneClock(document.timeZone);
    const styled =
        (plain: (value: number) => string, usual: NonNullable<StoryNumberStyle['decimals']>) =>
        (value: number, style: StoryNumberStyle): string =>
            style.decimals === undefined && !style.grouping
                ? plain(value)
                : decimalsText(value, style.decimals ?? usual, style.grouping ?? false);
    const priceInText = prices === 'indexed' ? (value: number): string => `${price(value)} from entry` : price;
    const writer: StoryTextWriter = {
        price: prices === 'indexed' ? priceInText : styled(price, decimals),
        amount: prices === 'indexed' ? percentOf.reading : styled((number) => formatPrice({ decimals }, number), decimals),
        volume:
            prices === 'indexed'
                ? percentOf.reading
                : styled((number) => formatPrice({ decimals: 0, format: { kind: 'compact' } }, number), 0),
        number: styled(storyReadingText, [0, 2]),
        percent: (number, style) => `${styled(storyReadingText, [0, 2])(number, style)}%`,
        time: (time, style) => storyTimeText(clock, time, document.interval.seconds < SECONDS_PER_DAY, style)
    };
    return { price, valueText, writer };
}

function buildStoryReplaySource(
    story: TradeStory<string>,
    bars: readonly Bar[],
    times: Float64Array,
    finer: FinerBars | null
): ReplaySource<StoryItem> {
    const interval = story.interval.seconds;
    const items: ReplayItem<StoryItem>[] = [];
    for (const [index, execution] of story.executions.entries()) {
        const id = executionId(execution, index);
        items.push({
            item: { kind: 'execution', id, execution, index, bar: barOfExecution(times, interval, execution) },
            knownFrom: execution.time
        });
    }
    for (const evidence of story.evidence ?? []) {
        items.push({
            item: { kind: 'evidence', id: evidence.id, evidence },
            knownFrom: evidenceKnownFrom(evidence, times, interval),
            ...(evidence.supersededAt === undefined ? {} : { supersededAt: evidence.supersededAt })
        });
    }
    const series: ReplaySeriesInput[] = (story.series ?? []).map((entry) => ({
        id: entry.id,
        values: Float64Array.from(entry.values, (value) => value ?? Number.NaN),
        ...(entry.formingValues ? { formingValues: Float64Array.from(entry.formingValues, (value) => value ?? Number.NaN) } : {}),
        ...(entry.knownFrom === undefined ? {} : { knownFrom: entry.knownFrom }),
        ...(entry.supersededAt === undefined ? {} : { supersededAt: entry.supersededAt })
    }));
    return new ReplaySource<StoryItem>({
        bars,
        barIntervalSeconds: interval,
        ...(story.signal?.decidedAt === undefined
            ? {}
            : { decisionBar: barOf(times, interval, story.signal.decidedAt), closesAtNextOpen: true }),
        ...(finer ? { finer } : {}),
        series,
        items
    });
}

/** Makes a parsed story ready to play. Throws when its storyboard cannot be laid out (see `ReplayTimeline`). */
export function prepareStory(document: TradeStory, options: PrepareStoryOptions = {}): PreparedStory {
    const prices: StoryPrices = document.share?.prices ?? 'real';
    const decimals = document.instrument.decimals ?? 2;
    const { price, valueText, writer } = createStoryTextFormatters(document, prices, decimals);
    const story = mapStoryTexts(document, (text) => writeStoryText(text, writer));
    const paneUnit = (paneId: string): StoryUnit | undefined => story.panes?.find((pane) => pane.id === paneId)?.unit;
    const interval = story.interval.seconds;
    const bars = story.bars.map(toBar);
    const finerTolerance = options.finerTolerance ?? FINER_BAR_TOLERANCE;
    const finer = finerOf(story, finerTolerance);
    const times = openTimes(bars);
    const { entry, exit } = entryAndExit(story);
    const entryBar = barOfExecution(times, interval, entry);
    const exitBar = exit ? barOfExecution(times, interval, exit) : null;
    const source = buildStoryReplaySource(story, bars, times, finer);

    const chapters = story.storyboard
        ? ownChapters(story, bars, times, options)
        : defaultChapters(story, bars, times, entryBar, exitBar, price, prices).map((chapter, _, all) => ({
              ...chapter,
              camera: storyCamera(all[0]!.from, options)
          }));
    const outcome = storyOutcome(story, finerTolerance);
    const timeline = new ReplayTimeline(chapters);
    return {
        story,
        prices,
        bars,
        finerBars: finer ? finer.bars : null,
        source,
        chapters,
        timeline,
        entryBar,
        exitBar,
        entryTime: entry.time,
        exitTime: exit ? exit.time : null,
        outcome,
        finer: finer ? source.finerSummary(Math.floor(timeline.start), Math.min(bars.length, Math.ceil(timeline.end)) - 1) : null,
        companions: (story.companions ?? []).map((companion) => prepareCompanion(story, bars, companion, finerTolerance, prices)),
        price,
        priceFormat: indexedFormat(prices, price),
        priceBasis: prices === 'indexed' ? STORY_PRICE_BASIS.entry : null,
        valueText,
        reading: (evidence) => {
            const series = evidence.seriesId === undefined ? undefined : story.series?.find((entry) => entry.id === evidence.seriesId);
            const pane = series ? series.pane : evidence.pane;
            if (prices === 'real') return (pane === undefined ? storyValueText : storyReadingText)(evidence.value);
            if (pane === undefined && series) return price(evidence.value);
            return valueText(pane === undefined ? evidence.unit : paneUnit(pane), 'reading')(evidence.value);
        },
        paneUnit
    };
}

/** The price format of a chart of indexed prices written by `price`; null for real prices. */
function indexedFormat(prices: StoryPrices, price: (value: number) => string): PriceFormat | null {
    return prices === 'indexed' ? { kind: 'custom', format: price, amount: (change) => `${change.toFixed(2)}%` } : null;
}

/** Writes a price: with `decimals`, or, indexed, as a signed percent from the entry at `INDEX_BASE`. */
function storyPriceText(prices: StoryPrices, decimals: number): (value: number) => string {
    return prices === 'indexed' ? (value) => signedPercent(value - INDEX_BASE) : (value) => formatPrice({ decimals }, value);
}

/** A companion made ready: its source, built from its finer bars or the story's bars, with the trade's marks on it. */
function prepareCompanion(
    story: TradeStory<string>,
    storyBars: readonly Bar[],
    companion: StoryCompanion,
    tolerance: number,
    prices: StoryPrices
): PreparedCompanion {
    const bars = companion.bars.map(toBar);
    const finer: FinerBars | null =
        companion.finerBars === undefined
            ? null
            : companion.finerBars === 'story'
              ? { bars: storyBars, intervalSeconds: story.interval.seconds, tolerance, agreement: 'open' }
              : {
                    bars: companion.finerBars.bars.map(toBar),
                    intervalSeconds: companion.finerBars.intervalSeconds,
                    tolerance,
                    agreement: 'open'
                };
    const own = companion.relation === 'own';
    const items: ReplayItem<CompanionMark>[] = [];
    for (const [index, execution] of story.executions.entries()) {
        const { kind } = execution;
        if (kind === 'stop') continue;
        // Another instrument shows when the trade was entered and left, not its adds and trims.
        if (!own && kind !== 'entry' && kind !== 'exit') continue;
        const result = kind === 'exit' ? storyResultAt(story, execution.time, execution.price) : null;
        const outcome = result && result.state === 'closed' ? (result.percent >= 0 ? 'profit' : 'loss') : null;
        items.push({
            item: { id: executionId(execution, index), kind, time: execution.time, price: own ? execution.price : null, outcome },
            knownFrom: execution.time
        });
    }
    const price = storyPriceText(prices, companion.instrument.decimals ?? 2);
    return {
        companion,
        bars,
        finerBars: finer ? finer.bars : null,
        source: new ReplaySource<CompanionMark>({
            bars,
            barIntervalSeconds: companion.interval.seconds,
            ...(finer ? { finer } : {}),
            items,
            formsAlongPath: false,
            closesAtNextOpen: true
        }),
        price,
        prices,
        priceFormat: indexedFormat(prices, price)
    };
}

/** The camera every chapter of a story uses: `STORYBOARD`'s, with what the host changed. */
function storyCamera(start: number, options: PrepareStoryOptions): ReplayCamera {
    const span = options.camera?.span ?? STORYBOARD.span;
    return {
        span,
        room: options.camera?.room ?? STORYBOARD.room,
        anchor: Math.max(0, Math.floor(start) - STORYBOARD.contextBars),
        maxSpan: options.camera?.maxSpan ?? Math.max(span, STORYBOARD.maxSpan)
    };
}

/** A badge on the last bar closed at `position`, above its high; none before the first bar has closed. */
function badgeAt(bars: readonly Bar[], position: number): ReplayChapter['badge'] {
    const index = Math.floor(position) - 1;
    return index >= 0 ? { index, price: bars[index]!.high } : undefined;
}

function ownChapters(story: TradeStory<string>, bars: readonly Bar[], times: Float64Array, options: PrepareStoryOptions): ReplayChapter[] {
    const interval = story.interval.seconds;
    const chapters = story.storyboard!.chapters;
    const camera = storyCamera(storyPosition(times, interval, chapters[0]!.from), options);
    return chapters.map((chapter) => {
        const from = storyPosition(times, interval, chapter.from);
        const badge = badgeAt(bars, from);
        return {
            title: chapter.title,
            caption: chapter.caption,
            ...(chapter.lead === undefined ? {} : { lead: chapter.lead }),
            from,
            to: storyPosition(times, interval, chapter.to),
            pace: chapter.durationMs !== undefined ? { durationMs: chapter.durationMs } : { barsPerSecond: chapter.barsPerSecond! },
            ...(chapter.pauseMs === undefined ? {} : { pauseMs: chapter.pauseMs }),
            camera,
            ...carded(chapter.spotlight, chapter.card),
            ...(badge ? { badge } : {})
        };
    });
}

/**
 * The default storyboard (`defaultStoryboard`) with captions, spotlights and a decision card from what the story holds:
 * the setup chapter spotlights the first range of evidence ending before the entry bar; the signal chapter, the
 * evidence and rule series known by the entry bar's start, with the first rule evidence on its card; the entry and exit
 * chapters name their prices and the strategy's exit rule. The story's `defaultChapters` replace captions and cards by
 * kind, and a kind the storyboard does not play is refused. A chapter's card is always in its spotlight (`carded`).
 * A caption made from the story shows once its chapter's bars have closed; until then the chapter's lead shows. Each
 * chapter after the setup then holds long enough to read what it ends on (`withReadingPause`).
 */
interface DefaultChapterContext {
    story: TradeStory<string>;
    texts: Partial<Record<StoryboardChapterKind, { caption?: string; card?: string }>>;
    setupRange: StoryEvidence<string> | undefined;
    signalCaption: string | null;
    signalCard: string | undefined;
    signalLit: string[];
    signalWithEntry: boolean;
    exitWithEntry: boolean;
    entryIndex: number;
    stopIndex: number;
    exitIndex: number;
    indexed: boolean;
    price: (value: number) => string;
    at: (value: number) => string;
    range: (low: number, high: number) => string;
}

function withChapterCard(chapter: ReplayChapter, card: string | undefined, spotlight: readonly string[] | undefined): ReplayChapter {
    const { spotlight: _spotlight, ...rest } = chapter;
    return { ...rest, ...carded(spotlight, card) };
}

function tellEntryChapter(chapter: ReplayChapter, ctx: DefaultChapterContext): ReplayChapter {
    const {
        story,
        texts,
        signalWithEntry,
        signalCaption,
        signalCard,
        exitWithEntry,
        entryIndex,
        stopIndex,
        exitIndex,
        indexed,
        price,
        at
    } = ctx;
    const entry = story.executions[entryIndex]!;
    const stop = stopIndex >= 0 ? story.executions[stopIndex]! : null;
    const exit = exitIndex >= 0 && exitWithEntry ? story.executions[exitIndex]! : null;
    const side = story.side === 'long' ? 'Long' : 'Short';
    const said = [
        signalWithEntry ? signalCaption : null,
        texts.entry?.caption ?? `${side}${indexed ? '' : ` at ${price(entry.price)}`}${stop ? `, stop ${at(stop.price)}` : ''}.`,
        exit ? (texts.exit?.caption ?? `Out at ${at(exit.price)} on the same bar.`) : null
    ];
    const spotlight = [executionId(entry, entryIndex)];
    if (stop) spotlight.push(executionId(stop, stopIndex));
    if (exit) spotlight.push(executionId(exit, exitIndex));
    const card = texts.entry?.card ?? (signalWithEntry ? signalCard : undefined);
    return withChapterCard({ ...chapter, caption: said.filter((text) => text !== null).join(' ') }, card, spotlight);
}

function tellExitChapter(chapter: ReplayChapter, ctx: DefaultChapterContext): ReplayChapter {
    const exit = ctx.story.executions[ctx.exitIndex]!;
    const exitRule = ctx.story.strategy?.exitRule;
    const caption = ctx.texts.exit?.caption ?? `${exitRule ? `${exitRule.replace(/\.$/, '')}: out` : 'Out'} at ${ctx.at(exit.price)}.`;
    return withChapterCard({ ...chapter, caption }, ctx.texts.exit?.card, [executionId(exit, ctx.exitIndex)]);
}

function tellDefaultChapter(chapter: ReplayChapter, ctx: DefaultChapterContext): ReplayChapter {
    const { texts, setupRange, signalCaption, signalCard, signalLit, range } = ctx;
    if (chapter.kind === 'setup') {
        const fromRange = setupRange && setupRange.type === 'range';
        const caption =
            texts.setup?.caption ?? (fromRange ? `${setupRange.label}: ${range(setupRange.low, setupRange.high)}.` : chapter.caption);
        return withChapterCard({ ...chapter, caption }, texts.setup?.card, fromRange ? [setupRange.id] : undefined);
    }
    if (chapter.kind === 'signal') {
        return withChapterCard(
            { ...chapter, caption: signalCaption ?? chapter.caption },
            signalCard,
            signalLit.length > 0 ? signalLit : undefined
        );
    }
    if (chapter.kind === 'entry') return tellEntryChapter(chapter, ctx);
    if (chapter.kind === 'exit') return tellExitChapter(chapter, ctx);
    const kind = chapter.kind as StoryboardChapterKind;
    return withChapterCard({ ...chapter, caption: texts[kind]?.caption ?? chapter.caption }, texts[kind]?.card, chapter.spotlight);
}

function assertPlayedChapterTexts(
    chapters: readonly ReplayChapter[],
    texts: Partial<Record<StoryboardChapterKind, { caption?: string; card?: string }>>,
    signalWithEntry: boolean,
    exitWithEntry: boolean
): void {
    const played = new Set(chapters.map((chapter) => chapter.kind));
    if (signalWithEntry) played.add('signal');
    if (exitWithEntry) played.add('exit');
    for (const kind of STORYBOARD_CHAPTER_KINDS) {
        if (texts[kind] !== undefined && !played.has(kind)) {
            throw new TradeStoryError(
                `story.defaultChapters.${kind}`,
                `is given, but this trade's default storyboard tells no ${kind} chapter; it tells ${[...played].join(', ')}`
            );
        }
    }
}

function defaultChapters(
    story: TradeStory<string>,
    bars: readonly Bar[],
    times: Float64Array,
    entryBar: number,
    exitBar: number | null,
    price: (value: number) => string,
    prices: StoryPrices
): ReplayChapter[] {
    const interval = story.interval.seconds;
    const evidence = story.evidence ?? [];
    const texts = story.defaultChapters ?? {};
    const entryStart = bars[entryBar]!.time;
    const setupRange = evidence.find((item) => item.type === 'range' && barOf(times, interval, item.to) < entryBar);
    const setup =
        setupRange && setupRange.type === 'range'
            ? { from: barOf(times, interval, setupRange.from), to: barOf(times, interval, setupRange.to) }
            : undefined;
    const signal = storyboardSignal(story, times, interval);
    const chapters = defaultStoryboard({
        barCount: bars.length,
        highs: bars.map((bar) => bar.high),
        entry: entryBar,
        exit: exitBar,
        ...(setup ? { setup } : {}),
        ...(signal === undefined ? {} : { signal })
    });
    const signalWithEntry = signal !== undefined && signal !== null && signal.bar === entryBar && signal.until === undefined;
    const exitWithEntry = exitBar === entryBar;
    assertPlayedChapterTexts(chapters, texts, signalWithEntry, exitWithEntry);

    const hostCards = new Set(STORYBOARD_CHAPTER_KINDS.map((kind) => texts[kind]?.card));
    const signalEvidence = evidence.filter(
        (item) => evidenceKnownFrom(item, times, interval) <= entryStart && (item.supersededAt ?? Infinity) > entryStart
    );
    const rules = signalEvidence.filter((item) => item.role === 'rule');
    const ruleSeries = (story.series ?? []).filter(
        (entry) => entry.role === 'rule' && (entry.knownFrom ?? -Infinity) <= entryStart && (entry.supersededAt ?? Infinity) > entryStart
    );
    const signalLit = [...rules, ...ruleSeries].map((item) => item.id);
    const signalCard = texts.signal?.card ?? [...rules, ...signalEvidence].find((item) => !hostCards.has(item.id))?.id;
    const indexed = prices === 'indexed';
    const at = (value: number): string => (indexed ? `${price(value)} from entry` : price(value));
    const range = (low: number, high: number): string => `${price(low)} to ${at(high)}`;
    const named = rules.length > 0 ? rules.map((item) => item.label).join(', ') : null;
    const strategy = story.strategy;
    const signalCaption =
        texts.signal?.caption ??
        (strategy ? `${strategy.name}${named ? `: ${named}` : ' signals on this bar'}.` : named ? `${named}.` : null);

    const ctx: DefaultChapterContext = {
        story,
        texts,
        setupRange,
        signalCaption,
        signalCard,
        signalLit,
        signalWithEntry,
        exitWithEntry,
        entryIndex: story.executions.findIndex((execution) => execution.kind === 'entry'),
        stopIndex: initialStopIndex(story, times, entryBar),
        exitIndex: story.executions.findIndex((execution) => execution.kind === 'exit'),
        indexed,
        price,
        at,
        range
    };
    return chapters
        .map((chapter) => tellDefaultChapter(chapter, ctx))
        .map((chapter) => (chapter.kind === 'setup' ? chapter : withReadingPause(chapter, evidence, times, interval)));
}

/**
 * A default chapter holding long enough to read what it ends on (`readingPauseMs`): a caption its lead did not already
 * show, and its card, which is up from when its evidence is known. A card whose evidence is not in the story or not known
 * by the chapter's end never shows in it, and one superseded by then is gone before the hold, so none of them counts.
 */
function withReadingPause(
    chapter: ReplayChapter,
    evidence: readonly StoryEvidence<string>[],
    times: Float64Array,
    interval: number
): ReplayChapter {
    const item = chapter.card === undefined ? undefined : evidence.find((entry) => entry.id === chapter.card);
    const known = item ? storyPosition(times, interval, evidenceKnownFrom(item, times, interval)) : Infinity;
    const superseded = item?.supersededAt === undefined ? Infinity : storyPosition(times, interval, item.supersededAt);
    const { from, to, pace } = chapter;
    const playMs = 'durationMs' in pace ? pace.durationMs : ((to - from) / pace.barsPerSecond) * 1000;
    const card =
        item && known <= to && superseded > to
            ? {
                  characters: [item.label, item.detail ?? '', ...(item.lines ?? [])].join('').length,
                  shownMs: (playMs * (to - Math.max(from, known))) / (to - from)
              }
            : null;
    const caption = chapter.caption === chapter.lead ? 0 : chapter.caption.length;
    return { ...chapter, pauseMs: readingPauseMs(chapter.pauseMs ?? 0, { caption, card }) };
}

/**
 * A chapter's spotlight and card under the one rule for both: the card is always in the spotlight, and makes one of its
 * own when the chapter has none, so the evidence a card explains is never left under the veil.
 */
function carded(spotlight: readonly string[] | undefined, card: string | undefined): Pick<ReplayChapter, 'spotlight' | 'card'> {
    const lit =
        card === undefined ? spotlight : spotlight === undefined ? [card] : spotlight.includes(card) ? spotlight : [...spotlight, card];
    return { ...(lit ? { spotlight: lit } : {}), ...(card === undefined ? {} : { card }) };
}

/**
 * The series a spotlight lights: those it names, and those named by the `seriesId` of `indicator` evidence it names, so
 * lighting a reading lights the line it was read from. Empty for no spotlight, where every series is drawn as it is.
 */
export function spotlitSeries(story: TradeStory, spotlight: readonly string[] | undefined): Set<string> {
    const lit = new Set<string>();
    if (!spotlight) return lit;
    const named = new Set(spotlight);
    for (const entry of story.series ?? []) if (named.has(entry.id)) lit.add(entry.id);
    for (const item of story.evidence ?? []) {
        if (item.type === 'indicator' && item.seriesId !== undefined && named.has(item.id)) lit.add(item.seriesId);
    }
    return lit;
}

/** The story's signal as the default storyboard takes it: left out, none (null), or its bar and where it stops. */
function storyboardSignal(story: TradeStory, times: Float64Array, interval: number): StoryboardSignal | null | undefined {
    const { signal } = story;
    if (signal === undefined || signal === null) return signal;
    const bar = barOf(times, interval, signal.time);
    return { bar, ...(signal.decidedAt === undefined ? {} : { until: storyPosition(times, interval, signal.decidedAt) }) };
}

/**
 * The live result at a replay view's cursor, the forming bar's close (or the last closed bar's) as the price. Before any
 * bar is shown there is no price yet, and an entry filled at that very moment stands at its own price.
 */
export function storyResultInView(prepared: PreparedStory, view: ReplayView<StoryItem>): LiveResult {
    const entry = prepared.story.executions.find((execution) => execution.kind === 'entry')!;
    return storyResultAt(prepared.story, view.cursorTime, view.lastClose() ?? entry.price);
}
