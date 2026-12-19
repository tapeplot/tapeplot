import { describe, expect, test } from 'bun:test';
import { DEFAULT_BEHAVIOR, changeBehavior } from '../src/behavior';
import { autoPriceView, autoPriceViewMargins } from '../src/priceAxis';
import { MINUS, priceChangeText } from '../src/priceChange';
import { assertPriceFormat, formatPrice, paneLabel, paneTicks } from '../src/priceFormat';
import { autoScale, scaleLabel, scaleTicks, type PriceScale } from '../src/priceScale';

const linear: PriceScale = { mode: 'linear', min: 0, max: 5_000_000, base: 0 };

describe('price formats', () => {
    test('compact abbreviates thousands, millions, billions and trillions, keeping the sign', () => {
        const volume = { decimals: 2, format: { kind: 'compact' as const } };
        expect(formatPrice(volume, 0)).toBe('0');
        expect(formatPrice(volume, 999)).toBe('999');
        expect(formatPrice(volume, 1234)).toBe('1.2K');
        expect(formatPrice(volume, 3_400_000)).toBe('3.4M');
        expect(formatPrice(volume, 5_600_000_000)).toBe('5.6B');
        expect(formatPrice(volume, 7.25e12)).toBe('7.3T');
        expect(formatPrice(volume, -1500)).toBe('-1.5K');
        // A value that rounds up to the next unit is written in it.
        expect(formatPrice(volume, 999_960)).toBe('1.0M');
        expect(formatPrice({ decimals: 0, format: { kind: 'compact', decimals: 0 } }, 2_600_000)).toBe('3M');
    });

    test('percent writes the value with a % and the given decimals, whatever the pane decimals', () => {
        expect(formatPrice({ decimals: 4, format: { kind: 'percent', decimals: 1 } }, -12.345)).toBe('-12.3%');
        expect(formatPrice({ decimals: 4, format: { kind: 'percent', decimals: 0 } }, -0.2)).toBe('0%');
    });

    test('a custom format is called with the price and must return text', () => {
        const options = { decimals: 2, format: { kind: 'custom' as const, format: (price: number) => `$${price.toFixed(1)}` } };
        expect(formatPrice(options, 12.34)).toBe('$12.3');
        const bad = { decimals: 2, format: { kind: 'custom' as const, format: (() => 5) as unknown as (price: number) => string } };
        expect(() => formatPrice(bad, 1)).toThrow('A custom price format returned number for 1; it must return a string');
    });

    test('without a format, labels and ticks are exactly what the scale writes', () => {
        const scale: PriceScale = { mode: 'linear', min: 10, max: 20, base: 0 };
        expect(paneLabel(scale, 12.5, { decimals: 2 })).toBe(scaleLabel(scale, 12.5, 2));
        expect(paneTicks(scale, 300, 44, { decimals: 2 })).toEqual(scaleTicks(scale, 300, 44, 2));
        // Percent mode writes its own percentages, format or not.
        const percent: PriceScale = { mode: 'percent', min: 90, max: 110, base: 100 };
        expect(paneLabel(percent, 105, { decimals: 2, format: { kind: 'compact' } })).toBe(scaleLabel(percent, 105, 2));
    });

    test('with a format, ticks keep their places and take the format’s text', () => {
        const ticks = paneTicks(linear, 300, 44, { decimals: 2, format: { kind: 'compact' } });
        const plain = scaleTicks(linear, 300, 44, 2);
        expect(ticks.map((tick) => tick.value)).toEqual(plain.map((tick) => tick.value));
        expect(ticks.some((tick) => tick.label.endsWith('M'))).toBe(true);
    });

    test('a floor drops the ticks below it, keeps one at it and leaves the rest where they were', () => {
        // A price from 15,000 to 125,000 whose bottom margin, left for a volume strip, reaches below zero.
        const price: PriceScale = { mode: 'linear', min: -28_000, max: 140_000, base: 0 };
        const plain = paneTicks(price, 600, 44, { decimals: 2 });
        expect(plain.map((tick) => tick.label).slice(0, 2)).toEqual(['-20000.00', '0.00']);
        const floored = paneTicks(price, 600, 44, { decimals: 2, floor: 0 });
        expect(floored[0]).toEqual({ value: 0, label: '0.00' });
        expect(floored).toEqual(plain.filter((tick) => tick.value >= 0));
        // A floor between ticks drops the one below it; a format still writes the rest.
        const volume = paneTicks(price, 600, 44, { decimals: 2, format: { kind: 'compact' }, floor: 15_000 });
        expect(volume.map((tick) => tick.label)).toEqual(['20.0K', '40.0K', '60.0K', '80.0K', '100.0K', '120.0K', '140.0K']);
        // In a short pane the floor drops ticks only after they are chosen, so those above it are as without it.
        const short: PriceScale = { mode: 'linear', min: -40, max: 60, base: 0 };
        expect(paneTicks(short, 84, 44, { decimals: 0 }, 11).map((tick) => tick.label)).toEqual(['0', '50']);
        expect(paneTicks(short, 84, 44, { decimals: 0, floor: 1 }, 11).map((tick) => tick.label)).toEqual(['50']);
    });

    test('a floor is a value in the pane’s own units, on a percent scale too, and harmless on a log scale', () => {
        const percent: PriceScale = { mode: 'percent', min: -20, max: 120, base: 100 };
        const ticks = paneTicks(percent, 600, 44, { decimals: 2, floor: 0 });
        expect(ticks[0]).toEqual({ value: 0, label: '-100.00%' });
        expect(ticks).toEqual(paneTicks(percent, 600, 44, { decimals: 2 }).filter((tick) => tick.value >= 0));
        const log: PriceScale = { mode: 'log', min: 0.8, max: 1200, base: 1 };
        expect(paneTicks(log, 600, 44, { decimals: 0, floor: 0 })).toEqual(paneTicks(log, 600, 44, { decimals: 0 }));
    });

    test('a floor that is not a finite number is refused', () => {
        for (const floor of [Number.NaN, Infinity, -Infinity]) {
            expect(() => paneTicks(linear, 300, 44, { decimals: 2, floor })).toThrow(
                `A pane's floor must be a finite number, got ${floor}`
            );
        }
    });

    test('a format is checked, naming the pane', () => {
        expect(() => assertPriceFormat('Pane 1', { kind: 'percent', decimals: -1 })).toThrow('Pane 1');
        expect(() => assertPriceFormat('Pane 1', { kind: 'nope' } as never)).toThrow(
            'Pane 1 has price format "nope"; use compact, percent or custom'
        );
        expect(() => assertPriceFormat('Pane 1', undefined)).not.toThrow();
    });
});

