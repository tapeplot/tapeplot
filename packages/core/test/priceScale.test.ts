import { describe, expect, test } from 'bun:test';
import { autoPriceView, priceToY, roundStep, smallerRoundStep, type RoundStep } from '../src/priceAxis';
import {
    GESTURE_LOG_FLOOR,
    GESTURE_MIN_RELATIVE_SPAN,
    GESTURE_MIN_SPAN,
    GESTURE_PRICE_LIMIT,
    autoScale,
    gesturePanScale,
    gestureZoomScale,
    panScale,
    scaleLabel,
    scaleTicks,
    scaleToPrice,
    scaleToY,
    scaleToYFunction,
    zoomScale,
    type PriceScale,
    type PriceScaleMode,
    type ScaleTick
} from '../src/priceScale';

const MODES: readonly PriceScaleMode[] = ['linear', 'log', 'percent'];

/** Relative closeness, for prices that span many orders of magnitude. */
function expectNear(actual: number, expected: number, relative = 1e-9): void {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * relative + 1e-12);
}

/** Views across very different price levels: fractions of a cent, cents, ordinary prices, thousands, many decades. */
const VIEWS = [
    { min: 0.000_012_3, max: 0.000_019_7 },
    { min: 0.0012, max: 0.0031 },
    { min: 0.01, max: 0.05 },
    { min: 0.98, max: 1.07 },
    { min: 323.4, max: 331.9 },
    { min: 99.99, max: 100.01 },
    { min: 1200, max: 4800 },
    { min: 18_250, max: 71_300 },
    { min: 0.5, max: 2_000_000 },
    { min: 1e-6, max: 1e9 }
];
const HEIGHTS = [120, 400, 900];

describe('price scale positions', () => {
    test('price and y undo each other in every mode, with the high price at the top', () => {
        for (const mode of MODES) {
            for (const view of VIEWS) {
                const scale: PriceScale = { mode, ...view, base: view.min };
                expect(scaleToY(scale, 500, view.max)).toBeCloseTo(0, 6);
                expect(scaleToY(scale, 500, view.min)).toBeCloseTo(500, 6);
                for (const y of [-200, 0, 13.7, 250, 499.5, 800])
                    expect(scaleToY(scale, 500, scaleToPrice(scale, 500, y))).toBeCloseTo(y, 6);
                const middle = (view.min + view.max) / 2;
                expectNear(scaleToPrice(scale, 500, scaleToY(scale, 500, middle)), middle);
            }
        }
    });

    test('linear and percent place prices exactly as the linear price axis does', () => {
        const view = { min: 320, max: 340 };
        for (const mode of ['linear', 'percent'] as const) {
            for (const price of [300, 320, 327.5, 340, 360])
                expect(scaleToY({ mode, ...view, base: 330 }, 500, price)).toBe(priceToY(view, 500, price));
        }
    });

    test('a log scale is linear in the logarithm: equal ratios are equal distances', () => {
        const scale: PriceScale = { mode: 'log', min: 1, max: 10_000, base: 1 };
        expect(scaleToY(scale, 400, 100)).toBeCloseTo(200, 9);
        expect(scaleToY(scale, 400, 10)).toBeCloseTo(300, 9);
        const gap = scaleToY(scale, 400, 2) - scaleToY(scale, 400, 4);
        expect(scaleToY(scale, 400, 3000) - scaleToY(scale, 400, 6000)).toBeCloseTo(gap, 9);
    });
});

