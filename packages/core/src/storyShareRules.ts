import { barCloses, fitFinerBars, type FinerBarFit } from './replay';
import { upperBound } from './search';
import type { StoryBar, StoryCompanion, StoryEvidence, StoryFinerBars, StoryShare, StoryUnit, TradeStory } from './storyDocument';
import { holdsNumeral, mapStoryTexts, textHoldsNumeral } from './storyText';
import type { Bar, UnixSeconds } from './types';

/**
 * What a shared story's settings (`StoryShare`) demand of it, apart from what every shared story must leave out (money,
 * position size, `meta`), which the parser checks field by field. `shareStory` makes stories that meet it, and the
 * parser refuses any that does not.
 */

/** The price every price of a story shared with indexed prices is measured against: the entry's, at 100. */
export const INDEX_BASE = 100;

/** A field of a story and what is wrong with it. */
interface ShareProblem {
    readonly path: string;
    readonly problem: string;
}

/**
 * A companion's price at the story's entry, the base its prices are indexed to when it shows another instrument: the
 * open of its bar holding the entry's time; when the entry falls after that bar has closed (in a gap before the next,
 * or past its last), that bar's close. A companion holds the story's first bar's open, at or before the entry, so it
 * always has a bar opening by then.
 */
export function companionEntryPrice(companion: StoryCompanion, entryTime: UnixSeconds): { bar: number; price: number; field: 1 | 4 } {
    const times = companion.bars.map((bar) => bar[0]);
    const closes = barCloses(times, companion.interval.seconds, true);
    let bar = -1;
    for (let i = 0; i < times.length && times[i]! <= entryTime; i++) bar = i;
    if (bar < 0) throw new Error(`Companion ${companion.id} has no bar opening by the entry at ${entryTime}`);
    const field = closes[bar]! <= entryTime ? 4 : 1;
    return { bar, price: companion.bars[bar]![field], field };
}

/** A story's bar as the replay takes it. */
export const storyBarOf = (bar: StoryBar): Bar => ({
    time: bar[0],
    open: bar[1],
    high: bar[2],
    low: bar[3],
    close: bar[4],
    volume: bar[5]
});

/** A volume a story holds, and where. */
interface StoryVolume {
    readonly path: string;
    readonly value: number;
}

/** The largest size of `volumes`; 0 for none. */
export const largestVolume = (volumes: readonly StoryVolume[]): number =>
    volumes.reduce((most, volume) => Math.max(most, Math.abs(volume.value)), 0);

/** The volumes of bars at `path`. */
const barVolumes = (bars: readonly StoryBar[], path: string): StoryVolume[] =>
    bars.map((bar, i) => ({ path: `${path}[${i}][5]`, value: bar[5] }));

/**
 * Every volume of the story's own instrument, which indexing scales together: its bars' and finer bars', those of its
 * companions of the same instrument, and every value in volume: a volume pane's series and range, a level in such a
 * pane and a reading whose unit is volume. Every unit must be known.
 */
function paneAndSeriesVolumes(story: TradeStory): StoryVolume[] {
    const out: StoryVolume[] = [];
    const panes = new Set((story.panes ?? []).filter((pane) => pane.unit === 'volume').map((pane) => pane.id));
    for (const [i, pane] of (story.panes ?? []).entries()) {
        if (pane.range && pane.unit === 'volume') {
            out.push(
                { path: `story.panes[${i}].range.min`, value: pane.range.min },
                { path: `story.panes[${i}].range.max`, value: pane.range.max }
            );
        }
    }
    for (const [i, entry] of (story.series ?? []).entries()) {
        if (entry.pane === undefined || !panes.has(entry.pane)) continue;
        for (const [key, values] of [
            ['values', entry.values],
            ['formingValues', entry.formingValues ?? []]
        ] as const) {
            for (const [k, value] of values.entries()) if (value !== null) out.push({ path: `story.series[${i}].${key}[${k}]`, value });
        }
    }
    return out;
}

