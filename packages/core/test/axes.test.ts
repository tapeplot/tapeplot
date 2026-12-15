import { describe, expect, test } from 'bun:test';
import { autoPriceView, priceTicks, priceToY, yToPrice } from '../src/priceAxis';
import {
    clampView,
    fitView,
    gestureSpacingLimits,
    indexToX,
    panView,
    rangeView,
    resizeView,
    viewAxis,
    viewRange,
    xToIndex,
    zoomView
} from '../src/timeAxis';

const limits = { min: 0.001, max: 64 };

describe('time axis', () => {
    test('fitting shows every bar from edge to edge', () => {
        const view = fitView(200, 1000, limits);
        expect(view.slotWidth).toBe(5);
        expect(indexToX(view, -0.5)).toBeCloseTo(0, 9);
        expect(indexToX(view, 199.5)).toBeCloseTo(1000, 9);
        expect(viewRange(view, 1000)).toEqual({ from: -0.5, to: 199.5 });
    });

    test('a few bars keep to the widest spacing and sit at the right edge', () => {
        const view = fitView(3, 1000, limits);
        expect(view.slotWidth).toBe(64);
        expect(indexToX(view, 2.5)).toBeCloseTo(1000, 9);
    });

    test('index and pixel conversions undo each other', () => {
        const view = { from: 37.25, slotWidth: 3.5 };
        for (const index of [-20, 0, 37.25, 1e6]) expect(xToIndex(view, indexToX(view, index))).toBeCloseTo(index, 6);
        const axis = viewAxis(view);
        expect(axis.x0 + 100 * axis.slotWidth).toBeCloseTo(indexToX(view, 100), 9);
    });

    test('zooming keeps the bar under the pointer where it is', () => {
        const view = { from: 100, slotWidth: 4 };
        const anchorIndex = xToIndex(view, 300);
        for (const factor of [0.25, 0.9, 1.1, 8]) {
            const zoomed = zoomView(view, 300, factor, limits);
            expect(zoomed.slotWidth).toBeCloseTo(4 * factor, 9);
            expect(xToIndex(zoomed, 300)).toBeCloseTo(anchorIndex, 9);
        }
        expect(zoomView(view, 300, 1000, limits).slotWidth).toBe(64);
        expect(zoomView(view, 300, 1e-9, limits).slotWidth).toBe(0.001);
        expect(() => zoomView(view, 300, 0, limits)).toThrow('positive');
    });

    test('a zoom gesture zooms out no further than every bar and the right margin fit the pane', () => {
        // 1,254 bars and 6 empty slots in 1,260 pixels fit at 1 pixel a bar, the spacing the view of every bar has.
        const gesture = gestureSpacingLimits(1254, 6, 1260, 8, limits);
        expect(gesture).toEqual({ min: 1, max: 64 });
        expect(gesture.min).toBe(fitView(1260, 1260, limits).slotWidth);
        const view = { from: 1000, slotWidth: 8 };
        expect(zoomView(view, 600, 1e-6, gesture).slotWidth).toBe(1);
        expect(zoomView(view, 600, 4, gesture).slotWidth).toBe(32);
        // A few bars fit only at the widest spacing, so a gesture cannot zoom out at all.
        expect(gestureSpacingLimits(5, 0, 1000, 64, limits)).toEqual({ min: 64, max: 64 });
        // When the fit is narrower than the chart's limit, the limit holds.
        expect(gestureSpacingLimits(1_000_000, 0, 1000, 0.5, limits).min).toBe(limits.min);
    });

    test('a view zoomed out past the fit keeps its spacing as the floor, so a gesture never pulls it in', () => {
        const gesture = gestureSpacingLimits(100, 0, 1000, 2, limits);
        expect(gesture).toEqual({ min: 2, max: 64 });
        const view = { from: 0, slotWidth: 2 };
        const out = zoomView(view, 500, 0.5, gesture);
        expect(out).toEqual(view);
        expect(zoomView(view, 500, 1.5, gesture).slotWidth).toBe(3);
    });

    test('gesture limits throw on what cannot be a chart', () => {
        expect(() => gestureSpacingLimits(0, 0, 1000, 5, limits)).toThrow('whole number of bars');
        expect(() => gestureSpacingLimits(2.5, 0, 1000, 5, limits)).toThrow('whole number of bars');
        expect(() => gestureSpacingLimits(10, -1, 1000, 5, limits)).toThrow('Right margin');
        expect(() => gestureSpacingLimits(10, 0, Number.NaN, 5, limits)).toThrow('Pane width');
        expect(() => gestureSpacingLimits(10, 0, 1000, 0, limits)).toThrow('Slot width');
    });

    test('dragging right shows earlier bars', () => {
        expect(panView({ from: 100, slotWidth: 4 }, 40)).toEqual({ from: 90, slotWidth: 4 });
    });

    test('a bar range is shown exactly, or its right end when the limits stop that', () => {
        expect(rangeView({ from: 50, to: 150 }, 1000, limits)).toEqual({ from: 50, slotWidth: 10 });
        const narrow = rangeView({ from: 148, to: 150 }, 1000, limits);
        expect(narrow.slotWidth).toBe(64);
        expect(viewRange(narrow, 1000).to).toBeCloseTo(150, 9);
        expect(() => rangeView({ from: 5, to: 5 }, 1000, limits)).toThrow('empty or reversed');
    });

    test('resizing keeps the right edge in place', () => {
        const view = { from: 100, slotWidth: 4 };
        const resized = resizeView(view, 1000, 600);
        expect(viewRange(resized, 600).to).toBeCloseTo(viewRange(view, 1000).to, 9);
    });

    test('the view cannot leave the data', () => {
        const spacing = 10;
        const tooLate = clampView({ from: 5000, slotWidth: spacing }, 100, 1000, 2);
        expect(tooLate.from).toBe(97.5);
        const tooEarly = clampView({ from: -5000, slotWidth: spacing }, 100, 1000, 2);
        expect(viewRange(tooEarly, 1000).to).toBe(1.5);
        const inside = { from: 20, slotWidth: spacing };
        expect(clampView(inside, 100, 1000, 2)).toBe(inside);
        // With a single bar there is only one bar to keep.
        expect(clampView({ from: 50, slotWidth: spacing }, 1, 1000, 2).from).toBe(-0.5);
    });
});