describe('autoScale', () => {
    test('linear and percent leave the margins in price, as the linear price axis does', () => {
        const extent = { min: 100, max: 200 };
        expect(autoScale('linear', extent, 0.1, 0)).toEqual({ mode: 'linear', ...autoPriceView(extent, 0.1), base: 0 });
        expect(autoScale('percent', extent, 0.1, 150)).toEqual({ mode: 'percent', ...autoPriceView(extent, 0.1), base: 150 });
    });

    test('log leaves the margins in log space', () => {
        const scale = autoScale('log', { min: 10, max: 1000 }, 0.1, 0);
        expect(scaleToY(scale, 1000, 1000)).toBeCloseTo(100, 6);
        expect(scaleToY(scale, 1000, 10)).toBeCloseTo(900, 6);
        expect(scaleToY(scale, 1000, 100)).toBeCloseTo(500, 6);
    });

    test('a line flat but for rounding is drawn as flat, with labels', () => {
        for (const mode of ['linear', 'log', 'percent'] as const) {
            const scale = autoScale(mode, { min: 100, max: 100.00000000000003 }, 0.08, 100);
            expect(scale.max - scale.min).toBeGreaterThan(1);
            const ticks = scaleTicks(scale, 400, 40, 2);
            expect(ticks.length).toBeGreaterThan(2);
            expect(new Set(ticks.map(({ label }) => label)).size).toBe(ticks.length);
        }
    });

    test('a range at the ends of what a double holds has ticks or none, and always an answer', () => {
        const ranges: [number, number][] = [
            [100, 100.00000000000001],
            [1e15, 1e15 + 0.25],
            [0, 5e-324],
            [1e-300, 1],
            [5e-324, 1e-320],
            [-1.7e308, 1.7e308],
            [1e-100, 1e100]
        ];
        for (const mode of ['linear', 'log', 'percent'] as const) {
            for (const [min, max] of ranges) {
                if (mode === 'log' && min <= 0) continue;
                for (const labelHeight of [undefined, 12]) {
                    for (const height of [30, 400]) {
                        const ticks = scaleTicks({ mode, min, max, base: 100 }, height, 40, 2, labelHeight);
                        expect(ticks.length).toBeLessThan(100);
                        for (const { value } of ticks) expect(Number.isFinite(value)).toBe(true);
                    }
                }
            }
        }
        const padded = autoScale('log', { min: 1e-100, max: 1e100 }, { above: 0.9999999, below: 0 }, 1);
        expect(Number.isFinite(padded.max)).toBe(true);
    });

    test('a flat extent still gets a range around it in every mode', () => {
        for (const mode of MODES) {
            const scale = autoScale(mode, { min: 50, max: 50 }, 0.1, 50);
            expect(scale.min).toBeLessThan(50);
            expect(scale.max).toBeGreaterThan(50);
            expect(scaleToY(scale, 100, 50)).toBeCloseTo(50, 6);
            // About one percent of the price, as the linear axis gives.
            expect(scale.max / scale.min).toBeGreaterThan(1.005);
            expect(scale.max / scale.min).toBeLessThan(1.02);
        }
    });

    test('invalid extents, margins, bases and modes are refused', () => {
        expect(() => autoScale('log', { min: 0, max: 10 }, 0.1, 1)).toThrow('log scale needs positive prices');
        expect(() => autoScale('log', { min: -5, max: 10 }, 0.1, 1)).toThrow('log scale needs positive prices');
        expect(() => autoScale('linear', { min: 10, max: 5 }, 0.1, 1)).toThrow('reversed');
        expect(() => autoScale('linear', { min: Number.NaN, max: 5 }, 0.1, 1)).toThrow('not finite');
        expect(() => autoScale('log', { min: 1, max: Infinity }, 0.1, 1)).toThrow('not finite');
        for (const mode of MODES) {
            expect(() => autoScale(mode, { min: 1, max: 2 }, 0.5, 1)).toThrow('Margin');
            expect(() => autoScale(mode, { min: 1, max: 2 }, -0.1, 1)).toThrow('Margin');
        }
        expect(() => autoScale('percent', { min: 1, max: 2 }, 0.1, 0)).toThrow('non-zero base');
        expect(() => autoScale('percent', { min: 1, max: 2 }, 0.1, Number.NaN)).toThrow('non-zero base');
        expect(() => autoScale('cubic' as PriceScaleMode, { min: 1, max: 2 }, 0.1, 1)).toThrow('Unknown price scale mode');
    });
});

