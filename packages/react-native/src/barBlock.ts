import type { Bar, StudyOutputs, StudyValues } from '@tapeplot/core';
import { ProtocolError } from './protocolError';

/*
 * Bars and studies' values as they cross the bridge: plain lists of numbers, which take about two fifths of the text that
 * objects do (docs/react-native.md, "What it costs"). Numbers are written by JSON in full, so nothing is rounded.
 */

/** Bars in a compact form. */
export interface BarBlock {
    /** The first bar's time, then each bar's time after the one before it, in seconds. */
    readonly times: readonly number[];
    /** Open, high, low, close and volume of each bar, one bar after another. */
    readonly rows: readonly number[];
}

const ROW = 5;

/** Packs bars. Throws for a bar with a value that is not a finite number, which JSON cannot carry. */
export function packBars(bars: readonly Bar[]): BarBlock {
    const times = new Array<number>(bars.length);
    const rows = new Array<number>(bars.length * ROW);
    let before = 0;
    for (let i = 0, at = 0; i < bars.length; i++) {
        const { time, open, high, low, close, volume } = bars[i]!;
        // The sum is finite only when all six are.
        if (!Number.isFinite(time + open + high + low + close + volume))
            throw new Error(`Bar ${i} holds a value that is not a finite number: ${JSON.stringify(bars[i])}`);
        times[i] = time - before;
        before = time;
        rows[at++] = open;
        rows[at++] = high;
        rows[at++] = low;
        rows[at++] = close;
        rows[at++] = volume;
    }
    return { times, rows };
}

/** Unpacks bars. */
export function unpackBars({ times, rows }: BarBlock): Bar[] {
    const bars = new Array<Bar>(times.length);
    let time = 0;
    for (let i = 0, at = 0; i < times.length; i++) {
        time += times[i]!;
        bars[i] = { time, open: rows[at++]!, high: rows[at++]!, low: rows[at++]!, close: rows[at++]!, volume: rows[at++]! };
    }
    return bars;
}

/** Checks a block read from a message. */
export function readBarBlock(value: unknown, path: string): BarBlock {
    if (typeof value !== 'object' || value === null) throw new ProtocolError(path, 'must be a block of bars');
    const { times, rows, ...rest } = value as Record<string, unknown>;
    const [unknown] = Object.keys(rest);
    if (unknown !== undefined) throw new ProtocolError(`${path}.${unknown}`, 'is not a field of a block of bars');
    const block = { times: readNumbers(times, `${path}.times`), rows: readNumbers(rows, `${path}.rows`) };
    if (block.rows.length !== block.times.length * ROW)
        throw new ProtocolError(
            `${path}.rows`,
            `holds ${block.rows.length} values, and ${block.times.length} bars have ${block.times.length * ROW}`
        );
    return block;
}

function readNumbers(value: unknown, path: string): number[] {
    if (!Array.isArray(value)) throw new ProtocolError(path, 'must be a list of numbers');
    for (let i = 0; i < value.length; i++)
        if (!Number.isFinite(value[i])) throw new ProtocolError(`${path}[${i}]`, 'must be a finite number');
    return value as number[];
}

/** A study's output as it crosses the bridge: one value per bar with null for none, or points as times and values. */
export type PackedValues =
    | { readonly values: readonly (number | null)[] }
    | { readonly times: readonly number[]; readonly points: readonly number[] };

/** Packs a study's outputs. Throws for a value that is infinite; NaN, no value, is written as null. */
export function packOutputs(outputs: StudyOutputs): Record<string, PackedValues> {
    return Object.fromEntries(Object.entries(outputs).map(([name, values]) => [name, packValues(name, values)]));
}

function packValues(name: string, values: StudyValues): PackedValues {
    if ('points' in values) {
        for (const [i, point] of values.points.entries())
            if (!Number.isFinite(point.time + point.value)) throw new Error(`Point ${i} of output "${name}" is not finite`);
        return { times: values.points.map((point) => point.time), points: values.points.map((point) => point.value) };
    }
    return { values: Array.from(values, (value, i) => packValue(value, `Value ${i} of output "${name}"`)) };
}

/** A value for the bridge: null for NaN. Throws, naming `what`, for an infinite one. */
export function packValue(value: number, what: string): number | null {
    if (Number.isNaN(value)) return null;
    if (!Number.isFinite(value)) throw new Error(`${what} is infinite`);
    return value;
}

/** Checks and unpacks a study's outputs read from a message. */
export function readOutputs(value: unknown, path: string): StudyOutputs {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ProtocolError(path, 'must be an object of outputs');
    return Object.fromEntries(Object.entries(value).map(([name, packed]) => [name, readValues(packed, `${path}.${name}`)]));
}

function readValues(value: unknown, path: string): StudyValues {
    if (typeof value !== 'object' || value === null) throw new ProtocolError(path, 'must be the values of an output');
    const { values, times, points, ...rest } = value as Record<string, unknown>;
    const [unknown] = Object.keys(rest);
    if (unknown !== undefined) throw new ProtocolError(`${path}.${unknown}`, "is not a field of an output's values");
    if (values !== undefined) {
        if (times !== undefined || points !== undefined) throw new ProtocolError(path, 'has both values by bar and points');
        if (!Array.isArray(values)) throw new ProtocolError(`${path}.values`, 'must be a list of numbers and nulls');
        return Float64Array.from(values, (entry: unknown, i) => {
            if (entry === null) return Number.NaN;
            if (typeof entry !== 'number' || !Number.isFinite(entry))
                throw new ProtocolError(`${path}.values[${i}]`, 'must be a number or null');
            return entry;
        });
    }
    const at = readNumbers(times, `${path}.times`);
    const of = readNumbers(points, `${path}.points`);
    if (at.length !== of.length) throw new ProtocolError(`${path}.points`, `holds ${of.length} values for ${at.length} times`);
    return { points: at.map((time, i) => ({ time, value: of[i]! })) };
}
