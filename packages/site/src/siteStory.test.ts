import { describe, expect, test } from 'bun:test';
import { prepareStory } from '@tapeplot/core';
import { RANGE_BARS, siteStory, storyTrade } from './siteStory';

/*
 * The site's synthetic trade does what the page says of it: a long entry after the first close above the range of the
 * first twelve bars, an exit after a close under the previous bar's low, the stop never reached between them, and bars
 * left after the exit for the storyboard's last chapter.
 */

describe("the site's story", () => {
    const { bars, signal, entry, exit } = storyTrade();
    const bar = (index: number) => {
        const found = bars[index];
        if (!found) throw new Error(`No bar ${index}`);
        return found;
    };
    const rangeHigh = Math.max(...bars.slice(0, RANGE_BARS).map((each) => each.high));

    test('the signal is the first close above the range, and the entry the next bar', () => {
        expect(bar(signal).close).toBeGreaterThan(rangeHigh);
        for (let index = RANGE_BARS; index < signal; index++) expect(bar(index).close).toBeLessThanOrEqual(rangeHigh);
        expect(entry).toBe(signal + 1);
    });

    test('the exit follows the first close under the previous bar, before the stop is reached', () => {
        const story = siteStory();
        const stop = story.executions.find((execution) => execution.kind === 'stop');
        if (!stop) throw new Error('The story has no stop');
        expect(bar(exit - 1).close).toBeLessThan(bar(exit - 2).low);
        for (let index = entry + 1; index < exit - 1; index++) expect(bar(index).close).toBeGreaterThanOrEqual(bar(index - 1).low);
        for (let index = entry; index <= exit; index++) expect(bar(index).low).toBeGreaterThan(stop.price);
    });

    test('it plays every chapter of the default storyboard, and says the data is synthetic', () => {
        const story = siteStory();
        expect(story.summary).toContain('synthetic');
        expect(bars.length - exit).toBeGreaterThanOrEqual(10);
        const chapters = prepareStory(story).timeline.chapters.map((chapter) => chapter.kind);
        expect(chapters).toEqual(['setup', 'signal', 'entry', 'holding', 'exit', 'after']);
    });
});