describe('zooming and panning', () => {
    test('zooming keeps the price under the anchor where it is, in every mode', () => {
        for (const mode of MODES) {
            const scale: PriceScale = { mode, min: 40, max: 4000, base: 100 };
            for (const anchorY of [0, 120, 300, 600]) {
                const anchored = scaleToPrice(scale, 600, anchorY);
                for (const factor of [0.2, 0.9, 1.1, 7]) {
                    const zoomed = zoomScale(scale, 600, anchorY, factor);
                    expectNear(scaleToPrice(zoomed, 600, anchorY), anchored);
                    expect(zoomed.base).toBe(100);
                    if (factor > 1) expect(zoomed.max - zoomed.min).toBeLessThan(scale.max - scale.min);
                    else expect(zoomed.max - zoomed.min).toBeGreaterThan(scale.max - scale.min);
                }
            }
        }
    });

    test('log zoom and pan act on ratios, so a drag feels the same at any price level', () => {
        const scale: PriceScale = { mode: 'log', min: 10, max: 1000, base: 1 };
        const zoomed = zoomScale(scale, 500, 250, 2);
        expectNear(zoomed.max / zoomed.min, 10);
        expectNear(zoomed.min, 100 / Math.sqrt(10));
        const panned = panScale(scale, 500, 125);
        expectNear(panned.max / panned.min, 100);
        expectNear(panned.max, 1000 * Math.sqrt(10));
    });

    test('panning moves every price down by the dragged distance, in every mode', () => {
        for (const mode of MODES) {
            const scale: PriceScale = { mode, min: 0.0012, max: 0.0031, base: 0.002 };
            const panned = panScale(scale, 400, 37);
            for (const price of [0.0013, 0.002, 0.003])
                expect(scaleToY(panned, 400, price)).toBeCloseTo(scaleToY(scale, 400, price) + 37, 6);
        }
    });

    test('bad zoom and pan input, and zooms that leave no usable range, are refused', () => {
        const scale: PriceScale = { mode: 'log', min: 10, max: 1000, base: 1 };
        expect(() => zoomScale(scale, 500, 250, 0)).toThrow('positive finite');
        expect(() => zoomScale(scale, 500, 250, Infinity)).toThrow('positive finite');
        expect(() => zoomScale(scale, 500, Number.NaN, 2)).toThrow('finite y');
        expect(() => zoomScale(scale, 500, 250, 1e300)).toThrow('empty or reversed');
        expect(() => zoomScale({ mode: 'linear', min: 1, max: 2, base: 0 }, 500, 250, 1e-320)).toThrow('not finite');
        expect(() => panScale(scale, 500, Number.NaN)).toThrow('finite number of pixels');
        expect(() => panScale(scale, 0, 10)).toThrow('Pane height');
    });
});

/** Ticks must be inside the view, in order and at least `minSpacing` pixels apart. */
function expectSpaced(scale: PriceScale, height: number, minSpacing: number, ticks: readonly ScaleTick[]): void {
    for (const [at, tick] of ticks.entries()) {
        expect(tick.value).toBeGreaterThanOrEqual(scale.min * (1 - 1e-12));
        expect(tick.value).toBeLessThanOrEqual(scale.max * (1 + 1e-12));
        if (at > 0)
            expect(scaleToY(scale, height, ticks[at - 1]!.value) - scaleToY(scale, height, tick.value)).toBeGreaterThanOrEqual(
                minSpacing - 1e-6
            );
    }
}

/** True when a number is 1, 2, 2.5 or 5 (or the given choices) times a power of ten. */
function isRound(value: number, mantissas: readonly number[] = [1, 2, 2.5, 5]): boolean {
    const power = Math.floor(Math.log10(Math.abs(value)) + 1e-9);
    const mantissa = Math.abs(value) / 10 ** power;
    return mantissas.some((allowed) => Math.abs(mantissa - allowed) < 1e-6);
}

/** Every gap equal to the first, and that gap a round step. */
function isEvenRoundStep(values: readonly number[]): boolean {
    const step = values[1]! - values[0]!;
    return isRound(step) && values.every((value, at) => at === 0 || Math.abs(value - values[at - 1]! - step) <= step * 1e-6);
}

const decimalsOf = (label: string): number => /\.(\d+)/.exec(label)?.[1]?.length ?? 0;

