import { describe, expect, test } from 'bun:test';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import { companionEntryPrice } from '../src/storyShareRules';
import { executionId } from '../src/storyDocument';
import {
    INDEX_BASE,
    parseTradeStory,
    prepareStory,
    shareStory,
    storyOutcome,
    storyShareableFrom,
    TradeStoryError,
    type PreparedStory,
    type StoryShare,
    type TradeStory
} from '../src/index';
import { EXIT_RULE, generated, RULE_WORDS, STRATEGY_NAME } from './generatedStory';

/*
 * What a shared story shows is what its settings say, enforced by the parser: proved over the playground's stories and
 * over stories made at random with distinctive prices (in the thousands, so an indexed price near 100 is never one).
 */

const SETTINGS: readonly StoryShare[] = (['shown', 'hidden'] as const).flatMap((strategy) =>
    (['shown', 'hidden'] as const).flatMap((rules) => (['real', 'indexed'] as const).map((prices) => ({ strategy, rules, prices })))
);

const GENERATED = Array.from({ length: 24 }, (_, seed) => ({ name: `generated ${seed}`, story: generated(seed + 1) }));
const FIXTURES = STORY_NAMES.map((name) => ({ name, story: tradeStory(name) }));

/** Every key and every value of a document, walked. */
function walk(value: unknown, visit: (key: string, value: unknown, path: string) => void, path = 'story'): void {
    if (Array.isArray(value)) value.forEach((entry, i) => walk(entry, visit, `${path}[${i}]`));
    else if (typeof value === 'object' && value !== null)
        for (const [key, entry] of Object.entries(value)) {
            visit(key, entry, `${path}.${key}`);
            walk(entry, visit, `${path}.${key}`);
        }
}

/** Every string a prepared story shows: its written-out text, its chapters' and the writers' output for its items. */
function shownText(prepared: PreparedStory): string[] {
    const texts: string[] = [];
    walk(prepared.story, (_key, value) => {
        if (typeof value === 'string') texts.push(value);
    });
    for (const chapter of prepared.chapters)
        texts.push(chapter.title, chapter.caption, ...(chapter.lead === undefined ? [] : [chapter.lead]));
    for (const execution of prepared.story.executions) texts.push(prepared.price(execution.price));
    for (const item of prepared.story.evidence ?? []) if (item.type === 'indicator') texts.push(prepared.reading(item));
    return texts;
}

/** The prices a private story holds, as numbers and as written with its decimals. */
function pricesOf(story: TradeStory): { numbers: Set<number>; written: Set<string> } {
    const numbers = new Set<number>();
    const add = (value: number): void => {
        numbers.add(value);
    };
    for (const bar of [...story.bars, ...(story.finerBars?.bars ?? [])]) bar.slice(1, 5).forEach(add);
    for (const execution of story.executions) add(execution.price);
    for (const item of story.evidence ?? []) {
        if (item.type === 'level' && item.pane === undefined) add(item.price);
        if (item.type === 'range') [item.high, item.low].forEach(add);
        if (item.type === 'pattern') item.points.forEach((point) => add(point.price));
    }
    const decimals = story.instrument.decimals ?? 2;
    return { numbers, written: new Set([...numbers].map((value) => value.toFixed(decimals))) };
}

const looser = (share: StoryShare): StoryShare[] =>
    [
        share.strategy === 'hidden' ? { ...share, strategy: 'shown' as const } : null,
        share.rules === 'hidden' ? { ...share, rules: 'shown' as const } : null,
        share.prices === 'indexed' ? { ...share, prices: 'real' as const } : null
    ].filter((entry): entry is StoryShare => entry !== null);

const describeShare = (share: StoryShare): string => `strategy ${share.strategy}, rules ${share.rules}, prices ${share.prices}`;

