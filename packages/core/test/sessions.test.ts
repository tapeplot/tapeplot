import { describe, expect, test } from 'bun:test';
import { ZoneClock } from '../src/calendar';
import {
    alwaysOpen,
    cmeGlobex,
    SessionRuns,
    usEquities,
    weeklySessions,
    type SessionCalendar,
    type SessionKind,
    type SessionRun,
    type SessionRule
} from '../src/sessions';

const utc = (iso: string): number => Date.parse(iso) / 1000;
const newYork = new ZoneClock('America/New_York');

/** The kind and trading day of an instant, read the way `SessionRuns` reads a bar. */
function classify(calendar: SessionCalendar, iso: string): { kind: SessionKind; tradingDay: number } {
    const local = new ZoneClock(calendar.timeZone).local(utc(iso));
    return { kind: calendar.kindAt(local), tradingDay: calendar.tradingDay(local) };
}

/** The local day number of a UTC calendar date, for comparing trading days. */
const dayNumber = (date: string): number => utc(`${date}T00:00:00Z`) / 86_400;

/** Bars every `step` minutes from 04:00 to 20:00 New York time on each weekday in a UTC date range. */
function extendedHours(fromDay: string, toDay: string, step: number): number[] {
    const times: number[] = [];
    for (let day = utc(`${fromDay}T00:00:00Z`); day <= utc(`${toDay}T00:00:00Z`); day += 86_400) {
        const weekday = new Date(day * 1000).getUTCDay();
        if (weekday === 0 || weekday === 6) continue;
        // 04:00 local is 08:00 or 09:00 UTC depending on daylight saving.
        const start = day + 4 * 3600 - newYork.offsetSeconds(day + 12 * 3600);
        for (let minute = 0; minute < 16 * 60; minute += step) times.push(start + minute * 60);
    }
    return times;
}

/** Runs worked out the slow way: one bar at a time, against the calendar directly. */
function scanRuns(calendar: SessionCalendar, times: readonly number[]): SessionRun[] {
    const clock = new ZoneClock(calendar.timeZone);
    const runs: SessionRun[] = [];
    for (const [index, time] of times.entries()) {
        const local = clock.local(time);
        const kind = calendar.kindAt(local);
        const tradingDay = calendar.tradingDay(local);
        const last = runs[runs.length - 1];
        if (last && last.kind === kind && last.tradingDay === tradingDay) last.to = index;
        else runs.push({ from: index, to: index, kind, tradingDay });
    }
    return runs;
}

/** A small deterministic generator, so a failing range can be reproduced. */
function seededRandom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        return state / 2_147_483_648;
    };
}

describe('usEquities', () => {
    const equities = usEquities();

    test('the session boundaries follow New York wall-clock time through both daylight-saving changes', () => {
        // Before and after the clocks went forward on 10 March 2024 and back on 3 November.
        for (const [date, utcOffset] of [
            ['2024-01-08', 5],
            ['2024-03-08', 5],
            ['2024-03-11', 4],
            ['2024-07-08', 4],
            ['2024-11-01', 4],
            ['2024-11-04', 5]
        ] as const) {
            const at = (hour: number, minute: number): SessionKind => {
                const time = Date.UTC(
                    Number(date.slice(0, 4)),
                    Number(date.slice(5, 7)) - 1,
                    Number(date.slice(8)),
                    hour + utcOffset,
                    minute
                );
                return classify(equities, new Date(time).toISOString()).kind;
            };
            expect([at(3, 59), at(4, 0), at(9, 29), at(9, 30), at(15, 59), at(16, 0), at(19, 59), at(20, 0)]).toEqual([
                'closed',
                'pre',
                'pre',
                'regular',
                'regular',
                'post',
                'post',
                'closed'
            ]);
        }
        // The same UTC instant is pre-market in winter and regular in summer.
        expect(classify(equities, '2024-01-08T13:30:00Z').kind).toBe('pre');
        expect(classify(equities, '2024-07-08T13:30:00Z').kind).toBe('regular');
    });

    test('weekends are closed all day', () => {
        for (const iso of ['2024-03-09T15:00:00Z', '2024-03-10T15:00:00Z', '2024-07-06T09:00:00Z', '2024-07-07T23:00:00Z']) {
            expect(classify(equities, iso).kind).toBe('closed');
        }
    });

    test('the trading day is the New York calendar day', () => {
        // 20:30 New York on 8 July is already 9 July in UTC.
        expect(classify(equities, '2024-07-09T00:30:00Z').tradingDay).toBe(dayNumber('2024-07-08'));
        expect(classify(equities, '2024-07-09T08:00:00Z').tradingDay).toBe(dayNumber('2024-07-09'));
    });
});