describe('scaleTicks', () => {
    test('linear ticks are the linear price axis ticks, labeled with at least the asked-for decimals', () => {
        const scale: PriceScale = { mode: 'linear', min: 323.4, max: 331.9, base: 0 };
        const ticks = scaleTicks(scale, 600, 44, 2);
        expect(ticks.map((tick) => tick.value)).toEqual([324, 325, 326, 327, 328, 329, 330, 331]);
        expect(ticks[0]!.label).toBe('324.00');
        expect(scaleTicks({ ...scale, min: 0.0012, max: 0.0031 }, 400, 44, 2).every((tick) => decimalsOf(tick.label) === 5)).toBe(true);
    });

    test('ticks are round, spaced and labeled in every mode across very different ranges', () => {
        for (const mode of MODES) {
            for (const view of VIEWS) {
                for (const height of HEIGHTS) {
                    const base = (view.min + view.max) / 2;
                    const scale: PriceScale = { mode, ...view, base };
                    const ticks = scaleTicks(scale, height, 44, 2);
                    expectSpaced(scale, height, 44, ticks);
                    if (height >= 400) expect(ticks.length).toBeGreaterThanOrEqual(2);
                    if (ticks.length < 2) continue;
                    if (mode === 'percent') {
                        const changes = ticks.map((tick) => ((tick.value - base) / base) * 100);
                        expect(isEvenRoundStep(changes)).toBe(true);
                        for (const [at, tick] of ticks.entries()) {
                            expect(tick.label).toMatch(/^([+-]\d+\.\d{2,}|0\.0{2,})%$/);
                            expect(Number(tick.label.replace('%', ''))).toBeCloseTo(changes[at]!, 9);
                        }
                    } else {
                        const values = ticks.map((tick) => tick.value);
                        if (mode === 'linear') expect(isEvenRoundStep(values)).toBe(true);
                        // Log ticks are 1-2-5 times powers of ten, or else round linear steps.
                        else expect(values.every((value) => isRound(value, [1, 2, 5])) || isEvenRoundStep(values)).toBe(true);
                        for (const tick of ticks) {
                            expect(decimalsOf(tick.label)).toBeGreaterThanOrEqual(2);
                            expect(Number(tick.label)).toBeCloseTo(tick.value, decimalsOf(tick.label));
                        }
                    }
                }
            }
        }
    });

    test('log ticks use 1, 2 and 5 times powers of ten when the view spans decades', () => {
        const ticks = scaleTicks({ mode: 'log', min: 0.8, max: 1200, base: 1 }, 600, 44, 0);
        expect(ticks.map((tick) => tick.value)).toEqual([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]);
        expect(ticks.map((tick) => tick.label).slice(0, 3)).toEqual(['1', '2', '5']);
        const small = scaleTicks({ mode: 'log', min: 0.0004, max: 0.06, base: 1 }, 600, 44, 2);
        expect(small.map((tick) => tick.label)).toEqual(['0.0005', '0.001', '0.002', '0.005', '0.01', '0.02', '0.05']);
    });

    test('log ticks thin out to powers of ten, then to every few decades, when decades are short', () => {
        const decades = scaleTicks({ mode: 'log', min: 1, max: 1e6, base: 1 }, 300, 44, 0);
        expect(decades.map((tick) => tick.value)).toEqual([1, 10, 100, 1000, 10_000, 100_000, 1_000_000]);
        const sparse = scaleTicks({ mode: 'log', min: 1e-6, max: 1e12, base: 1 }, 200, 44, 0);
        expect(sparse.map((tick) => tick.value)).toEqual([1e-5, 1, 1e5, 1e10]);
        expectSpaced({ mode: 'log', min: 1e-6, max: 1e12, base: 1 }, 200, 44, sparse);
    });

    test('a log view much narrower than a decade falls back to round linear steps', () => {
        const scale: PriceScale = { mode: 'log', min: 80, max: 120, base: 1 };
        const ticks = scaleTicks(scale, 600, 44, 2);
        expect(ticks.length).toBeGreaterThanOrEqual(5);
        expect(isEvenRoundStep(ticks.map((tick) => tick.value))).toBe(true);
        expectSpaced(scale, 600, 44, ticks);
        const cents = scaleTicks({ mode: 'log', min: 0.001_02, max: 0.001_31, base: 1 }, 400, 44, 2);
        expect(cents.length).toBeGreaterThanOrEqual(4);
        expect(cents.every((tick) => decimalsOf(tick.label) === 5)).toBe(true);
    });

    test('percent ticks are round percentages of the base', () => {
        const ticks = scaleTicks({ mode: 'percent', min: 95, max: 108, base: 100 }, 300, 44, 2);
        expect(ticks.map((tick) => tick.label)).toEqual(['-4.00%', '-2.00%', '0.00%', '+2.00%', '+4.00%', '+6.00%', '+8.00%']);
        expect(ticks.map((tick) => tick.value)).toEqual([96, 98, 100, 102, 104, 106, 108]);
        // A negative base still reads upwards as a rise.
        const negative = scaleTicks({ mode: 'percent', min: -11, max: -9, base: -10 }, 400, 44, 2);
        expect(negative.at(0)!.label.startsWith('-')).toBe(true);
        expect(negative.at(-1)!.label.startsWith('+')).toBe(true);
    });

    test('bad tick input is refused', () => {
        const scale: PriceScale = { mode: 'linear', min: 1, max: 2, base: 0 };
        expect(() => scaleTicks(scale, 400, 0, 2)).toThrow('Tick spacing');
        expect(() => scaleTicks(scale, 400, Number.NaN, 2)).toThrow('Tick spacing');
        expect(() => scaleTicks(scale, 400, 44, -1)).toThrow('Decimals');
        expect(() => scaleTicks(scale, 400, 44, 1.5)).toThrow('Decimals');
        expect(() => scaleTicks(scale, Infinity, 44, 2)).toThrow('Pane height');
        expect(() => scaleTicks(scale, 400, 44, 2, 0)).toThrow('Label height');
        expect(() => scaleTicks(scale, 400, 44, 2, Number.NaN)).toThrow('Label height');
    });
});

