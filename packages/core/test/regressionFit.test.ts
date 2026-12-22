import { describe, expect, test } from 'bun:test';
import { BarSeries, createDrawing, type Bar } from '../src/index';
import { drawingGeometry } from '../src/drawingGeometry';
import { RegressionFit } from '../src/regressionFit';
import { at, generator, geometryInput, MINUTE, syntheticBars, testSpace } from './drawingFixtures';

/** The fit by the textbook formulas from every bar of the span, for the running sums to be checked against. */
function bruteForce(series: BarSeries, from: number, to: number, log: boolean): { price(slot: number, deviations?: number): number } {
    const count = to - from + 1;
    const xs = Array.from({ length: count }, (_, i) => from + i);
    const ys = xs.map((bar) => (log ? Math.log(series.close[bar]!) : series.close[bar]!));
    const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / count;
    const [mx, my] = [mean(xs), mean(ys)];
    const slope = count === 1 ? 0 : mean(xs.map((x, i) => (x - mx) * (ys[i]! - my))) / mean(xs.map((x) => (x - mx) ** 2));
    const deviation = Math.sqrt(mean(ys.map((y, i) => (y - (my + slope * (xs[i]! - mx))) ** 2)));
    return {
        price: (slot, deviations = 0) => {
            const value = my + slope * (slot - mx) + deviations * deviation;
            return log ? Math.exp(value) : value;
        }
    };
}

function expectFit(fit: RegressionFit, series: BarSeries, from: number, to: number, log: boolean): void {
    const wanted = bruteForce(series, from, to, log);
    for (const slot of [from, (from + to) / 2, to, to + 10])
        for (const deviations of [-2, 0, 1.5]) expect(fit.price(slot, deviations)).toBeCloseTo(wanted.price(slot, deviations), 8);
    expect(fit.lastBar).toBe(to);
}

const seriesOf = (bars: readonly Bar[]): BarSeries => {
    const series = new BarSeries();
    series.setBars(bars);
    return series;
};

describe('a regression fit', () => {
    test('is the least-squares line of the closes and their deviation from it, on a linear and a log scale', () => {
        const series = seriesOf(syntheticBars(300, 11));
        for (const log of [false, true]) {
            for (const [from, to] of [
                [0, 299],
                [17, 120],
                [150, 151],
                [40, 40]
            ] as const) {
                const fit = new RegressionFit();
                fit.sync(series, from, to, log);
                expectFit(fit, series, from, to, log);
            }
        }
    });

    test('closes on a line have it, with no deviation', () => {
        const bars = syntheticBars(40).map((bar, i) => ({ ...bar, close: 100 + i / 4, high: 200, low: 1 }));
        const fit = new RegressionFit();
        fit.sync(seriesOf(bars), 5, 30, false);
        expect(fit.price(5)).toBeCloseTo(101.25);
        expect(fit.price(30)).toBeCloseTo(107.5);
        expect(fit.price(30, 3)).toBeCloseTo(107.5);
    });

    test('stays right as the last bar changes and bars are added, reading only from the last bar', () => {
        for (const log of [false, true]) {
            const all = syntheticBars(120, 5);
            const series = seriesOf(all.slice(0, 100));
            const fit = new RegressionFit();
            fit.sync(series, 40, 115, log);
            const random = generator(3);
            for (let i = 100; i < 120; i++) {
                for (let tick = 0; tick < 3; tick++) {
                    const close = all[i - 1]!.close + (random() - 0.5);
                    series.update({ ...all[i - 1]!, close, high: 200, low: 1 });
                    fit.sync(series, 40, 115, log);
                    expectFit(fit, series, 40, Math.min(115, i - 1), log);
                }
                series.update(all[i]!);
                fit.sync(series, 40, 115, log);
                expectFit(fit, series, 40, Math.min(115, i), log);
            }
            // A value written straight into an earlier bar's column, which only a whole replacement may change, is not read again.
            const live = seriesOf(all.slice(0, 100));
            const kept = new RegressionFit();
            kept.sync(live, 40, 200, log);
            const before = kept.price(60);
            live.close[50] = 10_000;
            kept.sync(live, 40, 200, log);
            expect(kept.price(60)).toBe(before);
        }
    });

    test('bars replaced whole, a moved end and another scale are fitted again', () => {
        const series = seriesOf(syntheticBars(80, 1));
        const fit = new RegressionFit();
        for (const [from, to, log] of [
            [10, 60, false],
            [10, 40, false],
            [20, 40, false],
            [5, 70, false],
            [5, 70, true]
        ] as const) {
            fit.sync(series, from, to, log);
            expectFit(fit, series, from, to, log);
        }
        series.setBars(syntheticBars(80, 2));
        fit.sync(series, 5, 70, true);
        expectFit(fit, series, 5, 70, true);
    });

    test('has nothing for a span with no bars, and refuses one that is not whole bars in order', () => {
        const series = seriesOf(syntheticBars(20));
        const fit = new RegressionFit();
        for (const [from, to] of [
            [-1, 10],
            [20, 30]
        ] as const) {
            fit.sync(series, 2, 10, false);
            fit.sync(series, from, to, false);
            expect(fit.lastBar).toBe(-1);
            expect(fit.price(5)).toBeNaN();
        }
        expect(() => fit.sync(series, 5, 4, false)).toThrow(/whole bar/);
        expect(() => fit.sync(series, 1.5, 4, false)).toThrow(/whole bar/);
    });
});

describe('a regression channel during a replay', () => {
    const all = syntheticBars(100, 4);
    const channel = createDrawing('regressionChannel', 'r', [at(20, 100), at(80, 100)], MINUTE);
    const drawnFrom = (bars: Bar[]) =>
        drawingGeometry(channel, geometryInput(testSpace({ bars })), { hot: false, selected: true })?.primitives;

    test('draws the same whatever the bars after the cursor are, and never past the cursor', () => {
        for (const cursor of [20, 21, 45, 79]) {
            // A replay gives the chart the bars up to its cursor. The same bars inside two different futures are one picture.
            const shown = all.slice(0, cursor + 1);
            const future = (factor: number): Bar[] =>
                all.map((bar, i) =>
                    i <= cursor
                        ? bar
                        : { ...bar, open: bar.open * factor, high: bar.high * factor, low: bar.low * factor, close: bar.close * factor }
                );
            const picture = drawnFrom(shown);
            expect(picture).toBeDefined();
            expect(drawnFrom(future(3).slice(0, cursor + 1))).toEqual(picture!);
            expect(drawnFrom(future(0.2).slice(0, cursor + 1))).toEqual(picture!);
            const right = testSpace().slotX(cursor + 0.5);
            for (const primitive of picture!) if (primitive.kind === 'line') expect(primitive.x2).toBeLessThanOrEqual(right);
        }
        // Before its first bar has come there is nothing to fit.
        expect(drawnFrom(all.slice(0, 20))).toBeUndefined();
    });

    test('bars played one by one give what the same bars loaded at once give, and stop moving it after its last bar', () => {
        const series = seriesOf(all.slice(0, 21));
        const fit = new RegressionFit();
        for (let cursor = 21; cursor < 100; cursor++) {
            series.update(all[cursor]!);
            fit.sync(series, 20, 80, false);
            expectFit(fit, seriesOf(all.slice(0, cursor + 1)), 20, Math.min(80, cursor), false);
        }
    });
});