describe('sharing a story', () => {
    for (const { name, story } of [...FIXTURES, ...GENERATED]) {
        test(`${name}: every setting gives a story that parses, plays, and keeps to what it states`, () => {
            const outcome = storyOutcome(story);
            const strategyWords = story.strategy ? [STRATEGY_NAME, EXIT_RULE, 'Range breakout', 'Two closes under the 20-bar average'] : [];
            const ruleWords = new Set<string>(RULE_WORDS);
            for (const item of story.evidence ?? []) if (typeof item.label === 'string') ruleWords.add(item.label);
            for (const entry of story.series ?? [])
                if (entry.role === 'rule' && typeof entry.label === 'string') ruleWords.add(entry.label);
            const prices = pricesOf(story);
            for (const share of SETTINGS) {
                const shared = shareStory(story, share);
                const json = JSON.stringify(shared);
                expect(parseTradeStory(JSON.parse(json))).toEqual(shared);
                expect(shared.share).toEqual(share);
                const prepared = prepareStory(shared);
                const text = shownText(prepared);
                // Money and meta are in no shared story, and size only as a share of the entry fill's.
                walk(shared, (key, _value, path) => {
                    if (key === 'resultMoney' || key === 'meta') throw new Error(`${path} survived sharing (${describeShare(share)})`);
                });
                const first = story.executions[0]!.quantity;
                expect(shared.executions[0]!.quantity).toBe(first === undefined ? undefined : 1);
                // The outcome is the private story's, but its money.
                const after = storyOutcome(shared);
                expect(after.resultPercent).toBe(outcome.resultPercent);
                expect(after.rMultiple).toBe(outcome.rMultiple);
                expect(after.holdingSeconds).toBe(outcome.holdingSeconds);
                expect(after.resultMoney).toBeNull();
                if (share.strategy === 'hidden') {
                    expect(shared.strategy).toBeUndefined();
                    const all = [json, ...text].join('\n').toLowerCase();
                    for (const words of strategyWords) expect(all).not.toContain(words.toLowerCase());
                }
                if (share.rules === 'hidden') {
                    expect(shared.evidence).toBeUndefined();
                    expect((shared.series ?? []).some((entry) => entry.role === 'rule')).toBe(false);
                    for (const pane of shared.panes ?? []) expect((shared.series ?? []).some((entry) => entry.pane === pane.id)).toBe(true);
                    const shown = new Set([
                        ...shared.executions.map((execution, i) => executionId(execution, i)),
                        ...(shared.series ?? []).map((entry) => entry.id)
                    ]);
                    for (const chapter of prepared.chapters) {
                        expect(chapter.card).toBeUndefined();
                        for (const id of chapter.spotlight ?? []) expect(shown.has(id)).toBe(true);
                    }
                    // A label the story still shows on a series or a pane of its own is not the evidence's.
                    const own = new Set([
                        ...(shared.series ?? []).map((entry) => entry.label),
                        ...(shared.panes ?? []).map((pane) => pane.title)
                    ]);
                    const all = text.join('\n');
                    for (const words of ruleWords)
                        if (!own.has(words) && all.includes(words))
                            throw new Error(`"${words}" of the rules survived (${describeShare(share)})`);
                }
                if (share.prices === 'indexed') {
                    expect(shared.executions.find((execution) => execution.kind === 'entry')!.price).toBe(INDEX_BASE);
                    walk(shared, (key, value, path) => {
                        if (typeof value === 'number' && prices.numbers.has(value) && !isTime(key))
                            throw new Error(`${path} is ${value}, a price of the private story (${describeShare(share)})`);
                    });
                    for (const line of [...text, json])
                        for (const token of line.match(/\d+\.\d+/g) ?? [])
                            if (prices.written.has(token))
                                throw new Error(`"${line.slice(0, 200)}" holds ${token}, a price of the private story`);
                    expect(prepared.price(INDEX_BASE)).toBe('0.00%');
                    for (const execution of prepared.story.executions) expect(prepared.price(execution.price)).toMatch(/^[+−]?\d+\.\d\d%$/);
                }
                // Sharing again with the same settings changes nothing; with looser ones, it is refused.
                expect(shareStory(shared, share)).toEqual(shared);
                for (const wider of looser(share)) expect(() => shareStory(shared, wider)).toThrow('A shared story cannot be shared again');
            }
        });
    }
});

/** The keys whose numbers are times, which a shared story keeps. */
const isTime = (key: string): boolean =>
    ['time', 'from', 'to', 'until', 'knownFrom', 'supersededAt', 'decidedAt', 'holdingSeconds', 'seconds', 'intervalSeconds'].includes(key);

