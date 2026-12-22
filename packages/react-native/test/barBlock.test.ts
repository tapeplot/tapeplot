import { describe, expect, test } from 'bun:test';
import { packBars, packOutputs, readBarBlock, readOutputs, unpackBars } from '../src/barBlock';
import { risingBars } from './fixtures';

const throughJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('bars across the bridge', () => {
    test('come back as they went, to the last digit', () => {
        const bars = [...risingBars(500), { time: 1_704_999_999, open: 0.1 + 0.2, high: 1e-7, low: -3.25, close: 1e21, volume: 0 }];
        expect(unpackBars(readBarBlock(throughJson(packBars(bars)), 'bars'))).toEqual(bars);
        expect(unpackBars(readBarBlock(throughJson(packBars([])), 'bars'))).toEqual([]);
    });

    test('take less than half the text of objects', () => {
        const bars = risingBars(1000);
        expect(JSON.stringify(packBars(bars)).length).toBeLessThan(JSON.stringify(bars).length / 2);
    });

    test('a value that JSON cannot carry is refused, naming its bar', () => {
        const bars = risingBars(3);
        for (const value of [Number.NaN, Number.POSITIVE_INFINITY])
            expect(() => packBars([bars[0]!, { ...bars[1]!, low: value }])).toThrow('Bar 1 holds');
    });

    test.each([
        ['no object', null, 'bars must be a block of bars'],
        ['a missing list', { times: [] }, 'bars.rows must be a list of numbers'],
        ['a text among the numbers', { times: [1], rows: [1, 2, '3', 4, 5] }, 'bars.rows[2] must be a finite number'],
        ['a row too short', { times: [1], rows: [1, 2, 3, 4] }, 'bars.rows holds 4 values, and 1 bars have 5'],
        ['a field the protocol does not have', { times: [], rows: [], extra: 1 }, 'bars.extra is not a field']
    ])('%s is refused', (_name, block, problem) => {
        expect(() => readBarBlock(block, 'bars')).toThrow(problem);
    });
});

describe("a study's values across the bridge", () => {
    test('values by bar keep their gaps, and points their times', () => {
        const outputs = { value: [Number.NaN, 1.5, 2], band: { points: [{ time: 5, value: 9 }] } };
        const read = readOutputs(throughJson(packOutputs(outputs)), 'outputs');
        expect(Array.from(read['value'] as ArrayLike<number>)).toEqual([Number.NaN, 1.5, 2]);
        expect(read['band']).toEqual(outputs.band);
    });

    test('an infinite value is refused where it is written', () => {
        expect(() => packOutputs({ value: [1, Number.POSITIVE_INFINITY] })).toThrow('Value 1 of output "value" is infinite');
        expect(() => packOutputs({ value: { points: [{ time: Number.NaN, value: 1 }] } })).toThrow(
            'Point 0 of output "value" is not finite'
        );
    });

    test.each([
        [[], 'outputs must be an object of outputs'],
        [{ value: 3 }, 'outputs.value must be the values of an output'],
        [{ value: { values: ['1'] } }, 'outputs.value.values[0] must be a number or null'],
        [{ value: { values: [], times: [] } }, 'has both values by bar and points'],
        [{ value: { times: [1, 2], points: [1] } }, 'holds 1 values for 2 times'],
        [{ value: { values: [], more: 1 } }, 'outputs.value.more is not a field']
    ])('%j is refused', (outputs, problem) => {
        expect(() => readOutputs(outputs, 'outputs')).toThrow(problem);
    });
});
