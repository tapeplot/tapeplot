import { describe, expect, test } from 'bun:test';
import { BarSeries } from '../src/barSeries';
import { PRICE_MARGIN, PaneStack } from '../src/paneStack';
import { paneLabel, paneTicks } from '../src/priceFormat';
import { autoScale, scaleToY } from '../src/priceScale';
import { buildScene } from '../src/scene';
import type { Bar } from '../src/types';

/** Bars one minute apart, closing at 100, 101, 102…, each spanning a point either side of its close. */
function bars(count: number): Bar[] {
    return Array.from({ length: count }, (_, i) => ({
        time: 1_700_000_000 + i * 60,
        open: 100 + i,
        high: 101 + i,
        low: 99 + i,
        close: 100 + i,
        volume: 1000 + i
    }));
}

/** A stack over `count` bars, counting how often it asks to be redrawn. */
function stack(count = 10): { panes: PaneStack; series: BarSeries; changes: () => number } {
    const series = new BarSeries();
    series.setBars(bars(count));
    let changes = 0;
    const panes = new PaneStack(series, 2, () => changes++);
    return { panes, series, changes: () => changes };
}

const line = { color: '#22C7A0', width: 1 };
/** The whole of ten bars, as the renderer passes it: bar indexes from the left edge to the right. */
const ALL = { from: -0.5, to: 9.5 };

describe('panes', () => {
    test('pane 0 always exists; panes are added below and removing one moves the ones below it up', () => {
        const { panes } = stack();
        expect(panes.count).toBe(1);
        expect(panes.addPane(0.5)).toBe(1);
        expect(panes.addPane(0.25)).toBe(2);
        const lower = panes.addLine(2, line);
        expect(lower.pane()).toBe(2);
        panes.removePane(1);
        expect(panes.count).toBe(2);
        expect(lower.pane()).toBe(1);
        expect(panes.panes.map((pane) => pane.weight)).toEqual([1, 0.25]);
        expect(() => panes.removePane(0)).toThrow('Pane 0 is the main pane and cannot be removed');
    });

    test('stable drawing addresses survive a move and can be restored after a removal', () => {
        const { panes, changes } = stack();
        const addresses = () => panes.panes.map((pane) => pane.drawingPane);
        panes.addPane(1);
        panes.addPane(1, 'rsi');
        panes.addPane(1, 'price');
        expect(addresses()).toEqual(['price', null, 'pane:rsi', 'pane:price']);
        panes.movePane(2, 1);
        expect(addresses()).toEqual(['price', 'pane:rsi', null, 'pane:price']);
        const before = changes();
        expect(() => panes.addPane(1, 'rsi')).toThrow(/already exists/);
        expect(() => panes.addPane(1, ' ')).toThrow(/pane.id/);
        expect(changes()).toBe(before);
        panes.removePane(1);
        panes.addPane(1, 'rsi');
        expect(addresses()).toEqual(['price', null, 'pane:price', 'pane:rsi']);
    });

    test('an unknown pane is refused by every method that takes one', () => {
        const { panes } = stack();
        const message = 'Pane 3 does not exist; the chart has 1 pane, from 0 up';
        expect(() => panes.pane(3)).toThrow(message);
        expect(() => panes.removePane(3)).toThrow(message);
        expect(() => panes.setWeight(3, 1)).toThrow(message);
        expect(() => panes.addLine(3, line)).toThrow(message);
        expect(() => panes.addLevel(3, { price: 1, color: '#fff', style: 'solid' })).toThrow(message);
        expect(() => panes.setScene(3, null)).toThrow(message);
        expect(() => panes.setScaleOptions(3, { mode: 'log' })).toThrow(message);
        expect(() => panes.scaleOptions(3)).toThrow(message);
        expect(() => panes.pane(0.5)).toThrow('Pane 0.5 does not exist');
        expect(() => panes.pane(-1)).toThrow('Pane -1 does not exist');
    });

    test('weights must be positive and finite', () => {
        const { panes } = stack();
        expect(() => panes.addPane(0)).toThrow('Pane 1 needs a positive, finite weight, got 0');
        expect(() => panes.setWeight(0, Infinity)).toThrow('Pane 0 needs a positive, finite weight');
        panes.setWeight(0, 3);
        expect(panes.pane(0).weight).toBe(3);
    });

    test('every change asks for a redraw', () => {
        const { panes, changes } = stack();
        const before = changes();
        const pane = panes.addPane(1);
        const handle = panes.addLine(pane, line);
        handle.setValues([1, 2, 3]);
        handle.setValue(3, 4);
        handle.setStyle({ color: '#000000', width: 2 });
        panes.setScaleOptions(pane, { mode: 'percent' });
        handle.remove();
        expect(changes() - before).toBe(7);
    });

    test('a pane moves with everything in it, and the panes between shift by one', () => {
        const { panes, changes } = stack();
        for (const weight of [0.1, 0.2, 0.3]) panes.addPane(weight);
        const moved = panes.addLine(3, line);
        panes.setScaleOptions(3, { decimals: 0 });
        const before = changes();
        panes.movePane(3, 1);
        expect(changes() - before).toBe(1);
        expect(panes.panes.map((pane) => pane.weight)).toEqual([1, 0.3, 0.1, 0.2]);
        expect(moved.pane()).toBe(1);
        expect(panes.scaleOptions(1).decimals).toBe(0);
        panes.movePane(1, 3);
        expect(panes.panes.map((pane) => pane.weight)).toEqual([1, 0.1, 0.2, 0.3]);
        panes.movePane(2, 2);
        expect(changes() - before).toBe(2);
    });

    test('pane 0 neither moves nor gives up its place, and both panes must exist', () => {
        const { panes } = stack();
        panes.addPane(0.5);
        expect(() => panes.movePane(1, 0)).toThrow('Pane 0 is the main pane and stays first; cannot move pane 1 to 0');
        expect(() => panes.movePane(0, 1)).toThrow('Pane 0 is the main pane and stays first; cannot move pane 0 to 1');
        expect(() => panes.movePane(1, 2)).toThrow('Pane 2 does not exist; the chart has 2 panes, from 0 up');
        expect(() => panes.movePane(4, 1)).toThrow('Pane 4 does not exist; the chart has 2 panes, from 0 up');
    });
});

