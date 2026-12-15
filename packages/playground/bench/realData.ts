import { readFile } from 'node:fs/promises';
import type { Bar, TradeSpan, UnixSeconds } from '@tapeplot/core';
import { upperBound } from '@tapeplot/core/internal';

/**
 * Real bars and a real backtest's trades for the benchmark, read from a file outside the repository.
 * Market and trading data never enter the repository, so the file's path is given at run time:
 *   bun run bench --data /absolute/path/to/data.json
 *
 * The file is one JSON object (version 1):
 *   {
 *     "format": "tapeplot-bench-data",
 *     "version": 1,
 *     "barIntervalSeconds": 60,
 *     "bars": [[time, open, high, low, close, volume], ...],
 *     "trades": [{ "side": "long", "entryTime": 0, "entryPrice": 0, "exitTime": 0, "exitPrice": 0, "profit": 0 }, ...]
 *   }
 * Times are whole seconds since the Unix epoch, UTC. Each bar is one row of six numbers, its open time first,
 * in strictly ascending time order. A trade's `side` is "long" or "short", it exits at or after its entry, and
 * `profit` (in the account's currency, fees included) is optional. No field may be missing, extra or of
 * another type: every problem is an error that names the field and its index.
 */

export const BENCH_DATA_FORMAT = 'tapeplot-bench-data';
export const BENCH_DATA_VERSION = 1;

/** One round trip as the file gives it: a closed trade span, with its profit when the backtest reports one. */
export interface BenchTrade extends TradeSpan {
    exitTime: UnixSeconds;
    exitPrice: number;
    profit?: number;
}

/** The file's contents, checked. */
export interface BenchData {
    barIntervalSeconds: number;
    bars: Bar[];
    trades: BenchTrade[];
}

/** A trade whose entry and exit both fall on a bar, with those bars' indexes. */
export interface PlacedTrade extends BenchTrade {
    entryIndex: number;
    exitIndex: number;
}

/** What the benchmark page draws from a data file, and what was left out of it. */
export interface RealBenchData {
    barIntervalSeconds: number;
    bars: Bar[];
    /** The trades that fall on the bars, in the file's order. */
    trades: PlacedTrade[];
    /** How many trades the file holds. */
    tradesInFile: number;
    /** Positions in the file of the trades that enter or exit outside the bars; they are not drawn. */
    tradesOutsideBars: number[];
}

const DATA_FIELDS = ['format', 'version', 'barIntervalSeconds', 'bars', 'trades'];
const TRADE_FIELDS = ['side', 'entryTime', 'entryPrice', 'exitTime', 'exitPrice', 'profit'];
const BAR_COLUMNS = ['time', 'open', 'high', 'low', 'close', 'volume'];

/** A value as an error message shows it: as JSON, cut short. */
function shown(value: unknown): string {
    if (value === undefined) return 'nothing';
    const text = JSON.stringify(value);
    return text.length > 60 ? `${text.slice(0, 60)}...` : text;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

function onlyFields(record: Record<string, unknown>, known: readonly string[], where: string): void {
    for (const key of Object.keys(record)) {
        if (!known.includes(key)) throw new Error(`${where} has an unknown field "${key}"; the known fields are ${known.join(', ')}`);
    }
}

function finite(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} must be a finite number, got ${shown(value)}`);
    return value;
}

function unixSeconds(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${field} must be a whole number of seconds since the Unix epoch, got ${shown(value)}`);
    }
    return value;
}

function parseBar(row: unknown, i: number, previous: Bar | undefined): Bar {
    const at = `bars[${i}]`;
    if (!isList(row) || row.length !== BAR_COLUMNS.length) {
        throw new Error(`${at} must be [${BAR_COLUMNS.join(', ')}], got ${shown(row)}`);
    }
    const column = (j: number): string => `${at}[${j}] (${BAR_COLUMNS[j]})`;
    const bar: Bar = {
        time: unixSeconds(row[0], column(0)),
        open: finite(row[1], column(1)),
        high: finite(row[2], column(2)),
        low: finite(row[3], column(3)),
        close: finite(row[4], column(4)),
        volume: finite(row[5], column(5))
    };
    if (previous && !(bar.time > previous.time)) {
        throw new Error(
            `${column(0)} ${bar.time} is not after bars[${i - 1}][0] ${previous.time}; bars must be in strictly ascending time order`
        );
    }
    if (bar.high < Math.max(bar.open, bar.close)) throw new Error(`${column(2)} ${bar.high} is below the bar's open or close`);
    if (bar.low > Math.min(bar.open, bar.close)) throw new Error(`${column(3)} ${bar.low} is above the bar's open or close`);
    if (bar.volume < 0) throw new Error(`${column(5)} must not be negative, got ${bar.volume}`);
    return bar;
}

