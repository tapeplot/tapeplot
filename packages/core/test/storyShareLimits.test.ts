import { describe, expect, test } from 'bun:test';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import { parseTradeStory, shareStory, storyResultAt, TradeStoryError, type StoryBar, type StoryShare, type TradeStory } from '../src/index';
import { STORYBOARD_CHAPTER_KINDS } from '../src/storyboard';

/*
 * The edges of what sharing hides, each found by trying a document a careless host could make: what `shareStory` keeps
 * and leaves out, and what the parser refuses of a shared document built by hand.
 */

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The path of the parser's refusal of `document`; null when it accepts it. */
function refusal(document: unknown): string | null {
    try {
        parseTradeStory(clone(document));
        return null;
    } catch (error) {
        if (!(error instanceof TradeStoryError)) throw error;
        return error.path;
    }
}

const RULES_HIDDEN: StoryShare = { strategy: 'shown', rules: 'hidden', prices: 'real' };

describe('rules hidden', () => {
    const why = 'Taken because RSI crossed back over thirty';
    const told = (story: TradeStory): TradeStory =>
        parseTradeStory({
            ...story,
            defaultChapters: Object.fromEntries(STORYBOARD_CHAPTER_KINDS.map((kind) => [kind, { caption: `${why} (${kind}).` }]))
        });

    test("leaves out the setup and signal chapters' host captions and keeps the others", () => {
        const shared = shareStory(told(tradeStory('decided')), RULES_HIDDEN);
        expect(Object.keys(shared.defaultChapters ?? {}).sort()).toEqual(['after', 'entry', 'exit', 'holding', 'wait']);
        const holding = parseTradeStory({
            ...tradeStory('decided'),
            defaultChapters: { holding: { caption: 'Held through the lunch lull.' } }
        });
        expect(shareStory(holding, RULES_HIDDEN).defaultChapters).toEqual({ holding: { caption: 'Held through the lunch lull.' } });
    });

    test('the parser refuses a setup or signal caption, and takes the others', () => {
        const shared = shareStory(tradeStory('decided'), RULES_HIDDEN);
        for (const kind of STORYBOARD_CHAPTER_KINDS) {
            const document = { ...shared, defaultChapters: { [kind]: { caption: why } } };
            expect([kind, refusal(document)]).toEqual([
                kind,
                kind === 'setup' || kind === 'signal' ? `story.defaultChapters.${kind}.caption` : null
            ]);
        }
    });
});

describe('indexed prices', () => {
    const INDEXED: StoryShare = { strategy: 'hidden', rules: 'hidden', prices: 'indexed' };

    test('a spotlight naming an execution by its place holds a numeral: shareStory renames it and the parser refuses it', () => {
        const plain = tradeStory('plain');
        const storyboard = {
            chapters: [
                {
                    title: 'All',
                    caption: 'All of it.',
                    from: plain.bars[1]![0],
                    to: plain.bars.at(-1)![0],
                    durationMs: 1000,
                    spotlight: ['execution-1']
                }
            ]
        };
        const shared = shareStory(parseTradeStory({ ...plain, storyboard }), INDEXED);
        const spotlight = shared.storyboard!.chapters[0]!.spotlight!;
        expect(spotlight).toHaveLength(1);
        expect(spotlight[0]).not.toMatch(/\p{N}/u);
        // Shared with no storyboard, its executions keep no ids of their own; one added by hand names them by place.
        const bare = shareStory(plain, INDEXED);
        expect(bare.executions[1]!.id).toBeUndefined();
        expect(refusal({ ...bare, storyboard })).toBe('story.storyboard.chapters[0].spotlight[0]');
    });
});