describe('series order', () => {
    test('series are drawn in the order they were added until an order is set', () => {
        const { panes, changes } = stack();
        const first = panes.addLine(0, line);
        const second = panes.addRange(0, { fill: '#112233' });
        const third = panes.addHistogram(0, { colors: { by: 'single', color: '#fff' } });
        const kinds = (): string[] => panes.pane(0).series.map((series) => series.kind);
        expect(kinds()).toEqual(['line', 'range', 'histogram']);
        const before = changes();
        panes.setSeriesOrder(0, [third, first, second]);
        expect(kinds()).toEqual(['histogram', 'line', 'range']);
        expect(changes() - before).toBe(1);
        // The same order again changes nothing and asks for no redraw.
        panes.setSeriesOrder(0, [third, first, second]);
        expect(changes() - before).toBe(1);
        // A series added later still goes on top.
        panes.addArea(0, { color: '#fff', width: 1, fill: '#000' });
        expect(kinds()).toEqual(['histogram', 'line', 'range', 'area']);
    });

    test('an order must name every series of the pane once, and only series of that pane', () => {
        const { panes } = stack();
        const a = panes.addLine(0, line);
        const b = panes.addLine(0, line);
        const pane = panes.addPane(1);
        const elsewhere = panes.addLine(pane, line);
        const other = stack().panes.addLine(0, line);
        expect(() => panes.setSeriesOrder(0, [a])).toThrow('Pane 0 has 2 series, but the order names 1');
        expect(() => panes.setSeriesOrder(0, [a, a])).toThrow('The order for pane 0 names a series more than once');
        expect(() => panes.setSeriesOrder(0, [a, elsewhere])).toThrow('Series 1 in the order for pane 0 is in pane 1');
        expect(() => panes.setSeriesOrder(0, [other, a])).toThrow('Series 0 in the order for pane 0 is not a series of this chart');
        b.remove();
        expect(() => panes.setSeriesOrder(0, [b, a])).toThrow('This line series has been removed');
        panes.setSeriesOrder(0, [a]);
        expect(panes.pane(0).series).toHaveLength(1);
    });
});