describe('cmeGlobex', () => {
    const globex = cmeGlobex();

    test('the week opens at 18:00 on Sunday, and that evening belongs to Monday', () => {
        // 7 January 2024 was a Sunday; New York was five hours behind UTC.
        expect(classify(globex, '2024-01-07T22:59:00Z')).toEqual({ kind: 'closed', tradingDay: dayNumber('2024-01-07') });
        expect(classify(globex, '2024-01-07T23:00:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-01-08') });
        expect(classify(globex, '2024-01-08T14:30:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-01-08') });
    });

    test('each weekday breaks from 17:00 to 18:00 and the trading day rolls at 18:00', () => {
        // Tuesday 9 July 2024, with New York four hours behind UTC.
        expect(classify(globex, '2024-07-09T20:59:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-07-09') });
        expect(classify(globex, '2024-07-09T21:00:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-09T21:59:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-09T22:00:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-07-10') });
        // Past local midnight the trading day is still the one that opened at 18:00.
        expect(classify(globex, '2024-07-10T04:00:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-07-10') });
    });

    test('the week closes at 17:00 on Friday and stays closed until Sunday evening', () => {
        // Friday 12 July 2024.
        expect(classify(globex, '2024-07-12T20:59:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-07-12') });
        expect(classify(globex, '2024-07-12T21:00:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-12T22:30:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-13T16:00:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-14T21:59:00Z').kind).toBe('closed');
        expect(classify(globex, '2024-07-14T22:00:00Z')).toEqual({ kind: 'regular', tradingDay: dayNumber('2024-07-15') });
    });

    test("matches CME's own statement in Central Time minute by minute, across both changes of the clocks", () => {
        // As CME's contract specifications write it: Sunday to Friday, 17:00 to 16:00 Central Time, with a 60-minute
        // break each day from 16:00, the trading day rolling at the reopening.
        const central = weeklySessions({
            timeZone: 'America/Chicago',
            rules: [
                { weekday: 0, start: 17 * 60, end: 1440, kind: 'regular' },
                ...[1, 2, 3, 4].flatMap((weekday): SessionRule[] => [
                    { weekday, start: 0, end: 16 * 60, kind: 'regular' },
                    { weekday, start: 17 * 60, end: 1440, kind: 'regular' }
                ]),
                { weekday: 5, start: 0, end: 16 * 60, kind: 'regular' }
            ],
            tradingDayStartsAt: 17 * 60
        });
        const chicago = new ZoneClock('America/Chicago');
        // Two weeks around each change of 2024: 10 March and 3 November.
        for (const from of ['2024-03-03T00:00:00Z', '2024-10-27T00:00:00Z']) {
            for (let time = utc(from), end = time + 14 * 86_400; time < end; time += 60) {
                const there = chicago.local(time);
                const here = newYork.local(time);
                expect(globex.kindAt(here)).toBe(central.kindAt(there));
                expect(globex.tradingDay(here)).toBe(central.tradingDay(there));
            }
        }
    });

    test('hourly bars over a week split into one run per trading day, starting at each 18:00 bar', () => {
        const times: number[] = [];
        // From Sunday 18:00 to Friday 16:00 New York time (UTC−4), skipping the daily break.
        for (let time = utc('2024-07-14T22:00:00Z'); time <= utc('2024-07-19T20:00:00Z'); time += 3600) {
            if (newYork.local(time).hour !== 17) times.push(time);
        }
        const runs = new SessionRuns(globex);
        runs.setTimes(times);
        const all = runs.runs(0, times.length - 1);
        expect(all.map((run) => run.tradingDay)).toEqual(['15', '16', '17', '18', '19'].map((day) => dayNumber(`2024-07-${day}`)));
        expect(all.every((run) => run.kind === 'regular' && run.to - run.from === 22)).toBe(true);
        const starts = runs.dayStarts(0, times.length - 1);
        expect(starts).toEqual(all.slice(1).map((run) => run.from));
        expect(starts.every((index) => newYork.local(times[index]!).hour === 18)).toBe(true);
    });
});