describe('price axis', () => {
    test('price and pixel conversions undo each other, with the high price at the top', () => {
        const view = { min: 320, max: 340 };
        expect(priceToY(view, 500, 340)).toBe(0);
        expect(priceToY(view, 500, 320)).toBe(500);
        expect(yToPrice(view, 500, priceToY(view, 500, 327.5))).toBeCloseTo(327.5, 9);
    });

    test('auto-fit leaves the asked-for space above and below', () => {
        const view = autoPriceView({ min: 100, max: 200 }, 0.1);
        expect(priceToY(view, 1000, 200)).toBeCloseTo(100, 9);
        expect(priceToY(view, 1000, 100)).toBeCloseTo(900, 9);
        expect(() => autoPriceView({ min: 1, max: 2 }, 0.5)).toThrow('Margin');
        expect(() => autoPriceView({ min: Number.NaN, max: 2 }, 0.1)).toThrow('not finite');
    });

    test('a flat price still gets a range around it', () => {
        const flat = autoPriceView({ min: 50, max: 50 }, 0.1);
        expect(flat.max).toBeGreaterThan(50);
        expect(flat.min).toBeLessThan(50);
        const zero = autoPriceView({ min: 0, max: 0 }, 0);
        expect(zero).toEqual({ min: -0.5, max: 0.5 });
    });

    test('ticks are round numbers inside the view, no closer than asked', () => {
        const cases = [
            { view: { min: 323.4, max: 331.9 }, height: 600 },
            { view: { min: 0.00012, max: 0.00019 }, height: 400 },
            { view: { min: -1500, max: 42_000 }, height: 800 },
            { view: { min: 99.99, max: 100.01 }, height: 300 }
        ];
        for (const { view, height } of cases) {
            const ticks = priceTicks(view, height, 44);
            expect(ticks.values.length).toBeGreaterThanOrEqual(2);
            const step = ticks.values[1]! - ticks.values[0]!;
            for (const [at, value] of ticks.values.entries()) {
                expect(value).toBeGreaterThanOrEqual(view.min);
                expect(value).toBeLessThanOrEqual(view.max);
                if (at > 0) expect(value - ticks.values[at - 1]!).toBeCloseTo(step, 12);
                // Shown with the reported number of decimals, a tick reads back as itself.
                expect(Number(value.toFixed(ticks.decimals))).toBeCloseTo(value, 12);
            }
            expect((step / (view.max - view.min)) * height).toBeGreaterThanOrEqual(44);
            const mantissa = step / 10 ** Math.floor(Math.log10(step) + 1e-9);
            expect([1, 2, 2.5, 5].some((allowed) => Math.abs(mantissa - allowed) < 1e-6)).toBe(true);
        }
        expect(priceTicks({ min: 323.4, max: 331.9 }, 600, 44).values).toEqual([324, 325, 326, 327, 328, 329, 330, 331]);
        expect(priceTicks({ min: 5, max: 5 }, 600, 44).values).toEqual([]);
    });
});