describe('scale padding', () => {
    test('equal padding gives exactly the scale a single fraction gives', () => {
        const extent = { min: 3, max: 17 };
        expect(autoPriceViewMargins(extent, 0.1, 0.1)).toEqual(autoPriceView(extent, 0.1));
        expect(autoScale('linear', extent, { above: 0.1, below: 0.1 }, 0)).toEqual(autoScale('linear', extent, 0.1, 0));
    });

    test('padding above and below leaves those fractions of the pane empty', () => {
        const view = autoPriceViewMargins({ min: 0, max: 60 }, 0.3, 0.1);
        const span = view.max - view.min;
        expect((view.max - 60) / span).toBeCloseTo(0.3, 9);
        expect((0 - view.min) / span).toBeCloseTo(0.1, 9);
    });
});

describe('behavior switches', () => {
    test('changes keep the other switches, and every gesture is on by default', () => {
        expect(DEFAULT_BEHAVIOR).toEqual({
            wheel: true,
            pinch: true,
            dragPan: true,
            touchPageScroll: true,
            priceAxisDrag: true,
            separatorDrag: true,
            keyboard: true,
            crosshairPrice: true,
            barStyle: 'candles',
            lastPrice: 'lineAndTag',
            lastPriceChange: 'previousClose',
            periodBands: true,
            rightMargin: 0
        });
        const next = changeBehavior(DEFAULT_BEHAVIOR, { wheel: false, lastPrice: 'tag', rightMargin: 5 });
        expect(next).toEqual({ ...DEFAULT_BEHAVIOR, wheel: false, lastPrice: 'tag', rightMargin: 5 });
        expect(changeBehavior(next, { wheel: undefined })).toEqual(next);
        const told = changeBehavior(next, { lastPriceChange: { text: '+1.20 today' }, periodBands: false });
        expect(told.lastPriceChange).toEqual({ text: '+1.20 today' });
        expect(told.periodBands).toBe(false);
        expect(changeBehavior(told, { lastPriceChange: 'none' }).lastPriceChange).toBe('none');
    });

    test('a value a switch cannot take is refused, naming the switch', () => {
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { wheel: 'no' as never })).toThrow('Behavior wheel must be true or false');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { barStyle: 'line' as never })).toThrow('Behavior barStyle');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { lastPrice: 'line' as never })).toThrow('lastPrice must be lineAndTag, tag or none');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { rightMargin: -1 })).toThrow('rightMargin must be a finite number of slots');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { lastPriceChange: 'day' as never })).toThrow(
            'lastPriceChange must be previousClose, none or { text } with one line of text'
        );
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { lastPriceChange: { text: 'two\nlines' } })).toThrow('lastPriceChange must be');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { periodBands: 1 as never })).toThrow('Behavior periodBands must be true or false');
        expect(() => changeBehavior(DEFAULT_BEHAVIOR, { zoom: true } as never)).toThrow('Unknown behavior "zoom"');
    });
});

