import { shareStory, type TradeStory } from '@tapeplot/core';

/**
 * The copy of a story a link may show. Every share drops the money and the position's size: each fill's quantity
 * becomes a share of the entry's, which is 1. Here the strategy's name and the rules are hidden too, and prices are
 * written as percents from the entry. Make it where the private story is kept, and publish only what this returns.
 */
export function storyForLink(story: TradeStory): string {
    const shared = shareStory(story, { strategy: 'hidden', rules: 'hidden', prices: 'indexed' });
    return JSON.stringify(shared);
}
