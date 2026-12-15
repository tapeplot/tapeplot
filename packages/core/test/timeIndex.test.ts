import { describe, expect, test } from 'bun:test';
import { TimeIndex, carryIndex, type TimeMapping } from '../src/timeIndex';

// Three one-minute bars, an overnight gap, then two more.
const times = [1000, 1060, 1120, 50_000, 50_060];
const index = new TimeIndex(times, 60);

describe('TimeIndex', () => {
    test('a time inside a bar lands on that bar', () => {
        expect(index.indexOf(1000)).toBe(0);
        expect(index.indexOf(1059)).toBe(0);
        expect(index.indexOf(1060)).toBe(1);
        expect(index.indexOf(1125)).toBe(2);
    });

    test('a time in a session gap stays on the last bar before the gap', () => {
        expect(index.indexOf(30_000)).toBe(2);
        expect(index.indexOf(50_000)).toBe(3);
    });

    test('times outside the data are extrapolated by the bar interval', () => {
        expect(index.indexOf(50_060 + 120)).toBe(6);
        expect(index.indexOf(50_060 + 30)).toBe(4.5);
        expect(index.indexOf(1000 - 90)).toBe(-1.5);
    });

    test('timeOf inverts indexOf at bar opens and beyond the ends', () => {
        for (let i = 0; i < times.length; i++) expect(index.timeOf(i)).toBe(times[i]!);
        expect(index.timeOf(6)).toBe(50_060 + 120);
        expect(index.timeOf(-2)).toBe(1000 - 120);
    });

    test('append extends the index and rejects a bar that is not newer', () => {
        const growing = new TimeIndex([1000, 1060], 60);
        growing.append(1120);
        expect(growing.length).toBe(3);
        expect(growing.indexOf(1120)).toBe(2);
        expect(() => growing.append(1120)).toThrow('not after the last bar');
    });

    test('rejects empty, unordered and zero-interval input', () => {
        expect(() => new TimeIndex([], 60)).toThrow('at least one bar');
        expect(() => new TimeIndex([1000, 1000], 60)).toThrow('strictly ascending');
        expect(() => new TimeIndex([1000], 0)).toThrow('positive');
    });
});

describe('the bar a time falls in', () => {
    test('inside the data it is the bar that contains the time, gaps included', () => {
        expect(index.barAt(1000)).toBe(0);
        expect(index.barAt(1119.5)).toBe(1);
        expect(index.barAt(30_000)).toBe(2);
        expect(index.barAt(50_059)).toBe(3);
    });

    test('outside the data it is the whole slot of one bar interval the time would open in', () => {
        expect(index.barAt(999)).toBe(-1);
        expect(index.barAt(1000 - 61)).toBe(-2);
        expect(index.barAt(50_120)).toBe(5);
        expect(index.barAt(50_179)).toBe(5);
    });

    test('a time that is not finite is refused', () => {
        expect(() => index.barAt(Number.NaN)).toThrow('A time must be a finite number of seconds, got NaN');
    });
});

/** A chart's mapping from its time index, as a viewport gives it. */
const mapping = (timeIndex: TimeIndex): TimeMapping => ({
    indexToTime: (i) => timeIndex.timeOf(i),
    timeToIndex: (time) => timeIndex.indexOf(time)
});
const noBars: TimeMapping = { indexToTime: () => null, timeToIndex: () => null };

describe('carrying a bar index to another chart', () => {
    // One-minute bars from 09:30 and the same minutes as five-minute bars.
    const minutes = new TimeIndex(
        Array.from({ length: 30 }, (_, i) => 34_200 + i * 60),
        60
    );
    const fives = new TimeIndex(
        Array.from({ length: 6 }, (_, i) => 34_200 + i * 300),
        300
    );

    test('between charts of one interval an index carries over unchanged, fraction and all', () => {
        const shifted = new TimeIndex(
            Array.from({ length: 40 }, (_, i) => 34_200 - 10 * 60 + i * 60),
            60
        );
        expect(carryIndex(4.25, mapping(minutes), mapping(shifted))).toBe(14.25);
        expect(carryIndex(-2.5, mapping(minutes), mapping(shifted))).toBe(7.5);
    });

    test('to a longer interval an index lands in the bar that contains its time', () => {
        expect(carryIndex(7, mapping(minutes), mapping(fives))).toBe(1);
        expect(carryIndex(7.5, mapping(minutes), mapping(fives))).toBe(1.5);
        expect(carryIndex(2, mapping(fives), mapping(minutes))).toBe(10);
    });

    test('a chart without bars gives nothing to carry', () => {
        expect(carryIndex(3, noBars, mapping(minutes))).toBeNull();
        expect(carryIndex(3, mapping(minutes), noBars)).toBeNull();
    });

    test('an index that is not finite is refused', () => {
        expect(() => carryIndex(Number.POSITIVE_INFINITY, mapping(minutes), mapping(fives))).toThrow('A bar index must be a finite number');
    });
});