export function storyVolumes(story: TradeStory): StoryVolume[] {
    const volumes = barVolumes(story.bars, 'story.bars');
    if (story.finerBars) volumes.push(...barVolumes(story.finerBars.bars, 'story.finerBars.bars'));
    for (const [i, companion] of (story.companions ?? []).entries())
        if (companion.relation === 'own') volumes.push(...companionVolumes(companion, i));
    volumes.push(...paneAndSeriesVolumes(story));
    for (const [i, item] of (story.evidence ?? []).entries()) {
        if (evidenceValueUnit(story, item) !== 'volume') continue;
        if (item.type === 'level') volumes.push({ path: `story.evidence[${i}].price`, value: item.price });
        if (item.type === 'indicator') volumes.push({ path: `story.evidence[${i}].value`, value: item.value });
    }
    return volumes;
}

/** The volumes of companion `index`'s bars and finer bars. */
export function companionVolumes(companion: StoryCompanion, index: number): StoryVolume[] {
    const path = `story.companions[${index}]`;
    const volumes = barVolumes(companion.bars, `${path}.bars`);
    if (typeof companion.finerBars === 'object') volumes.push(...barVolumes(companion.finerBars.bars, `${path}.finerBars.bars`));
    return volumes;
}

/**
 * The fit of finer bars to the bars they form, as the replay takes them by default: the story's whole, a companion's by
 * their opening, each companion bar closing at the next one's open when that comes first.
 */
export function finerFit(bars: readonly StoryBar[], seconds: number, finer: StoryFinerBars, companion: boolean): FinerBarFit {
    const times = bars.map((bar) => bar[0]);
    return fitFinerBars(
        bars.map(storyBarOf),
        seconds,
        { bars: finer.bars.map(storyBarOf), intervalSeconds: finer.intervalSeconds, ...(companion ? { agreement: 'open' as const } : {}) },
        companion ? barCloses(times, seconds, true) : undefined
    );
}

/** The bars `fit` leaves aside: those holding finer bars that do not agree with them. */
const finerLeftAside = (fit: FinerBarFit): number[] =>
    [...fit.differences.keys()].filter((i) => !Number.isNaN(fit.differences[i]!) && fit.counts[i] === 0);

/** The finer bars `fit` forms bars from, in order: those of the bars it does not leave aside. */
export function finerKept(finer: readonly StoryBar[], fit: FinerBarFit): StoryBar[] {
    const kept: StoryBar[] = [];
    for (let i = 0; i < fit.counts.length; i++) kept.push(...finer.slice(fit.starts[i]!, fit.starts[i]! + fit.counts[i]!));
    return kept;
}

/**
 * The unit of an item's value where the item's place says it: a lower pane's declared unit; on the price pane, price
 * for a series' reading and for a level; an indicator's own `unit` otherwise. Undefined where nothing says it.
 */
export function evidenceValueUnit(story: TradeStory, item: StoryEvidence): StoryUnit | undefined {
    const paneUnit = (pane: string | undefined): StoryUnit | undefined =>
        pane === undefined ? 'price' : story.panes?.find((entry) => entry.id === pane)?.unit;
    if (item.type === 'indicator') {
        if (item.seriesId !== undefined) return paneUnit(story.series?.find((entry) => entry.id === item.seriesId)?.pane);
        if (item.pane !== undefined) return paneUnit(item.pane);
        return item.unit;
    }
    if (item.type === 'level') return paneUnit(item.pane);
    return item.type === 'score' ? 'unitless' : 'price';
}

/** Every id a story holds, with its path. */
function storyIds(story: TradeStory): { id: string; path: string }[] {
    return [
        ...story.executions.flatMap((execution, i) =>
            execution.id === undefined ? [] : [{ id: execution.id, path: `story.executions[${i}].id` }]
        ),
        ...(story.evidence ?? []).map((item, i) => ({ id: item.id, path: `story.evidence[${i}].id` })),
        ...(story.series ?? []).map((entry, i) => ({ id: entry.id, path: `story.series[${i}].id` })),
        ...(story.panes ?? []).map((pane, i) => ({ id: pane.id, path: `story.panes[${i}].id` })),
        ...(story.companions ?? []).map((companion, i) => ({ id: companion.id, path: `story.companions[${i}].id` }))
    ];
}

