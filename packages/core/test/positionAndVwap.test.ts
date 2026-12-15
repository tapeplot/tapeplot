import { describe, expect, test } from 'bun:test';
import { AnchoredVwap } from '../src/anchoredVwap';
import { BarSeries, positionOutcome, type HighLowColumns } from '../src/index';
import { positionSide, rewardToRisk } from '../src/positionOutcome';
import { generator, syntheticBars } from './drawingFixtures';

/** Bars given as [high, low] pairs. */
function bars(pairs: [number, number][]): HighLowColumns {
    return { high: pairs.map(([high]) => high), low: pairs.map(([, low]) => low), length: pairs.length };
}

describe('a position’s outcome', () => {
    const long = { side: 'long' as const, entryBar: 1, endBar: 6, stop: 98, target: 104 };

    test('the target reached first', () => {
        const outcome = positionOutcome(
            long,
            bars([
                [110, 90],
                [101, 99],
                [102, 99],
                [104, 100],
                [101, 97]
            ])
        );
        expect(outcome).toEqual({ kind: 'target', bar: 3, expired: false });
    });

    test('the stop reached first', () => {
        expect(
            positionOutcome(
                long,
                bars([
                    [110, 90],
                    [101, 99],
                    [101, 98],
                    [105, 100]
                ])
            )
        ).toEqual({ kind: 'stop', bar: 2, expired: false });
    });

    test('both inside one bar is ambiguous, never guessed', () => {
        expect(
            positionOutcome(
                long,
                bars([
                    [110, 90],
                    [101, 99],
                    [104.5, 97.5],
                    [105, 100]
                ])
            )
        ).toEqual({ kind: 'ambiguous', bar: 2, expired: false });
    });

    test('neither yet is open, and expired once the bars reach the right edge', () => {
        const pairs: [number, number][] = [
            [110, 90],
            [101, 99],
            [102, 99],
            [103, 99]
        ];
        expect(positionOutcome(long, bars(pairs))).toEqual({ kind: 'open', bar: 3, expired: false });
        const full: [number, number][] = [...pairs, [103, 99], [103, 99], [103, 99]];
        expect(positionOutcome(long, bars(full))).toEqual({ kind: 'open', bar: 6, expired: true });
    });

    test('never looks before the entry bar, nor past the right edge or the bars given', () => {
        // Bar 0 reaches both levels but is before the entry; bar 7 reaches the target but is after the right edge.
        const pairs: [number, number][] = [
            [110, 90],
            [101, 99],
            [101, 99],
            [101, 99],
            [101, 99],
            [101, 99],
            [101, 99],
            [110, 99]
        ];
        expect(positionOutcome(long, bars(pairs))).toEqual({ kind: 'open', bar: 6, expired: true });
        // Given only up to bar 2, it reads only to bar 2, though the columns hold more.
        const columns = bars([
            [110, 90],
            [101, 99],
            [101, 99],
            [110, 90]
        ]);
        expect(positionOutcome(long, { ...columns, length: 3 })).toEqual({ kind: 'open', bar: 2, expired: false });
    });

    test('an entry bar not loaded is pending', () => {
        expect(positionOutcome({ ...long, entryBar: 5 }, bars([[1, 0]]))).toEqual({ kind: 'pending', bar: null, expired: false });
        expect(positionOutcome({ ...long, entryBar: -1 }, bars([[1, 0]]))).toEqual({ kind: 'pending', bar: null, expired: false });
    });

    test('a short position reads the levels the other way, and the entry bar counts whole', () => {
        const short = { side: 'short' as const, entryBar: 0, endBar: 5, stop: 102, target: 96 };
        expect(positionOutcome(short, bars([[101, 95.5]]))).toEqual({ kind: 'target', bar: 0, expired: false });
        expect(
            positionOutcome(
                short,
                bars([
                    [101, 97],
                    [102.5, 99]
                ])
            )
        ).toEqual({ kind: 'stop', bar: 1, expired: false });
    });

    test('a decided outcome does not change as bars arrive', () => {
        const pairs: [number, number][] = [
            [110, 90],
            [101, 99],
            [104, 100]
        ];
        const decided = positionOutcome(long, bars(pairs));
        expect(positionOutcome(long, bars([...pairs, [90, 80], [120, 60]]))).toEqual(decided);
    });

    test('side and reward to risk', () => {
        expect(positionSide(100, 98)).toBe('long');
        expect(positionSide(100, 102)).toBe('short');
        expect(() => positionSide(100, 100)).toThrow(/no side/);
        expect(rewardToRisk(100, 98, 104)).toBe(2);
        expect(() => positionOutcome({ ...long, stop: 105 }, bars([]))).toThrow(/wrong way round/);
    });
});

