import { barCloses } from './replay';
import {
    executionId,
    parseTradeStory,
    type StoryBar,
    type StoryChapter,
    type StoryChapterText,
    type StoryCompanion,
    type StoryEvidence,
    type StoryExecution,
    type StoryPane,
    type StoryShare,
    type StoryUnit,
    type TradeStory
} from './storyDocument';
import { storyOutcome } from './storyReplay';
import {
    companionEntryPrice,
    companionVolumes,
    evidenceValueUnit,
    INDEX_BASE,
    largestVolume,
    finerFit,
    finerKept,
    NUMERALS_SHOWN,
    storyVolumes
} from './storyShareRules';
import { holdsNumeral, mapStoryTexts, partKind, partValue, textHoldsNumeral, type StoryText, type StoryTextPart } from './storyText';
import type { UnixSeconds } from './types';

/** What a shared story shows when it states no settings: everything but money and position size, in real prices. */
const SHOWN: StoryShare = { strategy: 'shown', rules: 'shown', prices: 'real' };

/** The settings a story keeps to: a shared story's own, else `SHOWN`; null for a private one. */
function storyShareOf(story: TradeStory): StoryShare | null {
    return story.privacy === 'shared' ? (story.share ?? SHOWN) : null;
}

/** Whether `to` shows anything `from` hides: what re-sharing a shared story may not do. */
function widens(from: StoryShare, to: StoryShare): string | null {
    if (from.strategy === 'hidden' && to.strategy === 'shown') return 'show the strategy it hides';
    if (from.rules === 'hidden' && to.rules === 'shown') return 'show the rules it hides';
    if (from.prices === 'indexed' && to.prices === 'real') return 'show real prices in place of its indexed ones';
    return null;
}

/**
 * The story as it may be shared, showing what `options` say (`StoryShare`) and stating them, so the parser holds the
 * document to them. Money and evidence's `meta` are always left out, and each fill's size becomes a share of the entry
 * fill's (`relativeSizes`). The outcome is worked out first, from the real quantities and prices, and kept.
 *
 * - Strategy hidden: no strategy, and no text, id or name that names it (compared as `comparable` writes them).
 * - Rules hidden: no evidence, no series with the rule role, no pane left without series, no cards, and no host
 *   captions for the setup and signal chapters.
 * - Indexed prices: prices indexed to 100 at the entry's fill, amounts as percents of the entry's price, volume as a
 *   share of the largest bar's, and companions at 100 at the entry. Lower panes and readings with no unit are left
 *   out, as are strings holding a numeral (a plain word stands in where text is required, `mapStoryTexts`); typed text
 *   parts are converted, and ids and names holding a numeral renamed.
 *
 * A shared story may be shared again only as tightly or more tightly, else this throws; with its own settings it comes
 * back the same.
 */
export function shareStory(story: TradeStory, options: StoryShare): TradeStory {
    const current = storyShareOf(story);
    if (current) {
        const wider = widens(current, options);
        if (wider) throw new Error(`A shared story cannot be shared again to ${wider}`);
    }
    const outcome = storyOutcome(story);
    let shared: TradeStory = {
        ...story,
        privacy: 'shared',
        share: { ...options },
        executions: relativeSizes(story.executions),
        ...(story.evidence ? { evidence: story.evidence.map(({ meta: _meta, ...item }) => item) } : {}),
        outcome: {
            ...(outcome.resultPercent === null ? {} : { resultPercent: outcome.resultPercent }),
            ...(outcome.rMultiple === null ? {} : { rMultiple: outcome.rMultiple }),
            maePercent: outcome.maePercent,
            mfePercent: outcome.mfePercent,
            holdingSeconds: outcome.holdingSeconds
        }
    };
    const hiddenNames: string[] = [];
    if (options.strategy === 'hidden' && shared.strategy) {
        const { strategy, ...rest } = shared;
        for (const text of [strategy.name, strategy.exitRule]) {
            // A name of a letter or two would match too much prose to be told from it.
            const words = text === undefined ? '' : comparable(text);
            if (words.length >= 3) hiddenNames.push(words);
        }
        shared = rest;
    }
    if (options.rules === 'hidden') shared = withoutRules(shared);
    const indexed = options.prices === 'indexed' && current?.prices !== 'indexed';
    if (indexed) shared = withAgreeingFinerBars(indexPrices(withUnitsKnown(shared)));
    const numerals = options.prices === 'indexed';
    const names = (text: StoryText): boolean => {
        const words = comparable(text);
        return hiddenNames.some((name) => words.includes(name));
    };
    shared = mapStoryTexts(shared, (text, field) => {
        const kept = !(numerals && !NUMERALS_SHOWN.has(field.path) && textHoldsNumeral(text)) && !names(text);
        if (!kept) return field.fallback ?? undefined;
        return text;
    });
    if (numerals || hiddenNames.length > 0) shared = withIdsRenamed(shared, (id) => (numerals && holdsNumeral(id)) || names(id));
    return parseTradeStory(shared);
}

