import { describe, expect, test } from 'bun:test';
import { PaneStack } from '../src/paneStack';
import { autoScale } from '../src/priceScale';
import { crosshairReading, lastReading, levelSpan, paneValueAt, seriesBox } from '../src/seriesReadouts';
import { SlotAxis } from '../src/slotAxis';
import { TimeIndex } from '../src/timeIndex';
import type { Bar } from '../src/types';

/** Bars one minute apart around 100, 101, 102…, closing half a point above and below by turns. */
function bars(count: number): Bar[] {
    return Array.from({ length: count }, (_, i) => ({
        time: 1_700_000_000 + i * 60,
        open: 100 + i,
        high: 101 + i,
        low: 99 + i,
        close: 100 + i + (i % 2 === 0 ? 0.5 : -0.5),
        volume: 1000 + i
    }));
}

/** A stack over an axis of ten times (no bars), and the axis, to switch modes on. */
function timesStack(): { panes: PaneStack; axis: SlotAxis } {
    const axis = new SlotAxis();
    axis.setTimes(Array.from({ length: 10 }, (_, i) => 1000 + i * 37));
    return { panes: new PaneStack(axis, 2, () => {}), axis };
}

const ALL = { from: -0.5, to: 9.5 };
const line = { color: '#22C7A0', width: 1 };

describe('a chart set from times', () => {
    test('pane 0 fits to its series alone, as there are no candles', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([10, 12, NaN, 20]);
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 10, max: 20 }, 0.1, 0));
    });

    test('percent mode reads 0% at the first value in view of the pane’s first series', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([NaN, NaN, 50, 60, 75]);
        panes.addLine(0, line).setValues([1, 1, 1, 1, 1]);
        panes.setScaleOptions(0, { mode: 'percent' });
        panes.fit(ALL);
        expect(panes.pane(0).scale?.base).toBe(50);
        panes.fit({ from: 3, to: 9.5 });
        expect(panes.pane(0).scale?.base).toBe(60);
    });

    test('a histogram colored by bar direction is refused, when added and when the axis would switch to times', () => {
        const { panes, axis } = timesStack();
        const direction = { colors: { by: 'barDirection' as const, up: '#0f0', down: '#f00' } };
        expect(() => panes.addHistogram(0, direction)).toThrow('cannot color its columns by bar direction');
        const single = panes.addHistogram(0, { colors: { by: 'single', color: '#888' } });
        expect(() => single.setStyle(direction)).toThrow('cannot color its columns by bar direction');
        axis.setBars(bars(3));
        single.setStyle(direction);
        expect(() => panes.assertTimesFit()).toThrow('cannot color its columns by bar direction');
    });

    test('time-stamped points go on the slots of the times', () => {
        const { panes } = timesStack();
        const handle = panes.addLine(0, line);
        handle.setPoints([
            { time: 1000, value: 1 },
            { time: 1000 + 3 * 37, value: 4 }
        ]);
        const values = panes.pane(0).series[0]!;
        expect(values.kind === 'line' && Array.from(values.values.values)).toEqual([1, NaN, NaN, 4, NaN, NaN, NaN, NaN, NaN, NaN]);
    });

    test('resetScales forgets every fitted scale, so nothing fitted to the old axis is kept', () => {
        const { panes } = timesStack();
        const band = panes.addHistogram(0, { colors: { by: 'single', color: '#888' }, band: { top: 0.8, bottom: 1 } });
        band.setValues([1, 2, 3]);
        panes.addLine(0, line).setValues([1, 2, 3]);
        panes.fit(ALL);
        expect(panes.pane(0).scale).not.toBeNull();
        expect(panes.pane(0).series[0]!.ownScale).not.toBeNull();
        panes.resetScales();
        expect(panes.pane(0).scale).toBeNull();
        expect(panes.pane(0).series[0]!.ownScale).toBeNull();
    });
});

