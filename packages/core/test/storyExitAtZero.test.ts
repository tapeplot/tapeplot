import { describe, expect, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    shareStory,
    storyDecision,
    storyResultAt,
    TradeStoryError,
    type StoryShare,
    type TradeStory
} from '../src/index';

/*
 * An instrument that expires worthless, such as an option or a warrant: the trade's exit is at a price of exactly 0,
 * below the last bar, which still had an offer near 0.
 */

const T = 1_704_205_800;
const at = (bar: number, seconds = 0): number => T + bar * 300 + seconds;
/** Falling from 2.50 to half a cent; the last bar never prints 0. */
const CLOSES = [2.6, 2.5, 2.2, 1.6, 0.9, 0.3, 0.05, 0.005];
const ENTRY = 2.5;

function document(changes: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        version: 1,
        instrument: { label: 'DEMO warrant', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        privacy: 'private',
        bars: CLOSES.map((close, i) => {
            const open = CLOSES[i - 1] ?? 2.7;
            return [at(i), open, Math.max(open, close), Math.min(open, close), close, 100];
        }),
        executions: [
            { kind: 'entry', time: at(2), price: ENTRY, quantity: 4 },
            { kind: 'exit', time: at(8), price: 0, quantity: 4 }
        ],
        ...changes
    };
}

const story = (changes?: Record<string, unknown>): TradeStory => parseTradeStory(document(changes));
const refusal = (changes: Record<string, unknown>): string | null => {
    try {
        story(changes);
        return null;
    } catch (error) {
        if (!(error instanceof TradeStoryError)) throw error;
        return error.message;
    }
};
const INDEXED: StoryShare = { strategy: 'hidden', rules: 'hidden', prices: 'indexed' };
/** A document as a link carries it. */
const sent = (value: unknown): TradeStory => parseTradeStory(JSON.parse(JSON.stringify(value)));

