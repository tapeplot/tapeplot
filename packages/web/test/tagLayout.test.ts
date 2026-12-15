import { describe, expect, test } from 'bun:test';
import { mulberry32 } from '../../core/test/seededRandom';
import { spreadTags, type TagRequest } from '../src/renderer/tagLayout';

const cost = (tops: readonly number[], wants: readonly number[]): number => tops.reduce((sum, top, i) => sum + (top - wants[i]!) ** 2, 0);

/** The least cost of any placement of tags wanting `wants`, in order, `size` apart or more, with tops from `lowest` to `highest`, found by trying every one. */
function bruteForceCost(wants: readonly number[], size: number, lowest: number, highest: number): number {
    let best = Infinity;
    const tops: number[] = [];
    const place = (index: number, from: number): void => {
        if (index === wants.length) {
            best = Math.min(best, cost(tops, wants));
            return;
        }
        // The tags after this one need room below it.
        const last = highest - (wants.length - 1 - index) * size;
        for (let top = from; top <= last; top++) {
            tops.push(top);
            place(index + 1, top + size);
            tops.pop();
        }
    };
    place(0, lowest);
    return best;
}

/** The indexes kept when only `room` of the requests fit: the lowest priorities, the earlier of two equal ones. */
function expectedKept(requests: readonly TagRequest[], room: number): number[] {
    return requests
        .map((request, index) => ({ request, index }))
        .sort((a, b) => a.request.priority - b.request.priority || a.index - b.index)
        .slice(0, room)
        .map(({ index }) => index)
        .sort((a, b) => a - b);
}

function expectValid(tops: readonly (number | null)[], size: number, lowest: number, highest: number): void {
    const shown = tops.filter((top): top is number => top !== null);
    for (const [i, top] of shown.entries()) {
        expect(Number.isInteger(top)).toBe(true);
        expect(top).toBeGreaterThanOrEqual(lowest);
        expect(top).toBeLessThanOrEqual(highest);
        if (i > 0) expect(top - shown[i - 1]!).toBeGreaterThanOrEqual(size);
    }
}

describe('spreading tags on a price axis', () => {
    test('matches the best placement found by trying every one, on random tags', () => {
        const next = mulberry32(20261211);
        for (let round = 0; round < 1500; round++) {
            const size = 3 + Math.floor(next() * 6);
            const highest = Math.floor(next() * 34);
            const count = 1 + Math.floor(next() * 5);
            const wants = Array.from({ length: count }, () => Math.floor(next() * (highest + 1))).sort((a, b) => a - b);
            const requests = wants.map((want) => ({ want, priority: Math.floor(next() * 3) }));
            const tops = spreadTags(requests, size, 0, highest);
            expectValid(tops, size, 0, highest);

            const room = Math.floor(highest / size) + 1;
            const kept = expectedKept(requests, room);
            expect(tops.flatMap((top, index) => (top === null ? [] : [index]))).toEqual(kept);
            const keptWants = kept.map((index) => wants[index]!);
            const keptTops = kept.map((index) => tops[index]!);
            expect(cost(keptTops, keptWants)).toBe(bruteForceCost(keptWants, size, 0, highest));
        }
    });

    test('leaves tags that do not collide exactly where they want to be', () => {
        const next = mulberry32(7);
        for (let round = 0; round < 500; round++) {
            const size = 18;
            const highest = 400;
            const wants: number[] = [];
            let at = Math.floor(next() * 40);
            while (at <= highest && wants.length < 8) {
                wants.push(at);
                at += size + Math.floor(next() * 40);
            }
            const tops = spreadTags(
                wants.map((want, priority) => ({ want, priority })),
                size,
                0,
                highest
            );
            expect(tops).toEqual(wants);
        }
    });

    test('centers a pile of tags on the mean of their wants, inside the pane', () => {
        const pile = [100, 100, 100].map((want, priority) => ({ want, priority }));
        expect(spreadTags(pile, 18, 0, 382)).toEqual([82, 100, 118]);
        // Against the top edge the pile is pushed down; against the bottom, up.
        expect(
            spreadTags(
                [0, 2, 4].map((want, priority) => ({ want, priority })),
                18,
                0,
                382
            )
        ).toEqual([0, 18, 36]);
        expect(
            spreadTags(
                [380, 381, 382].map((want, priority) => ({ want, priority })),
                18,
                0,
                382
            )
        ).toEqual([346, 364, 382]);
    });

    test('leaves out the tags of lowest priority when the pane cannot hold them all, keeping their order', () => {
        // Room for two: priorities 0 and 1 stay, the 2 goes, and the two kept are placed as a pair.
        const tops = spreadTags(
            [
                { want: 10, priority: 2 },
                { want: 12, priority: 0 },
                { want: 14, priority: 1 }
            ],
            18,
            0,
            20
        );
        expect(tops).toEqual([null, 2, 20]);
        // Equal priorities keep the earlier tag.
        expect(
            spreadTags(
                [5, 6, 7].map((want) => ({ want, priority: 1 })),
                18,
                0,
                20
            )
        ).toEqual([0, 18, null]);
    });

    test('a pane shorter than one tag shows one, at the lowest top there is, as it always did', () => {
        expect(spreadTags([{ want: -6, priority: 3 }], 18, 0, -6)).toEqual([-6]);
        expect(
            spreadTags(
                [
                    { want: -6, priority: 3 },
                    { want: -6, priority: 1 }
                ],
                18,
                0,
                -6
            )
        ).toEqual([null, -6]);
    });

    test('refuses a height or bounds it cannot place whole pixels with', () => {
        expect(() => spreadTags([], 0, 0, 10)).toThrow('positive height');
        expect(() => spreadTags([], 18, 0, 10.5)).toThrow('whole pixels');
    });
});