/** The anchored VWAP at a bar summed from scratch. */
function bruteForce(series: BarSeries, anchor: number, bar: number): number {
    let priceVolume = 0;
    let volume = 0;
    for (let i = anchor; i <= bar; i++) {
        priceVolume += ((series.high[i]! + series.low[i]! + series.close[i]!) / 3) * series.volume[i]!;
        volume += series.volume[i]!;
    }
    return volume > 0 ? priceVolume / volume : Number.NaN;
}

describe('the anchored VWAP', () => {
    test('matches a brute-force sum at every bar from the anchor', () => {
        const series = new BarSeries();
        series.setBars(syntheticBars(300, 11));
        for (const anchor of [0, 17, 150, 299]) {
            const vwap = new AnchoredVwap(anchor);
            vwap.sync(series);
            for (let bar = anchor; bar < series.length; bar++) expect(vwap.value(bar)).toBeCloseTo(bruteForce(series, anchor, bar), 9);
            expect(vwap.value(anchor - 1)).toBeNaN();
            expect(vwap.lastBar).toBe(series.length - 1);
        }
    });

    test('stays right as the last bar changes and bars are added, summing only from the last bar', () => {
        const all = syntheticBars(120, 5);
        const series = new BarSeries();
        series.setBars(all.slice(0, 100));
        const vwap = new AnchoredVwap(40);
        vwap.sync(series);
        const random = generator(3);
        for (let i = 100; i < 120; i++) {
            // The forming bar changes a few times, then the next one opens.
            for (let tick = 0; tick < 3; tick++) {
                const last = { ...all[i - 1]!, close: all[i - 1]!.close + (random() - 0.5), volume: all[i - 1]!.volume + tick * 10 };
                last.high = Math.max(last.high, last.close);
                last.low = Math.min(last.low, last.close);
                series.update(last);
                vwap.sync(series);
                expect(vwap.value(i - 1)).toBeCloseTo(bruteForce(series, 40, i - 1), 9);
            }
            series.update(all[i]!);
            vwap.sync(series);
            expect(vwap.value(i)).toBeCloseTo(bruteForce(series, 40, i), 9);
        }
        // Earlier values are untouched by the last bar's changes.
        expect(vwap.value(60)).toBeCloseTo(bruteForce(series, 40, 60), 9);
        // An update sums only from the last bar: a value written straight into an earlier bar's column (which only a
        // whole replacement may change) is not read again.
        const kept = vwap.value(60);
        series.high[50] = 10_000;
        series.update({ ...all[119]!, close: all[119]!.close + 0.25 });
        vwap.sync(series);
        expect(vwap.value(60)).toBe(kept);
    });

    test('bars replaced whole and a moved anchor sum again', () => {
        const series = new BarSeries();
        series.setBars(syntheticBars(50, 1));
        const vwap = new AnchoredVwap(10);
        vwap.sync(series);
        const before = series.revision;
        series.setBars(syntheticBars(30, 2));
        expect(series.revision).toBe(before + 1);
        vwap.sync(series);
        expect(vwap.lastBar).toBe(29);
        expect(vwap.value(20)).toBeCloseTo(bruteForce(series, 10, 20), 9);
        vwap.setAnchor(5);
        vwap.sync(series);
        expect(vwap.value(20)).toBeCloseTo(bruteForce(series, 5, 20), 9);
    });

    test('an anchor outside the bars has no values, and no volume is a gap', () => {
        const series = new BarSeries();
        series.setBars(syntheticBars(10, 1).map((bar) => ({ ...bar, volume: 0 })));
        const vwap = new AnchoredVwap(3);
        vwap.sync(series);
        expect(vwap.value(5)).toBeNaN();
        const outside = new AnchoredVwap(-2);
        outside.sync(series);
        expect(outside.lastBar).toBe(-1);
        expect(outside.value(0)).toBeNaN();
        expect(() => new AnchoredVwap(1.5)).toThrow(/whole bar/);
    });
});