describe('series handles', () => {
    test('a handle sets values, live values and points aligned to the bars', () => {
        const { panes, series } = stack();
        const handle = panes.addLine(0, line);
        handle.setValues([1, Number.NaN, 3]);
        const stored = panes.pane(0).series[0];
        if (stored?.kind !== 'line') throw new Error('Expected the line to be stored');
        expect(stored.values.values).toEqual([1, Number.NaN, 3]);
        handle.setValue(5, 6);
        expect(stored.values.values).toEqual([1, Number.NaN, 3, Number.NaN, Number.NaN, 6]);
        handle.setPoints([
            { time: series.time[2]!, value: 7 },
            { time: series.time[4]! + 30, value: 8 }
        ]);
        expect(stored.values.values).toEqual([Number.NaN, Number.NaN, 7, Number.NaN, 8, ...Array<number>(5).fill(Number.NaN)]);
    });

    test('a range handle checks both lines before changing either', () => {
        const { panes } = stack();
        const handle = panes.addRange(0, { fill: '#112233' });
        handle.setValues([3, 4], [1, 2]);
        expect(() => handle.setValues([5, 6], [1, Infinity])).toThrow('infinite values are refused');
        expect(() => handle.setValue(1, 9, -Infinity)).toThrow('infinite values are refused');
        const stored = panes.pane(0).series[0];
        if (stored?.kind !== 'range') throw new Error('Expected the range to be stored');
        expect(stored.first.values).toEqual([3, 4]);
        expect(stored.second.values).toEqual([1, 2]);
        handle.setPoints([{ time: 1_700_000_060, first: 9, second: 8 }]);
        expect(stored.first.values[1]).toBe(9);
        expect(stored.second.values[1]).toBe(8);
    });

    test('styles that cannot be drawn are refused when they are set', () => {
        const { panes } = stack();
        expect(() => panes.addLine(0, { color: '', width: 1 })).toThrow('Line series needs a color for its line');
        expect(() => panes.addLine(0, { color: '#fff', width: 0 })).toThrow('positive, finite line width');
        expect(() => panes.addLine(0, { color: '#fff', width: 1, dash: [0, 0] })).toThrow('dash lengths [0, 0]');
        expect(() => panes.addArea(0, { color: '#fff', width: 1, fill: '#000', base: Number.NaN })).toThrow('base of NaN');
        expect(() => panes.addHistogram(0, { colors: { by: 'sign', above: '#fff', below: '' } })).toThrow('columns below the base');
        expect(() => panes.addRange(0, { fill: '#fff', firstLine: { color: '#fff', width: -1 } })).toThrow("Range series's first line");
        expect(() => panes.addLevel(0, { price: Number.NaN, color: '#fff', style: 'solid' })).toThrow('Level line has a price of NaN');
        const handle = panes.addLine(0, line);
        expect(() => handle.setStyle({ color: '#fff', width: Number.NaN })).toThrow('line width');
        expect(panes.pane(0).series[0]?.style).toEqual(line);
    });

    test('a removed series, a series of a removed pane, and any series of a destroyed stack throw', () => {
        const { panes } = stack();
        const removed = panes.addLine(0, line);
        removed.remove();
        expect(panes.pane(0).series).toHaveLength(0);
        expect(() => removed.setValues([1])).toThrow('This line series has been removed');
        expect(() => removed.pane()).toThrow('This line series has been removed');
        expect(() => removed.remove()).toThrow('This line series has been removed');

        const pane = panes.addPane(1);
        const orphan = panes.addHistogram(pane, { colors: { by: 'single', color: '#fff' } });
        const level = panes.addLevel(pane, { price: 30, color: '#fff', style: 'dashed' });
        panes.removePane(pane);
        expect(() => orphan.setValue(0, 1)).toThrow('The pane of this histogram series has been removed');
        expect(() => level.update({ price: 40, color: '#fff', style: 'dashed' })).toThrow('The pane of this level line has been removed');

        const range = panes.addRange(0, { fill: '#fff' });
        panes.destroy();
        expect(() => range.setValues([1], [0])).toThrow('This viewport has been destroyed');
        expect(() => panes.addPane(1)).toThrow('This viewport has been destroyed');
    });

    test('level lines can be moved and removed', () => {
        const { panes } = stack();
        const level = panes.addLevel(0, { price: 30, color: '#fff', style: 'dashed', axisLabel: true });
        panes.addLevel(0, { price: 70, color: '#fff', style: 'dashed' });
        level.update({ price: 25, color: '#000', style: 'solid' });
        expect(panes.pane(0).levels.map((line) => line.price)).toEqual([25, 70]);
        level.remove();
        expect(panes.pane(0).levels.map((line) => line.price)).toEqual([70]);
        expect(() => level.remove()).toThrow('This level line has been removed');
    });
});