describe('series in a band', () => {
    test('take no part in the pane’s fit and are fitted alone, filling their band', () => {
        const axis = new SlotAxis();
        axis.setBars(bars(10));
        const panes = new PaneStack(axis, 2, () => {});
        const volume = panes.addHistogram(0, {
            colors: { by: 'barDirection', up: '#0f0', down: '#f00' },
            band: { top: 0.75, bottom: 1 }
        });
        volume.setValues(Array.from({ length: 10 }, (_, i) => 1_000_000 + i * 1000));
        panes.fit(ALL);
        const candlesOnly = autoScale('linear', { min: 99, max: 110 }, 0.1, 0);
        expect(panes.pane(0).scale).toEqual(candlesOnly);
        expect(panes.pane(0).series[0]!.ownScale).toEqual(autoScale('linear', { min: 0, max: 1_009_000 }, 0, 0));
    });

    test('band values never turn a log pane linear, and a series leaving its band can', () => {
        const axis = new SlotAxis();
        axis.setBars(bars(3));
        const panes = new PaneStack(axis, 2, () => {});
        panes.setScaleOptions(0, { mode: 'log' });
        const band = panes.addLine(0, { ...line, band: { top: 0, bottom: 0.2 } });
        band.setValues([-5, 0, 5]);
        expect(panes.drawnMode(0, ALL)).toBe('log');
        band.setStyle(line);
        expect(panes.drawnMode(0, ALL)).toBe('linear');
    });

    test('a band must lie within the pane, top above bottom', () => {
        const { panes } = timesStack();
        expect(() => panes.addLine(0, { ...line, band: { top: 0.5, bottom: 0.5 } })).toThrow('band');
        expect(() => panes.addArea(0, { ...line, fill: '#000', band: { top: -0.1, bottom: 0.5 } })).toThrow('band');
    });
});

describe('pane options added for formats, padding and fixed heights', () => {
    test('padding and a format are kept, copied out and validated', () => {
        const { panes } = timesStack();
        panes.setScaleOptions(0, { padding: { above: 0.2, below: 0.05 }, format: { kind: 'percent', decimals: 1 } });
        const options = panes.scaleOptions(0);
        expect(options.padding).toEqual({ above: 0.2, below: 0.05 });
        expect(options.format).toEqual({ kind: 'percent', decimals: 1 });
        options.padding!.above = 0.9;
        expect(panes.scaleOptions(0).padding).toEqual({ above: 0.2, below: 0.05 });
        expect(() => panes.setScaleOptions(0, { padding: { above: 0.6, below: 0.4 } })).toThrow('together below 1');
        expect(() => panes.setScaleOptions(0, { format: { kind: 'compact', decimals: 1.5 } })).toThrow('Pane 0');
    });

    test('the default options are unchanged when no addition is used', () => {
        const { panes } = timesStack();
        expect(panes.scaleOptions(0)).toEqual({ mode: 'linear', range: 'auto', fitScene: true, decimals: 2 });
    });

    test('padding sets how much room the fit leaves above and below', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([0, 100]);
        panes.setScaleOptions(0, { padding: { above: 0.25, below: 0 } });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 0, max: 100 }, { above: 0.25, below: 0 }, 0));
    });

    test('a floor is kept and validated, and changes neither the fit nor the padding', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([15_000, 125_000]);
        panes.setScaleOptions(0, { padding: { above: 0.08, below: 0.26 } });
        panes.fit(ALL);
        const without = panes.pane(0).scale;
        panes.setScaleOptions(0, { floor: 0 });
        expect(panes.scaleOptions(0).floor).toBe(0);
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(without);
        // The padding reaches below zero, as on a chart with a volume strip under the candles.
        expect(without!.min).toBeLessThan(0);
        for (const floor of [Number.NaN, Infinity, -Infinity]) {
            expect(() => panes.setScaleOptions(0, { floor })).toThrow(`Pane 0: floor must be a finite number, got ${floor}`);
        }
        expect(panes.scaleOptions(0).floor).toBe(0);
        panes.setScaleOptions(0, { floor: undefined });
        expect(panes.scaleOptions(0).floor).toBeUndefined();
        // Harmless on a log scale, where every value is above zero.
        panes.setScaleOptions(0, { mode: 'log', floor: 0 });
        expect(panes.scaleOptions(0)).toMatchObject({ mode: 'log', floor: 0 });
    });

    test('fixed heights are set, read and replaced with the weights at once', () => {
        const { panes } = timesStack();
        panes.addPane(1);
        panes.setFixedHeight(1, 84);
        expect(panes.fixedHeights()).toEqual([null, 84]);
        panes.setSizes([2, 1], [null, 120]);
        expect(panes.weights()).toEqual([2, 1]);
        expect(panes.fixedHeights()).toEqual([null, 120]);
        expect(() => panes.setSizes([2, 1], [null])).toThrow('2 panes, but 1 fixed heights');
        expect(() => panes.setFixedHeight(1, -3)).toThrow('Pane 1 needs a positive, finite height');
        panes.setFixedHeight(1, null);
        expect(panes.pane(1).height).toBeNull();
    });
});

