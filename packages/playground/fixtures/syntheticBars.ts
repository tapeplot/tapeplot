import { ZoneClock, type Bar } from '@tapeplot/core';

/** A small seeded generator, so every run and every machine gets the same bars. */
export function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const SESSION_BARS = 390;
const SECONDS_PER_DAY = 86_400;
/** Tuesday 2 January 2024, 14:30 UTC: the open of a regular US session. */
const FIRST_SESSION_OPEN = 1_704_205_800;
/** Monday 4 March 2024, 00:00 UTC. New York moves its clocks forward on the Sunday after, 10 March. */
const FIRST_EXTENDED_DAY = 1_709_510_400;
/** Pre-market opens at 04:00 New York time and after-hours closes at 20:00: sixteen hours of one-minute bars. */
const EXTENDED_OPEN_MINUTE = 4 * 60;
const EXTENDED_BARS = 16 * 60;
const REGULAR_OPEN_MINUTE = 9 * 60 + 30;
const newYork = new ZoneClock('America/New_York');

/**
 * The bars of each session: `open` is the first bar's time, `count` how many bars it holds and
 * `seconds` how far apart they are.
 */
interface Session {
    open: number;
    count: number;
    seconds: number;
}

/**
 * A random walk over sessions, which stands in for market data where the shape of the data matters
 * (count, gaps, volatility) and the actual prices do not. `sessionOf(day)` gives the session of each
 * day from the first, or null for a day without one. Each session opens with a jump from the previous
 * close; `volatility` scales every move, so bars of a day can swing as much as a day's bars should.
 */
function walkBars(count: number, seed: number, sessionOf: (day: number) => Session | null, volatility: number): Bar[] {
    const random = seededRandom(seed);
    const bars: Bar[] = [];
    let close = 327.5;
    for (let day = 0; bars.length < count; day++) {
        const session = sessionOf(day);
        if (!session) continue;
        close *= 1 + (random() - 0.5) * 0.012;
        for (let bar = 0; bar < session.count && bars.length < count; bar++) {
            const open = close;
            const move = (random() - 0.5) * 0.0016 * open * volatility;
            close = Math.max(1, open + move);
            const high = Math.max(open, close) + random() * 0.0006 * open * volatility;
            const low = Math.min(open, close) - random() * 0.0006 * open * volatility;
            bars.push({
                time: session.open + bar * session.seconds,
                open: round(open),
                high: round(high),
                low: round(low),
                close: round(close),
                volume: Math.round(2000 + random() * 18_000)
            });
        }
    }
    return bars;
}

const isWeekend = (utcMidnightOrLater: number): boolean => {
    const weekday = new Date(utcMidnightOrLater * 1000).getUTCDay();
    return weekday === 0 || weekday === 6;
};

/** The UTC time of a New York wall-clock minute on the calendar date that starts at `utcMidnight`, whichever side of a clock change it falls. */
const newYorkTime = (utcMidnight: number, minute: number): number =>
    utcMidnight + minute * 60 - newYork.offsetSeconds(utcMidnight + 12 * 3600);

/** Generated one-minute bars in regular-session blocks of 390 from 2 January 2024, with overnight and weekend gaps. */
export function syntheticBars(count: number, seed = 42): Bar[] {
    return walkBars(
        count,
        seed,
        (day) => {
            const open = FIRST_SESSION_OPEN + day * SECONDS_PER_DAY;
            return isWeekend(open) ? null : { open, count: SESSION_BARS, seconds: 60 };
        },
        1
    );
}

/**
 * Generated one-minute bars from 04:00 to 20:00 New York time on weekdays from Monday 4 March 2024: pre-market,
 * the regular session and after-hours. The clocks go forward on 10 March, so a week or more of them
 * crosses the change, and the bars open an hour earlier in UTC after it.
 */
export function extendedHoursBars(count: number, seed = 42): Bar[] {
    return walkBars(
        count,
        seed,
        (day) => {
            const midnight = FIRST_EXTENDED_DAY + day * SECONDS_PER_DAY;
            return isWeekend(midnight) ? null : { open: newYorkTime(midnight, EXTENDED_OPEN_MINUTE), count: EXTENDED_BARS, seconds: 60 };
        },
        1
    );
}

/** Generated daily bars, one per weekday from Tuesday 2 January 2024, each stamped with the regular open at 09:30 New York time. */
export function dailyBars(count: number, seed = 42): Bar[] {
    const firstDay = FIRST_SESSION_OPEN - (FIRST_SESSION_OPEN % SECONDS_PER_DAY);
    return walkBars(
        count,
        seed,
        (day) => {
            const midnight = firstDay + day * SECONDS_PER_DAY;
            return isWeekend(midnight) ? null : { open: newYorkTime(midnight, REGULAR_OPEN_MINUTE), count: 1, seconds: SECONDS_PER_DAY };
        },
        8
    );
}

/** Bars merged into bars `minutes` long, each opening on a multiple of that many minutes, as an exchange's five-minute bars do. */
export function mergeBars(bars: readonly Bar[], minutes: number): Bar[] {
    if (!(Number.isInteger(minutes) && minutes > 0)) throw new Error(`Bars merge into a whole number of minutes, got ${minutes}`);
    const seconds = minutes * 60;
    const merged: Bar[] = [];
    for (const bar of bars) {
        const time = bar.time - (bar.time % seconds);
        const last = merged[merged.length - 1];
        if (last && last.time === time) {
            last.high = Math.max(last.high, bar.high);
            last.low = Math.min(last.low, bar.low);
            last.close = bar.close;
            last.volume += bar.volume;
        } else {
            merged.push({ ...bar, time });
        }
    }
    return merged;
}

const round = (price: number): number => Math.round(price * 100) / 100;

/** Bars moved and stretched so their lowest low is `lowest` and their highest high `highest`, keeping their shape. Prices are rounded to whole numbers. */
export function spannedBars(bars: readonly Bar[], lowest: number, highest: number): Bar[] {
    const low = Math.min(...bars.map((bar) => bar.low));
    const high = Math.max(...bars.map((bar) => bar.high));
    if (!(high > low)) throw new Error('The bars need a range to stretch');
    const scale = (price: number): number => Math.round(lowest + ((price - low) / (high - low)) * (highest - lowest));
    return bars.map((bar) => ({ ...bar, open: scale(bar.open), high: scale(bar.high), low: scale(bar.low), close: scale(bar.close) }));
}
