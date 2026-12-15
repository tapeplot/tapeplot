import { describe, expect, test } from 'bun:test';
import { lowerBound, upperBound } from '../src/search';

/** Sorted lists with repeats, as plain arrays and as typed arrays. */
const LISTS: readonly (readonly number[])[] = [[], [5], [1, 1, 1], [0, 2, 2, 2, 4, 7, 7, 9], [-3.5, -1, 0, 0.25, 0.25, 8]];

describe('binary search', () => {
    test('lowerBound finds the first value at or above, and upperBound the first above, as a scan would', () => {
        for (const list of LISTS) {
            for (const sorted of [list, Float64Array.from(list)]) {
                for (const value of [-10, -3.5, -1, 0, 0.25, 1, 2, 3, 4, 5, 7, 8, 9, 20, Infinity, -Infinity]) {
                    const atOrAbove = list.findIndex((item) => item >= value);
                    const above = list.findIndex((item) => item > value);
                    expect(lowerBound(sorted, value)).toBe(atOrAbove < 0 ? list.length : atOrAbove);
                    expect(upperBound(sorted, value)).toBe(above < 0 ? list.length : above);
                }
            }
        }
    });
});
