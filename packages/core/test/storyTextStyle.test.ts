import { describe, expect, test } from 'bun:test';
import { tradeStory } from '../../playground/fixtures/tradeStories';
import {
    parseTradeStory,
    prepareStory,
    shareStory,
    STORY_PRICE_BASIS,
    storyDecision,
    TradeStoryError,
    type StoryTextPart,
    type TradeStory
} from '../src/index';

/*
 * Typed parts written as a host writes them: a number to the decimals it gives, in full, and a time with its date and
 * seconds; by default as before.
 */

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** How `parts` read as `story`'s summary, privately or shared with `prices`. */
function written(story: TradeStory, parts: StoryTextPart[], prices?: 'real' | 'indexed'): string {
    const own = parseTradeStory(clone({ ...story, summary: parts }));
    const document = prices === undefined ? own : shareStory(own, { strategy: 'shown', rules: 'shown', prices });
    return prepareStory(document).story.summary!;
}

/** The parser's refusal of `parts` as a summary: its path and message. */
function refusal(parts: unknown[]): string {
    try {
        parseTradeStory(clone({ ...tradeStory('plain'), summary: parts }));
    } catch (error) {
        if (error instanceof TradeStoryError) return error.message;
        throw error;
    }
    throw new Error('The parser took it');
}

/** A moment as the story's zone writes it, independently: `2024-01-02 09:40:30`. */
function zoned(story: TradeStory, time: number): string {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
            timeZone: story.timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        })
            .formatToParts(new Date(time * 1000))
            .map((part) => [part.type, part.value])
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

describe('a typed number with decimals', () => {
    const story = tradeStory('plain');

    test('is written to exactly so many, or from the least to the most, in full', () => {
        expect(written(story, ['x', { number: 1.2, decimals: 2 }])).toBe('x1.20');
        expect(written(story, [{ percent: 12.3, decimals: 2 }])).toBe('12.30%');
        expect(written(story, [{ number: 327, decimals: [0, 4] }])).toBe('327');
        expect(written(story, [{ number: 0.123456, decimals: [0, 4] }])).toBe('0.1235');
        expect(written(story, [{ number: 2.5, decimals: [2, 4] }])).toBe('2.50');
        expect(written(story, [{ number: 12_345, decimals: 0 }])).toBe('12345');
        expect(written(story, [{ number: -0.00001, decimals: 2 }])).toBe('0.00');
        expect(written(story, [{ price: 183.2345, decimals: 4 }])).toBe('183.2345');
        expect(written(story, [{ amount: 2.5, decimals: [0, 3] }])).toBe('2.5');
        expect(written(story, [{ volume: 1_234_567, decimals: 0 }])).toBe('1234567');
    });

    test('with grouping, sets thousands apart with commas, in full, to the usual decimals unless it gives its own', () => {
        expect(written(story, [{ number: 184_250, grouping: true }])).toBe('184,250');
        expect(written(story, [{ number: 1_234_567.891, grouping: true }])).toBe('1,234,567.89');
        expect(written(story, [{ number: 999, grouping: true }])).toBe('999');
        expect(written(story, [{ number: -12_345.5, grouping: true, decimals: 2 }])).toBe('-12,345.50');
        expect(written(story, [{ price: 4817.2, grouping: true }])).toBe('4,817.20');
        expect(written(story, [{ volume: 1_234_567, grouping: true }])).toBe('1,234,567');
        expect(written(story, [{ percent: 1234.5, grouping: true }])).toBe('1,234.5%');
        expect(written(story, [{ number: 184_250, grouping: false }])).toBe('184.3K');
        expect(refusal([{ number: 1, grouping: 'yes' }])).toContain('story.summary[0].grouping must be true or false');
        expect(refusal([{ time: 1_704_206_760, grouping: true }])).toContain('story.summary[0].grouping');
    });

    test('without them, is written as before', () => {
        expect(written(story, [{ number: 12_345 }])).toBe('12.3K');
        expect(written(story, [{ number: 1.2 }])).toBe('1.2');
        expect(written(story, [{ price: 183.2 }])).toBe('183.20');
        expect(written(story, [{ volume: 1_234_567 }])).toBe('1.2M');
    });

    test('shared with indexed prices, a price, amount or volume is a percent as every other, its decimals gone', () => {
        const entry = story.executions[0]!.price;
        const shared = written(story, [{ price: entry, decimals: 4 }, ' ', { number: 1.2, decimals: 2 }], 'indexed');
        expect(shared).toBe(
            `${prepareStory(shareStory(story, { strategy: 'shown', rules: 'shown', prices: 'indexed' })).price(100)} from entry 1.20`
        );
        const document = shareStory(parseTradeStory(clone({ ...story, summary: [{ price: entry, decimals: 4, grouping: true }] })), {
            strategy: 'shown',
            rules: 'shown',
            prices: 'indexed'
        });
        expect(document.summary).toEqual([{ price: 100 }]);
    });
});

