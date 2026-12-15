import type { TimedValue, UnixSeconds } from '@tapeplot/core';
import { seededRandom } from './syntheticBars';

const SECONDS_PER_DAY = 86_400;
/** Tuesday 2 January 2024, 00:00 UTC. */
const FIRST_DAY = 1_704_153_600;

/**
 * A balance recorded on some days only, as an account's cash or a portfolio's equity is: a random walk
 * from `start`, with a point on a day with chance `presence`, so two balances made with different seeds
 * fall on different, irregular sets of days. Days are whole UTC days from 2 January 2024.
 */
export function sampledBalance(days: number, seed: number, start: number, presence: number, drift = 0): TimedValue[] {
    const random = seededRandom(seed);
    const points: TimedValue[] = [];
    let value = start;
    for (let day = 0; day < days; day++) {
        value *= 1 + drift + (random() - 0.5) * 0.03;
        if (day === 0 || random() < presence)
            points.push({ time: FIRST_DAY + day * SECONDS_PER_DAY, value: Math.round(value * 100) / 100 });
    }
    return points;
}

/** The drawdown of each point from the highest value before it, in percent: zero or below. */
export function drawdownPercent(points: readonly TimedValue[]): TimedValue[] {
    let peak = -Infinity;
    return points.map(({ time, value }) => {
        peak = Math.max(peak, value);
        return { time, value: ((value - peak) / peak) * 100 };
    });
}

/** The times of some points, in order. */
export const timesOf = (points: readonly TimedValue[]): UnixSeconds[] => points.map((point) => point.time);
