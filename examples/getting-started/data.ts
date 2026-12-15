import type { Bar } from '@tapeplot/core';

/*
 * Synthetic market data for the examples: a seeded random walk, so every run draws the same bars. It is not market data
 * and names no real instrument.
 */

/** A small seeded random number generator: the same seed gives the same numbers, from 0 up to 1. */
export function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const round = (price: number): number => Math.round(price * 100) / 100;

/** A bar at `time` that opens at `open` and moves at random. */
export function nextBar(time: number, open: number, random: () => number): Bar {
    const close = round(open * (1 + (random() - 0.5) * 0.004));
    return {
        time,
        open,
        high: round(Math.max(open, close) * (1 + random() * 0.0015)),
        low: round(Math.min(open, close) * (1 - random() * 0.0015)),
        close,
        volume: Math.round(1_000 + random() * 4_000)
    };
}

/** `count` bars of `intervalSeconds`, the first opening at `start` (Unix seconds) at a price of 100. */
export function generateBars(count: number, intervalSeconds: number, random: () => number, start = 1_704_205_800): Bar[] {
    const bars: Bar[] = [];
    let open = 100;
    for (let i = 0; i < count; i++) {
        const bar = nextBar(start + i * intervalSeconds, open, random);
        bars.push(bar);
        open = bar.close;
    }
    return bars;
}

/** The mean of the last `period` closes at each bar, NaN until there are that many. */
export function movingAverage(bars: readonly Bar[], period: number): number[] {
    return bars.map((_, index) => averageAt(bars, index, period));
}

/** The mean of the `period` closes up to and including bar `index`, NaN before there are that many. */
export function averageAt(bars: readonly Bar[], index: number, period: number): number {
    if (index + 1 < period) return Number.NaN;
    let sum = 0;
    for (let i = index + 1 - period; i <= index; i++) sum += bars[i]?.close ?? Number.NaN;
    return sum / period;
}
