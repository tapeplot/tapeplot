import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { upperBound } from '@tapeplot/core/internal';
import { syntheticBars } from '../../fixtures/syntheticBars';
import { BENCH_DATA_FORMAT, BENCH_DATA_VERSION } from '../realData';

/**
 * The benchmark's sample file, `synthetic-sample.json`: the playground's `syntheticBars`, scaled to open at 100, and
 * twelve trades whose prices are the closes of the bars their times fall on (the last bar's close for a time after the
 * bars). A trade with a profit has the move of a hundred units, in whole units. The trades' times are fixed here, so
 * the loader's test places them on the same bars whatever the bars' prices are. Run this file to write the sample, then
 * format the sample with `bun fmt`:
 *   bun packages/playground/bench/sample/syntheticSample.ts
 */

export const SAMPLE_PATH = path.join(import.meta.dirname, 'synthetic-sample.json');

const BAR_COUNT = 500;
const UNITS = 100;

/** The sample's trades: side, entry and exit times, and whether the file gives the trade a profit. */
const TRADES: readonly (readonly ['long' | 'short', number, number, boolean])[] = [
    ['long', 1_704_206_100, 1_704_207_120, true],
    ['short', 1_704_207_600, 1_704_208_260, false],
    ['long', 1_704_209_425, 1_704_212_880, true],
    ['long', 1_704_213_300, 1_704_213_660, false],
    ['short', 1_704_214_800, 1_704_217_800, true],
    ['long', 1_704_218_400, 1_704_218_700, true],
    ['short', 1_704_220_840, 1_704_225_600, false],
    ['long', 1_704_228_900, 1_704_292_500, true],
    ['short', 1_704_292_800, 1_704_294_000, true],
    ['long', 1_704_294_600, 1_704_294_780, false],
    ['long', 1_704_295_800, 1_704_297_000, true],
    // Exits after the last bar closes: counted, not drawn.
    ['long', 1_704_298_200, 1_704_299_640, false]
];

interface SampleTrade {
    side: 'long' | 'short';
    entryTime: number;
    entryPrice: number;
    exitTime: number;
    exitPrice: number;
    profit?: number;
}

/** The sample file's contents. */
export function syntheticSample(): {
    format: string;
    version: number;
    barIntervalSeconds: number;
    bars: number[][];
    trades: SampleTrade[];
} {
    const generated = syntheticBars(BAR_COUNT);
    const scale = UNITS / generated[0]!.open;
    const price = (value: number): number => Math.round(value * scale * 100) / 100;
    const bars = generated.map((bar) => [bar.time, price(bar.open), price(bar.high), price(bar.low), price(bar.close), bar.volume]);
    const times = generated.map((bar) => bar.time);
    /** The close of the last bar opening at or before `time`. */
    const closeAt = (time: number): number => {
        const index = upperBound(times, time) - 1;
        if (index < 0) throw new Error(`No bar holds ${time}`);
        return bars[index]![4]!;
    };
    const trades = TRADES.map(([side, entryTime, exitTime, hasProfit]): SampleTrade => {
        const entryPrice = closeAt(entryTime);
        const exitPrice = closeAt(exitTime);
        const trade: SampleTrade = { side, entryTime, entryPrice, exitTime, exitPrice };
        if (hasProfit) trade.profit = Math.round((side === 'long' ? exitPrice - entryPrice : entryPrice - exitPrice) * UNITS) || 0;
        return trade;
    });
    return { format: BENCH_DATA_FORMAT, version: BENCH_DATA_VERSION, barIntervalSeconds: 60, bars, trades };
}

/** The sample as JSON, each trade on a line of its own (the formatter keeps an object written on one line on one line). */
function sampleText(): string {
    const { trades, ...rest } = syntheticSample();
    const head = JSON.stringify(rest, null, 4).slice(0, -2);
    return `${head},\n    "trades": [\n${trades.map((trade) => `        ${JSON.stringify(trade)}`).join(',\n')}\n    ]\n}\n`;
}

if (import.meta.main) await writeFile(SAMPLE_PATH, sampleText());
