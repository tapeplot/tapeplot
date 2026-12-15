import { parseTradeStory, type Bar, type StoryBar, type TradeStory } from '@tapeplot/core';
import { generateBars, seededRandom } from './data';

/** A fill as your records hold it: when, at what price, and how many units. */
export interface Fill {
    time: number;
    price: number;
    quantity: number;
}

/**
 * A trade story: a long trade of one entry and one exit, the five-minute bars around it, and the rule the trade was
 * taken on (a break above the range of the first twelve bars). `parseTradeStory` checks every field and throws a
 * TradeStoryError naming the first wrong one, so a story built from your records is checked before it is played.
 */
export function buildStory(bars: readonly Bar[], entry: Fill, exit: Fill): TradeStory {
    const opening = bars.slice(0, 12);
    const first = opening[0];
    const last = opening[opening.length - 1];
    if (!first || !last) throw new Error('A story needs at least twelve bars');
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: bars.map((bar): StoryBar => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume]),
        executions: [
            { kind: 'entry', time: entry.time, price: entry.price, quantity: entry.quantity },
            { kind: 'stop', time: entry.time, price: Math.round(entry.price * 99) / 100, id: 'initial-stop' },
            { kind: 'exit', time: exit.time, price: exit.price, quantity: exit.quantity }
        ],
        evidence: [
            {
                id: 'opening-range',
                type: 'range',
                role: 'rule',
                label: 'Opening range',
                from: first.time,
                to: last.time,
                high: Math.max(...opening.map((bar) => bar.high)),
                low: Math.min(...opening.map((bar) => bar.low))
            }
        ],
        strategy: { name: 'Range breakout', exitRule: 'Exit on a close under the last bar' },
        // Shown in every share, so it names neither the rule nor the strategy.
        summary: 'A long trade on five-minute bars',
        privacy: 'private'
    });
}

/** The example's trade: sixty synthetic five-minute bars, in during the 31st bar and out during the 45th. */
export function exampleStory(): TradeStory {
    const bars = generateBars(60, 300, seededRandom(7));
    const fillAt = (index: number): Fill => {
        const bar = bars[index];
        if (!bar) throw new Error(`The example has no bar ${index}`);
        return { time: bar.time + 240, price: bar.close, quantity: 100 };
    };
    return buildStory(bars, fillAt(30), fillAt(44));
}