/**
 * The executions with each fill's size as a share of the entry fill's, which becomes exactly 1: the position's money
 * and size go, and how it was built up and taken down stays, so its result while it plays is the one it ends on.
 * Unrounded, so the fills still add up to what the exit closes.
 */
function relativeSizes(executions: readonly StoryExecution[]): StoryExecution[] {
    const entry = executions.find((execution) => execution.kind === 'entry')?.quantity;
    // What is open, added up as the parser adds it, so the exit closes exactly that, whatever rounding the shares take.
    let open = 0;
    return executions.map(({ quantity, ...execution }) => {
        if (quantity === undefined || entry === undefined) return execution;
        const share = execution.kind === 'exit' ? open : quantity / entry;
        open += execution.kind === 'partialExit' ? -share : share;
        return { ...execution, quantity: share };
    });
}

/**
 * A text as it is compared with a hidden name: typed parts written out, lower-cased, and every run of characters that
 * are neither letters nor digits (spaces of any kind, hyphens, punctuation) made one space, so "Zephyr-breakout" and
 * "ZEPHYR BREAKOUT" with a non-breaking space are the same words.
 */
function comparable(text: StoryText): string {
    const written =
        typeof text === 'string' ? text : text.map((part) => (typeof part === 'string' ? part : String(partValue(part)))).join('');
    return written
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** The story with nothing that tells why the trade was taken (see `shareStory`). */
function withoutRules(story: TradeStory): TradeStory {
    const { evidence: _evidence, ...rest } = story;
    const series = (story.series ?? []).filter((entry) => entry.role !== 'rule');
    const panes = (story.panes ?? []).filter((pane) => series.some((entry) => entry.pane === pane.id));
    const kept = { ...rest, series, panes };
    // The setup and signal chapters' host text tells why the trade was taken; the others' captions stay, their cards
    // going with the evidence.
    const { setup: _setup, signal: _signal, ...told } = story.defaultChapters ?? {};
    return pruned({ ...kept, ...(story.defaultChapters ? { defaultChapters: told } : {}) });
}

/** The story without its lower panes of no unit and readings of no unit, and what is drawn in them (see `shareStory`). */
function withUnitsKnown(story: TradeStory): TradeStory {
    const unknown = new Set((story.panes ?? []).filter((pane) => pane.unit === undefined).map((pane) => pane.id));
    if (
        unknown.size === 0 &&
        !(story.evidence ?? []).some((item) => item.type === 'indicator' && evidenceValueUnit(story, item) === undefined)
    )
        return story;
    const series = (story.series ?? []).filter((entry) => entry.pane === undefined || !unknown.has(entry.pane));
    const panes = (story.panes ?? []).filter((pane) => !unknown.has(pane.id));
    const kept: TradeStory = { ...story, series, panes };
    const evidence = (story.evidence ?? []).filter((item) => {
        if ((item.type === 'level' || item.type === 'indicator') && item.pane !== undefined && unknown.has(item.pane)) return false;
        if (item.type === 'indicator') {
            if (item.seriesId !== undefined && !series.some((entry) => entry.id === item.seriesId)) return false;
            return evidenceValueUnit(kept, item) !== undefined;
        }
        return true;
    });
    return pruned({ ...kept, evidence });
}

function pruneEvidence(initial: readonly StoryEvidence[]): StoryEvidence[] {
    let evidence = [...initial];
    for (;;) {
        const known = new Set(evidence.map((item) => item.id));
        const next = evidence.flatMap((item): StoryEvidence[] => {
            if (item.type !== 'confluence') return [item];
            const items = item.items.filter((id) => known.has(id));
            if (items.length === item.items.length) return [item];
            return items.length < 2 ? [] : [{ ...item, items }];
        });
        if (next.length === evidence.length && next.every((item, i) => item === evidence[i])) return evidence;
        evidence = next;
    }
}

function pruneDefaultChapters(chapters: TradeStory['defaultChapters'], evidenceIds: ReadonlySet<string>): TradeStory['defaultChapters'] {
    let result: TradeStory['defaultChapters'];
    for (const [kind, text] of Object.entries(chapters ?? {}) as [keyof NonNullable<TradeStory['defaultChapters']>, StoryChapterText][]) {
        const kept: StoryChapterText = {
            ...(text.caption === undefined ? {} : { caption: text.caption }),
            ...(text.card !== undefined && evidenceIds.has(text.card) ? { card: text.card } : {})
        };
        if (kept.caption !== undefined || kept.card !== undefined) result = { ...result, [kind]: kept };
    }
    return result;
}

/**
 * The story with every reference to what is no longer in it gone: confluences naming items left out (and a confluence
 * left with fewer than two), spotlights and cards naming them, and lists left empty.
 */
function pruned(story: TradeStory): TradeStory {
    const evidence = pruneEvidence(story.evidence ?? []);
    const ids = new Set([
        ...story.executions.map((execution, i) => executionId(execution, i)),
        ...evidence.map((item) => item.id),
        ...(story.series ?? []).map((entry) => entry.id)
    ]);
    const evidenceIds = new Set(evidence.map((item) => item.id));
    const { evidence: _evidence, series: _series, panes: _panes, storyboard: _storyboard, defaultChapters: _texts, ...rest } = story;
    const storyboard = story.storyboard && {
        chapters: story.storyboard.chapters.map((chapter): StoryChapter => {
            const { spotlight: _spotlight, card: _card, ...plain } = chapter;
            const spotlight = chapter.spotlight?.filter((id) => ids.has(id));
            const card = chapter.card !== undefined && evidenceIds.has(chapter.card) ? chapter.card : undefined;
            return {
                ...plain,
                ...(spotlight && spotlight.length > 0 ? { spotlight } : {}),
                ...(card === undefined ? {} : { card })
            };
        })
    };
    const defaultChapters = pruneDefaultChapters(story.defaultChapters, evidenceIds);
    return {
        ...rest,
        ...(evidence.length > 0 ? { evidence } : {}),
        ...(story.series && story.series.length > 0 ? { series: story.series } : {}),
        ...(story.panes && story.panes.length > 0 ? { panes: story.panes } : {}),
        ...(storyboard ? { storyboard } : {}),
        ...(defaultChapters ? { defaultChapters } : {})
    };
}

/** A value indexed: `value` over `base`, times `INDEX_BASE`, to nine significant digits (which keeps every order). */
const indexedBy = (base: number) => (value: number) => Number(((value * INDEX_BASE) / base).toPrecision(9));

/** Bars indexed: prices by `price`, volumes by `volume`. */
const barsBy = (bars: readonly StoryBar[], price: (value: number) => number, volume: (value: number) => number): StoryBar[] =>
    bars.map(([time, open, high, low, close, amount]) => [time, price(open), price(high), price(low), price(close), volume(amount)]);

/** A scale for an instrument's volumes: the largest to `INDEX_BASE`, or none when it has no volume. */
const volumeScale = (most: number): ((value: number) => number) => (most === 0 ? (value) => value : indexedBy(most));

/** The story with its prices indexed to 100 at the entry's fill (see `shareStory`). Every unit is known. */
function indexPrices(story: TradeStory): TradeStory {
    const entry = story.executions.find((execution) => execution.kind === 'entry')!;
    const price = indexedBy(entry.price);
    const volume = volumeScale(largestVolume(storyVolumes(story)));
    const byUnit = (unit: StoryUnit | undefined): ((value: number) => number) => {
        if (unit === 'price') return price;
        if (unit === 'volume') return volume;
        if (unit === 'unitless') return (value) => value;
        throw new Error('A unit must be known before prices are indexed');
    };
    const paneUnit = (pane: string | undefined): StoryUnit | undefined =>
        pane === undefined ? 'price' : story.panes?.find((entry) => entry.id === pane)?.unit;
    const orNull = (scale: (value: number) => number) => (value: number | null) => (value === null ? null : scale(value));
    const evidence = story.evidence?.map((item): StoryEvidence => {
        switch (item.type) {
            case 'level':
                return { ...item, price: byUnit(paneUnit(item.pane))(item.price) };
            case 'range':
                return { ...item, high: price(item.high), low: price(item.low) };
            case 'pattern':
                return { ...item, points: item.points.map((point) => ({ ...point, price: price(point.price) })) };
            case 'indicator':
                return {
                    ...item,
                    value: byUnit(evidenceValueUnit(story, item))(item.value),
                    ...(item.price === undefined ? {} : { price: price(item.price) })
                };
            case 'confluence':
            case 'custom':
                return item.price === undefined ? item : { ...item, price: price(item.price) };
            default:
                return item;
        }
    });
    const series = story.series?.map((entry) => {
        const scale = orNull(byUnit(paneUnit(entry.pane)));
        return {
            ...entry,
            values: entry.values.map(scale),
            ...(entry.formingValues ? { formingValues: entry.formingValues.map(scale) } : {})
        };
    });
    const panes = story.panes?.map((pane): StoryPane => {
        if (!pane.range) return pane;
        const scale = byUnit(pane.unit);
        return { ...pane, range: { min: scale(pane.range.min), max: scale(pane.range.max) } };
    });
    const companions = story.companions?.map((companion, i) => indexCompanion(companion, i, entry.time, price, volume));
    const indexed: TradeStory = {
        ...story,
        bars: barsBy(story.bars, price, volume),
        ...(story.finerBars ? { finerBars: { ...story.finerBars, bars: barsBy(story.finerBars.bars, price, volume) } } : {}),
        executions: story.executions.map((execution) => ({ ...execution, price: price(execution.price) })),
        ...(evidence ? { evidence } : {}),
        ...(series ? { series } : {}),
        ...(panes ? { panes } : {}),
        ...(companions ? { companions } : {})
    };
    return mapStoryTexts(indexed, (text) => (typeof text === 'string' ? text : text.map((part) => indexPart(part, price, volume))));
}

/**
 * The story without the finer bars its replay leaves aside, the story's and its companions', those of a bar they do not
 * agree with (`finerFit`): such a bar forms along its path, or not until it closes, either way, and an indexed story's
 * finer bars must agree, so finer bars left in real prices cannot pass for indexed ones.
 */
function withAgreeingFinerBars(story: TradeStory): TradeStory {
    const { finerBars, companions, ...rest } = story;
    const own = finerBars && finerKept(finerBars.bars, finerFit(story.bars, story.interval.seconds, finerBars, false));
    return {
        ...rest,
        ...(finerBars && own && own.length > 0 ? { finerBars: { ...finerBars, bars: own } } : {}),
        ...(companions
            ? {
                  companions: companions.map((companion) => {
                      const { finerBars: finer, ...plain } = companion;
                      if (typeof finer !== 'object') return companion;
                      const kept = finerKept(finer.bars, finerFit(companion.bars, companion.interval.seconds, finer, true));
                      return kept.length > 0 ? { ...plain, finerBars: { ...finer, bars: kept } } : plain;
                  })
              }
            : {})
    };
}

/** A typed text part with its price, amount or volume indexed; their decimals go, as an indexed one is a percent. */
function indexPart(part: StoryTextPart, price: (value: number) => number, volume: (value: number) => number): StoryTextPart {
    if (typeof part === 'string') return part;
    switch (partKind(part)) {
        case 'price':
            return { price: price(partValue(part)) };
        case 'amount':
            return { amount: price(partValue(part)) };
        case 'volume':
            return { volume: volume(partValue(part)) };
        default:
            return part;
    }
}

/**
 * A companion indexed: one of the story's instrument by the story's own scales, so its bars agree with the story's;
 * another instrument's to 100 at its price at the entry (`companionEntryPrice`), its volume to its own largest bar's.
 */
function indexCompanion(
    companion: StoryCompanion,
    index: number,
    entryTime: UnixSeconds,
    price: (value: number) => number,
    volume: (value: number) => number
): StoryCompanion {
    const own = companion.relation === 'own';
    const prices = own ? price : indexedBy(companionEntryPrice(companion, entryTime).price);
    const volumes = own ? volume : volumeScale(largestVolume(companionVolumes(companion, index)));
    const finer = companion.finerBars;
    return {
        ...companion,
        bars: barsBy(companion.bars, prices, volumes),
        ...(finer === undefined ? {} : { finerBars: finer === 'story' ? finer : { ...finer, bars: barsBy(finer.bars, prices, volumes) } })
    };
}

/** Letters for a count: a, b, ..., z, aa, ab, ... */
function letters(count: number): string {
    let text = '';
    for (let n = count + 1; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(97 + ((n - 1) % 26)) + text;
    return text;
}

function renameEvidenceItem(item: StoryEvidence, rename: (id: string) => string, leaks: (text: string) => boolean): StoryEvidence {
    const common = { ...item, id: rename(item.id) };
    switch (common.type) {
        case 'level':
            return common.pane === undefined ? common : { ...common, pane: rename(common.pane) };
        case 'indicator':
            return {
                ...common,
                ...(common.seriesId === undefined ? {} : { seriesId: rename(common.seriesId) }),
                ...(common.pane === undefined ? {} : { pane: rename(common.pane) })
            };
        case 'confluence':
            return { ...common, items: common.items.map(rename) };
        case 'custom':
            return leaks(common.name) ? { ...common, name: 'custom' } : common;
        default:
            return common;
    }
}

function makeIdRenamer(story: TradeStory, leaks: (text: string) => boolean): (id: string) => string {
    const all = new Set<string>([
        ...story.executions.map((execution, i) => executionId(execution, i)),
        ...(story.evidence ?? []).map((item) => item.id),
        ...(story.series ?? []).map((entry) => entry.id),
        ...(story.panes ?? []).map((pane) => pane.id),
        ...(story.companions ?? []).map((companion) => companion.id)
    ]);
    const renames = new Map<string, string>();
    let next = 0;
    return (id: string): string => {
        if (!leaks(id)) return id;
        const known = renames.get(id);
        if (known !== undefined) return known;
        let fresh: string;
        do fresh = `item-${letters(next++)}`;
        while (all.has(fresh) || leaks(fresh));
        all.add(fresh);
        renames.set(id, fresh);
        return fresh;
    };
}

/**
 * The story with every id and custom name that `leaks` renamed, each reference to it with it: an execution named in a
 * spotlight by its place in the list (`execution-2`) is given a name of its own.
 */
function withIdsRenamed(story: TradeStory, leaks: (text: string) => boolean): TradeStory {
    const referenced = new Set([
        ...(story.storyboard?.chapters ?? []).flatMap((chapter) => [
            ...(chapter.spotlight ?? []),
            ...(chapter.card === undefined ? [] : [chapter.card])
        ])
    ]);
    const rename = makeIdRenamer(story, leaks);
    const executions = story.executions.map((execution, i) => {
        const id = executionId(execution, i);
        return execution.id !== undefined || referenced.has(id) ? { ...execution, ...(leaks(id) ? { id: rename(id) } : {}) } : execution;
    });
    const evidence = story.evidence?.map((item) => renameEvidenceItem(item, rename, leaks));
    const series = story.series?.map((entry) => ({
        ...entry,
        id: rename(entry.id),
        ...(entry.pane === undefined ? {} : { pane: rename(entry.pane) })
    }));
    const panes = story.panes?.map((pane) => ({ ...pane, id: rename(pane.id) }));
    const companions = story.companions?.map((companion) => ({ ...companion, id: rename(companion.id) }));
    const storyboard = story.storyboard && {
        chapters: story.storyboard.chapters.map((chapter) => ({
            ...chapter,
            ...(chapter.spotlight ? { spotlight: chapter.spotlight.map(rename) } : {}),
            ...(chapter.card === undefined ? {} : { card: rename(chapter.card) })
        }))
    };
    let defaultChapters: TradeStory['defaultChapters'];
    if (story.defaultChapters) {
        defaultChapters = {};
        for (const [kind, text] of Object.entries(story.defaultChapters) as [keyof typeof defaultChapters, StoryChapterText][])
            defaultChapters[kind] = text.card === undefined ? text : { ...text, card: rename(text.card) };
    }
    return {
        ...story,
        executions,
        ...(evidence ? { evidence } : {}),
        ...(series ? { series } : {}),
        ...(panes ? { panes } : {}),
        ...(companions ? { companions } : {}),
        ...(storyboard ? { storyboard } : {}),
        ...(defaultChapters ? { defaultChapters } : {})
    };
}

/**
 * The earliest time a story may be shared under a delay on its prices, such as an exchange's fifteen minutes for
 * delayed data: the latest close of any bars it holds (its own, its finer bars, and each companion's and theirs) plus
 * `delaySeconds`. Pure: the caller compares it with the time now.
 */
export function storyShareableFrom(story: TradeStory, delaySeconds: number): UnixSeconds {
    if (!Number.isFinite(delaySeconds) || delaySeconds < 0)
        throw new Error(`The delay must be a finite number of seconds, at least 0, not ${delaySeconds}`);
    const lastClose = (bars: readonly StoryBar[], seconds: number, atNextOpen: boolean): number => {
        const closes = barCloses(
            bars.map((bar) => bar[0]),
            seconds,
            atNextOpen
        );
        return closes[closes.length - 1]!;
    };
    let latest = lastClose(story.bars, story.interval.seconds, false);
    if (story.finerBars) latest = Math.max(latest, lastClose(story.finerBars.bars, story.finerBars.intervalSeconds, false));
    for (const companion of story.companions ?? []) {
        latest = Math.max(latest, lastClose(companion.bars, companion.interval.seconds, true));
        const finer = companion.finerBars;
        if (finer !== undefined && finer !== 'story') latest = Math.max(latest, lastClose(finer.bars, finer.intervalSeconds, false));
    }
    return latest + delaySeconds;
}