describe('a shared story with indexed prices', () => {
    const story = generated(3);
    const shared = shareStory(story, { strategy: 'shown', rules: 'shown', prices: 'indexed' });

    test('indexes every price to the entry, amounts with it, and volume to the largest bar', () => {
        const entry = story.executions[0]!.price;
        const index = (value: number): number => Number(((value * 100) / entry).toPrecision(9));
        expect(shared.bars.map((bar) => bar.slice(1, 5))).toEqual(story.bars.map((bar) => bar.slice(1, 5).map(index)));
        expect(Math.max(...shared.bars.map((bar) => bar[5]))).toBe(100);
        const range = shared.evidence!.find((item) => item.id === 'opening-range');
        expect(range).toMatchObject({ high: index((story.evidence![0] as { high: number }).high) });
        const width = shared.evidence!.find((item) => item.id === 'range-amount');
        expect(width).toMatchObject({ unit: 'price', value: index((story.evidence![3] as { value: number }).value) });
        const prepared = prepareStory(shared);
        // An amount in price is a percent of the entry's price, written with its sign left off.
        expect(prepared.reading(prepared.story.evidence!.find((item) => item.id === 'range-amount') as never)).toMatch(/^\d+(\.\d+)?%$/);
        // Its typed detail is written in percent; its plain strings holding prices are gone.
        expect(prepared.story.evidence!.find((item) => item.id === 'range-amount')!.detail).toMatch(
            /^The range was \d+(\.\d+)?% wide, 0\.84% of the price\.$/
        );
        expect(prepared.story.evidence!.find((item) => item.id === 'opening-range')!.detail).toBeUndefined();
        expect(prepared.story.evidence!.find((item) => item.id === 'opening-range')!.lines).toEqual([
            expect.stringMatching(/^Low −\d+\.\d\d% from entry$/),
            `${RULE_WORDS[1]} held`
        ]);
        expect(prepared.story.summary).toBeUndefined();
    });

    test('renames ids and names holding numerals, and every reference with them', () => {
        const ids = [
            ...shared.executions.map((execution) => execution.id),
            ...shared.evidence!.map((item) => item.id),
            ...shared.panes!.map((pane) => pane.id)
        ];
        for (const id of ids) if (id !== undefined) expect(id).not.toMatch(/\p{N}/u);
        const reading = shared.evidence!.find(
            (item) => item.type === 'indicator' && item.seriesId !== undefined && item.label !== undefined && item.id === 'pane-reading'
        );
        expect(reading).toBeDefined();
        const custom = shared.evidence!.find((item) => item.type === 'custom');
        expect(custom).toMatchObject({ name: 'custom' });
    });

    test('a story with a reading of no unit or a pane of none loses them, and what is drawn in them', () => {
        const noUnit = {
            ...story,
            evidence: story.evidence!.map((item) => (item.id === 'range-amount' ? { ...item, unit: undefined } : item))
        };
        const { unit: _unit, ...withoutUnit } = noUnit.evidence!.find((item) => item.id === 'range-amount') as { unit?: string };
        const document = parseTradeStory(
            JSON.parse(
                JSON.stringify({ ...noUnit, evidence: noUnit.evidence!.map((item) => (item.id === 'range-amount' ? withoutUnit : item)) })
            )
        );
        const indexed = shareStory(document, { strategy: 'shown', rules: 'shown', prices: 'indexed' });
        expect(indexed.evidence!.some((item) => item.id === 'range-amount')).toBe(false);
        expect(
            shareStory(document, { strategy: 'shown', rules: 'shown', prices: 'real' }).evidence!.some((item) => item.id === 'range-amount')
        ).toBe(true);
        const paneless = parseTradeStory({ ...story, panes: story.panes!.map(({ unit: _paneUnit, ...pane }) => pane) });
        const lost = shareStory(paneless, { strategy: 'shown', rules: 'shown', prices: 'indexed' });
        expect(lost.panes).toBeUndefined();
        expect((lost.series ?? []).every((entry) => entry.pane === undefined)).toBe(true);
    });

    test('another instrument is indexed to 100 at the entry, and its volume to its own largest bar', () => {
        const index = shareStory(tradeStory('index'), { strategy: 'shown', rules: 'shown', prices: 'indexed' });
        const other = index.companions!.find((companion) => companion.relation === 'other')!;
        // The index has no volume, so none is scaled; its price at the entry is the base.
        expect(Math.max(...other.bars.map((bar) => bar[5]))).toBe(0);
        expect(companionEntryPrice(other, index.executions[0]!.time).price).toBe(INDEX_BASE);
        const prepared = prepareStory(index);
        const companion = prepared.companions.find((entry) => entry.companion.relation === 'other')!;
        expect(companion.price(100)).toBe('0.00%');
        expect(companion.prices).toBe('indexed');
    });
});