describe('alwaysOpen', () => {
    test('every time is regular and trading days are calendar days in the zone', () => {
        const crypto = alwaysOpen('UTC');
        for (const iso of ['2024-07-06T00:00:00Z', '2024-07-07T23:59:00Z', '2024-12-25T12:00:00Z']) {
            expect(classify(crypto, iso)).toEqual({ kind: 'regular', tradingDay: dayNumber(iso.slice(0, 10)) });
        }
        // In Tokyo the day turns at 15:00 UTC.
        const tokyo = alwaysOpen('Asia/Tokyo');
        expect(classify(tokyo, '2024-07-06T14:59:00Z').tradingDay).toBe(dayNumber('2024-07-06'));
        expect(classify(tokyo, '2024-07-06T15:00:00Z').tradingDay).toBe(dayNumber('2024-07-07'));
    });

    test('continuous bars split at local midnight', () => {
        const times: number[] = [];
        for (let time = utc('2024-07-06T00:00:00Z'); time < utc('2024-07-09T00:00:00Z'); time += 900) times.push(time);
        const runs = new SessionRuns(alwaysOpen('UTC'));
        runs.setTimes(times);
        expect(runs.runs(0, times.length - 1)).toEqual([
            { from: 0, to: 95, kind: 'regular', tradingDay: dayNumber('2024-07-06') },
            { from: 96, to: 191, kind: 'regular', tradingDay: dayNumber('2024-07-07') },
            { from: 192, to: 287, kind: 'regular', tradingDay: dayNumber('2024-07-08') }
        ]);
        expect(runs.dayStarts(0, times.length - 1)).toEqual([96, 192]);
    });
});