describe('strategy hidden', () => {
    const base = tradeStory('ema');
    const name = 'Zephyr breakout';
    const HIDDEN: StoryShare = { strategy: 'hidden', rules: 'shown', prices: 'real' };

    test('renames ids and custom names that hold the name, with every reference to them', () => {
        const at = base.bars[10]![0];
        const ruleSeries = base.series![0]!.id;
        const story = parseTradeStory({
            ...base,
            strategy: { name },
            series: base.series!.map((entry, i) => (i === 0 ? { ...entry, id: 'zephyr-breakout-trigger' } : entry)),
            evidence: [
                ...(base.evidence ?? []).map((item) =>
                    item.type === 'indicator' && item.seriesId === ruleSeries ? { ...item, seriesId: 'zephyr-breakout-trigger' } : item
                ),
                { id: 'Zephyr_Breakout mark', type: 'custom', role: 'context', name: 'ZEPHYR breakout', label: 'Mark', time: at }
            ]
        });
        const shared = shareStory(story, HIDDEN);
        expect(JSON.stringify(shared).toLowerCase()).not.toContain('zephyr');
        // The reading off the renamed series follows it.
        const series = new Set(shared.series!.map((entry) => entry.id));
        for (const item of shared.evidence!)
            if (item.type === 'indicator' && item.seriesId !== undefined) expect(series.has(item.seriesId)).toBe(true);
    });

    test('matches the name and exit rule however they are spaced, punctuated, cased or typed', () => {
        const story = parseTradeStory({
            ...base,
            strategy: { name, exitRule: ['Two closes under the ', { number: 20 }, '-bar average'] },
            summary: 'Zephyr-breakout long; two closes under the 20-bar average took it out',
            defaultChapters: {
                entry: { caption: 'ZEPHYR BREAKOUT fired here.' },
                exit: { caption: 'Two closes under the 20 bar average.' }
            }
        });
        const shared = shareStory(story, HIDDEN);
        expect(shared.summary).toBeUndefined();
        expect(shared.defaultChapters).toBeUndefined();
    });
});

describe('a scale-in shared', () => {
    test('keeps each fill as a share of the first, so the live result never jumps at the exit', () => {
        const story = tradeStory('breakout');
        expect(story.executions.filter((execution) => execution.kind === 'scaleIn').length).toBeGreaterThan(0);
        for (const prices of ['real', 'indexed'] as const) {
            const shared = shareStory(story, { strategy: 'shown', rules: 'shown', prices });
            const first = story.executions[0]!.quantity!;
            const fills = shared.executions.filter((execution) => execution.kind !== 'stop');
            expect(fills[0]!.quantity).toBe(1);
            const own = story.executions.filter((execution) => execution.kind !== 'stop');
            fills.forEach((fill, i) => expect(fill.quantity).toBe(own[i]!.quantity! / first));
            const exit = shared.executions.find((execution) => execution.kind === 'exit')!;
            const before = storyResultAt(shared, exit.time - 1, exit.price);
            const after = storyResultAt(shared, exit.time, exit.price);
            if (before.state !== 'open' || after.state !== 'closed') throw new Error('The trade should be open, then closed');
            expect(before.percent).toBeCloseTo(after.percent, 5);
            // The average entry the result is measured from is the private story's, indexed or not.
            const ownBefore = storyResultAt(story, exit.time - 1, story.executions.find((execution) => execution.kind === 'exit')!.price);
            if (ownBefore.state !== 'open') throw new Error('The private trade should be open');
            const scale = prices === 'indexed' ? 100 / story.executions[0]!.price : 1;
            expect(before.basis).toBeCloseTo(ownBefore.basis * scale, 6);
        }
    });

    test('the parser takes sizes in a shared story only as shares of the first entry fill, at exactly 1', () => {
        const shared = shareStory(tradeStory('breakout'), { strategy: 'hidden', rules: 'hidden', prices: 'indexed' });
        const doubled = {
            ...shared,
            executions: shared.executions.map((execution) =>
                execution.quantity === undefined ? execution : { ...execution, quantity: execution.quantity * 2 }
            )
        };
        expect(refusal(doubled)).toBe('story.executions[0].quantity');
        expect(refusal(shared)).toBeNull();
    });
});

