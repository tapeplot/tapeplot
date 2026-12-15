import { parseTradeStory, type Bar, type TradeStory } from '@tapeplot/core';
import { generateBars, seededRandom } from '../../../examples/getting-started/data';
import { buildStory, type Fill } from '../../../examples/getting-started/story';

/*
 * The site's trade story, on synthetic data from the getting-started guide's seeded generator and story builder:
 * five-minute bars, a long entry at the open of the bar after the first close above the range of the first twelve bars,
 * and an exit at the open of the bar after the first close under the previous bar's low. The seed is one whose trade
 * reaches its exit rule before its stop; `siteStory.test.ts` checks that it does.
 */

/** The generator's seed for the story's bars. */
export const STORY_SEED = 26;
/** Bars in the story: enough for the range, the trade and the storyboard's bars after the exit. */
export const STORY_BARS = 72;
/** The bars whose range the trade breaks out of, as `buildStory` measures it. */
export const RANGE_BARS = 12;
const FIVE_MINUTES = 300;
const QUANTITY = 100;

/** Where the synthetic trade stands among its bars: the signal bar, and the bars it is entered and left on. */
export interface StoryTrade {
    bars: Bar[];
    signal: number;
    entry: number;
    exit: number;
}

/** Bar `index`, which must exist. */
function barAt(bars: readonly Bar[], index: number): Bar {
    const bar = bars[index];
    if (!bar) throw new Error(`The site's story has no bar ${index}`);
    return bar;
}

/** The first index from `from` whose bar `matches`, or throws naming what was looked for. */
function firstBar(bars: readonly Bar[], from: number, what: string, matches: (bar: Bar, index: number) => boolean): number {
    for (let index = from; index < bars.length; index++) {
        if (matches(barAt(bars, index), index)) return index;
    }
    throw new Error(`The site's story has no ${what} from bar ${from}`);
}

/** The synthetic bars and where the trade on them signals, enters and exits. */
export function storyTrade(): StoryTrade {
    const bars = generateBars(STORY_BARS, FIVE_MINUTES, seededRandom(STORY_SEED));
    const rangeHigh = Math.max(...bars.slice(0, RANGE_BARS).map((bar) => bar.high));
    const signal = firstBar(bars, RANGE_BARS, 'close above the range', (bar) => bar.close > rangeHigh);
    const entry = signal + 1;
    const exitSignal = firstBar(bars, entry + 1, 'close under the previous bar', (bar, index) => bar.close < barAt(bars, index - 1).low);
    return { bars, signal, entry, exit: exitSignal + 1 };
}

/** A fill of the whole position at the open of bar `index`. */
function fillAtOpen(bars: readonly Bar[], index: number): Fill {
    const bar = barAt(bars, index);
    return { time: bar.time, price: bar.open, quantity: QUANTITY };
}

/** The story the page plays and the link preview pictures, checked by `parseTradeStory`. */
export function siteStory(): TradeStory {
    const { bars, entry, exit } = storyTrade();
    const story = buildStory(bars, fillAtOpen(bars, entry), fillAtOpen(bars, exit));
    // The summary shows in the player's preview and in the link preview made from it, so it says the data is synthetic.
    return parseTradeStory({ ...story, summary: 'A long trade on synthetic five-minute bars' });
}