/**
 * The text fields a story shared with indexed prices may hold a numeral in: labels the owner chose to show, as the
 * instrument's, the interval's and the companions' are (which are not text fields). The strategy's name ("RSI14",
 * "EMA 21") is one; its exit rule, which states the rule and can state a price, is not.
 */
export const NUMERALS_SHOWN: ReadonlySet<string> = new Set(['story.strategy.name']);

/** The first text, id or name of a story that holds a numeral, which an indexed story may not have; null for none. */
function firstNumeral(story: TradeStory): ShareProblem | null {
    let found: ShareProblem | null = null;
    mapStoryTexts(story, (text, field) => {
        if (found === null && !NUMERALS_SHOWN.has(field.path) && textHoldsNumeral(text))
            found = {
                path: field.path,
                problem: `holds a numeral, which a story shared with indexed prices may not have in its words: it might be a price; write numbers as typed parts ({ price }, { number }, ...)`
            };
        return text;
    });
    if (found) return found;
    for (const { id, path } of storyIds(story)) {
        if (holdsNumeral(id))
            return {
                path,
                problem: `is ${JSON.stringify(id)}, which holds a numeral; ids in a story shared with indexed prices have none`
            };
    }
    // An execution with no id of its own is named by its place (`execution-2`) where a chapter refers to it.
    for (const [c, chapter] of (story.storyboard?.chapters ?? []).entries()) {
        for (const [k, id] of (chapter.spotlight ?? []).entries()) {
            if (holdsNumeral(id))
                return {
                    path: `story.storyboard.chapters[${c}].spotlight[${k}]`,
                    problem: `is ${JSON.stringify(id)}, which holds a numeral; give what it names an id of its own, which holds none`
                };
        }
    }
    for (const [i, item] of (story.evidence ?? []).entries()) {
        if (item.type === 'custom' && holdsNumeral(item.name))
            return {
                path: `story.evidence[${i}].name`,
                problem: `is ${JSON.stringify(item.name)}, which holds a numeral; a story shared with indexed prices may not`
            };
    }
    return null;
}

/** The first way a shared story contradicts its own settings, or null when it keeps to them. */
export function shareProblem(story: TradeStory, share: StoryShare): ShareProblem | null {
    if (share.strategy === 'hidden' && story.strategy)
        return { path: 'story.strategy', problem: 'must be left out of a story shared with its strategy hidden' };
    if (share.rules === 'hidden') {
        if (story.evidence)
            return {
                path: 'story.evidence',
                problem: 'must be left out of a story shared with its rules hidden: evidence tells why the trade was taken'
            };
        for (const [i, entry] of (story.series ?? []).entries()) {
            if (entry.role === 'rule')
                return {
                    path: `story.series[${i}].role`,
                    problem: "is rule, but the story is shared with its rules hidden; a rule's line tells the rule"
                };
        }
        for (const [i, pane] of (story.panes ?? []).entries()) {
            if (!(story.series ?? []).some((entry) => entry.pane === pane.id))
                return {
                    path: `story.panes[${i}]`,
                    problem: 'holds no series, which with the rules hidden leaves it there only for them; leave it out'
                };
        }
        for (const kind of ['setup', 'signal'] as const) {
            if (story.defaultChapters?.[kind]?.caption !== undefined)
                return {
                    path: `story.defaultChapters.${kind}.caption`,
                    problem: `must be left out of a story shared with its rules hidden: the ${kind} chapter's caption tells why the trade was taken`
                };
        }
    }
    if (share.prices === 'indexed') return indexedProblem(story);
    return null;
}

