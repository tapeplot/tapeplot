import { describe, expect, test } from 'bun:test';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import { parseTradeStory, shareStory, type StoryBar, type StoryShare, type TradeStory } from '../src/index';
import { generated } from './generatedStory';
import { mulberry32 } from './seededRandom';

/*
 * Real data disagrees with itself: a weekly bar's high under a daily bar's, an odd-lot fill outside its bar, slippage,
 * finer bars from another feed. `shareStory` on any story the parser takes as private succeeds for every setting, and
 * its result parses: the checks on an indexed document catch prices left unindexed, never real data's noise.
 */

const SETTINGS: readonly StoryShare[] = (['shown', 'hidden'] as const).flatMap((strategy) =>
    (['shown', 'hidden'] as const).flatMap((rules) => (['real', 'indexed'] as const).map((prices) => ({ strategy, rules, prices })))
);

/** A bar's prices all moved by `factor`, which keeps it a bar. */
const scaled = (bar: StoryBar, factor: number): StoryBar => [
    bar[0],
    bar[1] * factor,
    bar[2] * factor,
    bar[3] * factor,
    bar[4] * factor,
    bar[5]
];

/**
 * `story` with its data made to disagree by up to `spread` (a fraction): each companion bar moved, fills put outside
 * their bars, and finer bars moved so many no longer fit theirs.
 */
function noisy(story: TradeStory, seed: number, spread: number): TradeStory {
    const random = mulberry32(seed);
    const factor = (): number => 1 + (random() * 2 - 1) * spread;
    const times = story.bars.map((bar) => bar[0]);
    const executions = story.executions.map((execution) => {
        if (execution.kind === 'stop') return execution;
        let bar = 0;
        while (bar + 1 < times.length && times[bar + 1]! <= execution.time) bar++;
        const [, , high, low] = story.bars[bar]!;
        const price = random() < 0.5 ? high * (1 + random() * spread) : low * (1 - random() * spread);
        return { ...execution, price };
    });
    const finerOf = (finer: { intervalSeconds: number; bars: StoryBar[] }) => ({
        ...finer,
        bars: finer.bars.map((bar) => (random() < 0.3 ? scaled(bar, factor()) : bar))
    });
    return parseTradeStory({
        ...story,
        executions,
        ...(story.finerBars ? { finerBars: finerOf(story.finerBars) } : {}),
        ...(story.companions
            ? {
                  companions: story.companions.map((companion) => ({
                      ...companion,
                      bars: companion.bars.map((bar) => scaled(bar, factor())),
                      ...(typeof companion.finerBars === 'object' ? { finerBars: finerOf(companion.finerBars) } : {})
                  }))
              }
            : {})
    });
}

describe('sharing real, noisy data', () => {
    const stories = [
        ...STORY_NAMES.map((name) => ({ name, story: tradeStory(name) })),
        ...Array.from({ length: 12 }, (_, seed) => ({ name: `generated ${seed}`, story: generated(seed + 1) }))
    ];
    for (const { name, story } of stories) {
        test(`${name}: every setting shares it, with its data up to 4% apart, and the result parses`, () => {
            for (let seed = 1; seed <= 6; seed++) {
                const noise = noisy(story, seed * 7919 + name.length, 0.04);
                for (const share of SETTINGS) {
                    const shared = shareStory(noise, share);
                    expect(parseTradeStory(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
                }
            }
        });
    }
});

describe('what the parser refuses of a private story, so that sharing never throws', () => {
    test("finer bars that lie in none of the story's bars, which no replay can place", () => {
        const finer = tradeStory('finer');
        const bars = finer.finerBars!.bars;
        const before: StoryBar = [finer.bars[0]![0] - 3600, 1, 1, 1, 1, 1];
        expect(() => parseTradeStory({ ...finer, finerBars: { ...finer.finerBars!, bars: [before, ...bars] } })).toThrow(
            "story.finerBars.bars[0][0] is 1704202200, a finer bar that lies in none of the story's bars"
        );
        const after: StoryBar = [finer.bars.at(-1)![0] + 86_400, 1, 1, 1, 1, 1];
        expect(() => parseTradeStory({ ...finer, finerBars: { ...finer.finerBars!, bars: [...bars, after] } })).toThrow(
            `story.finerBars.bars[${bars.length}][0]`
        );
    });

    test('sizes in thirds still close exactly at the exit when shared', () => {
        const breakout = tradeStory('breakout');
        const fills = breakout.executions.filter((execution) => execution.kind !== 'stop').length;
        let open = 0;
        const executions = breakout.executions.map((execution, i) => {
            if (execution.kind === 'stop') return execution;
            const quantity = execution.kind === 'exit' ? open : execution.kind === 'partialExit' ? open / 3 : 3 + i / 7;
            open += execution.kind === 'partialExit' ? -quantity : quantity;
            return { ...execution, quantity };
        });
        expect(fills).toBeGreaterThan(3);
        const story = parseTradeStory({ ...breakout, executions });
        for (const share of SETTINGS) expect(() => parseTradeStory(JSON.parse(JSON.stringify(shareStory(story, share))))).not.toThrow();
    });
});