describe('scaleTicks in a short pane', () => {
    const LABEL = 11;
    /** The ys of the ticks whose labels the axis writes: those at least half a label inside both edges. */
    const writtenYs = (scale: PriceScale, height: number, ticks: readonly ScaleTick[]): number[] =>
        ticks.map((tick) => scaleToY(scale, height, tick.value)).filter((y) => y > LABEL / 2 && y < height - LABEL / 2);

    test('a drawdown pane of 84 pixels, which 44-pixel spacing leaves one label, gets the next round step down', () => {
        const scale: PriceScale = { mode: 'linear', min: -4.354, max: 1.089, base: 0 };
        expect(scaleTicks(scale, 84, 44, 1).map((tick) => tick.label)).toEqual(['0.0']);
        const ticks = scaleTicks(scale, 84, 44, 1, LABEL);
        expect(ticks.map((tick) => tick.label)).toEqual(['-2.5', '0.0']);
        const ys = writtenYs(scale, 84, ticks);
        expect(ys.length).toBe(2);
        expect(ys[0]! - ys[1]!).toBeGreaterThanOrEqual(3 * LABEL);
    });

    test('percent and log scales step down in their own round steps', () => {
        const percent = scaleTicks({ mode: 'percent', min: 95.6, max: 101.1, base: 100 }, 84, 44, 2, LABEL);
        expect(percent.map((tick) => tick.label)).toEqual(['-2.50%', '0.00%']);
        const log: PriceScale = { mode: 'log', min: 95.6, max: 101.1, base: 1 };
        expect(writtenYs(log, 84, scaleTicks(log, 84, 44, 2))).toHaveLength(1);
        expect(scaleTicks(log, 84, 44, 2, LABEL).map((tick) => tick.label)).toEqual(['97.50', '100.00']);
    });

    test('a pane twice the spacing tall or more, or one already writing two labels, keeps its ticks', () => {
        // An RSI pane of 92 pixels writes only 50, but it is not short.
        const rsi: PriceScale = { mode: 'linear', min: 0, max: 100, base: 0 };
        expect(scaleTicks(rsi, 92, 44, 0, LABEL)).toEqual(scaleTicks(rsi, 92, 44, 0));
        const volume: PriceScale = { mode: 'linear', min: -2494, max: 22446, base: 0 };
        expect(writtenYs(volume, 59, scaleTicks(volume, 59, 44, 0))).toHaveLength(2);
        expect(scaleTicks(volume, 59, 44, 0, LABEL)).toEqual(scaleTicks(volume, 59, 44, 0));
    });

    test('closer ticks are not used when their labels would come within three label heights', () => {
        // 0 to 100,000 in 59 pixels: 50,000 would be under 28 pixels from 0, so 0 stays alone.
        const scale: PriceScale = { mode: 'linear', min: -10_697, max: 96_274, base: 0 };
        expect(scaleTicks(scale, 59, 44, 0, LABEL)).toEqual(scaleTicks(scale, 59, 44, 0));
        expect(writtenYs(scale, 59, scaleTicks(scale, 59, 44, 0, LABEL))).toHaveLength(1);
        // A pane too short for two labels at all keeps what it had.
        const tiny: PriceScale = { mode: 'linear', min: 0.2, max: 1.4, base: 0 };
        expect(scaleTicks(tiny, 30, 44, 1, LABEL)).toEqual(scaleTicks(tiny, 30, 44, 1));
    });

    test('in every mode and range, a short pane writes two labels apart or keeps its ticks', () => {
        for (const mode of MODES) {
            for (const view of VIEWS) {
                for (const height of [40, 60, 84]) {
                    const scale: PriceScale = { mode, ...view, base: (view.min + view.max) / 2 };
                    const plain = scaleTicks(scale, height, 44, 2);
                    const ticks = scaleTicks(scale, height, 44, 2, LABEL);
                    if (ticks === plain || JSON.stringify(ticks) === JSON.stringify(plain)) continue;
                    const ys = writtenYs(scale, height, ticks);
                    expect(ys.length).toBeGreaterThanOrEqual(2);
                    for (let index = 1; index < ys.length; index++)
                        expect(Math.abs(ys[index]! - ys[index - 1]!)).toBeGreaterThanOrEqual(3 * LABEL);
                    expect(writtenYs(scale, height, plain).length).toBeLessThan(2);
                }
            }
        }
    });
});