/** The first way a story shared with indexed prices is not indexed as far as the document can show, or null. */
function indexedProblem(story: TradeStory): ShareProblem | null {
    const entryIndex = story.executions.findIndex((execution) => execution.kind === 'entry');
    const entry = story.executions[entryIndex]!;
    if (entry.price !== INDEX_BASE)
        return {
            path: `story.executions[${entryIndex}].price`,
            problem: `is ${entry.price}, but the entry is the index's base, ${INDEX_BASE}, in a story shared with indexed prices`
        };
    for (const [i, pane] of (story.panes ?? []).entries()) {
        if (pane.unit === undefined)
            return { path: `story.panes[${i}].unit`, problem: 'must be given in a story shared with indexed prices, so its values can be' };
    }
    for (const [i, item] of (story.evidence ?? []).entries()) {
        if (item.type === 'indicator' && evidenceValueUnit(story, item) === undefined)
            return {
                path: `story.evidence[${i}].unit`,
                problem: 'must be given for a reading off a series and a pane, in a story shared with indexed prices'
            };
    }
    const volumes = [
        storyVolumes(story),
        ...(story.companions ?? []).flatMap((companion, i) => (companion.relation === 'other' ? [companionVolumes(companion, i)] : []))
    ];
    for (const instrument of volumes) {
        const problem = volumeProblem(instrument);
        if (problem) return problem;
    }
    for (const [i, companion] of (story.companions ?? []).entries()) {
        if (companion.relation !== 'other') continue;
        const base = companionEntryPrice(companion, entry.time);
        if (base.price !== INDEX_BASE)
            return {
                path: `story.companions[${i}].bars[${base.bar}][${base.field}]`,
                problem: `is ${base.price}, but another instrument's price at the entry is its index's base, ${INDEX_BASE}, in a story shared with indexed prices`
            };
    }
    return fillOutsideBar(story) ?? finerDisagreement(story) ?? ownCompanionApart(story) ?? firstNumeral(story);
}

/**
 * How far a price may lie outside the prices that should hold it, as a fraction of the price, before a story shared
 * with indexed prices is refused: 5%. These checks are there only to catch a price carelessly left in the instrument's
 * own (183.23 among prices near 100), never to judge real data, so the room is far wider than anything feeds that
 * disagree (a weekly bar's high a fraction of a percent under a daily bar's), odd-lot fills that move no bar, or a
 * backtest's slippage give. What it cannot catch: a price left real when the real price is itself within 5% of 100, as
 * an entry near 100 makes every nearby real price.
 */
export const INDEXED_PRICE_TOLERANCE = 0.05;

/**
 * The first of an instrument's volumes that does not keep to indexing: one larger than `INDEX_BASE`, or, when none is,
 * the largest when it is not exactly `INDEX_BASE` (nor 0, for an instrument with no volume).
 */
function volumeProblem(volumes: readonly StoryVolume[]): ShareProblem | null {
    let largest: StoryVolume | null = null;
    for (const volume of volumes) {
        if (Math.abs(volume.value) > INDEX_BASE)
            return {
                path: volume.path,
                problem: `is ${volume.value}, above ${INDEX_BASE}; in a story shared with indexed prices volume is a share of the largest its instrument has, at ${INDEX_BASE}`
            };
        if (largest === null || Math.abs(volume.value) > Math.abs(largest.value)) largest = volume;
    }
    if (largest === null || largest.value === 0 || Math.abs(largest.value) === INDEX_BASE) return null;
    return {
        path: largest.path,
        problem: `is ${largest.value}, the largest volume of its instrument; in a story shared with indexed prices that is ${INDEX_BASE}`
    };
}

const outside = (price: number, low: number, high: number): boolean =>
    price < low * (1 - INDEXED_PRICE_TOLERANCE) || price > high * (1 + INDEXED_PRICE_TOLERANCE);