describe('an exit at a price of 0', () => {
    test('loses a long everything and makes a short everything, with and without quantities', () => {
        for (const [side, percent, money] of [
            ['long', -100, -10],
            ['short', 100, 10]
        ] as const) {
            const sized = prepareStory(story({ side }));
            expect(sized.outcome.resultPercent).toBeCloseTo(percent, 10);
            const closed = storyResultAt(sized.story, at(8), 0.005);
            if (closed.state !== 'closed') throw new Error('The trade is closed');
            // At the exit's price, not the last bar's.
            expect([closed.price, closed.basis]).toEqual([0, ENTRY]);
            expect(closed.percent).toBeCloseTo(percent, 10);
            expect(closed.money).toBeCloseTo(money, 10);
            const executions = [
                { kind: 'entry', time: at(2), price: ENTRY },
                { kind: 'exit', time: at(8), price: 0 }
            ];
            expect(prepareStory(story({ side, executions })).outcome.resultPercent).toBe(percent);
        }
    });

    test('counts in the best and worst moves, though no bar reached 0', () => {
        expect(prepareStory(story()).outcome).toMatchObject({ maePercent: -100, mfePercent: 0 });
        expect(prepareStory(story({ side: 'short' })).outcome).toMatchObject({ maePercent: 0, mfePercent: 100 });
    });

    test('after a scale-in and a partial exit, the result is over everything bought', () => {
        const executions = [
            { kind: 'entry', time: at(2), price: 2.5, quantity: 4 },
            { kind: 'scaleIn', time: at(3), price: 1.5, quantity: 4 },
            { kind: 'partialExit', time: at(4), price: 1, quantity: 4 },
            { kind: 'exit', time: at(8), price: 0, quantity: 4 }
        ];
        // 16 paid, 4 taken back.
        expect(prepareStory(story({ executions })).outcome.resultPercent).toBeCloseTo(-75, 10);
    });

    test('is written as a price, in the default caption and in a typed one', () => {
        const told = prepareStory(story({ defaultChapters: { exit: { caption: ['Expired worthless at ', { price: 0 }, '.'] } } }));
        const captionOf = (prepared: typeof told) => prepared.chapters.find((chapter) => chapter.kind === 'exit')?.caption;
        expect(captionOf(prepareStory(story()))).toBe('Out at 0.00.');
        expect(captionOf(told)).toBe('Expired worthless at 0.00.');
    });

    test('only an exit may be at 0, and nothing below it', () => {
        const [entry, exit] = document().executions as Record<string, unknown>[];
        const between = (kind: string, quantity?: number) => ({
            kind,
            time: at(4),
            price: 0,
            ...(quantity === undefined ? {} : { quantity })
        });
        expect(refusal({ executions: [{ ...entry, price: 0 }, exit] })).toBe('story.executions[0].price must be above 0, got 0');
        for (const other of [between('stop'), between('scaleIn', 1), between('partialExit', 1)])
            expect(refusal({ executions: [entry, other, exit] })).toBe('story.executions[1].price must be above 0, got 0');
        expect(refusal({ executions: [entry, { ...exit, price: -0.01 }] })).toBe('story.executions[1].price must be 0 or more, got -0.01');
        expect(refusal({ defaultChapters: { exit: { caption: [{ price: -1 }] } } })).toContain('must be 0 or more, got -1');
    });

    test('shares, in real and indexed prices, at 0 and −100% from the entry', () => {
        const real = sent(shareStory(story(), { ...INDEXED, prices: 'real' }));
        expect(real.executions.at(-1)!.price).toBe(0);
        const shared = sent(
            shareStory(story({ defaultChapters: { exit: { caption: ['Expired worthless at ', { price: 0 }, '.'] } } }), {
                ...INDEXED,
                strategy: 'shown',
                rules: 'shown'
            })
        );
        expect(shared.executions.map((execution) => execution.price)).toEqual([100, 0]);
        const prepared = prepareStory(shared);
        expect(prepared.price(0)).toBe('−100.00%');
        expect(prepared.outcome.resultPercent).toBeCloseTo(-100, 10);
        expect(prepared.chapters.find((chapter) => chapter.kind === 'exit')?.caption).toContain('−100.00%');
    });

    test('indexed, any other price that far from its bar is still refused', () => {
        const shared = shareStory(story(), INDEXED);
        const exitAt = (price: number) => ({
            ...shared,
            executions: shared.executions.map((execution) => (execution.kind === 'exit' ? { ...execution, price } : execution))
        });
        // The last bar runs from 0.2 to 2 on the index, and the bar before it up to 12.
        for (const price of [0.001, 0.1, 20]) {
            expect(() => parseTradeStory(exitAt(price))).toThrow(/^story\.executions\[1\]\.price is .* outside its bar/);
        }
        expect(() => parseTradeStory(exitAt(0))).not.toThrow();
    });

    test('played blind, nothing says it expired worthless before the call', () => {
        for (const played of [story(), sent(shareStory(story(), INDEXED))]) {
            const prepared = prepareStory(played);
            const survivor = prepareStory(
                parseTradeStory({
                    ...played,
                    executions: played.executions.map((execution) =>
                        execution.kind === 'exit' ? { ...execution, price: played.bars.at(-1)![4] } : execution
                    )
                })
            );
            const decision = storyDecision(prepared)!;
            const other = storyDecision(survivor)!;
            // The same decision, bar for bar and word for word, as the same trade sold on its last bar.
            const told = ({ time, position, price, timeline }: typeof decision) => ({
                time,
                position,
                price,
                chapters: timeline.chapters,
                duration: timeline.duration
            });
            expect(told(decision)).toEqual(told(other));
            expect(decision.price).toBeGreaterThan(0);
            const { view } = prepared.source.cursor(decision.position);
            expect(view.items().some((item) => item.kind === 'execution' && item.execution.kind === 'exit')).toBe(false);
        }
    });
});