describe('styles added to series and levels', () => {
    test('line options are checked, naming what is wrong', () => {
        const { panes } = timesStack();
        expect(() => panes.addLine(0, { ...line, gaps: 'bridge' as never })).toThrow('gaps');
        expect(() => panes.addLine(0, { ...line, crosshairDot: { radius: 0 } })).toThrow('radius');
        expect(() => panes.addLine(0, { ...line, lastValue: { title: 'DEMO' } })).toThrow('tag');
        expect(() => panes.addArea(0, { ...line, fill: '#000', belowBase: { color: '#f00', fill: '#f00' } })).toThrow('base');
        expect(() => panes.addArea(0, { ...line, fill: { top: '#000' } as never })).toThrow('fill');
    });

    test('levels take four styles, a width, a title and a span; a bad one is refused and existing ones still work', () => {
        const { panes } = timesStack();
        for (const style of ['solid', 'dashed', 'dotted', 'longDashed'] as const) panes.addLevel(0, { price: 1, color: '#fff', style });
        expect(() => panes.addLevel(0, { price: 1, color: '#fff', style: 'wavy' as never })).toThrow(
            'use solid, dashed, dotted or longDashed'
        );
        expect(() => panes.addLevel(0, { price: 1, color: '#fff', style: 'solid', width: 0 })).toThrow('width');
        expect(() => panes.addLevel(0, { price: 1, color: '#fff', style: 'solid', from: 20, to: 10 })).toThrow('to');
        panes.addLevel(0, { price: 1, color: '#fff', style: 'dotted', width: 2, title: 'Pivot', from: 10, to: 20 });
        expect(panes.pane(0).levels).toHaveLength(5);
    });
});

