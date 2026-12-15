import { describe, expect, test } from 'bun:test';
import { BarSeries } from '../src/barSeries';
import { SlotAxis, mergeTimes } from '../src/slotAxis';
import type { Bar } from '../src/types';
import { parkMiller } from './seededRandom';

const bar = (time: number, close = 100): Bar => ({ time, open: close, high: close + 1, low: close - 1, close, volume: 1 });

describe('SlotAxis', () => {
    test('in bars mode the times are the bars’ and pane 0 has candles', () => {
        const axis = new SlotAxis();
        axis.setBars([bar(10), bar(20)]);
        expect(axis.mode).toBe('bars');
        expect(axis.time).toEqual([10, 20]);
        expect(axis.length).toBe(2);
        expect(axis.candles?.length).toBe(2);
        expect(axis.updateBar(bar(30))).toBe('appended');
        expect(axis.updateBar(bar(30, 101))).toBe('replaced');
        expect(axis.time).toEqual([10, 20, 30]);
    });

    test('in times mode there is one slot a time and no candles, and the bars are emptied', () => {
        const bars = new BarSeries();
        const axis = new SlotAxis(bars);
        axis.setBars([bar(10)]);
        axis.setTimes([5, 7, 30]);
        expect(axis.mode).toBe('times');
        expect(axis.time).toEqual([5, 7, 30]);
        expect(axis.candles).toBeNull();
        expect(bars.length).toBe(0);
        expect(axis.appendTime(40)).toBe('appended');
        expect(axis.appendTime(40)).toBe('unchanged');
        expect(axis.time).toEqual([5, 7, 30, 40]);
    });

    test('switching back to bars leaves no times behind', () => {
        const axis = new SlotAxis();
        axis.setTimes([1, 2, 3]);
        axis.setBars([bar(100)]);
        expect(axis.mode).toBe('bars');
        expect(axis.time).toEqual([100]);
        axis.setTimes([]);
        expect(axis.length).toBe(0);
        expect(axis.mode).toBe('times');
    });

    test('the time array is kept, so readers holding it see appends', () => {
        const axis = new SlotAxis();
        axis.setTimes([1]);
        const held = axis.time;
        axis.appendTime(2);
        expect(held).toEqual([1, 2]);
    });

    test('each mode refuses the other’s live update, naming what to call', () => {
        const axis = new SlotAxis();
        axis.setTimes([1]);
        expect(() => axis.updateBar(bar(2))).toThrow('set from times, so it takes no bars');
        axis.setBars([bar(1)]);
        expect(() => axis.appendTime(2)).toThrow('set from bars, so it takes no bare times');
    });

    test('times must be finite and strictly ascending, and a refused set changes nothing', () => {
        const axis = new SlotAxis();
        axis.setTimes([1, 2]);
        expect(() => axis.setTimes([1, 1])).toThrow('strictly ascending; time 1 (1) is not after time 0 (1)');
        expect(() => axis.setTimes([1, Number.NaN])).toThrow('Time 1 is NaN');
        expect(axis.time).toEqual([1, 2]);
        expect(() => axis.appendTime(0)).toThrow('Appended time 0 is before the last slot’s time 2');
        expect(() => axis.appendTime(Infinity)).toThrow('finite time');
    });
});

describe('mergeTimes', () => {
    test('merges sets into one ascending list of distinct times', () => {
        const a = [{ time: 1 }, { time: 4 }, { time: 4 }, { time: 9 }];
        const b = [{ time: 2 }, { time: 4 }, { time: 10 }];
        const c = [{ time: 0 }];
        expect(mergeTimes([a, b, c])).toEqual([0, 1, 2, 4, 9, 10]);
    });

    test('handles no sets, empty sets and a single set', () => {
        expect(mergeTimes([])).toEqual([]);
        expect(mergeTimes([[], []])).toEqual([]);
        expect(mergeTimes([[{ time: 3 }, { time: 5 }]])).toEqual([3, 5]);
    });

    test('refuses a set out of order or with a time that is not finite, naming the set and point', () => {
        expect(() => mergeTimes([[{ time: 1 }], [{ time: 5 }, { time: 2 }]])).toThrow('Set 1 is not in ascending time order: point 1 at 2');
        expect(() => mergeTimes([[{ time: Number.NaN }]])).toThrow('Point 0 of set 0 has time NaN');
    });

    test('agrees with a sort of every time on random sets', () => {
        const random = parkMiller(7);
        const sets = Array.from({ length: 5 }, () => {
            let time = 0;
            return Array.from({ length: 200 }, () => ({ time: (time += Math.floor(random() * 3)) }));
        });
        const expected = [...new Set(sets.flat().map((point) => point.time))].sort((x, y) => x - y);
        expect(mergeTimes(sets)).toEqual(expected);
    });
});