function parseTrade(value: unknown, i: number): BenchTrade {
    const at = `trades[${i}]`;
    if (!isRecord(value)) throw new Error(`${at} must be an object, got ${shown(value)}`);
    onlyFields(value, TRADE_FIELDS, at);
    if (value.side !== 'long' && value.side !== 'short') throw new Error(`${at}.side must be "long" or "short", got ${shown(value.side)}`);
    const trade: BenchTrade = {
        side: value.side,
        entryTime: unixSeconds(value.entryTime, `${at}.entryTime`),
        entryPrice: finite(value.entryPrice, `${at}.entryPrice`),
        exitTime: unixSeconds(value.exitTime, `${at}.exitTime`),
        exitPrice: finite(value.exitPrice, `${at}.exitPrice`)
    };
    if (trade.exitTime < trade.entryTime) {
        throw new Error(`${at}.exitTime ${trade.exitTime} is before ${at}.entryTime ${trade.entryTime}`);
    }
    if ('profit' in value) trade.profit = finite(value.profit, `${at}.profit`);
    return trade;
}

/** Checks a parsed data file against the format above, and returns its bars and trades. */
export function parseBenchData(value: unknown): BenchData {
    if (!isRecord(value)) throw new Error(`Benchmark data must be a JSON object, got ${shown(value)}`);
    onlyFields(value, DATA_FIELDS, 'Benchmark data');
    if (value.format !== BENCH_DATA_FORMAT) throw new Error(`format must be "${BENCH_DATA_FORMAT}", got ${shown(value.format)}`);
    if (value.version !== BENCH_DATA_VERSION) {
        throw new Error(`version must be ${BENCH_DATA_VERSION}, the only version this benchmark reads, got ${shown(value.version)}`);
    }
    const barIntervalSeconds = value.barIntervalSeconds;
    if (typeof barIntervalSeconds !== 'number' || !Number.isSafeInteger(barIntervalSeconds) || barIntervalSeconds <= 0) {
        throw new Error(`barIntervalSeconds must be a whole number of seconds above 0, got ${shown(barIntervalSeconds)}`);
    }
    if (!isList(value.bars)) throw new Error(`bars must be an array, got ${shown(value.bars)}`);
    if (value.bars.length === 0) throw new Error('bars must hold at least one bar');
    const bars: Bar[] = [];
    for (let i = 0; i < value.bars.length; i++) bars.push(parseBar(value.bars[i], i, bars[i - 1]));
    if (!isList(value.trades)) throw new Error(`trades must be an array, got ${shown(value.trades)}`);
    const trades = value.trades.map(parseTrade);
    return { barIntervalSeconds, bars, trades };
}

/**
 * Places each trade on the bars by binary search: a time lands on the bar that contains it, the last bar
 * opening at or before it, as `TimeIndex` places it. A trade entering before the first bar opens or exiting
 * after the last bar closes is not placed; its position in the file is listed instead.
 */
export function placeTrades(data: BenchData): RealBenchData {
    const { bars, barIntervalSeconds } = data;
    const times = Float64Array.from(bars, (bar) => bar.time);
    const first = times[0]!;
    const end = times[times.length - 1]! + barIntervalSeconds;
    const barOf = (time: number): number | null => (time < first || time >= end ? null : upperBound(times, time) - 1);
    const trades: PlacedTrade[] = [];
    const tradesOutsideBars: number[] = [];
    data.trades.forEach((trade, i) => {
        const entryIndex = barOf(trade.entryTime);
        const exitIndex = barOf(trade.exitTime);
        if (entryIndex === null || exitIndex === null) tradesOutsideBars.push(i);
        else trades.push({ ...trade, entryIndex, exitIndex });
    });
    return { barIntervalSeconds, bars, trades, tradesInFile: data.trades.length, tradesOutsideBars };
}

/** Reads, checks and places a data file. Every error names the file. */
export async function readBenchData(file: string): Promise<RealBenchData> {
    const text = await readFile(file, 'utf8');
    try {
        return placeTrades(parseBenchData(JSON.parse(text)));
    } catch (error) {
        throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}