describe('smallerRoundStep', () => {
    test('walks down the round steps one at a time, with the decimals each needs', () => {
        const steps: RoundStep[] = [roundStep(10)];
        for (let count = 0; count < 9; count++) steps.push(smallerRoundStep(steps.at(-1)!));
        expect(steps.map((step) => step.step)).toEqual([10, 5, 2.5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05]);
        expect(steps.map((step) => step.decimals)).toEqual([0, 0, 1, 0, 0, 1, 2, 1, 1, 2]);
    });
});

describe('scaleLabel', () => {
    test('prices show the asked-for decimals and never a negative zero', () => {
        const linear: PriceScale = { mode: 'linear', min: -1, max: 1, base: 0 };
        expect(scaleLabel(linear, 1234.5678, 2)).toBe('1234.57');
        expect(scaleLabel(linear, -0.0001, 2)).toBe('0.00');
        expect(scaleLabel(linear, -0.5, 1)).toBe('-0.5');
        expect(scaleLabel({ mode: 'log', min: 1, max: 10, base: 0 }, 2.5, 3)).toBe('2.500');
    });

    test('percent labels are signed changes from the base', () => {
        const scale: PriceScale = { mode: 'percent', min: 90, max: 110, base: 100 };
        expect(scaleLabel(scale, 102.5, 4)).toBe('+2.50%');
        expect(scaleLabel(scale, 99, 4)).toBe('-1.00%');
        expect(scaleLabel(scale, 100, 4)).toBe('0.00%');
        expect(scaleLabel(scale, 99.999, 4)).toBe('0.00%');
    });
});

describe('invalid scales and prices', () => {
    test('every function refuses a scale it cannot use', () => {
        const bad: [PriceScale, string][] = [
            [{ mode: 'linear', min: 5, max: 5, base: 0 }, 'empty or reversed'],
            [{ mode: 'linear', min: 6, max: 5, base: 0 }, 'empty or reversed'],
            [{ mode: 'linear', min: Number.NaN, max: 5, base: 0 }, 'not finite'],
            [{ mode: 'log', min: 0, max: 5, base: 0 }, 'log scale needs positive prices'],
            [{ mode: 'percent', min: 1, max: 5, base: 0 }, 'non-zero base'],
            [{ mode: 'percent', min: 1, max: 5, base: Infinity }, 'non-zero base'],
            [{ mode: 'cubic' as PriceScaleMode, min: 1, max: 5, base: 1 }, 'Unknown price scale mode']
        ];
        for (const [scale, message] of bad) {
            expect(() => scaleToY(scale, 100, 3)).toThrow(message);
            expect(() => scaleToPrice(scale, 100, 3)).toThrow(message);
            expect(() => zoomScale(scale, 100, 50, 2)).toThrow(message);
            expect(() => panScale(scale, 100, 5)).toThrow(message);
            expect(() => scaleTicks(scale, 100, 44, 2)).toThrow(message);
            expect(() => scaleLabel(scale, 3, 2)).toThrow(message);
        }
    });

    test('prices, heights and ys that cannot be placed are refused', () => {
        const log: PriceScale = { mode: 'log', min: 1, max: 100, base: 1 };
        const linear: PriceScale = { mode: 'linear', min: 1, max: 100, base: 1 };
        expect(() => scaleToY(log, 100, 0)).toThrow('must be positive');
        expect(() => scaleToY(log, 100, -3)).toThrow('must be positive');
        expect(() => scaleLabel(log, -3, 2)).toThrow('must be positive');
        expect(() => scaleToY(linear, 100, Number.NaN)).toThrow('finite number');
        expect(() => scaleToY(linear, 0, 5)).toThrow('Pane height');
        expect(() => scaleToY(linear, -10, 5)).toThrow('Pane height');
        expect(() => scaleToPrice(linear, 100, Infinity)).toThrow('y to convert');
        expect(() => scaleToPrice(log, 100, -1e6)).toThrow('not a finite number');
        expect(() => scaleLabel(linear, 3, 101)).toThrow('Decimals');
    });
});

