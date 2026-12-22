import {
    parseTradeStory,
    prepareStory,
    storyDecision,
    type PreparedStory,
    type StoryBar,
    type StoryDecision,
    type TradeStory
} from '@tapeplot/core';
import { companionsRewrittenAfter } from '../../playground/fixtures/companionFuture';
import { seededRandom } from '../../playground/fixtures/syntheticBars';

/** A story and where it is decided; throws for one that cannot be played blind. */
export function decided(story: TradeStory): { prepared: PreparedStory; decision: StoryDecision } {
    const prepared = prepareStory(story);
    const decision = storyDecision(prepared);
    if (!decision) throw new Error('The story cannot be played blind');
    return { prepared, decision };
}

/**
 * What only the trade says: its prices, its strategy, its evidence and its summary. A price that a bar before the decision opened,
 * closed or turned at is left out, as the chart shows and says that one before any call.
 */
export function tradeWords(story: TradeStory): string[] {
    const { prepared, decision } = decided(story);
    const shown = new Set(
        story.bars
            .filter(([time]) => time < decision.time)
            .flatMap(([, open, high, low, close]) => [open, high, low, close].map((price) => prepared.price(price)))
    );
    const { executions, evidence = [], strategy, summary } = prepared.story;
    const words = [
        ...executions.map(({ price }) => prepared.price(price)).filter((price) => !shown.has(price)),
        ...evidence.map(({ label }) => label),
        strategy?.name,
        summary
    ];
    return words.filter((word) => word !== undefined).map(String);
}

/** Where a blind replay's cursor stands at a play time: the market's time, and how many bars have closed. */
export function cursorAt(story: TradeStory, playMs: number): { time: number; closed: number } {
    const { prepared, decision } = decided(story);
    const { view } = prepared.source.cursor(decision.timeline.positionAt(playMs));
    return { time: view.cursorTime, closed: view.closedBars };
}

/**
 * The same story to a viewer who has seen it up to a play time of its blind replay, and another in everything else: every bar, finer
 * bar and companion bar not closed by then, every fill and stop, the evidence, the series, the strategy, the summary and how it went.
 * Without finer bars the forming bar is kept, as its path is drawn from the whole of it and said to be illustrative.
 */
export function rewrittenAfter(story: TradeStory, playMs: number): TradeStory {
    const { time, closed } = cursorAt(story, playMs);
    const scale = (price: number): number => Math.round(price * 3 * 100) / 100;
    const scaled = ([at, open, high, low, close, volume]: StoryBar): StoryBar => [
        at,
        scale(open),
        scale(high),
        scale(low),
        scale(close),
        volume * 7
    ];
    const { finerBars, evidence, series, companions, defaultChapters, ...rest } = story;
    const finer = finerBars?.bars.map((bar) => (bar[0] + finerBars.intervalSeconds <= time ? bar : scaled(bar)));
    const bars = story.bars.map((bar, i): StoryBar => {
        if (!finer) return i <= closed ? bar : scaled(bar);
        const own = finer.filter((one) => one[0] >= bar[0] && one[0] < bar[0] + story.interval.seconds);
        return [
            bar[0],
            own[0]![1],
            Math.max(...own.map((one) => one[2])),
            Math.min(...own.map((one) => one[3])),
            own.at(-1)![4],
            own.reduce((sum, one) => sum + one[5], 0)
        ];
    });
    const other = companionsRewrittenAfter(companions, time, seededRandom(3));
    return parseTradeStory({
        ...rest,
        bars,
        ...(finerBars && finer ? { finerBars: { intervalSeconds: finerBars.intervalSeconds, bars: finer } } : {}),
        ...(other ? { companions: other } : {}),
        // Evidence keeps its place in time, which says where the replay starts, and is of something else.
        ...(evidence ? { evidence: evidence.map((item) => ({ ...item, label: 'Quokka', detail: 'Nap', ...levels(item) })) } : {}),
        ...(series
            ? {
                  series: series.map((one) => ({
                      ...one,
                      label: 'Quokka line',
                      values: one.values.map((value) => (value === null ? null : value / 2)),
                      ...(one.formingValues ? { formingValues: one.formingValues.map((value) => (value === null ? null : value / 2)) } : {})
                  }))
              }
            : {}),
        ...(defaultChapters
            ? {
                  defaultChapters: Object.fromEntries(
                      Object.entries(defaultChapters).map(([kind, text]) => [kind, { ...text, caption: 'Zzz' }])
                  )
              }
            : {}),
        side: story.side === 'long' ? 'short' : 'long',
        executions: story.executions
            .filter(({ kind }) => kind === 'entry' || kind === 'exit')
            .map(({ kind, time: at }) => ({ kind, time: at, price: bars.findLast((bar) => bar[0] <= at)![1], quantity: 1 })),
        strategy: { name: 'Quokka fade', exitRule: 'Out when the quokka naps' },
        summary: 'A quokka trade',
        outcome: {}
    });
}

/** Other prices for an item of evidence that has some. */
const levels = (item: object): Record<string, number> =>
    Object.fromEntries(
        ['high', 'low', 'price', 'value'].flatMap((key) => {
            const value = (item as Record<string, unknown>)[key];
            return typeof value === 'number' ? [[key, value / 2]] : [];
        })
    );
