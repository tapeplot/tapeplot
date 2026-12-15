/**
 * Demo indicator math for the pixel pages and the benchmark. This is fixture data, not library code:
 * the library only stores and draws values, which a host works out or fetches itself. The formulas are
 * the textbook ones, kept short; each result has one value per input value and NaN while warming up.
 */

/** Simple moving average of the last `period` values. */
export function simpleAverage(values: readonly number[], period: number): number[] {
    const out: number[] = [];
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i]!;
        if (i >= period) sum -= values[i - period]!;
        out.push(i >= period - 1 ? sum / period : Number.NaN);
    }
    return out;
}

/** Exponential moving average, started from the simple average of the first `period` values. Leading NaNs are skipped. */
export function exponentialAverage(values: readonly number[], period: number): number[] {
    const weight = 2 / (period + 1);
    const out: number[] = [];
    let seen = 0;
    let sum = 0;
    let average = Number.NaN;
    for (const value of values) {
        if (Number.isNaN(value)) {
            out.push(Number.NaN);
            continue;
        }
        seen++;
        if (seen < period) sum += value;
        else if (seen === period) average = (sum + value) / period;
        else average = value * weight + average * (1 - weight);
        out.push(seen >= period ? average : Number.NaN);
    }
    return out;
}

/** Bollinger bands: the simple average, and that plus and minus `width` standard deviations. */
export function bollingerBands(
    values: readonly number[],
    period: number,
    width: number
): { upper: number[]; middle: number[]; lower: number[] } {
    const middle = simpleAverage(values, period);
    const upper: number[] = [];
    const lower: number[] = [];
    for (let i = 0; i < values.length; i++) {
        const mean = middle[i]!;
        if (Number.isNaN(mean)) {
            upper.push(Number.NaN);
            lower.push(Number.NaN);
            continue;
        }
        let squares = 0;
        for (let k = i - period + 1; k <= i; k++) squares += (values[k]! - mean) ** 2;
        const deviation = Math.sqrt(squares / period);
        upper.push(mean + width * deviation);
        lower.push(mean - width * deviation);
    }
    return { upper, middle, lower };
}

/** Relative strength index with Wilder's smoothing, from 0 to 100. */
export function relativeStrength(values: readonly number[], period: number): number[] {
    const out: number[] = [Number.NaN];
    let gain = 0;
    let loss = 0;
    for (let i = 1; i < values.length; i++) {
        const change = values[i]! - values[i - 1]!;
        const up = Math.max(0, change);
        const down = Math.max(0, -change);
        if (i <= period) {
            gain += up / period;
            loss += down / period;
        } else {
            gain = (gain * (period - 1) + up) / period;
            loss = (loss * (period - 1) + down) / period;
        }
        out.push(i < period ? Number.NaN : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    }
    return out;
}

/** MACD: the fast average less the slow one, its signal line, and the difference between the two. */
export function movingAverageConvergence(
    values: readonly number[],
    fast: number,
    slow: number,
    signalPeriod: number
): { macd: number[]; signal: number[]; histogram: number[] } {
    const fastAverage = exponentialAverage(values, fast);
    const slowAverage = exponentialAverage(values, slow);
    const macd = fastAverage.map((value, i) => value - slowAverage[i]!);
    const signal = exponentialAverage(macd, signalPeriod);
    return { macd, signal, histogram: macd.map((value, i) => value - signal[i]!) };
}