describe('the per-frame converter', () => {
    test('gives exactly what scaleToY gives, in every mode, at every price level and height', () => {
        for (const mode of MODES) {
            for (const view of VIEWS) {
                const scale: PriceScale = { mode, ...view, base: view.min };
                for (const height of HEIGHTS) {
                    const toY = scaleToYFunction(scale, height);
                    const step = (view.max - view.min) / 37;
                    // Prices inside the view, at its edges and beyond them on both sides.
                    for (let k = -10; k <= 47; k++) {
                        const price = view.min + k * step;
                        if (mode === 'log' && !(price > 0)) continue;
                        expect(toY(price)).toBe(scaleToY(scale, height, price));
                    }
                }
            }
        }
    });

    test('places prices as the linear price axis did, bit for bit, so candles drawn through it do not move', () => {
        const view = { min: 323.41, max: 331.87 };
        const toY = scaleToYFunction({ mode: 'linear', ...view, base: 0 }, 614);
        for (let price = 320; price < 335; price += 0.01) expect(toY(price)).toBe(priceToY(view, 614, price));
    });

    test('checks the scale and height once, when it is made', () => {
        expect(() => scaleToYFunction({ mode: 'log', min: 0, max: 10, base: 1 }, 100)).toThrow('positive prices');
        expect(() => scaleToYFunction({ mode: 'linear', min: 5, max: 5, base: 1 }, 100)).toThrow('empty or reversed');
        expect(() => scaleToYFunction({ mode: 'percent', min: 1, max: 5, base: 0 }, 100)).toThrow('non-zero base');
        expect(() => scaleToYFunction({ mode: 'linear', min: 1, max: 5, base: 1 }, 0)).toThrow('Pane height');
    });
});

