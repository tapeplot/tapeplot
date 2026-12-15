import { describe, expect, test } from 'bun:test';
import { anchorSlot, slotOpenTime } from '../src/drawingAnchors';

const DAY = 86_400;
const HOUR = 3_600;
const T = 1_800_000_000 - (1_800_000_000 % DAY);

/** Hourly bars over three trading days of 09:00 to 15:00, with a gap each night. */
const hourly: number[] = [];
for (let day = 0; day < 3; day++) for (let hour = 9; hour <= 15; hour++) hourly.push(T + day * DAY + hour * HOUR);
/** The daily bars of the same days, each opening at midnight. */
const daily = [T, T + DAY, T + 2 * DAY];

describe('where an anchor sits on a chart', () => {
    test('on the interval it was drawn on, it sits on its own bar', () => {
        hourly.forEach((time, slot) => expect(anchorSlot(time, HOUR, HOUR, hourly)).toBe(slot));
    });

    test('on a coarser chart, it sits on the bar that contains it', () => {
        expect(anchorSlot(T + 9 * HOUR, HOUR, DAY, daily)).toBe(0);
        expect(anchorSlot(T + DAY + 15 * HOUR, HOUR, DAY, daily)).toBe(1);
        expect(anchorSlot(T + 2 * DAY + 12 * HOUR, HOUR, DAY, daily)).toBe(2);
    });

    test('on a finer chart, it sits on the first bar at or after it', () => {
        // A daily anchor at midnight sits on that day's first hourly bar, not the last bar of the day before.
        expect(anchorSlot(T + DAY, DAY, HOUR, hourly)).toBe(7);
        expect(anchorSlot(T + 2 * DAY, DAY, HOUR, hourly)).toBe(14);
        // Midnight of the first day is before the first loaded bar (09:00), so it is on the axis carried back at the
        // chart's interval: nine slots before it. Whether bars were traded in between is not known until they load.
        expect(anchorSlot(T, DAY, HOUR, hourly)).toBe(-9);
    });

    test('an anchor before the first loaded bar sits on a slot before it, and nothing throws', () => {
        expect(anchorSlot(T + 9 * HOUR - HOUR, HOUR, HOUR, hourly)).toBe(-1);
        expect(anchorSlot(T + 9 * HOUR - 10 * HOUR, HOUR, HOUR, hourly)).toBe(-10);
        // Part of an interval back rounds down on a coarser or equal chart, up on a finer one.
        expect(anchorSlot(T + 9 * HOUR - 90 * 60, HOUR, HOUR, hourly)).toBe(-2);
        expect(anchorSlot(T + 9 * HOUR - 90 * 60, DAY, HOUR, hourly)).toBe(-1);
        expect(anchorSlot(T - 400 * DAY, DAY, DAY, daily)).toBe(-400);
    });

    test('a future anchor keeps its slot until bars arrive, then sits on the bar holding its time', () => {
        const last = hourly.length - 1;
        // Placed three slots past the last bar, on an axis carried on at one hour a slot.
        const time = slotOpenTime(last + 3, HOUR, hourly);
        expect(time).toBe(hourly[last]! + 3 * HOUR);
        expect(anchorSlot(time, HOUR, HOUR, hourly)).toBe(last + 3);
        // One bar arrives an hour later, with no gap: the anchor keeps its slot.
        const oneMore = [...hourly, hourly[last]! + HOUR];
        expect(anchorSlot(time, HOUR, HOUR, oneMore)).toBe(last + 3);
        // The day closes and the next bars open the following morning: the anchor's time, 18:00, is in the night, so it
        // sits on the last bar at or before it, the day's last, earlier on the axis than the slot it was placed on.
        const nextMorning = T + 3 * DAY + 9 * HOUR;
        const withNight = [...hourly, nextMorning, nextMorning + HOUR, nextMorning + 2 * HOUR, nextMorning + 3 * HOUR];
        expect(anchorSlot(time, HOUR, HOUR, withNight)).toBe(last);
    });

    test('slot open times carry on at the interval both ways and are whole seconds', () => {
        expect(slotOpenTime(0, HOUR, hourly)).toBe(hourly[0]!);
        expect(slotOpenTime(-2, HOUR, hourly)).toBe(hourly[0]! - 2 * HOUR);
        expect(slotOpenTime(hourly.length, HOUR, hourly)).toBe(hourly[hourly.length - 1]! + HOUR);
        expect(slotOpenTime(1, 0.5, [10])).toBe(11);
        expect(() => slotOpenTime(0.5, HOUR, hourly)).toThrow(/whole/);
        expect(() => anchorSlot(T, HOUR, HOUR, [])).toThrow(/slots/);
        expect(() => anchorSlot(Number.NaN, HOUR, HOUR, hourly)).toThrow(/finite/);
    });

    test('a slot’s open time maps back to that slot, inside and outside the bars', () => {
        for (let slot = -20; slot < hourly.length + 20; slot++) {
            expect(anchorSlot(slotOpenTime(slot, HOUR, hourly), HOUR, HOUR, hourly)).toBe(slot);
        }
    });
});
