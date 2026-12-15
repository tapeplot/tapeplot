import { MONTHS, SECONDS_PER_DAY, minuteOfDay, twoDigits, type LocalTime, type ZoneClock } from './calendar';
import { lowerBound } from './search';
import { indexToX, type TimeView } from './timeAxis';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * How important a bar is as a place for a time label: the largest calendar boundary it starts.
 * A higher rank wins the space when labels would collide. A bar that starts nothing has rank 0.
 */
export const TickRank = /* @__PURE__ */ deepFreeze({
    minute: 1,
    fiveMinutes: 2,
    quarterHour: 3,
    halfHour: 4,
    hour: 5,
    twoHours: 6,
    fourHours: 7,
    day: 8,
    week: 9,
    month: 10,
    quarter: 11,
    /** July: halfway between years, so a long daily chart too crowded for quarters still has a label between its years. */
    halfYear: 12,
    year: 13,
    fiveYears: 14,
    decade: 15
} as const);
const HIGHEST_RANK = TickRank.decade;

/** One label on the time axis: its bar, its x in CSS pixels, its text and how large a calendar boundary it marks. */
export interface TimeTick {
    index: number;
    /** Center of the bar in CSS pixels. */
    x: number;
    label: string;
    /** The calendar boundary this bar starts; one of the `TickRank` values. */
    rank: number;
    /** True for a new day or anything larger; drawn with more weight. */
    major: boolean;
}

/**
 * The major periods of the time axis in view: the boundaries between them, and how many boundaries come before the
 * first in view, so alternate periods can be told apart in the same way however the view is scrolled.
 */
export interface TimePeriods {
    /** The rank a bar must have at least to start a period; one of the `TickRank` values. */
    rank: number;
    /** The bars in view that start a period, in ascending order. The first bar of the series starts none. */
    starts: number[];
    /** How many periods began before the first in view: the period in view before `starts[0]` is number `before`, counting from 0. */
    before: number;
}

/** The ranks a major period can be, smallest first: a step up is taken while the periods in view are too many. */
const PERIOD_LADDER = [TickRank.day, TickRank.month, TickRank.quarter, TickRank.year, TickRank.fiveYears, TickRank.decade] as const;

/**
 * The smallest major period for bars `intervalSeconds` long: a day for bars shorter than a day, a month for daily bars,
 * a quarter for weekly bars, and a year for monthly bars and longer.
 */