describe('indexed prices left real by a careless host', () => {
    const INDEXED: StoryShare = { strategy: 'hidden', rules: 'shown', prices: 'indexed' };
    /** A shared document with `change` made to it, and the path the parser refuses it at. */
    const refusedAt = (
        name: Parameters<typeof tradeStory>[0],
        change: (shared: TradeStory, real: TradeStory) => unknown
    ): string | null => {
        const real = tradeStory(name);
        return refusal(change(shareStory(real, INDEXED), real));
    };

    test('every fixture shared indexed parses', () => {
        for (const name of STORY_NAMES) expect([name, refusal(shareStory(tradeStory(name), INDEXED))]).toEqual([name, null]);
    });

    test('a fill outside its bar', () => {
        expect(
            refusedAt('breakout', (shared, real) => ({
                ...shared,
                executions: shared.executions.map((execution, i) =>
                    execution.kind === 'entry' ? execution : { ...execution, price: real.executions[i]!.price }
                )
            }))
        ).toBe(`story.executions[${tradeStory('breakout').executions.findIndex((execution) => execution.kind === 'scaleIn')}].price`);
    });

    test("the story's finer bars in real prices or real volumes", () => {
        expect(refusedAt('finer', (shared, real) => ({ ...shared, finerBars: real.finerBars }))).toMatch(/^story\.finerBars\.bars\[\d+\]/);
        expect(
            refusedAt('finer', (shared, real) => ({
                ...shared,
                finerBars: {
                    ...shared.finerBars!,
                    bars: shared.finerBars!.bars.map((bar, i) => [...bar.slice(0, 5), real.finerBars!.bars[i]![5]])
                }
            }))
        ).toMatch(/^story\.finerBars\.bars\[\d+\]\[5\]$/);
    });

    test("a companion of the story's instrument in real prices or real volumes", () => {
        const own = (shared: TradeStory): number => shared.companions!.findIndex((companion) => companion.relation === 'own');
        expect(
            refusedAt('index', (shared, real) => ({
                ...shared,
                companions: shared.companions!.map((companion, i) => (i === own(shared) ? real.companions![i]! : companion))
            }))
        ).toMatch(/^story\.companions\[\d+\]\.bars\[\d+\]/);
        expect(
            refusedAt('index', (shared, real) => ({
                ...shared,
                companions: shared.companions!.map((companion, i) =>
                    i === own(shared)
                        ? { ...companion, bars: companion.bars.map((bar, k) => [...bar.slice(0, 5), real.companions![i]!.bars[k]![5]]) }
                        : companion
                )
            }))
        ).toMatch(/^story\.companions\[\d+\]\.bars\[\d+\]\[5\]$/);
    });

    test("another instrument's finer bars in real prices or volumes", () => {
        const withVolume = (story: TradeStory): TradeStory =>
            parseTradeStory({
                ...story,
                companions: story.companions!.map((companion) =>
                    companion.relation === 'other' && typeof companion.finerBars === 'object'
                        ? {
                              ...companion,
                              finerBars: {
                                  ...companion.finerBars,
                                  bars: companion.finerBars.bars.map((bar, k) => [...bar.slice(0, 5), 1000 + k])
                              }
                          }
                        : companion
                )
            });
        const real = withVolume(tradeStory('index'));
        const shared = shareStory(real, INDEXED);
        const other = shared.companions!.findIndex((companion) => companion.relation === 'other');
        expect(typeof shared.companions![other]!.finerBars).toBe('object');
        const finer = (change: (bar: StoryBar, own: StoryBar) => StoryBar): unknown => ({
            ...shared,
            companions: shared.companions!.map((companion, i) => {
                const own = real.companions![i]!.finerBars;
                if (i !== other || typeof companion.finerBars !== 'object' || typeof own !== 'object') return companion;
                return {
                    ...companion,
                    finerBars: { ...companion.finerBars, bars: companion.finerBars.bars.map((bar, k) => change(bar, own.bars[k]!)) }
                };
            })
        });
        expect(refusal(finer((_bar, own) => own))).toMatch(new RegExp(`^story\\.companions\\[${other}\\]\\.finerBars\\.bars\\[\\d+\\]`));
        expect(refusal(finer((bar, own) => [own[0], own[1], own[2], own[3], own[4], bar[5]]))).toMatch(
            new RegExp(`^story\\.companions\\[${other}\\]\\.finerBars\\.bars\\[\\d+\\]$`)
        );
        expect(refusal(finer((bar, own) => [bar[0], bar[1], bar[2], bar[3], bar[4], own[5]]))).toMatch(
            new RegExp(`^story\\.companions\\[${other}\\]\\.finerBars\\.bars\\[\\d+\\]\\[5\\]$`)
        );
    });

    test('a volume pane holding real volumes', () => {
        expect(
            refusedAt('panes', (shared, real) => {
                const pane = shared.panes!.find((entry) => entry.unit === 'volume')!.id;
                return {
                    ...shared,
                    series: shared.series!.map((entry, i) => (entry.pane === pane ? { ...entry, values: real.series![i]!.values } : entry))
                };
            })
        ).toMatch(/^story\.series\[\d+\]\.values\[\d+\]$/);
    });
});

