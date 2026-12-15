import { parseTradeStory, prepareStory, type PreparedStory } from '@tapeplot/core';

/** A trade story read from JSON text and made ready to play. */
export function readStory(text: string): PreparedStory {
    const story = parseTradeStory(JSON.parse(text)); // throws a TradeStoryError naming the first wrong field
    return prepareStory(story);
}