describe('gestured scales', () => {
    const scale = (mode: PriceScaleMode, min: number, max: number): PriceScale => ({ mode, min, max, base: min });
    /** A scale can be drawn: finite, ordered, positive on a log scale. */
    function expectDrawable(result: PriceScale): void {
        expect(Number.isFinite(result.min) && Number.isFinite(result.max)).toBe(true);
        expect(result.max).toBeGreaterThan(result.min);
        if (result.mode === 'log') expect(result.min).toBeGreaterThan(0);
    }

    test('within the limits a gesture is the plain zoom or pan', () => {
        for (const mode of MODES) {
            const start = scale(mode, 323.4, 331.9);
            for (const factor of [0.5, 0.9, 1, 1.3, 4])
                expect(gestureZoomScale(start, 400, 120, factor)).toEqual(zoomScale(start, 400, 120, factor));
            for (const dy of [-150, -3, 0, 7.5, 300]) expect(gesturePanScale(start, 400, dy)).toEqual(panScale(start, 400, dy));
        }
    });

    test('a log scale stretched or squeezed without end stops at the limits, still drawable', () => {
        const start = scale('log', 323.4, 331.9);
        // Both edges move away from the anchor in step, so the zoom stops when the first reaches its limit.
        const out = gestureZoomScale(start, 400, 200, 0);
        expectDrawable(out);
        expect(out.min).toBeGreaterThanOrEqual(GESTURE_LOG_FLOOR * (1 - 1e-9));
        expect(out.max).toBeLessThanOrEqual(GESTURE_PRICE_LIMIT * (1 + 1e-9));
        expect(Math.min(out.min / GESTURE_LOG_FLOOR, GESTURE_PRICE_LIMIT / out.max)).toBeCloseTo(1, 6);
        const inward = gestureZoomScale(start, 400, 200, Number.POSITIVE_INFINITY);
        expectDrawable(inward);
        expectNear(Math.log(inward.max) - Math.log(inward.min), GESTURE_MIN_RELATIVE_SPAN, 1e-6);
        expect(inward.min).toBeGreaterThan(323.4);
        expect(inward.max).toBeLessThan(331.9);
    });

    test('a linear scale squeezed without end keeps a millionth of its price, or a floor near zero', () => {
        const far = gestureZoomScale(scale('linear', 323.4, 331.9), 400, 0, Number.POSITIVE_INFINITY);
        expectDrawable(far);
        expect(far.max - far.min).toBeGreaterThanOrEqual(GESTURE_MIN_RELATIVE_SPAN * Math.abs(far.max) * (1 - 1e-9));
        const nearZero = gestureZoomScale(scale('linear', -1, 1), 400, 200, Number.POSITIVE_INFINITY);
        expectDrawable(nearZero);
        expect(nearZero.max - nearZero.min).toBeGreaterThanOrEqual(GESTURE_MIN_SPAN * (1 - 1e-9));
        const wide = gestureZoomScale(scale('linear', -1, 1), 400, 100, 0);
        expectDrawable(wide);
        expect(Math.max(-wide.min, wide.max)).toBeLessThanOrEqual(GESTURE_PRICE_LIMIT * (1 + 1e-9));
    });

    test('a pan without end stops at the limits', () => {
        const logUp = gesturePanScale(scale('log', 323.4, 331.9), 400, 1e12);
        expectDrawable(logUp);
        expectNear(logUp.max, GESTURE_PRICE_LIMIT, 1e-6);
        const logDown = gesturePanScale(scale('log', 323.4, 331.9), 400, -1e12);
        expectDrawable(logDown);
        expectNear(logDown.min, GESTURE_LOG_FLOOR, 1e-6);
        // A linear scale stops where it would be narrower than a millionth of the prices it shows.
        const linear = gesturePanScale(scale('linear', 323.4, 331.9), 400, 1e12);
        expectDrawable(linear);
        expectNear(linear.max, (331.9 - 323.4) / GESTURE_MIN_RELATIVE_SPAN, 1e-6);
    });

    test('a scale set beyond the limits may come back but not go further out', () => {
        const tiny = scale('log', 1e-14, 1e-13);
        const down = gesturePanScale(tiny, 400, -500);
        expectNear(down.min, tiny.min, 1e-12);
        expectNear(down.max, tiny.max, 1e-12);
        const up = gesturePanScale(tiny, 400, 500);
        expect(up.min).toBeGreaterThan(tiny.min);
        const outward = gestureZoomScale(tiny, 400, 200, 0);
        expectDrawable(outward);
        expect(outward.min).toBeGreaterThanOrEqual(tiny.min * (1 - 1e-9));
        // Narrower than the narrowest a gesture makes: zooming in further is refused, zooming out is not.
        const thin = scale('linear', 100, 100 + 1e-8);
        expect(gestureZoomScale(thin, 400, 200, 50)).toEqual(thin);
        const widened = gestureZoomScale(thin, 400, 200, 0.5);
        expect(widened.max - widened.min).toBeCloseTo(2e-8, 12);
    });

    test('long runs of extreme gestures never throw and always leave a drawable scale', () => {
        for (const mode of MODES) {
            let current = scale(mode, 323.4, 331.9);
            for (let step = 0; step < 400; step++) {
                const phase = step % 4;
                if (phase === 0) current = gestureZoomScale(current, 300, (step * 37) % 300, 1e-9);
                else if (phase === 1) current = gesturePanScale(current, 300, step % 8 < 4 ? 1e9 : -1e9);
                else if (phase === 2) current = gestureZoomScale(current, 300, (step * 53) % 300, 1e9);
                else current = gesturePanScale(current, 300, -1e9);
                expectDrawable(current);
            }
        }
    });

    test('the anchor is kept inside the pane', () => {
        const start = scale('linear', 100, 200);
        expect(gestureZoomScale(start, 400, -500, 2)).toEqual(zoomScale(start, 400, 0, 2));
        expect(gestureZoomScale(start, 400, 900, 2)).toEqual(zoomScale(start, 400, 400, 2));
    });

    test('bad input is refused', () => {
        const start = scale('linear', 100, 200);
        expect(() => gestureZoomScale(start, 400, 100, -1)).toThrow('Zoom factor must be zero or more, got -1');
        expect(() => gestureZoomScale(start, 400, 100, Number.NaN)).toThrow('Zoom factor');
        expect(() => gestureZoomScale(start, 400, Number.NaN, 2)).toThrow('Zoom anchor must be a finite y');
        expect(() => gesturePanScale(start, 400, Number.POSITIVE_INFINITY)).toThrow('Pan distance must be a finite number');
    });
});
