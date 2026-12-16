import { describe, expect, test } from 'bun:test';
import { rangeView, resizeView, viewRange } from '@tapeplot/core/internal';
import type { BarRange, TimeView } from '@tapeplot/core';
import { ChartView, type ChartViewHost } from '../src/renderer/chartView';

/** The viewport's limits by default. */
const LIMITS = { min: 0.0005, max: 64 };

/** A chart as the view sees it, changed by hand, with every view it was told of. */
class TestChart implements ChartViewHost {
    slotCount = 390;
    margin = 0;
    width = 1000;
    readonly reported: TimeView[] = [];
    readonly view = new ChartView(this, LIMITS);

    slots(): number {
        return this.slotCount;
    }

    rightMargin(): number {
        return this.margin;
    }

    paneWidth(): number {
        return this.width;
    }

    changed(view: TimeView): void {
        this.reported.push(view);
    }

    /** Changes the panes' width as the price axis or the container would, and has the view follow. */
    resize(width: number, follow: 'rightEdge' | 'range' = 'rightEdge'): void {
        const before = this.width;
        this.width = width;
        this.view.followWidth(before, follow);
    }

    range(): BarRange {
        const view = this.view.current;
        if (!view) throw new Error('The chart has no view');
        return viewRange(view, this.width);
    }
}

/** Expects the range of every slot, the first and the last whole, and `margin` empty slots after them. */
function expectFitted(chart: TestChart, margin = 0): void {
    const { from, to } = chart.range();
    expect(from).toBeCloseTo(-0.5, 9);
    expect(to).toBeCloseTo(chart.slotCount - 0.5 + margin, 9);
    expect(chart.view.fitHeld).toBe(true);
}