describe('SessionRuns', () => {
    // Six weeks of one-minute extended-hours bars, across the change to summer time on 10 March.
    const times = extendedHours('2024-02-19', '2024-03-29', 1);
    const expected = scanRuns(usEquities(), times);
    const expectedDayStarts = expected
        .filter((run, at) => at > 0 && run.tradingDay !== expected[at - 1]!.tradingDay)
        .map((run) => run.from);

    test('every weekday is a pre-market, a regular and an after-hours run, in that order', () => {
        const runs = new SessionRuns(usEquities());
        runs.setTimes(times);
        const all = runs.runs(0, times.length - 1);
        expect(all).toEqual(expected);
        expect(all.length).toBe(30 * 3);
        expect(all.map((run) => run.kind)).toEqual(Array.from({ length: 30 }, () => ['pre', 'regular', 'post'] as const).flat());
        expect(all.map((run) => run.to - run.from + 1)).toEqual(Array.from({ length: 30 }, () => [330, 390, 240]).flat());
        expect(runs.dayStarts(0, times.length - 1)).toEqual(expectedDayStarts);
        expect(expectedDayStarts.length).toBe(29);
    });

    test('any range gives the runs and day starts a plain scan finds', () => {
        const runs = new SessionRuns(usEquities());
        runs.setTimes(times);
        const random = seededRandom(42);
        for (let trial = 0; trial < 500; trial++) {
            const a = Math.floor(random() * (times.length + 200)) - 100;
            const b = a + Math.floor(random() * (trial % 2 === 0 ? 2000 : times.length));
            expect(runs.runs(a, b)).toEqual(expected.filter((run) => run.to >= a && run.from <= b));
            expect(runs.dayStarts(a, b)).toEqual(expectedDayStarts.filter((index) => index >= a && index <= b));
        }
    });

    test('a range that starts or ends inside a run gives the whole run', () => {
        const runs = new SessionRuns(usEquities());
        runs.setTimes(times);
        const regular = expected[1]!;
        const middle = regular.from + 100;
        expect(runs.runs(middle, middle)).toEqual([regular]);
        expect(runs.runs(middle, expected[2]!.from + 5)).toEqual([regular, expected[2]!]);
        expect(runs.runs(expected[0]!.to - 1, middle)).toEqual([expected[0]!, regular]);
        // Fractional indexes cover the bars whose slots they reach, as a view's edges do.
        expect(runs.runs(regular.from - 0.5, regular.from + 0.5)).toEqual([regular]);
        expect(runs.runs(regular.from - 0.6, regular.from - 0.4)).toEqual([]);
    });

    test('ranges outside the data, and an empty series, give nothing', () => {
        const runs = new SessionRuns(usEquities());
        runs.setTimes(times);
        expect(runs.runs(-50, -1)).toEqual([]);
        expect(runs.runs(times.length, times.length + 50)).toEqual([]);
        expect(runs.runs(10, 5)).toEqual([]);
        expect(runs.runs(-Infinity, Infinity)).toEqual(expected);

        const empty = new SessionRuns(usEquities());
        expect(empty.runs(0, 100)).toEqual([]);
        expect(empty.dayStarts(0, 100)).toEqual([]);
        empty.setTimes([]);
        expect(empty.runs(-Infinity, Infinity)).toEqual([]);
    });

    test('bars appended after a query lengthen the last run or start new ones', () => {
        const growing: number[] = times.slice(0, 500);
        const runs = new SessionRuns(usEquities());
        runs.setTimes(growing);
        expect(runs.runs(0, Infinity)).toEqual([expected[0]!, { ...expected[1]!, to: 499 }]);
        growing.push(...times.slice(500, 520));
        expect(runs.runs(400, Infinity)).toEqual([{ ...expected[1]!, to: 519 }]);
        growing.push(...times.slice(520));
        expect(runs.runs(0, Infinity)).toEqual(expected);
        expect(runs.dayStarts(0, Infinity)).toEqual(expectedDayStarts);
    });

    test('a live bar replaced at the same time changes nothing; replacing bars needs setTimes', () => {
        const live: number[] = times.slice(0, 700);
        const runs = new SessionRuns(usEquities());
        runs.setTimes(live);
        const before = runs.runs(0, Infinity);
        // A live update rewrites the last bar's prices; its time, the only thing read here, is the same.
        live[live.length - 1] = times[699]!;
        expect(runs.runs(0, Infinity)).toEqual(before);

        live.length = 10;
        expect(() => runs.runs(0, Infinity)).toThrow('call setTimes');
        live.push(...times.slice(10, 700));
        live[699] = times[699]! + 30;
        expect(() => runs.dayStarts(0, Infinity)).toThrow('call setTimes');
        runs.setTimes(live);
        expect(runs.runs(0, Infinity).length).toBe(2);
    });

    test('bars out of order, times that are not numbers and ranges that are not numbers are rejected', () => {
        const runs = new SessionRuns(usEquities());
        runs.setTimes([times[1]!, times[0]!]);
        expect(() => runs.runs(0, 1)).toThrow('strictly ascending');
        runs.setTimes([times[0]!, times[0]!]);
        expect(() => runs.runs(0, 1)).toThrow('strictly ascending');
        runs.setTimes([times[0]!, Number.NaN]);
        expect(() => runs.runs(0, 1)).toThrow('not a finite number');
        runs.setTimes(times);
        expect(() => runs.runs(Number.NaN, 10)).toThrow('two numbers');
        expect(() => runs.dayStarts(0, Number.NaN)).toThrow('two numbers');
    });

    test('a trading day that would go back when the clocks fall back stays on the day under way', () => {
        // New York fell back from 02:00 to 01:00 on 3 November 2024; with the day turning at 01:30,
        // the repeated hour would otherwise reopen the day that ended at the first 01:30.
        const calendar = weeklySessions({
            timeZone: 'America/New_York',
            rules: [0, 1, 2, 3, 4, 5, 6].map((weekday): SessionRule => ({ weekday, start: 0, end: 1440, kind: 'regular' })),
            tradingDayStartsAt: 90
        });
        const bars = ['05:20', '05:40', '06:10', '06:40', '07:10'].map((time) => utc(`2024-11-03T${time}:00Z`));
        expect(bars.map((time) => calendar.tradingDay(newYork.local(time)) - dayNumber('2024-11-03'))).toEqual([0, 1, 0, 1, 1]);
        const runs = new SessionRuns(calendar);
        runs.setTimes(bars);
        expect(runs.runs(0, 4)).toEqual([
            { from: 0, to: 0, kind: 'regular', tradingDay: dayNumber('2024-11-03') },
            { from: 1, to: 4, kind: 'regular', tradingDay: dayNumber('2024-11-04') }
        ]);
        expect(runs.dayStarts(0, 4)).toEqual([1]);
    });

    test('two years of one-minute extended-hours bars classify once and answer in a few runs', () => {
        const long = extendedHours('2023-01-02', '2024-12-31', 1);
        const runs = new SessionRuns(usEquities());
        runs.setTimes(long);
        expect(runs.runs(0, long.length - 1).length).toBe((long.length / 960) * 3);
        const middle = Math.floor(long.length / 2);
        expect(runs.runs(middle, middle + 960).length).toBeLessThanOrEqual(4);
    });
});