describe('fitting price scales', () => {
    test('auto-fit covers the bars and every series in view, with the margin above and below', () => {
        const { panes } = stack();
        panes.addLine(0, line).setValues([50, 60, 200]);
        panes.fit({ from: 1.5, to: 3.5 });
        // Bars 1 to 4 are in view (101 to 104 at the close, 100 to 105 at the extremes), and line values 60 and 200.
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 60, max: 200 }, PRICE_MARGIN, 0));
    });

    test('a histogram and an area drawn from a base keep the base in view', () => {
        const { panes } = stack();
        const pane = panes.addPane(1);
        panes.addHistogram(pane, { colors: { by: 'single', color: '#fff' } }).setValues([500, 700, 600]);
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toEqual(autoScale('linear', { min: 0, max: 700 }, PRICE_MARGIN, 0));
        const other = panes.addPane(1);
        panes.addArea(other, { color: '#fff', width: 1, fill: '#000', base: 10 }).setValues([20, 30]);
        panes.fit(ALL);
        expect(panes.pane(other).scale).toEqual(autoScale('linear', { min: 10, max: 30 }, PRICE_MARGIN, 0));
    });

    test('a fixed range holds still whatever is in view', () => {
        const { panes } = stack();
        const pane = panes.addPane(1);
        panes.addLine(pane, line).setValues([20, 95, 40]);
        panes.setScaleOptions(pane, { range: { min: 0, max: 100 } });
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toEqual({ mode: 'linear', min: 0, max: 100, base: 0 });
        panes.setScaleOptions(pane, { range: 'auto' });
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toEqual(autoScale('linear', { min: 20, max: 95 }, PRICE_MARGIN, 0));
        expect(() => panes.setScaleOptions(pane, { range: { min: 5, max: 5 } })).toThrow('cannot be fixed to the range 5 to 5');
    });

    test('auto-fit takes in the scene unless that is switched off', () => {
        const { panes } = stack();
        panes.setScene(0, buildScene([{ kind: 'marker', at: { index: 4, price: 300 }, shape: 'circle', radius: 3, fill: '#fff' }]));
        panes.fit(ALL);
        expect(panes.pane(0).scale?.max).toBe(autoScale('linear', { min: 99, max: 300 }, PRICE_MARGIN, 0).max);
        panes.setScaleOptions(0, { fitScene: false });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 99, max: 110 }, PRICE_MARGIN, 0));
        // A scene item out of view does not count.
        panes.setScaleOptions(0, { fitScene: true });
        panes.fit({ from: 6.5, to: 9.5 });
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 105, max: 110 }, PRICE_MARGIN, 0));
    });

    test('with nothing in view a pane keeps its last scale, and has none before it ever had data', () => {
        const { panes } = stack();
        const pane = panes.addPane(1);
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toBeNull();
        panes.addLine(pane, line).setValues([5, 6]);
        panes.fit(ALL);
        const fitted = panes.pane(pane).scale;
        panes.fit({ from: 6.5, to: 9.5 });
        expect(panes.pane(pane).scale).toBe(fitted);
    });

    test('percent mode reads 0% at the first close in view on the main pane, and the first value of the first series elsewhere', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'percent' });
        // Bar 2's slot ends at 2.5, left of the view; bar 3 is the first in it.
        panes.fit({ from: 2.7, to: 6.5 });
        expect(panes.pane(0).scale).toMatchObject({ mode: 'percent', base: 103 });

        const pane = panes.addPane(1);
        panes.setScaleOptions(pane, { mode: 'percent' });
        panes.addLine(pane, line).setValues([Number.NaN, Number.NaN, Number.NaN, 4, 8]);
        panes.addLine(pane, line).setValues([1, 2, 3, 4, 5]);
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toMatchObject({ mode: 'percent', base: 4 });
    });

    test('without a usable base, a percent pane is fitted and reported as linear', () => {
        const { panes } = stack();
        const pane = panes.addPane(1);
        panes.setScaleOptions(pane, { mode: 'percent' });
        const handle = panes.addLine(pane, line);
        handle.setValues([0, 5, 10]);
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toMatchObject({ mode: 'linear' });
        expect(panes.scaleOptions(pane).mode).toBe('percent');
        handle.setValues([2, 5, 10]);
        panes.fit(ALL);
        expect(panes.pane(pane).scale).toMatchObject({ mode: 'percent', base: 2 });
    });

    test('options are copied in and out, and only the ones given change', () => {
        const { panes } = stack();
        const range = { min: 1, max: 2 };
        panes.setScaleOptions(0, { range, decimals: 4 });
        range.max = 50;
        const options = panes.scaleOptions(0);
        expect(options).toEqual({ mode: 'linear', range: { min: 1, max: 2 }, fitScene: true, decimals: 4 });
        if (options.range !== 'auto') options.range.min = -100;
        expect(panes.scaleOptions(0).range).toEqual({ min: 1, max: 2 });
        expect(() => panes.setScaleOptions(0, { decimals: 1.5 })).toThrow('Decimals must be a whole number');
    });
});

