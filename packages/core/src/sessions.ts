import { MINUTES_PER_DAY, minuteOfDay, twoDigits, ZoneClock, type LocalTime } from './calendar';
import { lowerBound } from './search';
import type { UnixSeconds } from './types';

/** The part of the trading day a time falls in: the regular session, before or after it, or closed. */
export type SessionKind = 'regular' | 'pre' | 'post' | 'closed';

/**
 * Says what part of the trading day a local wall-clock time falls in.
 *
 * Holidays and early closes are deliberately not modeled: no bars exist for a holiday, and the
 * bars of a short day simply stop early, so the shading drawn from bars is right without them.
 */
export interface SessionCalendar {
    /** The IANA time zone the rules are written in. */
    readonly timeZone: string;
    kindAt(local: LocalTime): SessionKind;
    /**
     * A number that is the same for every bar of one trading day and different for the next.
     * It is not always the local calendar day: a futures trading day starts the evening before.
     */
    tradingDay(local: LocalTime): number;
}

/**
 * One stretch of trading time on one weekday, in minutes after local midnight. The start is
 * included and the end is not, so a bar at 16:00 belongs to whatever starts at 16:00.
 */
export interface SessionRule {
    /** 0 is Sunday. */
    weekday: number;
    /** 0 to 1439. */
    start: number;
    /** 1 to 1440, where 1440 is the following midnight. A session that runs past midnight is two rules. */
    end: number;
    kind: Exclude<SessionKind, 'closed'>;
}

/** What `weeklySessions` makes a session calendar from: the zone, the weekly rules and when a trading day begins. */
export interface WeeklySessionsOptions {
    /** An IANA zone name such as `America/New_York`, or `UTC`. */
    timeZone: string;
    /** Every time that no rule covers is closed. Rules may touch but not overlap. */
    rules: readonly SessionRule[];
    /**
     * Minutes after local midnight at which a new trading day begins. Bars from then until midnight
     * belong to the next calendar day's trading day. The default, 0, keeps trading days on calendar days.
     */
    tradingDayStartsAt?: number;
}