describe('read-outs of series and levels', () => {
    test('a series’ last value and its color, by kind', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([1, 2, NaN]);
        panes.addArea(0, { ...line, fill: '#000', base: 5, belowBase: { color: '#f00', fill: '#f00' } }).setValues([9, 3]);
        panes.addHistogram(0, { colors: { by: 'sign', above: '#0f0', below: '#f00' } }).setValues([1, -2]);
        panes.addRange(0, { fill: '#000' }).setValues([1], [2]);
        panes.addLine(0, line);
        const [first, area, histogram, range, empty] = panes.pane(0).series;
        expect(lastReading(first!, null)).toEqual({ value: 2, color: '#22C7A0' });
        expect(lastReading(area!, null)).toEqual({ value: 3, color: '#f00' });
        expect(lastReading(histogram!, null)).toEqual({ value: -2, color: '#f00' });
        expect(lastReading(range!, null)).toBeNull();
        expect(lastReading(empty!, null)).toBeNull();
    });

    test('a histogram by bar direction takes the color of the bar at its last value', () => {
        const axis = new SlotAxis();
        axis.setBars(bars(4));
        const panes = new PaneStack(axis, 2, () => {});
        panes.addHistogram(0, { colors: { by: 'barDirection', up: 'up', down: 'down' } }).setValues([1, 2, 3, NaN]);
        // Bar 2 closes above its open.
        expect(lastReading(panes.pane(0).series[0]!, axis.candles)).toEqual({ value: 3, color: 'up' });
    });

    test('the crosshair dot sits on the joined line inside a gap, and on nothing for a broken one', () => {
        const { panes } = timesStack();
        panes.addLine(0, { ...line, gaps: 'join', crosshairDot: { radius: 3 } }).setValues([0, NaN, 10]);
        panes.addLine(0, { ...line, crosshairDot: { radius: 3 } }).setValues([0, NaN, 10]);
        panes.addLine(0, line).setValues([0, NaN, 10]);
        const [joined, broken, plain] = panes.pane(0).series;
        expect(crosshairReading(joined!, 1)).toEqual({ value: 5, color: '#22C7A0' });
        expect(crosshairReading(broken!, 1)).toBeNull();
        expect(crosshairReading(plain!, 0)).toBeNull();
    });

    test('the keyboard reads a bar’s close, or on a chart set from times the first series with a value there', () => {
        const { panes, axis } = timesStack();
        panes.addHistogram(0, { colors: { by: 'single', color: '#888' } }).setValues([7, 7, 7, 7]);
        panes.addLine(0, { ...line, band: { top: 0.5, bottom: 1 } }).setValues([8, 8, 8, 8]);
        panes.addLine(0, { ...line, gaps: 'join' }).setValues([0, NaN, 10]);
        panes.addLine(0, line).setValues([NaN, NaN, NaN, 4]);
        const pane = panes.pane(0);
        expect(paneValueAt(pane, null, 1)).toBe(5);
        expect(paneValueAt(pane, null, 3)).toBe(4);
        expect(paneValueAt(pane, null, 5)).toBeNull();
        axis.setBars(bars(4));
        expect(paneValueAt(pane, axis.candles, 1)).toBe(100.5);
    });

    test('a series sits on the pane’s scale, or within its band on its own', () => {
        const { panes } = timesStack();
        panes.addLine(0, line).setValues([1, 2]);
        panes.addLine(0, { ...line, band: { top: 0.5, bottom: 1 } }).setValues([10, 20]);
        const [onPane, inBand] = panes.pane(0).series;
        expect(seriesBox(inBand!, null, 200)).toBeNull();
        panes.fit(ALL);
        const scale = panes.pane(0).scale!;
        expect(seriesBox(onPane!, scale, 200)).toEqual({ scale, top: 0, height: 200 });
        expect(seriesBox(inBand!, scale, 200)).toEqual({ scale: inBand!.ownScale!, top: 100, height: 100 });
    });

    test('a bounded level runs between its slots, clamped to the data, and is gone wholly out of view', () => {
        const times = [100, 200, 300, 400, 500];
        const slots = new TimeIndex(times, 100);
        // Ten pixels a slot, slot 0 centered at x = 5.
        const view = { from: -0.5, slotWidth: 10 };
        const level = { price: 1, color: '#fff', style: 'solid' as const };
        expect(levelSpan(level, slots, view, 50)).toEqual({ left: null, right: null });
        expect(levelSpan({ ...level, from: 200, to: 400 }, slots, view, 50)).toEqual({ left: 15, right: 35 });
        expect(levelSpan({ ...level, from: 0, to: 9999 }, slots, view, 50)).toEqual({ left: 5, right: 45 });
        expect(levelSpan({ ...level, from: 300 }, slots, view, 50)).toEqual({ left: 25, right: null });
        expect(levelSpan({ ...level, to: 200 }, slots, { from: 3, slotWidth: 10 }, 50)).toBeNull();
        expect(levelSpan({ ...level, from: 400 }, slots, { from: -10, slotWidth: 10 }, 50)).toBeNull();
        expect(levelSpan({ ...level, from: 400 }, null, view, 50)).toBeNull();
    });
});