describe('log scales', () => {
    /** The mode pane `index` was drawn in by the latest fit, and the one `drawnMode` reports for the same view. */
    const drawn = (panes: PaneStack, index: number): [string | undefined, string] => [
        panes.pane(index).scale?.mode,
        panes.drawnMode(index, ALL)
    ];

    test('a log pane holding anything at or below zero is drawn linear, and log again once it holds nothing of the kind', () => {
        type Undo = () => void;
        const cases: [string, (panes: PaneStack, pane: number) => Undo][] = [
            [
                'a line series value',
                (panes, pane) => {
                    const series = panes.addLine(pane, line);
                    series.setValues([5, -2, 3]);
                    return () => series.setValues([5, 2, 3]);
                }
            ],
            [
                'the base of a histogram with values',
                (panes, pane) => {
                    const series = panes.addHistogram(pane, { colors: { by: 'single', color: '#fff' } });
                    series.setValues([4, 5, 6]);
                    return () => series.setStyle({ colors: { by: 'single', color: '#fff' }, base: 1 });
                }
            ],
            [
                'an area base',
                (panes, pane) => {
                    const series = panes.addArea(pane, { ...line, fill: '#000', base: -1 });
                    series.setValues([4, 5, 6]);
                    return () => series.remove();
                }
            ],
            [
                'a level line',
                (panes, pane) => {
                    const level = panes.addLevel(pane, { price: 0, color: '#fff', style: 'solid' });
                    return () => level.update({ price: 4, color: '#fff', style: 'solid' });
                }
            ],
            [
                'a range series value',
                (panes, pane) => {
                    const series = panes.addRange(pane, { fill: '#fff' });
                    series.setValues([1, 2], [3, -4]);
                    return () => series.setValue(1, 2, 4);
                }
            ],
            [
                'a scene price out of view',
                (panes, pane) => {
                    panes.setScene(
                        pane,
                        buildScene([{ kind: 'marker', at: { index: 2000, price: -7 }, shape: 'circle', radius: 3, fill: '#fff' }])
                    );
                    return () => panes.setScene(pane, null);
                }
            ],
            [
                'the bottom of a fixed range',
                (panes, pane) => {
                    panes.setScaleOptions(pane, { range: { min: 0, max: 10 } });
                    return () => panes.setScaleOptions(pane, { range: 'auto' });
                }
            ]
        ];
        for (const [description, add] of cases) {
            const { panes } = stack();
            const pane = panes.addPane(1);
            panes.addLine(pane, line).setValues([5, 6, 7]);
            // Log first, then the content, and the other way round: neither order throws.
            panes.setScaleOptions(pane, { mode: 'log' });
            const undo = add(panes, pane);
            panes.fit(ALL);
            expect({ description, drawn: drawn(panes, pane) }).toEqual({ description, drawn: ['linear', 'linear'] });
            expect(panes.scaleOptions(pane).mode).toBe('log');
            undo();
            panes.fit(ALL);
            expect({ description, drawn: drawn(panes, pane) }).toEqual({ description, drawn: ['log', 'log'] });

            const { panes: reversed } = stack();
            const other = reversed.addPane(1);
            reversed.addLine(other, line).setValues([5, 6, 7]);
            add(reversed, other);
            reversed.setScaleOptions(other, { mode: 'log' });
            reversed.fit(ALL);
            expect({ description, drawn: drawn(reversed, other) }).toEqual({ description, drawn: ['linear', 'linear'] });
        }
    });

    test('the whole series counts, not only what is in view', () => {
        const { panes } = stack();
        const values = Array.from({ length: 100_000 }, (_, i) => 10 + Math.sin(i));
        values[87_654] = -0.5;
        const series = panes.addLine(0, line);
        series.setValues(values);
        panes.setScaleOptions(0, { mode: 'log' });
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['linear', 'linear']);
        series.setValue(87_654, 0.5);
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['log', 'log']);
    });

    test('values and bars arriving later switch the pane, and none of them is refused', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'log' });
        const series = panes.addLine(0, line);
        series.setValues([101, 102, Number.NaN, 104]);
        panes.fit(ALL);
        // A gap is not a value, so it never stops a log scale.
        expect(drawn(panes, 0)).toEqual(['log', 'log']);
        series.setValue(2, -5);
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['linear', 'linear']);
        series.setValue(2, 103);
        series.setPoints([
            { time: 1_700_000_000, value: 100 },
            { time: 1_700_000_060, value: 0 }
        ]);
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['linear', 'linear']);
        series.remove();
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['log', 'log']);
        panes.updateBar({ time: 1_700_000_000 + 9 * 60, open: 108, high: 110, low: 0, close: 109, volume: 1 });
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['linear', 'linear']);
        panes.setBars(bars(10));
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['log', 'log']);
    });

    test('points on no slot yet do not count until the axis puts them on one', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'log' });
        panes.addLine(0, line).setPoints([
            { time: 1, value: -3 },
            { time: 1_700_000_000, value: 100 }
        ]);
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['log', 'log']);
        panes.setBars([{ time: 0, open: 100, high: 101, low: 99, close: 100, volume: 1 }, ...bars(9)]);
        panes.fit(ALL);
        expect(drawn(panes, 0)).toEqual(['linear', 'linear']);
    });

    test('in the fallback the pane is auto-fitted as a linear pane is, to what is in view', () => {
        const { panes } = stack();
        const series = panes.addLine(0, line);
        series.setValues([...Array.from({ length: 20 }, () => Number.NaN), -40]);
        panes.setScaleOptions(0, { mode: 'log' });
        panes.fit(ALL);
        // The negative value is out of view: the scale is linear, fitted to the bars in view alone.
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: 99, max: 110 }, PRICE_MARGIN, 0));
        panes.fit({ from: -0.5, to: 20.5 });
        expect(panes.pane(0).scale).toEqual(autoScale('linear', { min: -40, max: 110 }, PRICE_MARGIN, 0));
        series.setValue(20, 40);
        panes.fit({ from: -0.5, to: 20.5 });
        expect(panes.pane(0).scale).toEqual(autoScale('log', { min: 40, max: 110 }, PRICE_MARGIN, 0));
    });

    test('a fixed range is kept as it is in the fallback, and a range reaching zero is itself drawn linear', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'log', range: { min: -10, max: 10 } });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual({ mode: 'linear', min: -10, max: 10, base: 0 });
        panes.setScaleOptions(0, { range: { min: 1, max: 1000 } });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual({ mode: 'log', min: 1, max: 1000, base: 0 });
        const level = panes.addLevel(0, { price: -1, color: '#fff', style: 'dashed' });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual({ mode: 'linear', min: 1, max: 1000, base: 0 });
        level.remove();
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual({ mode: 'log', min: 1, max: 1000, base: 0 });
    });

    test('ticks and labels in the fallback are a linear scale’s', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'log', range: { min: 1, max: 1000 } });
        panes.addLine(0, line).setValues([5, -5]);
        panes.fit(ALL);
        const scale = panes.pane(0).scale;
        if (!scale) throw new Error('Expected the pane to have a scale');
        const linear = { mode: 'linear' as const, min: 1, max: 1000, base: 0 };
        const options = { decimals: 2 };
        expect(paneTicks(scale, 400, 40, options)).toEqual(paneTicks(linear, 400, 40, options));
        expect(paneTicks(scale, 400, 40, options)).not.toEqual(paneTicks({ ...linear, mode: 'log' }, 400, 40, options));
        expect(paneLabel(scale, -5, options)).toBe(paneLabel(linear, -5, options));
        expect(paneLabel(scale, -5, { ...options, format: { kind: 'compact', decimals: 1 } })).toBe('-5');
        expect(scaleToY(scale, 400, 0)).toBe(scaleToY(linear, 400, 0));
    });

    test('a log pane of positive values is fitted in log space', () => {
        const { panes } = stack();
        panes.setScaleOptions(0, { mode: 'log' });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(autoScale('log', { min: 99, max: 110 }, PRICE_MARGIN, 0));
        expect(panes.drawnMode(0, ALL)).toBe('log');
        expect(panes.drawnMode(0, null)).toBe('log');
    });

    test('values that cannot be drawn on any scale are still refused, changing nothing', () => {
        const { panes } = stack();
        const pane = panes.addPane(1);
        panes.setScaleOptions(pane, { mode: 'log' });
        const series = panes.addLine(pane, line);
        series.setValues([1, 2, 3]);
        expect(() => series.setValues([1, Infinity])).toThrow('infinite values are refused');
        expect(() => series.setValue(1, -Infinity)).toThrow('infinite values are refused');
        expect(() => panes.addLevel(pane, { price: Number.NaN, color: '#fff', style: 'solid' })).toThrow();
        expect(() => panes.setScaleOptions(pane, { range: { min: Number.NaN, max: 1 } })).toThrow('two finite prices');
        const stored = panes.pane(pane).series[0];
        if (stored?.kind !== 'line') throw new Error('Expected the line to be stored');
        expect(stored.values.values).toEqual([1, 2, 3]);
        expect(panes.scaleOptions(pane).range).toBe('auto');
    });
});