describe('weeklySessions', () => {
    const rule = (weekday: number, start: number, end: number): SessionRule => ({ weekday, start, end, kind: 'regular' });
    const build = (rules: SessionRule[], tradingDayStartsAt?: number): SessionCalendar =>
        weeklySessions({ timeZone: 'America/New_York', rules, tradingDayStartsAt });

    test('rules may touch end to start on the same day', () => {
        const calendar = build([rule(1, 0, 600), { weekday: 1, start: 600, end: 1440, kind: 'post' }]);
        expect(calendar.kindAt(newYork.local(utc('2024-07-08T13:59:00Z')))).toBe('regular');
        expect(calendar.kindAt(newYork.local(utc('2024-07-08T14:00:00Z')))).toBe('post');
    });

    test('overlapping rules are rejected, naming both', () => {
        expect(() => build([rule(1, 570, 960), rule(1, 900, 1000)])).toThrow(
            'rule 0 (Monday 570–960, regular) and rule 1 (Monday 900–1000, regular) overlap at 15:00'
        );
        expect(() => build([rule(3, 0, 1440), rule(3, 1439, 1440)])).toThrow('overlap at 23:59');
    });

    test('malformed rules and options are rejected', () => {
        expect(() => build([rule(7, 0, 60)])).toThrow('weekday must be');
        expect(() => build([rule(-1, 0, 60)])).toThrow('weekday must be');
        expect(() => build([rule(1.5, 0, 60)])).toThrow('weekday must be');
        expect(() => build([rule(1, 600, 600)])).toThrow('0 ≤ start < end ≤ 1440');
        expect(() => build([rule(1, 600, 500)])).toThrow('0 ≤ start < end ≤ 1440');
        expect(() => build([rule(1, -10, 60)])).toThrow('0 ≤ start < end ≤ 1440');
        expect(() => build([rule(1, 1380, 1500)])).toThrow('past midnight into two rules');
        expect(() => build([rule(1, 0.5, 60)])).toThrow('whole minutes');
        expect(() => build([rule(1, 0, Number.NaN)])).toThrow('whole minutes');
        expect(() => build([])).toThrow('at least one rule');
        expect(() => build([rule(1, 0, 60)], 1440)).toThrow('tradingDayStartsAt');
        expect(() => build([rule(1, 0, 60)], -1)).toThrow('tradingDayStartsAt');
        expect(() => weeklySessions({ timeZone: 'Mars/Olympus_Mons', rules: [rule(1, 0, 60)] })).toThrow(
            'Unknown time zone "Mars/Olympus_Mons"'
        );
    });

    test('a local time that cannot exist is rejected', () => {
        const calendar = usEquities();
        const local = newYork.local(utc('2024-07-08T14:00:00Z'));
        expect(() => calendar.kindAt({ ...local, weekday: 7 })).toThrow('Not a valid local time');
        expect(() => calendar.kindAt({ ...local, hour: 24, minute: 0 })).toThrow('Not a valid local time');
        expect(() => calendar.kindAt({ ...local, minute: 0.5 })).toThrow('Not a valid local time');
    });
});