describe('the parser holds a shared story to its settings', () => {
    const base = (): Record<string, unknown> =>
        JSON.parse(JSON.stringify(shareStory(generated(5), { strategy: 'shown', rules: 'shown', prices: 'real' }))) as Record<
            string,
            unknown
        >;
    const indexed = (): Record<string, unknown> =>
        JSON.parse(JSON.stringify(shareStory(generated(5), { strategy: 'shown', rules: 'shown', prices: 'indexed' }))) as Record<
            string,
            unknown
        >;
    const refused = (document: Record<string, unknown>, path: string, words: string): void => {
        let error: unknown = null;
        try {
            parseTradeStory(document);
        } catch (caught) {
            error = caught;
        }
        expect(error).toBeInstanceOf(TradeStoryError);
        expect((error as TradeStoryError).path).toBe(path);
        expect((error as TradeStoryError).message).toContain(words);
    };
    const share = (document: Record<string, unknown>, changes: Partial<StoryShare>): Record<string, unknown> => ({
        ...document,
        share: { ...(document.share as StoryShare), ...changes }
    });

    test('settings in a private story', () => {
        refused({ ...base(), privacy: 'private' }, 'story.share', 'must be left out of a private story');
    });

    test('money, size and meta in any shared story', () => {
        const document = base();
        const executions = (document.executions as Record<string, unknown>[]).map((execution) =>
            execution.kind === 'stop' ? execution : { ...execution, quantity: 5 }
        );
        refused({ ...document, executions }, 'story.executions[0].quantity', "a share of the entry's, at 1");
        refused({ ...document, outcome: { ...(document.outcome as object), resultMoney: 5 } }, 'story.outcome.resultMoney', '');
        const evidence = (document.evidence as Record<string, unknown>[]).map((item, i) => (i === 0 ? { ...item, meta: { a: 1 } } : item));
        refused({ ...document, evidence }, 'story.evidence[0].meta', 'must be left out of a shared story');
    });

    test('a strategy stated hidden', () => {
        refused(share(base(), { strategy: 'hidden' }), 'story.strategy', 'strategy hidden');
    });

    test('evidence, a rule series, a pane only rules drew in, and a signal caption, stated hidden', () => {
        const document = JSON.parse(
            JSON.stringify(shareStory(generated(5), { strategy: 'shown', rules: 'hidden', prices: 'real' }))
        ) as Record<string, unknown>;
        const withEvidence = { ...document, evidence: (base().evidence as unknown[]).slice(5, 6) };
        refused(withEvidence, 'story.evidence', 'rules hidden');
        const series = document.series as Record<string, unknown>[];
        refused(
            { ...document, series: series.map((entry, i) => (i === 0 ? { ...entry, role: 'rule' } : entry)) },
            'story.series[0].role',
            'rules hidden'
        );
        const pane = { id: 'empty-pane', title: 'Empty', unit: 'unitless' };
        refused(
            { ...document, panes: [...((document.panes as unknown[] | undefined) ?? []), pane] },
            `story.panes[${((document.panes as unknown[] | undefined) ?? []).length}]`,
            'holds no series'
        );
        const told = generated(6);
        if (!told.defaultChapters) throw new Error('Seed 6 should tell default chapters');
        const hidden = JSON.parse(JSON.stringify(shareStory(told, { strategy: 'shown', rules: 'hidden', prices: 'real' }))) as Record<
            string,
            unknown
        >;
        refused(
            { ...hidden, defaultChapters: { ...(hidden.defaultChapters as object), signal: { caption: 'It fired.' } } },
            'story.defaultChapters.signal.caption',
            'rules hidden'
        );
    });

    test('prices stated indexed that are not', () => {
        refused(share(base(), { prices: 'indexed' }), 'story.executions[0].price', 'the entry is the index');
        const document = indexed();
        refused(
            { ...document, panes: (document.panes as Record<string, unknown>[]).map(({ unit: _unit, ...pane }) => pane) },
            'story.panes[0].unit',
            'must be given'
        );
        const evidence = document.evidence as Record<string, unknown>[];
        const amount = evidence.findIndex((item) => item.unit === 'price');
        refused(
            { ...document, evidence: evidence.map((item, i) => (i === amount ? { ...item, unit: undefined } : item)) },
            `story.evidence[${amount}].unit`,
            'must be given'
        );
        const bars = (document.bars as number[][]).map((bar) => [...bar.slice(0, 5), bar[5]! * 2]);
        refused({ ...document, bars }, 'story.bars[0][5]', 'volume is a share of the largest its instrument has');
        const halved = (document.bars as number[][]).map((bar) => [...bar.slice(0, 5), bar[5]! / 2]);
        const largest = halved.reduce((most, bar, i) => (bar[5]! > halved[most]![5]! ? i : most), 0);
        refused({ ...document, bars: halved }, `story.bars[${largest}][5]`, 'the largest volume of its instrument');
        const labeled = evidence.findIndex((item) => typeof item.label === 'string');
        refused(
            { ...document, evidence: evidence.map((item, i) => (i === labeled ? { ...item, label: 'At 4817.29' } : item)) },
            `story.evidence[${labeled}].label`,
            'holds a numeral'
        );
        refused({ ...document, summary: 'Held ٣ bars' }, 'story.summary', 'holds a numeral');
        const score = evidence.findIndex((item) => item.type === 'score');
        refused(
            { ...document, evidence: evidence.map((item, i) => (i === score ? { ...item, id: 'mark-4817' } : item)) },
            `story.evidence[${score}].id`,
            'holds a numeral'
        );
        const index = JSON.parse(
            JSON.stringify(shareStory(tradeStory('index'), { strategy: 'shown', rules: 'shown', prices: 'indexed' }))
        ) as Record<string, unknown>;
        const companions = index.companions as { relation: string; bars: number[][] }[];
        const other = companions.findIndex((companion) => companion.relation === 'other');
        const moved = companions.map((companion, i) =>
            i === other
                ? { ...companion, bars: companion.bars.map((bar) => [bar[0]!, ...bar.slice(1, 5).map((value) => value * 1.01), bar[5]!]) }
                : companion
        );
        let error: unknown = null;
        try {
            parseTradeStory({ ...index, companions: moved });
        } catch (caught) {
            error = caught;
        }
        expect((error as TradeStoryError).path).toMatch(new RegExp(`^story\\.companions\\[${other}\\]\\.bars\\[\\d+\\]\\[[14]\\]$`));
    });
});

describe('when a story may be shared under a delay', () => {
    test('is the latest close of any of its bars, plus the delay', () => {
        const story = generated(2);
        const last = story.bars.at(-1)![0] + story.interval.seconds;
        expect(storyShareableFrom(story, 900)).toBe(last + 900);
        expect(storyShareableFrom(story, 0)).toBe(last);
        // A companion's last bar can close after the story's: the daily companion's day runs past the story's bars.
        const daily = tradeStory('daily');
        const storyClose = daily.bars.at(-1)![0] + daily.interval.seconds;
        const companionClose = Math.max(...daily.companions!.map((companion) => companion.bars.at(-1)![0] + companion.interval.seconds));
        expect(companionClose).toBeGreaterThan(storyClose);
        expect(storyShareableFrom(daily, 60)).toBe(companionClose + 60);
        expect(() => storyShareableFrom(story, -1)).toThrow('The delay must be');
        expect(() => storyShareableFrom(story, Number.NaN)).toThrow('The delay must be');
    });
});
