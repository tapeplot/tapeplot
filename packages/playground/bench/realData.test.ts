// node:test rather than bun:test, which `bun test` runs alike: the playground's type check covers this file,
// and Bun's own test types are not installed. Its `describe` and `test` return promises that the runner awaits.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { parseBenchData, placeTrades, readBenchData } from './realData';
import { SAMPLE_PATH as SAMPLE, syntheticSample } from './sample/syntheticSample';

/** Three one-minute bars, an overnight gap, then two more. */
const BARS: readonly (readonly unknown[])[] = [
    [1000, 10, 11, 9, 10.5, 100],
    [1060, 10.5, 11, 10, 10.8, 120],
    [1120, 10.8, 11.2, 10.6, 11, 90],
    [50_000, 11.4, 11.6, 11.1, 11.5, 300],
    [50_060, 11.5, 11.7, 11.4, 11.6, 210]
];

/** A small valid file of those bars and one trade, with one field replaced. */
const withField = (key: string, value: unknown): Record<string, unknown> => ({
    format: 'tapeplot-bench-data',
    version: 1,
    barIntervalSeconds: 60,
    bars: BARS,
    trades: [{ side: 'long', entryTime: 1060, entryPrice: 10.8, exitTime: 50_000, exitPrice: 11.5, profit: 70 }],
    [key]: value
});
const withBar = (index: number, row: unknown): Record<string, unknown> =>
    withField(
        'bars',
        BARS.map((bar, i) => (i === index ? row : bar))
    );
const withTrade = (fields: Record<string, unknown>): Record<string, unknown> =>
    withField('trades', [{ side: 'long', entryTime: 1060, entryPrice: 10.8, exitTime: 50_000, exitPrice: 11.5, ...fields }]);

/** Checks that a file is refused with an error whose message holds `part`. */
function refuses(value: unknown, part: string): void {
    assert.throws(
        () => parseBenchData(value),
        (error: unknown) => error instanceof Error && error.message.includes(part)
    );
}

void describe('the synthetic sample', () => {
    void test('is what its generator writes', async () => {
        assert.deepEqual(JSON.parse(await readFile(SAMPLE, 'utf8')), syntheticSample());
    });

    void test('loads, places eleven trades on its bars and reports the one outside them', async () => {
        const data = await readBenchData(SAMPLE);
        assert.equal(data.barIntervalSeconds, 60);
        assert.equal(data.bars.length, 500);
        assert.equal(data.tradesInFile, 12);
        assert.equal(data.trades.length, 11);
        assert.deepEqual(data.tradesOutsideBars, [11]);
        assert.deepEqual(
            data.trades.map((trade) => [trade.entryIndex, trade.exitIndex]),
            [
                [5, 22],
                [30, 41],
                [60, 118],
                [125, 131],
                [150, 200],
                [210, 215],
                [250, 330],
                [385, 395],
                [400, 420],
                [430, 433],
                [450, 470]
            ]
        );
        // 99.95 - 99.91, a hundred units' move.
        assert.equal(data.trades[0]?.profit, 4);
        assert.equal(data.trades[1]?.profit, undefined);
    });
});

void describe('placeTrades', () => {
    const place = (entryTime: number, exitTime: number) =>
        placeTrades(parseBenchData(withTrade({ entryTime, exitTime }))).trades.map((trade) => [trade.entryIndex, trade.exitIndex]);

    void test('a time lands on the bar that contains it, and a time in a gap on the last bar before the gap', () => {
        assert.deepEqual(place(1000, 1059), [[0, 0]]);
        assert.deepEqual(place(1060, 1125), [[1, 2]]);
        assert.deepEqual(place(30_000, 50_000), [[2, 3]]);
    });

    void test('the last bar holds times until it closes', () => {
        assert.deepEqual(place(50_060, 50_119), [[4, 4]]);
    });

    void test('a trade entering before the first bar or exiting after the last bar closes is counted, not placed', () => {
        const trades = [
            { side: 'long', entryTime: 999, entryPrice: 10, exitTime: 1060, exitPrice: 11 },
            { side: 'short', entryTime: 1060, entryPrice: 10, exitTime: 1120, exitPrice: 9 },
            { side: 'short', entryTime: 50_060, entryPrice: 10, exitTime: 50_120, exitPrice: 9 }
        ];
        const data = placeTrades(parseBenchData(withField('trades', trades)));
        assert.equal(data.tradesInFile, 3);
        assert.deepEqual(data.tradesOutsideBars, [0, 2]);
        assert.deepEqual(
            data.trades.map((trade) => [trade.side, trade.entryIndex, trade.exitIndex]),
            [['short', 1, 2]]
        );
    });
});