const DAYS_PER_WEEK = 7;
const KIND_BY_CODE: readonly SessionKind[] = ['closed', 'regular', 'pre', 'post'];
const OPEN_KIND_CODES: ReadonlyMap<string, number> = new Map([
    ['regular', 1],
    ['pre', 2],
    ['post', 3]
]);
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Minutes after midnight, for writing rules legibly. */
const at = (hour: number, minute = 0): number => hour * 60 + minute;
const clockTime = (minutes: number): string => `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;

/**
 * A calendar that repeats every week. The kind of every minute of the week is worked out once, so
 * answering for a bar is a single array read.
 */
class WeeklyCalendar implements SessionCalendar {
    readonly timeZone: string;
    /** The kind code of each minute of the week, starting at Sunday midnight. */
    private readonly kinds: Uint8Array;
    private readonly tradingDayStartsAt: number;

    constructor(timeZone: string, kinds: Uint8Array, tradingDayStartsAt: number) {
        this.timeZone = timeZone;
        this.kinds = kinds;
        this.tradingDayStartsAt = tradingDayStartsAt;
    }

    kindAt(local: LocalTime): SessionKind {
        const minute = minuteOfDay(local);
        // A typed array reads undefined at a negative, fractional or too large index, which catches a
        // bad weekday; the minute is checked on its own so 24:00 cannot pass for the next midnight.
        const code = minute >= 0 && minute < MINUTES_PER_DAY ? this.kinds[local.weekday * MINUTES_PER_DAY + minute] : undefined;
        if (code === undefined) {
            throw new Error(`Not a valid local time: weekday ${local.weekday}, ${local.hour}:${local.minute}`);
        }
        return KIND_BY_CODE[code]!;
    }

    tradingDay(local: LocalTime): number {
        return this.tradingDayStartsAt > 0 && minuteOfDay(local) >= this.tradingDayStartsAt ? local.dayNumber + 1 : local.dayNumber;
    }
}

function describeRule(rule: SessionRule, index: number): string {
    const weekday = WEEKDAY_NAMES[rule.weekday] ?? `weekday ${rule.weekday}`;
    return `rule ${index} (${weekday} ${rule.start}–${rule.end}, ${rule.kind})`;
}

function assertTimeZone(timeZone: string): void {
    try {
        new ZoneClock(timeZone);
    } catch (error) {
        throw new Error(`Unknown time zone "${timeZone}"`, { cause: error });
    }
}

/**
 * Builds a calendar from a list of weekly sessions, so a host can describe its own market without
 * writing a class. Throws on a malformed or overlapping rule rather than guessing what was meant.
 */
export function weeklySessions(options: WeeklySessionsOptions): SessionCalendar {
    const { timeZone, rules, tradingDayStartsAt = 0 } = options;
    assertTimeZone(timeZone);
    if (!Number.isInteger(tradingDayStartsAt) || tradingDayStartsAt < 0 || tradingDayStartsAt >= MINUTES_PER_DAY) {
        throw new Error(`tradingDayStartsAt must be a whole number of minutes from 0 to 1439, got ${tradingDayStartsAt}`);
    }
    if (rules.length === 0) throw new Error('A session calendar needs at least one rule; with none, every time would be closed');

    const kinds = new Uint8Array(DAYS_PER_WEEK * MINUTES_PER_DAY);
    // Which rule claimed each minute, so an overlap can name both rules.
    const owners = new Int32Array(kinds.length).fill(-1);
    for (const [index, rule] of rules.entries()) {
        const { weekday, start, end, kind } = rule;
        if (!Number.isInteger(weekday) || weekday < 0 || weekday >= DAYS_PER_WEEK) {
            throw new Error(`Session ${describeRule(rule, index)}: weekday must be a whole number from 0 (Sunday) to 6`);
        }
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > MINUTES_PER_DAY || start >= end) {
            throw new Error(
                `Session ${describeRule(rule, index)}: start and end must be whole minutes with 0 ≤ start < end ≤ 1440; split a session that runs past midnight into two rules`
            );
        }
        const code = OPEN_KIND_CODES.get(kind);
        if (code === undefined) {
            throw new Error(`Session ${describeRule(rule, index)}: kind must be regular, pre or post; times no rule covers are closed`);
        }
        const offset = weekday * MINUTES_PER_DAY;
        for (let minute = offset + start; minute < offset + end; minute++) {
            const owner = owners[minute]!;
            if (owner !== -1) {
                throw new Error(
                    `Session ${describeRule(rules[owner]!, owner)} and ${describeRule(rule, index)} overlap at ${clockTime(minute - offset)}`
                );
            }
            owners[minute] = index;
            kinds[minute] = code;
        }
    }
    return new WeeklyCalendar(timeZone, kinds, tradingDayStartsAt);
}

/** US stocks in New York time, Monday to Friday: pre-market from 04:00, regular from 09:30, after-hours from 16:00 to 20:00. */
export function usEquities(): SessionCalendar {
    return weeklySessions({
        timeZone: 'America/New_York',
        rules: [1, 2, 3, 4, 5].flatMap((weekday): SessionRule[] => [
            { weekday, start: at(4), end: at(9, 30), kind: 'pre' },
            { weekday, start: at(9, 30), end: at(16), kind: 'regular' },
            { weekday, start: at(16), end: at(20), kind: 'post' }
        ])
    });
}

/** Every time is regular and trading days are calendar days in `timeZone`: for crypto, and for data with no session structure. */
export function alwaysOpen(timeZone: string): SessionCalendar {
    return weeklySessions({
        timeZone,
        rules: [0, 1, 2, 3, 4, 5, 6].map((weekday): SessionRule => ({ weekday, start: 0, end: MINUTES_PER_DAY, kind: 'regular' }))
    });
}

/**
 * The CME Globex week that most CME futures trade, in New York time: from 18:00 Sunday to 17:00 Friday, with a break
 * from 17:00 to 18:00 each weekday. All of it counts as regular trading. The trading day that opens at 18:00 is the next
 * calendar day's, as the exchange dates it, so Sunday evening belongs to Monday.
 *
 * CME states these hours in Central Time, as 17:00 Sunday to 16:00 Friday with a 60-minute break from 16:00; Chicago
 * and New York change their clocks together, so the two are the same instants all year. Checked on 14 December 2026
 * against the contract specifications on cmegroup.com of equity-index (E-mini S&P 500), crude oil, gold and 10-year
 * Treasury note futures, which all state these hours. It is not right for products with other hours: grains
 * (corn, for one, trades 19:00 to 07:45 and 08:30 to 13:20 Central Time) and the products CME's trading-hours page
 * groups as "24/7 Metals". Holidays and early closes are not modeled (see `SessionCalendar`): CME publishes
 * a schedule for each holiday, and a chart of such a day simply has fewer bars.
 */
export function cmeGlobex(): SessionCalendar {
    const evening = (weekday: number): SessionRule => ({ weekday, start: at(18), end: MINUTES_PER_DAY, kind: 'regular' });
    const day = (weekday: number): SessionRule => ({ weekday, start: 0, end: at(17), kind: 'regular' });
    return weeklySessions({
        timeZone: 'America/New_York',
        rules: [evening(0), ...[1, 2, 3, 4].flatMap((weekday) => [day(weekday), evening(weekday)]), day(5)],
        tradingDayStartsAt: at(18)
    });
}

export interface SessionRun {
    /** First and last bar index of the run, both included. */
    from: number;
    to: number;
    kind: SessionKind;
    tradingDay: number;
}

/**
 * Splits a bar series into runs of consecutive bars of one kind on one trading day.
 *
 * The time axis gives every bar the same slot, so nights and weekends take no space and a session
 * is simply a stretch of bars. Bars are classified once, as they arrive; only the first bar of each
 * run is stored, so appending a bar either lengthens the last run at no cost or starts a new one.
 * Answering for a view then costs a binary search plus the runs in it, however many bars are in view.
 */
export class SessionRuns {
    private readonly calendar: SessionCalendar;
    private readonly clock: ZoneClock;
    private times: readonly UnixSeconds[] = [];
    /** The index of the first bar of each run, ascending. A run ends where the next one starts. */
    private runStarts: number[] = [];
    private runKinds: SessionKind[] = [];
    private runDays: number[] = [];
    /** The index of each bar that starts a new trading day, ascending. */
    private dayStartIndexes: number[] = [];
    private classified = 0;
    /** The time of the last classified bar, to notice bars replaced without a call to `setTimes`. */
    private lastTime = -Infinity;

    constructor(calendar: SessionCalendar) {
        this.calendar = calendar;
        this.clock = new ZoneClock(calendar.timeZone);
        this.setTimes([]);
    }

    /** Points at a series' bar times. Bars appended to the array later are picked up; call again when bars are replaced. */
    setTimes(times: readonly UnixSeconds[]): void {
        this.times = times;
        this.runStarts = [];
        this.runKinds = [];
        this.runDays = [];
        this.dayStartIndexes = [];
        this.classified = 0;
        this.lastTime = -Infinity;
    }

    /**
     * The runs that overlap bars `from`..`to` (both included, clipped to the data), in order. Each run
     * is given whole, not cut to the range, so a caller can tell whether it starts or ends in view.
     */
    runs(from: number, to: number): SessionRun[] {
        const range = this.barRange(from, to);
        if (!range) return [];
        const result: SessionRun[] = [];
        // The run holding the first bar is the last one that starts at or before it.
        for (let run = lowerBound(this.runStarts, range.first + 1) - 1; run < this.runStarts.length; run++) {
            const start = this.runStarts[run]!;
            if (start > range.last) break;
            result.push({
                from: start,
                to: (this.runStarts[run + 1] ?? this.classified) - 1,
                kind: this.runKinds[run]!,
                tradingDay: this.runDays[run]!
            });
        }
        return result;
    }

    /**
     * The bar indexes in `from`..`to` at which a new trading day starts. The first bar is never one:
     * there is nothing before it, and the series may well begin part-way through a day.
     */
    dayStarts(from: number, to: number): number[] {
        const range = this.barRange(from, to);
        if (!range) return [];
        return this.dayStartIndexes.slice(lowerBound(this.dayStartIndexes, range.first), lowerBound(this.dayStartIndexes, range.last + 1));
    }

    /** Classifies any new bars, then clips a range of bar indexes to the data; null when no bar is in it. */
    private barRange(from: number, to: number): { first: number; last: number } | null {
        if (Number.isNaN(from) || Number.isNaN(to)) throw new Error(`A bar range needs two numbers, got ${from} to ${to}`);
        this.classifyNewBars();
        const first = Math.max(0, Math.ceil(from));
        const last = Math.min(this.classified - 1, Math.floor(to));
        return first <= last ? { first, last } : null;
    }

    private classifyNewBars(): void {
        const times = this.times;
        const known = this.classified;
        // Only times matter, so a live bar replaced with new prices changes nothing. A different time
        // at a classified index means the bars were swapped without telling us.
        if (times.length < known || (known > 0 && times[known - 1] !== this.lastTime)) {
            throw new Error('Bar times changed under SessionRuns; call setTimes whenever bars are replaced rather than appended');
        }
        for (let index = known; index < times.length; index++) {
            const time = times[index]!;
            if (!Number.isFinite(time)) throw new Error(`Bar ${index} has time ${time}, which is not a finite number`);
            if (!(time > this.lastTime)) {
                throw new Error(
                    `Bar ${index} at ${time} is not after the previous bar at ${this.lastTime}; times must be strictly ascending`
                );
            }
            const local = this.clock.local(time);
            const kind = this.calendar.kindAt(local);
            const reported = this.calendar.tradingDay(local);
            if (!Number.isInteger(reported))
                throw new Error(`Bar ${index} at ${time} has trading day ${reported}, which is not a whole number`);
            const lastRun = this.runStarts.length - 1;
            const previousDay = lastRun >= 0 ? this.runDays[lastRun]! : -Infinity;
            // When clocks fall back, an hour of wall-clock time repeats; if the trading day rolled over
            // during the first pass, the repeat would hand back the earlier day. Bars stay on the day
            // already under way rather than reopening one that has ended.
            const day = Math.max(reported, previousDay);
            if (lastRun < 0 || kind !== this.runKinds[lastRun] || day !== previousDay) {
                if (lastRun >= 0 && day !== previousDay) this.dayStartIndexes.push(index);
                this.runStarts.push(index);
                this.runKinds.push(kind);
                this.runDays.push(day);
            }
            this.lastTime = time;
            this.classified = index + 1;
        }
    }
}