describe('indexing what a real story holds', () => {
    const INDEXED: StoryShare = { strategy: 'shown', rules: 'shown', prices: 'indexed' };

    test("scales volume to the largest its instrument has, a longer companion's bar included", () => {
        const daily = tradeStory('daily');
        const most = (bars: readonly StoryBar[]): number => Math.max(...bars.map((bar) => bar[5]));
        expect(most(daily.companions![0]!.bars)).toBeGreaterThan(most(daily.bars));
        const shared = shareStory(daily, INDEXED);
        expect(most(shared.companions![0]!.bars)).toBe(100);
        expect(most(shared.bars)).toBeLessThan(100);
        expect(most(shared.bars) / 100).toBeCloseTo(most(daily.bars) / most(daily.companions![0]!.bars), 8);
    });

    test('leaves out the finer bars the replay leaves aside, and keeps those it forms from', () => {
        const finer = tradeStory('finer');
        const bars = finer.finerBars!.bars;
        // The finer bars of the story's tenth bar made to disagree with it.
        const tenth = finer.bars[10]![0];
        const inTenth = (bar: StoryBar): boolean => bar[0] >= tenth && bar[0] < tenth + finer.interval.seconds;
        const story = parseTradeStory({
            ...finer,
            finerBars: {
                ...finer.finerBars!,
                bars: bars.map((bar) => (inTenth(bar) ? [bar[0], bar[1] * 1.01, bar[2] * 1.01, bar[3] * 1.01, bar[4] * 1.01, bar[5]] : bar))
            }
        });
        const shared = shareStory(story, INDEXED);
        expect(shared.finerBars!.bars.length).toBe(bars.filter((bar) => !inTenth(bar)).length);
        expect(shared.finerBars!.bars.some(inTenth)).toBe(false);
    });

    test("shares a weekly companion whose high is under a daily bar's in its week", () => {
        const daily = tradeStory('daily');
        const companion = daily.companions![0]!;
        const highest = Math.max(...daily.bars.map((bar) => bar[2]));
        // The companion's bar holding the story's highest bar, its high 0.4% under that bar's, as feeds disagree.
        const bars = companion.bars.map((bar): StoryBar => {
            const high = highest * 0.996;
            return bar[2] >= highest ? [bar[0], Math.min(bar[1], high), high, Math.min(bar[3], high), Math.min(bar[4], high), bar[5]] : bar;
        });
        const story = parseTradeStory({ ...daily, companions: [{ ...companion, bars }] });
        expect(refusal(shareStory(story, INDEXED))).toBeNull();
    });

    test('shares a fill a few percent outside its bar, as slippage puts it', () => {
        const breakout = tradeStory('breakout');
        const scaleIn = breakout.executions.findIndex((execution) => execution.kind === 'scaleIn');
        const story = parseTradeStory({
            ...breakout,
            executions: breakout.executions.map((execution, i) =>
                i === scaleIn ? { ...execution, price: execution.price * 1.03 } : execution
            )
        });
        expect(refusal(shareStory(story, INDEXED))).toBeNull();
    });
});

describe("the strategy's name holding a numeral", () => {
    const named = (name: TradeStory['strategy'] extends infer S ? NonNullable<S>['name'] : never, exitRule?: string): TradeStory =>
        parseTradeStory({ ...tradeStory('breakout'), strategy: { name, ...(exitRule === undefined ? {} : { exitRule }) } });
    const SHOWN_INDEXED: StoryShare = { strategy: 'shown', rules: 'shown', prices: 'indexed' };

    test('survives an indexed share, as text and as typed parts, and the parser takes it', () => {
        const text = shareStory(named('Quokka RSI14 Dip — Next Open / Second Close'), SHOWN_INDEXED);
        expect(text.strategy!.name).toBe('Quokka RSI14 Dip — Next Open / Second Close');
        const typed = shareStory(named(['EMA ', { number: 21 }, ' 5-minute pullback']), SHOWN_INDEXED);
        expect(typed.strategy!.name).toEqual(['EMA ', { number: 21 }, ' 5-minute pullback']);
        expect(refusal(text)).toBeNull();
        expect(refusal(typed)).toBeNull();
    });

    test('the exit rule holding one is still dropped, and refused', () => {
        const shared = shareStory(named('RSI14 dip', 'Out under 183.20'), SHOWN_INDEXED);
        expect(shared.strategy).toEqual({ name: 'RSI14 dip' });
        expect(refusal({ ...shared, strategy: { name: 'RSI14 dip', exitRule: 'Out under 183.20' } })).toBe('story.strategy.exitRule');
    });

    test('strategy hidden still removes it everywhere', () => {
        const shared = shareStory(named('Quokka RSI14 Dip'), { strategy: 'hidden', rules: 'shown', prices: 'indexed' });
        expect(shared.strategy).toBeUndefined();
        expect(JSON.stringify(shared).toLowerCase()).not.toContain('rsi14 oversold');
    });
});