describe('a held fit', () => {
    test('shows the first slot whole after the price axis widens and narrows the panes', () => {
        const chart = new TestChart();
        chart.view.fit();
        // The axis is measured again for a series of long values: the panes lose 60 pixels.
        chart.resize(940);
        expectFitted(chart);
        chart.resize(1000);
        expectFitted(chart);
    });

    test('a view that was set keeps its right edge and spacing instead, and so shows fewer slots before it', () => {
        const chart = new TestChart();
        chart.view.fit();
        chart.view.set({ from: 99.5, slotWidth: 10 });
        expect(chart.view.fitHeld).toBe(false);
        const before = chart.range();
        chart.resize(940);
        expect(chart.range().to).toBeCloseTo(before.to, 9);
        expect(chart.range().from).toBeCloseTo(before.from + 6, 9);
        expect(chart.view.current?.slotWidth).toBe(10);
    });

    test('stays fitted as the container grows and shrinks; a view set since keeps its right edge', () => {
        const chart = new TestChart();
        chart.view.fit();
        chart.resize(1600);
        expectFitted(chart);
        chart.resize(402);
        expectFitted(chart);
        chart.view.set({ from: 200, slotWidth: 4 });
        chart.resize(800);
        expect(chart.range().to).toBeCloseTo(200 + 402 / 4, 9);
        expect(chart.view.current?.slotWidth).toBe(4);
    });

    test('keeps its range where a change keeps the range in view, drawn exactly as any view keeping its range is', () => {
        const chart = new TestChart();
        chart.view.fit();
        const fitted = chart.view.current;
        if (!fitted) throw new Error('The chart has no view');
        chart.resize(910, 'range');
        expectFitted(chart);
        // The very numbers keeping the range gives, not a fit computed again with rounding of its own, which can move
        // a bar lying on a half pixel: a linked chart's axis floor leaves a fitted chart's pixels as they were.
        expect(chart.view.current).toEqual(rangeView(viewRange(fitted, 1000), 910, LIMITS));
        chart.view.set({ from: 49.5, slotWidth: 9.1 });
        const kept = chart.range();
        chart.resize(1000, 'range');
        expect(chart.range().from).toBeCloseTo(kept.from, 9);
        expect(chart.range().to).toBeCloseTo(kept.to, 9);
    });

    test('with too few slots to fill the pane, keeps them at their widest against the right edge however the width changes', () => {
        const chart = new TestChart();
        chart.slotCount = 5;
        chart.view.fit();
        expect(chart.view.current?.slotWidth).toBe(LIMITS.max);
        const fitted = chart.view.current;
        if (!fitted) throw new Error('The chart has no view');
        // Keeping the right edge keeps this fit as it is.
        chart.resize(940);
        expect(chart.view.current).toEqual(resizeView(fitted, 1000, 940));
        expect(chart.range().to).toBeCloseTo(4.5, 9);
        expect(chart.view.fitHeld).toBe(true);
        // Keeping the range would draw the bars narrower; the fit keeps them at their widest.
        chart.resize(880, 'range');
        expect(chart.view.current?.slotWidth).toBe(LIMITS.max);
        expect(chart.range().to).toBeCloseTo(4.5, 9);
        expect(chart.view.fitHeld).toBe(true);
    });

    test('keeps the right margin after the last slot through a change of width, and follows a new margin', () => {
        const chart = new TestChart();
        chart.margin = 12;
        chart.view.fit();
        expectFitted(chart, 12);
        chart.resize(930);
        expectFitted(chart, 12);
        chart.margin = 3;
        chart.view.followRightMargin();
        expectFitted(chart, 3);
        // A view that was set stays where it was when the margin changes.
        chart.view.set({ from: 10, slotWidth: 5 });
        const set = chart.view.current;
        chart.margin = 20;
        chart.view.followRightMargin();
        expect(chart.view.current).toBe(set);
    });

    test('follows a live slot by a slot at the same spacing, as any view on the newest does, and is no longer held', () => {
        const chart = new TestChart();
        chart.margin = 2;
        chart.view.fit();
        const fitted = chart.view.current;
        if (!fitted) throw new Error('The chart has no view');
        chart.slotCount++;
        chart.view.followAppended();
        expect(chart.view.current?.slotWidth).toBe(fitted.slotWidth);
        expect(chart.range().to).toBeCloseTo(chart.slotCount - 0.5 + 2, 9);
        expect(chart.range().from).toBeCloseTo(0.5, 9);
        expect(chart.view.fitHeld).toBe(false);
        // Following the tape, the view keeps its right edge as the axis widens.
        chart.resize(950);
        expect(chart.range().to).toBeCloseTo(chart.slotCount - 0.5 + 2, 9);
        expect(chart.range().from).toBeGreaterThan(0.5);
    });

    test('a view scrolled back into history stays put as slots arrive', () => {
        const chart = new TestChart();
        chart.view.fit();
        chart.view.set({ from: 9.5, slotWidth: 10 });
        const set = chart.view.current;
        chart.slotCount++;
        chart.view.followAppended();
        expect(chart.view.current).toBe(set);
    });

    test('is fitted once per change of width, and reports nothing when the width or the fit did not change', () => {
        const chart = new TestChart();
        chart.view.fit();
        expect(chart.reported).toHaveLength(1);
        chart.resize(1000);
        chart.view.followRightMargin();
        chart.view.fit();
        expect(chart.reported).toHaveLength(1);
        chart.resize(960);
        chart.resize(940);
        expect(chart.reported).toHaveLength(3);
    });

    test('ends when a view is set, even one that moves nothing, and is not fitted again after', () => {
        const chart = new TestChart();
        chart.view.fit();
        const fitted = chart.view.current;
        if (!fitted) throw new Error('The chart has no view');
        expect(chart.view.set(fitted)).toBe(false);
        expect(chart.view.fitHeld).toBe(false);
        chart.resize(940);
        expect(chart.range().to).toBeCloseTo(389.5, 9);
        expect(chart.range().from).toBeGreaterThan(-0.5);
        chart.view.fit();
        expectFitted(chart);
    });

    test('ends when a linked chart copies in another range, which it takes as it is; the fit’s own range, rounded, is the fit', () => {
        const chart = new TestChart();
        chart.view.fit();
        chart.view.setRange({ from: 100, to: 300 });
        expect(chart.view.fitHeld).toBe(false);
        expect(chart.range().from).toBeCloseTo(100, 9);
        expect(chart.range().to).toBeCloseTo(300, 9);
        // A linked chart's fit of the same slots, carried here with a little rounding: this chart holds its fit, shown
        // as the range came, so the two charts draw each bar at the same x.
        const carried = { from: -0.5 + 1e-11, to: 389.5 - 1e-11 };
        chart.view.setRange(carried);
        expectFitted(chart);
        expect(chart.view.current).toEqual(rangeView(carried, 1000, LIMITS));
        chart.resize(940);
        expectFitted(chart);
        // Just short of the last slot is a range like any other.
        chart.view.setRange({ from: -0.5, to: 389.4 });
        expect(chart.view.fitHeld).toBe(false);
    });

    test('the fit’s own range with the right margin is the fit, and one without it is not', () => {
        const chart = new TestChart();
        chart.margin = 4;
        chart.view.fit();
        chart.view.setRange({ from: -0.5, to: 389.5 });
        expect(chart.view.fitHeld).toBe(false);
        chart.view.setRange({ from: -0.5, to: 393.5 });
        expectFitted(chart, 4);
    });

    test('ends when slots are replaced and the view is kept, and is held anew by a fit of new slots', () => {
        const chart = new TestChart();
        chart.view.fit();
        const fitted = chart.view.current;
        chart.slotCount = 500;
        chart.view.afterLoad(fitted);
        // The view kept is reported afresh, though it did not change.
        expect(chart.reported).toEqual([fitted!, fitted!]);
        expect(chart.view.fitHeld).toBe(false);
        chart.view.afterLoad(null);
        expectFitted(chart);
    });

    test('needs slots to fit, and is let go with them', () => {
        const chart = new TestChart();
        chart.view.fit();
        chart.slotCount = 0;
        chart.view.clear();
        expect(chart.view.current).toBeNull();
        expect(chart.view.fitHeld).toBe(false);
        expect(() => chart.view.fit()).toThrow('Cannot fit a view to a chart without slots');
        // With no view there is nothing to follow.
        chart.resize(900);
        chart.view.followAppended();
        chart.view.followRightMargin();
        expect(chart.view.current).toBeNull();
    });

    test('tells a range it shows already, to within rounding, from any other', () => {
        const chart = new TestChart();
        expect(chart.view.shows({ from: 0, to: 10 })).toBe(false);
        chart.view.fit();
        chart.view.setRange({ from: 100.25, to: 163.7 });
        const { from, to } = chart.range();
        expect(chart.view.shows({ from: from + 1e-12, to })).toBe(true);
        expect(chart.view.shows({ from: from + 0.001, to })).toBe(false);
    });
});
