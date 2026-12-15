import { describe, expect, test } from 'bun:test';
import { PaneStack } from '../src/paneStack';
import { SlotAxis } from '../src/slotAxis';
import type { Bar, UnixSeconds } from '../src/types';
import { placePoints, slotValue } from '../src/valueSeries';
import { parkMiller } from './seededRandom';

const line = { color: '#22C7A0', width: 1 };

const bar = (time: UnixSeconds, close = 100): Bar => ({ time, open: 100, high: 102, low: 98, close, volume: 1 });
const barsAt = (times: readonly UnixSeconds[]): Bar[] => times.map((time) => bar(time));

function stack(): { panes: PaneStack; axis: SlotAxis } {
    const axis = new SlotAxis();
    return { panes: new PaneStack(axis, 2, () => {}), axis };
}

/** The values of the first series of pane 0, as drawn. */
function drawn(panes: PaneStack, series = 0): number[] {
    const entry = panes.pane(0).series[series];
    if (!entry || !('values' in entry)) throw new Error(`Pane 0 has no single-line series at ${series}`);
    return Array.from(entry.values.values);
}

describe('time-stamped points and the time axis', () => {
    test('points set before the bars land on the bars once they come, and follow the bars when they are replaced', () => {
        const { panes } = stack();
        const handle = panes.addLine(0, line);
        handle.setPoints([
            { time: 120, value: 1 },
            { time: 250, value: 2 },
            { time: 400, value: 3 }
        ]);
        expect(drawn(panes)).toEqual([]);
        panes.setBars(barsAt([100, 200, 300, 400]));
        expect(drawn(panes)).toEqual([1, 2, NaN, 3]);
        // Earlier history arrives: the same points sit on other indexes now, still on their times.
        panes.setBars(barsAt([0, 60, 100, 200, 300, 400]));
        expect(drawn(panes)).toEqual([NaN, NaN, 1, 2, NaN, 3]);
        // And the same on an axis set from times.
        panes.setTimes([110, 240, 260]);
        expect(drawn(panes)).toEqual([1, 2, 3]);
    });

    test('a series set from plain values keeps its indexes when the bars are replaced', () => {
        const { panes } = stack();
        panes.setBars(barsAt([100, 200, 300]));
        panes.addLine(0, line).setValues([1, 2, 3]);
        panes.setBars(barsAt([0, 100, 200, 300]));
        expect(drawn(panes)).toEqual([1, 2, 3]);
    });

    test('setValues forgets the points, so replacing the bars leaves its values where they were', () => {
        const { panes } = stack();
        panes.setBars(barsAt([100, 200]));
        const handle = panes.addLine(0, line);
        handle.setPoints([{ time: 200, value: 5 }]);
        handle.setValues([7, 8]);
        panes.setBars(barsAt([0, 100, 200]));
        expect(drawn(panes)).toEqual([7, 8]);
    });

    test('a live slot places only the new slot and the one before, and agrees with placing every point', () => {
        const random = parkMiller(29);
        for (let round = 0; round < 20; round++) {
            const { panes } = stack();
            const times: UnixSeconds[] = [];
            let time = 1000;
            for (let i = 0; i < 5; i++) times.push((time += 60));
            const points: { time: UnixSeconds; value: number }[] = [];
            let at = 1000;
            for (let i = 0; i < 120; i++) {
                at += Math.floor(random() * 90) + 1;
                points.push({ time: at, value: Math.round(random() * 100) });
            }
            const byBars = round % 2 === 0;
            if (byBars) panes.setBars(barsAt(times));
            else panes.setTimes(times);
            panes.addLine(0, line).setPoints(points);
            for (let i = 0; i < 60; i++) {
                time += 30 + Math.floor(random() * 90);
                times.push(time);
                expect(byBars ? panes.updateBar(bar(time)) : panes.appendTime(time)).toBe('appended');
                const whole = placePoints(
                    points.map((point) => point.time),
                    points.map((point) => point.value),
                    times
                );
                expect(drawn(panes), `after slot ${times.length}`).toEqual(whole);
            }
            // An update to the last bar, not a new one, places nothing again.
            if (byBars) expect(panes.updateBar(bar(time, 101))).toBe('replaced');
        }
    });

    test('a value set by index stays with its bar’s time, is dropped with its bar, and one past the end waits for its bar', () => {
        const { panes } = stack();
        panes.setBars(barsAt([100, 200, 300]));
        const handle = panes.addLine(0, line);
        handle.setPoints([
            { time: 100, value: 1 },
            { time: 200, value: 2 },
            { time: 300, value: 3 }
        ]);
        handle.setValue(1, 20);
        handle.setValue(4, 50);
        expect(drawn(panes)).toEqual([1, 20, 3, NaN, 50]);
        // Earlier history: the edit moves with time 200, the one past the end keeps its index while there is no bar there.
        panes.setBars(barsAt([0, 100, 200, 300]));
        expect(drawn(panes)).toEqual([NaN, 1, 20, 3, 50]);
        // A bar arrives at index 4: the waiting value takes that bar's time and stays on it from now on.
        panes.updateBar(bar(400));
        expect(drawn(panes)).toEqual([NaN, 1, 20, 3, 50]);
        panes.setBars(barsAt([-100, 0, 100, 200, 300, 400]));
        expect(drawn(panes)).toEqual([NaN, NaN, 1, 20, 3, 50]);
        // Bars without 200 drop its edit, and the point at 200 is gone with the bar too.
        panes.setBars(barsAt([100, 300, 400]));
        expect(drawn(panes)).toEqual([2, 3, 50]);
        panes.setBars(barsAt([100, 200, 300, 400]));
        expect(drawn(panes)).toEqual([1, 2, 3, 50]);
    });

    test('a range series keeps both lines of points and places them again together', () => {
        const { panes } = stack();
        const handle = panes.addRange(0, { fill: '#0003' });
        handle.setPoints([
            { time: 150, first: 1, second: 2 },
            { time: 300, first: 3, second: 4 }
        ]);
        panes.setBars(barsAt([100, 200, 300]));
        panes.setBars(barsAt([0, 100, 200, 300]));
        const entry = panes.pane(0).series[0];
        if (!entry || entry.kind !== 'range') throw new Error('Expected a range series');
        expect(Array.from(entry.first.values)).toEqual([NaN, 1, NaN, 3]);
        expect(Array.from(entry.second.values)).toEqual([NaN, 2, NaN, 4]);
    });

    test('points on a log pane are accepted at or below zero, and turn it linear once they are on a slot', () => {
        const { panes } = stack();
        panes.setBars(barsAt([100, 200]));
        panes.setScaleOptions(0, { mode: 'log' });
        const handle = panes.addLine(0, line);
        handle.setPoints([{ time: 50, value: -1 }]);
        expect(drawn(panes)).toEqual([NaN, NaN]);
        expect(panes.drawnMode(0, { from: 0, to: 1 })).toBe('log');
        panes.setBars(barsAt([50, 100, 200]));
        expect(drawn(panes)).toEqual([-1, NaN, NaN]);
        expect(panes.drawnMode(0, { from: 0, to: 2 })).toBe('linear');
    });

    test('slotValue takes the last point inside a slot, or a gap', () => {
        const times = [10, 20, 25, 40];
        const values = [1, 2, 3, 4];
        expect(slotValue(times, values, 20, 30)).toBe(3);
        expect(slotValue(times, values, 26, 40)).toBeNaN();
        expect(slotValue(times, values, 40, Infinity)).toBe(4);
        expect(slotValue(times, values, 0, 10)).toBeNaN();
    });
});