void describe('parseBenchData', () => {
    void test('reads bar rows into bars and keeps a trade without a profit without one', () => {
        const data = parseBenchData(withTrade({}));
        assert.deepEqual(data.bars[3], { time: 50_000, open: 11.4, high: 11.6, low: 11.1, close: 11.5, volume: 300 });
        assert.equal('profit' in data.trades[0]!, false);
        assert.deepEqual(parseBenchData(withField('trades', [])).trades, []);
    });

    void test('rejects a file that is not of this format and version', () => {
        refuses([], 'Benchmark data must be a JSON object');
        refuses(withField('format', 'other'), 'format must be "tapeplot-bench-data", got "other"');
        refuses(withField('version', 2), 'version must be 1');
        refuses(withField('extra', true), 'Benchmark data has an unknown field "extra"');
        refuses(withField('barIntervalSeconds', 0), 'barIntervalSeconds must be a whole number of seconds above 0');
        refuses(withField('barIntervalSeconds', '60'), 'barIntervalSeconds must be a whole number');
    });

    void test('names the bar and the column of every problem in the bars', () => {
        refuses(withField('bars', []), 'bars must hold at least one bar');
        refuses(withField('bars', {}), 'bars must be an array');
        refuses(withBar(2, [1120, 10.8, 11.2, 10.6, 11]), 'bars[2] must be [time, open, high, low, close, volume]');
        refuses(withBar(1, [1060.5, 10.5, 11, 10, 10.8, 120]), 'bars[1][0] (time) must be a whole number of seconds');
        refuses(withBar(1, [1000, 10.5, 11, 10, 10.8, 120]), 'bars[1][0] (time) 1000 is not after bars[0][0] 1000');
        refuses(withBar(4, [50_060, '11.5', 11.7, 11.4, 11.6, 210]), 'bars[4][1] (open) must be a finite number, got "11.5"');
        refuses(withBar(4, [50_060, 11.5, 11.55, 11.4, 11.6, 210]), 'bars[4][2] (high) 11.55 is below');
        refuses(withBar(4, [50_060, 11.5, 11.7, 11.52, 11.6, 210]), 'bars[4][3] (low) 11.52 is above');
        refuses(withBar(0, [1000, 10, 11, 9, 10.5, null]), 'bars[0][5] (volume) must be a finite number, got null');
        refuses(withBar(0, [1000, 10, 11, 9, 10.5, -1]), 'bars[0][5] (volume) must not be negative');
    });

    void test('names the trade and the field of every problem in the trades', () => {
        refuses(withField('trades', null), 'trades must be an array, got null');
        refuses(withField('trades', [7]), 'trades[0] must be an object, got 7');
        refuses(withTrade({ side: 'buy' }), 'trades[0].side must be "long" or "short", got "buy"');
        refuses(withTrade({ entryTime: undefined }), 'trades[0].entryTime must be a whole number');
        refuses(withTrade({ exitPrice: '11.5' }), 'trades[0].exitPrice must be a finite number, got "11.5"');
        refuses(withTrade({ exitTime: 1000 }), 'trades[0].exitTime 1000 is before trades[0].entryTime 1060');
        refuses(withTrade({ profit: null }), 'trades[0].profit must be a finite number, got null');
        refuses(withTrade({ exitprice: 11.5 }), 'trades[0] has an unknown field "exitprice"');
    });
});