describe('pane weights', () => {
    test('weights are read back top to bottom and replaced all at once, with one redraw', () => {
        const { panes, changes } = stack();
        panes.addPane(0.5);
        panes.addPane(0.25);
        expect(panes.weights()).toEqual([1, 0.5, 0.25]);
        const before = changes();
        panes.setWeights([0.8, 0.7, 0.25]);
        expect(panes.weights()).toEqual([0.8, 0.7, 0.25]);
        expect(changes()).toBe(before + 1);
    });

    test('the list read back is a copy', () => {
        const { panes } = stack();
        panes.weights()[0] = 7;
        expect(panes.weights()).toEqual([1]);
    });

    test('a list of the wrong length or with a bad weight is refused and changes nothing', () => {
        const { panes, changes } = stack();
        panes.addPane(0.5);
        const before = changes();
        expect(() => panes.setWeights([1])).toThrow('The chart has 2 panes, but 1 weights were given');
        expect(() => panes.setWeights([1, 0.5, 0.5])).toThrow('The chart has 2 panes, but 3 weights were given');
        expect(() => panes.setWeights([2, -1])).toThrow('Pane 1 needs a positive, finite weight, got -1');
        expect(() => panes.setWeights([Number.POSITIVE_INFINITY, 1])).toThrow('Pane 0 needs a positive, finite weight');
        expect(panes.weights()).toEqual([1, 0.5]);
        expect(changes()).toBe(before);
    });
});