describe('a typed time with a style', () => {
    const story = tradeStory('plain');
    const at = story.executions[0]!.time + 30;

    test("writes the date and time, with seconds, in the story's zone, on any interval", () => {
        expect(written(story, [{ time: at, style: 'dateTime', seconds: true }])).toBe(zoned(story, at));
        expect(written(story, [{ time: at, style: 'dateTime' }])).toBe(zoned(story, at).slice(0, 16));
        expect(written(story, [{ time: at, style: 'time', seconds: true }])).toBe(zoned(story, at).slice(11));
        expect(written(story, [{ time: at, style: 'date' }])).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    });

    test('by default, is written as before, and survives an indexed share as written', () => {
        expect(written(story, [{ time: at }])).toBe(zoned(story, at).slice(11, 16));
        expect(written(story, [{ time: at, style: 'dateTime', seconds: true }], 'indexed')).toBe(zoned(story, at));
    });
});

describe('the parser', () => {
    test('refuses decimals out of range or reversed, styles on the wrong kind, and seconds without a time of day', () => {
        expect(refusal([{ number: 1, decimals: 13 }])).toContain('story.summary[0].decimals must be a whole number from 0 to 12');
        expect(refusal([{ number: 1, decimals: 1.5 }])).toContain('must be a whole number');
        expect(refusal([{ number: 1, decimals: [3, 1] }])).toContain('story.summary[0].decimals[1] is 1, fewer than the least, 3');
        expect(refusal([{ number: 1, decimals: [1] }])).toContain('must be a count, or [least, most]');
        expect(refusal([{ number: 1, style: 'date' }])).toContain('story.summary[0].style');
        expect(refusal([{ time: 1_704_206_760, decimals: 2 }])).toContain('story.summary[0].decimals');
        expect(refusal([{ time: 1_704_206_760, seconds: true }])).toContain('only a time written with style time or dateTime');
        expect(refusal([{ time: 1_704_206_760, style: 'iso' }])).toContain('must be one of time, date, dateTime');
    });
});

describe('what an indexed price is from', () => {
    const INDEXED = { strategy: 'shown', rules: 'shown', prices: 'indexed' } as const;

    test('the prepared story says it, and a blind one says the decision; real prices say nothing', () => {
        const story = tradeStory('breakout');
        expect(prepareStory(story).priceBasis).toBeNull();
        const shared = prepareStory(shareStory(story, INDEXED));
        expect(shared.priceBasis).toBe(STORY_PRICE_BASIS.entry);
        expect(storyDecision(shared)!.priceBasis).toBe(STORY_PRICE_BASIS.decision);
        expect(storyDecision(prepareStory(story))!.priceBasis).toBeNull();
    });

    test("the default captions say a price is from the entry, and leave the entry's own unsaid", () => {
        const shared = prepareStory(shareStory(tradeStory('losing'), INDEXED));
        const captions = shared.chapters.map((chapter) => chapter.caption);
        const side = shared.story.side === 'long' ? 'Long' : 'Short';
        expect(captions).toContainEqual(expect.stringMatching(new RegExp(`^${side}, stop [+−]\\d+\\.\\d\\d% from entry\\.$`)));
        expect(captions).toContainEqual(
            expect.stringMatching(/out at [+−]?\d+\.\d\d% from entry\.$|^Out at [+−]?\d+\.\d\d% from entry\.$/)
        );
        const own = prepareStory(tradeStory('losing')).chapters.map((chapter) => chapter.caption);
        expect(own.some((caption) => caption.includes('from entry'))).toBe(false);
    });
});
