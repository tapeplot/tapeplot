import { parseTradeStory, type Bar, type StoryBar, type TradeStory } from '@tapeplot/core';
import { generateBars, seededRandom } from '../../examples/getting-started/data';
import { exampleStory } from '../../examples/getting-started/story';

const QUARTER = 900;
/** Bars of each companion before the story's first. */
const EARLIER = 30;

const row = ({ time, open, high, low, close, volume }: Bar): StoryBar => [time, open, high, low, close, volume];

/** Bars a quarter of an hour long up to `start`, moved so that the last closes at `close`. */
function earlierQuarters(start: number, close: number, seed: number): StoryBar[] {
    const bars = generateBars(EARLIER, QUARTER, seededRandom(seed), start - EARLIER * QUARTER);
    const last = bars.at(-1);
    if (!last) throw new Error('There are no earlier bars');
    const moved = (price: number): number => Math.round(((price * close) / last.close) * 100) / 100;
    return bars.map((bar) => row({ ...bar, open: moved(bar.open), high: moved(bar.high), low: moved(bar.low), close: moved(bar.close) }));
}

/** The bars of a quarter of an hour that five-minute bars make up. */
function quartersOf(bars: readonly StoryBar[]): StoryBar[] {
    const quarters = new Map<number, StoryBar>();
    for (const [time, open, high, low, close, volume] of bars) {
        const start = time - (time % QUARTER);
        const [, first, highest, lowest, , total] = quarters.get(start) ?? [start, open, high, low, close, 0];
        quarters.set(start, [start, first, Math.max(highest, high), Math.min(lowest, low), close, total + volume]);
    }
    return [...quarters.values()];
}

/** The example's trade with two charts beside it: its own instrument in longer bars, and an index. All of it is synthetic. */
export function storyWithCompanions(): TradeStory {
    const story = exampleStory();
    const [first] = story.bars;
    if (!first) throw new Error('The example story has no bars');
    const [start, open] = first;
    const index = generateBars(story.bars.length, story.interval.seconds, seededRandom(11), start);
    return parseTradeStory({
        ...story,
        companions: [
            {
                id: 'quarters',
                instrument: { label: 'DEMO', decimals: 2 },
                interval: { seconds: QUARTER, label: '15m' },
                relation: 'own',
                bars: [...earlierQuarters(start, open, 5), ...quartersOf(story.bars)],
                finerBars: 'story'
            },
            {
                id: 'index',
                instrument: { label: 'INDEX', decimals: 2 },
                interval: { seconds: QUARTER, label: '15m' },
                relation: 'other',
                bars: [...earlierQuarters(start, 100, 6), ...quartersOf(index.map(row))],
                finerBars: { intervalSeconds: story.interval.seconds, bars: index.map(row) }
            }
        ]
    });
}