/**
 * The first fill outside the prices around it, beyond `INDEXED_PRICE_TOLERANCE`; null for none. A fill's prices are
 * its bar's and the bar's before: a stop filled at its price across a gap lies between the two. An exit at exactly 0,
 * of an instrument that expired worthless, may be outside them: 0 indexed is 0, so it is never a price left unindexed.
 */
function fillOutsideBar(story: TradeStory): ShareProblem | null {
    const times = story.bars.map((bar) => bar[0]);
    for (const [i, execution] of story.executions.entries()) {
        if (execution.kind === 'stop' || (execution.kind === 'exit' && execution.price === 0)) continue;
        const index = upperBound(times, execution.time) - 1;
        const bar = story.bars[index]!;
        const before = story.bars[index - 1] ?? bar;
        const low = Math.min(bar[3], before[3]);
        const high = Math.max(bar[2], before[2]);
        if (outside(execution.price, low, high))
            return {
                path: `story.executions[${i}].price`,
                problem: `is ${execution.price}, more than ${INDEXED_PRICE_TOLERANCE * 100}% outside its bar and the one before (${low} to ${high}); in a story shared with indexed prices that is a price left unindexed`
            };
    }
    return null;
}

/** The first finer bars, the story's or a companion's, that do not agree with their bar (`finerFit`); null for none. */
function finerDisagreement(story: TradeStory): ShareProblem | null {
    const sets: [string, readonly StoryBar[], number, StoryFinerBars, boolean][] = [];
    if (story.finerBars) sets.push(['story', story.bars, story.interval.seconds, story.finerBars, false]);
    for (const [i, companion] of (story.companions ?? []).entries())
        if (typeof companion.finerBars === 'object')
            sets.push([`story.companions[${i}]`, companion.bars, companion.interval.seconds, companion.finerBars, true]);
    for (const [path, bars, seconds, finer, companion] of sets) {
        const bar = finerLeftAside(finerFit(bars, seconds, finer, companion))[0];
        if (bar === undefined) continue;
        const first = finer.bars.findIndex((entry) => entry[0] >= bars[bar]![0]);
        return {
            path: `${path}.finerBars.bars[${first}]`,
            problem: `begins the finer bars of bar ${bar}, which do not agree with it; in a story shared with indexed prices every finer bar does`
        };
    }
    return null;
}

/**
 * The first bar of a companion of the story's instrument whose low to high does not meet the story's bars inside it,
 * within `INDEXED_PRICE_TOLERANCE`; null for none. Only meeting: a weekly bar's high can be under a daily bar's in the
 * same week when the two come from different prints or adjustments.
 */
function ownCompanionApart(story: TradeStory): ShareProblem | null {
    for (const [i, companion] of (story.companions ?? []).entries()) {
        if (companion.relation !== 'own') continue;
        const times = companion.bars.map((bar) => bar[0]);
        const closes = barCloses(times, companion.interval.seconds, true);
        const lows = new Float64Array(times.length).fill(Infinity);
        const highs = new Float64Array(times.length).fill(-Infinity);
        for (const bar of story.bars) {
            const owner = upperBound(times, bar[0]) - 1;
            if (owner < 0 || bar[0] >= closes[owner]!) continue;
            lows[owner] = Math.min(lows[owner]!, bar[3]);
            highs[owner] = Math.max(highs[owner]!, bar[2]);
        }
        for (const [k, holder] of companion.bars.entries()) {
            if (lows[k] === Infinity) continue;
            if (holder[2] * (1 + INDEXED_PRICE_TOLERANCE) < lows[k]! || holder[3] * (1 - INDEXED_PRICE_TOLERANCE) > highs[k]!)
                return {
                    path: `story.companions[${i}].bars[${k}]`,
                    problem: `runs from ${holder[3]} to ${holder[2]}, more than ${INDEXED_PRICE_TOLERANCE * 100}% apart from the story's bars inside it (${lows[k]} to ${highs[k]}); in a story shared with indexed prices that is a companion left unindexed`
                };
        }
    }
    return null;
}