describe('the change between two prices', () => {
    test("is signed, with a true minus for a fall, in the pane's price format, with the percentage of the first", () => {
        expect(priceChangeText(182.24, 182.1, { decimals: 2 })).toEqual({ amount: `${MINUS}0.14`, percent: `${MINUS}0.08%` });
        expect(priceChangeText(100, 101.5, { decimals: 2 })).toEqual({ amount: '+1.50', percent: '+1.50%' });
        expect(priceChangeText(50, 50, { decimals: 1 })).toEqual({ amount: '+0.0', percent: '+0.00%' });
        // A fall too small to show is written as zero, with a plus sign rather than "−0.00".
        expect(priceChangeText(317.49, 317.48, { decimals: 2 })).toEqual({ amount: `${MINUS}0.01`, percent: '+0.00%' });
        expect(priceChangeText(1e6, 2.5e6, { decimals: 0, format: { kind: 'compact' } })).toEqual({ amount: '+1.5M', percent: '+150.00%' });
    });

    test("is written by a custom format's own amount writer when it has one, as prices are when it has none", () => {
        const fromBase = (price: number): string => `${(price - 100).toFixed(2)}% from base`;
        const options = {
            decimals: 2,
            format: { kind: 'custom' as const, format: fromBase, amount: (change: number) => `${change.toFixed(2)} pts` }
        };
        expect(priceChangeText(101, 100.5, options)).toEqual({ amount: `${MINUS}0.50 pts`, percent: `${MINUS}0.50%` });
        expect(priceChangeText(100, 101, { decimals: 2, format: { kind: 'custom', format: (price) => `${price}` } }).amount).toBe('+1');
        expect(() => assertPriceFormat('The pane', { kind: 'custom', format: fromBase, amount: 'pts' as never })).toThrow(
            "The pane: a custom price format's amount must be a function, got string"
        );
    });

    test('has no percentage from zero, and refuses a price that is not finite', () => {
        expect(priceChangeText(0, 2, { decimals: 2 })).toEqual({ amount: '+2.00', percent: null });
        expect(() => priceChangeText(Number.NaN, 2, { decimals: 2 })).toThrow('finite prices');
    });
});