export function basePeriodRank(intervalSeconds: number): number {
    if (intervalSeconds < SECONDS_PER_DAY) return TickRank.day;
    if (intervalSeconds < 7 * SECONDS_PER_DAY) return TickRank.month;
    if (intervalSeconds < 28 * SECONDS_PER_DAY) return TickRank.quarter;
    return TickRank.year;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
/** Weeks counted from a Monday (1 January 1970 was a Thursday). */
const weekNumber = (local: LocalTime): number => Math.floor((local.dayNumber + 3) / 7);

function rankOf(local: LocalTime, before: LocalTime | null): number {
    // The first bar has nothing before it to compare with; it is treated as the start of a day.
    if (!before) return TickRank.day;
    if (local.year !== before.year)
        return local.year % 10 === 0 ? TickRank.decade : local.year % 5 === 0 ? TickRank.fiveYears : TickRank.year;
    if (local.month !== before.month)
        return local.month === 7 ? TickRank.halfYear : local.month % 3 === 1 ? TickRank.quarter : TickRank.month;
    if (local.dayNumber !== before.dayNumber) return weekNumber(local) !== weekNumber(before) ? TickRank.week : TickRank.day;
    const minute = minuteOfDay(local);
    const minuteBefore = minuteOfDay(before);
    if (minute === minuteBefore) return 0;
    const crossed = (period: number): boolean => Math.floor(minute / period) !== Math.floor(minuteBefore / period);
    if (crossed(240)) return TickRank.fourHours;
    if (crossed(120)) return TickRank.twoHours;
    if (crossed(60)) return TickRank.hour;
    if (crossed(30)) return TickRank.halfHour;
    if (crossed(15)) return TickRank.quarterHour;
    if (crossed(5)) return TickRank.fiveMinutes;
    return TickRank.minute;
}

/**
 * Chooses where time labels go for a series of bars. The axis gives each bar one slot, so nights and weekends take no
 * space; each bar is instead ranked by the boundary it starts (a year, a month, a day, an hour…) and labels are handed
 * out from the highest rank down wherever there is room. A rank is shown evenly or not at all: when fewer than half its
 * bars in view have room, none get a label. The leftmost label adds what the others leave out ("2 Jan", "Apr 2024").
 * Bars are ranked once, as they arrive, so choosing a view's labels costs a few binary searches.
 */
export class TimeTicks {
    private readonly clock: ZoneClock;
    private times: readonly UnixSeconds[] = [];
    /** For each rank, the indexes of the bars holding it, in ascending order. */
    private byRank: number[][] = [];
    private ranked = 0;
    private lastRanked: LocalTime | null = null;

    constructor(clock: ZoneClock) {
        this.clock = clock;
        this.setTimes([]);
    }

    /** Points the ticks at a series' bar times. Bars appended to the array later are picked up; call this again when bars are replaced. */
    setTimes(times: readonly UnixSeconds[]): void {
        this.times = times;
        this.byRank = Array.from({ length: HIGHEST_RANK + 1 }, () => []);
        this.ranked = 0;
        this.lastRanked = null;
    }

    /** The labels for a view, at least `minSpacing` pixels apart, in order of position. */
    select(view: TimeView, width: number, minSpacing: number): TimeTick[] {
        if (!(minSpacing > 0)) throw new Error(`Label spacing must be positive, got ${minSpacing}`);
        this.rankNewBars();
        const first = Math.max(0, Math.ceil(view.from));
        const last = Math.min(this.times.length - 1, Math.floor(view.from + width / view.slotWidth));
        if (last < first) return [];

        const capacity = Math.ceil(width / minSpacing) + 1;
        // A label takes a slot of `minSpacing` pixels. Its own slot must be free, and a label in a
        // neighboring slot must be far enough away; labels further off cannot be too close.
        const slots = new Uint16Array(capacity + 2);
        const ticks: TimeTick[] = [];
        for (let rank = HIGHEST_RANK; rank >= 1; rank--) {
            const indexes = this.byRank[rank]!;
            const start = lowerBound(indexes, first);
            const count = lowerBound(indexes, last + 1) - start;
            if (count === 0) continue;
            // The highest rank in view is always shown, thinned out if it has to be.
            const highest = ticks.length === 0;
            // More than twice the labels that fit can never be half placed.
            if (!highest && count > capacity * 2) continue;
            const stride = Math.max(1, Math.floor(count / (capacity * 2)));
            const placedBefore = ticks.length;
            for (let at = start; at < start + count; at += stride) {
                const index = indexes[at]!;
                const x = indexToX(view, index);
                const slot = Math.floor(x / minSpacing) + 1;
                if (slots[slot]! !== 0) continue;
                const before = slots[slot - 1]!;
                const after = slots[slot + 1]!;
                if (before !== 0 && x - ticks[before - 1]!.x < minSpacing) continue;
                if (after !== 0 && ticks[after - 1]!.x - x < minSpacing) continue;
                slots[slot] = ticks.length + 1;
                ticks.push({ index, x, label: this.shortLabel(index, rank), rank, major: rank >= TickRank.day });
            }
            if (!highest && (ticks.length - placedBefore) * 2 < count) {
                for (let at = placedBefore; at < ticks.length; at++) slots[Math.floor(ticks[at]!.x / minSpacing) + 1] = 0;
                ticks.length = placedBefore;
            }
        }
        ticks.sort((a, b) => a.x - b.x);
        const leftmost = ticks[0];
        if (leftmost && leftmost.rank >= TickRank.day && leftmost.rank < TickRank.year) {
            const local = this.clock.local(this.times[leftmost.index]!);
            leftmost.label =
                leftmost.rank >= TickRank.month ? `${leftmost.label} ${local.year}` : `${leftmost.label} ${MONTHS[local.month - 1]}`;
        }
        return ticks;
    }

    /**
     * The major periods in a view, for the grid's lines at their boundaries and the band on every other one. The period
     * starts as `basePeriodRank` says for bars `intervalSeconds` long and steps up the ladder day, month, quarter, year,
     * five years, decade while more boundaries are in view than one every `minSpacing` pixels, as the time labels are
     * spaced. A boundary is a bar holding that rank or a higher one (a quarter starts at a quarter's, a half-year's
     * or a year's first bar). Costs a few binary searches a rank plus the boundaries in view.
     */
    periods(view: TimeView, width: number, intervalSeconds: number, minSpacing: number): TimePeriods {
        if (!(minSpacing > 0)) throw new Error(`Period spacing must be positive, got ${minSpacing}`);
        this.rankNewBars();
        const first = Math.max(1, Math.ceil(view.from));
        const last = Math.min(this.times.length - 1, Math.floor(view.from + width / view.slotWidth));
        const most = Math.max(1, Math.floor(width / minSpacing));
        const base = basePeriodRank(intervalSeconds);
        const ladder = PERIOD_LADDER.filter((rank) => rank >= base);
        /** How many bars of `rank` or higher lie before index `end`. */
        const countBefore = (rank: number, end: number): number => {
            let count = 0;
            for (let r = rank; r <= HIGHEST_RANK; r++) count += lowerBound(this.byRank[r]!, end);
            return count;
        };
        let rank: number = ladder[ladder.length - 1]!;
        if (last >= first) {
            for (const step of ladder) {
                if (countBefore(step, last + 1) - countBefore(step, first) <= most) {
                    rank = step;
                    break;
                }
            }
        }
        // The first bar holds the day's rank only because nothing comes before it, and starts no period.
        const before = Math.max(0, countBefore(rank, first) - (this.times.length > 0 && rank <= TickRank.day ? 1 : 0));
        const starts: number[] = [];
        if (last >= first) {
            for (let r = rank; r <= HIGHEST_RANK; r++) {
                const indexes = this.byRank[r]!;
                for (let at = lowerBound(indexes, first); at < indexes.length && indexes[at]! <= last; at++) starts.push(indexes[at]!);
            }
            starts.sort((a, b) => a - b);
        }
        return { rank, starts, before };
    }

    /** A full description of an instant, for the crosshair. `withTime` adds the time of day. */
    fullLabel(time: UnixSeconds, withTime: boolean): string {
        const local = this.clock.local(time);
        const date = `${WEEKDAYS[local.weekday]} ${local.day} ${MONTHS[local.month - 1]} ${local.year}`;
        return withTime ? `${date}  ${twoDigits(local.hour)}:${twoDigits(local.minute)}` : date;
    }

    private rankNewBars(): void {
        for (; this.ranked < this.times.length; this.ranked++) {
            const local = this.clock.local(this.times[this.ranked]!);
            const rank = rankOf(local, this.lastRanked);
            if (rank !== 0) this.byRank[rank]!.push(this.ranked);
            this.lastRanked = local;
        }
    }

    private shortLabel(index: number, rank: number): string {
        const local = this.clock.local(this.times[index]!);
        if (rank >= TickRank.year) return String(local.year);
        if (rank >= TickRank.month) return MONTHS[local.month - 1]!;
        if (rank >= TickRank.day) return String(local.day);
        return `${twoDigits(local.hour)}:${twoDigits(local.minute)}`;
    }
}
