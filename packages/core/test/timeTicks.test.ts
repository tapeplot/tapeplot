import { describe, expect, test } from 'bun:test';
import { ZoneClock } from '../src/calendar';
import { fitView } from '../src/timeAxis';
import { basePeriodRank, TickRank, TimeTicks } from '../src/timeTicks';

const utc = (iso: string): number => Date.parse(iso) / 1000;
const limits = { min: 0.0001, max: 64 };

/** One-minute bars for the regular New York session (09:30 to 16:00) on each weekday in a UTC date range. */
function sessionMinutes(fromDay: string, toDay: string): number[] {
    const clock = new ZoneClock('America/New_York');
    const times: number[] = [];
    for (let day = utc(`${fromDay}T00:00:00Z`); day <= utc(`${toDay}T00:00:00Z`); day += 86_400) {
        const weekday = new Date(day * 1000).getUTCDay();
        if (weekday === 0 || weekday === 6) continue;
        // 09:30 local is 13:30 or 14:30 UTC depending on daylight saving.
        const open = day + 9.5 * 3600 - clock.offsetSeconds(day + 12 * 3600);
        for (let minute = 0; minute < 390; minute++) times.push(open + minute * 60);
    }
    return times;
}

/** One daily bar for each weekday in a UTC date range, stamped 14:30 UTC, which is that same day in New York. */
function weekdayOpens(fromDay: string, toDay: string): number[] {
    const times: number[] = [];
    for (let time = utc(`${fromDay}T14:30:00Z`); time <= utc(`${toDay}T14:30:00Z`); time += 86_400) {
        const weekday = new Date(time * 1000).getUTCDay();
        if (weekday !== 0 && weekday !== 6) times.push(time);
    }
    return times;
}

describe('ZoneClock', () => {
    test('reads calendar fields in the zone, across daylight saving', () => {
        const clock = new ZoneClock('America/New_York');
        expect(clock.local(utc('2024-01-02T14:30:00Z'))).toMatchObject({ year: 2024, month: 1, day: 2, hour: 9, minute: 30, weekday: 2 });
        expect(clock.local(utc('2024-07-03T13:30:00Z'))).toMatchObject({ year: 2024, month: 7, day: 3, hour: 9, minute: 30, weekday: 3 });
        // Clocks went forward at 07:00 UTC on 10 March 2024 and back at 06:00 UTC on 3 November.
        expect(clock.local(utc('2024-03-10T06:59:00Z'))).toMatchObject({ day: 10, hour: 1, minute: 59 });
        expect(clock.local(utc('2024-03-10T07:00:00Z'))).toMatchObject({ day: 10, hour: 3, minute: 0 });
        expect(clock.local(utc('2024-11-03T05:59:00Z'))).toMatchObject({ day: 3, hour: 1, minute: 59 });
        expect(clock.local(utc('2024-11-03T06:00:00Z'))).toMatchObject({ day: 3, hour: 1, minute: 0 });
        expect(clock.offsetSeconds(utc('2024-01-02T14:30:00Z'))).toBe(-5 * 3600);
        expect(clock.offsetSeconds(utc('2024-07-03T13:30:00Z'))).toBe(-4 * 3600);
    });

    test('agrees with the platform calendar on every day for decades', () => {
        const clock = new ZoneClock('UTC');
        for (let time = utc('1969-12-25T12:34:00Z'); time < utc('2101-01-05T00:00:00Z'); time += 86_400 * 3 + 3600) {
            const date = new Date(time * 1000);
            expect(clock.local(time)).toEqual({
                year: date.getUTCFullYear(),
                month: date.getUTCMonth() + 1,
                day: date.getUTCDate(),
                hour: date.getUTCHours(),
                minute: date.getUTCMinutes(),
                weekday: date.getUTCDay(),
                dayNumber: Math.floor(time / 86_400)
            });
        }
    });

    test('handles zones ahead of UTC and with half-hour offsets', () => {
        expect(new ZoneClock('Asia/Kolkata').local(utc('2024-05-31T20:00:00Z'))).toMatchObject({ month: 6, day: 1, hour: 1, minute: 30 });
        expect(new ZoneClock('Asia/Tokyo').local(utc('2024-12-31T15:00:00Z'))).toMatchObject({ year: 2025, month: 1, day: 1, hour: 0 });
    });
});

describe('TimeTicks', () => {
    const times = sessionMinutes('2024-01-02', '2024-03-28');

    const ticksFor = (barCount: number, width: number): TimeTicks => {
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        ticks.setTimes(times.slice(0, barCount));
        expect(width).toBeGreaterThan(0);
        return ticks;
    };

    test('one session is labeled with round times of day, in market time', () => {
        const ticks = ticksFor(390, 1200);
        const labels = ticks.select(fitView(390, 1200, limits), 1200, 76).map((tick) => tick.label);
        expect(labels).toEqual([
            '2 Jan',
            '10:00',
            '10:30',
            '11:00',
            '11:30',
            '12:00',
            '12:30',
            '13:00',
            '13:30',
            '14:00',
            '14:30',
            '15:00',
            '15:30'
        ]);
    });

    test('three months are labeled with months and days, and no times of day', () => {
        const count = times.length;
        const ticks = ticksFor(count, 1200);
        const selected = ticks.select(fitView(count, 1200, limits), 1200, 76);
        const labels = selected.map((tick) => tick.label);
        // Days are too crowded to label here, so the first label is the first new week.
        expect(labels[0]).toBe('8 Jan');
        expect(labels).toContain('Feb');
        expect(labels).toContain('Mar');
        expect(labels.every((label) => !label.includes(':'))).toBe(true);
        expect(selected.every((tick) => tick.major)).toBe(true);
    });

    test('labels never crowd each other, at any zoom', () => {
        const count = times.length;
        const ticks = ticksFor(count, 1000);
        for (const visible of [30, 200, 390, 1500, 6000, count]) {
            const view = { from: count - visible - 0.5, slotWidth: 1000 / visible };
            const selected = ticks.select(view, 1000, 76);
            expect(selected.length).toBeGreaterThan(2);
            for (const [at, tick] of selected.entries()) {
                expect(tick.x).toBeGreaterThanOrEqual(0);
                expect(tick.x).toBeLessThanOrEqual(1000);
                if (at > 0) expect(tick.x - selected[at - 1]!.x).toBeGreaterThanOrEqual(76);
            }
        }
    });

    test('a new month outranks a new day, and a new day outranks a time', () => {
        const count = 390 * 30;
        const ticks = ticksFor(count, 1000);
        // A window around the start of February, narrow enough that a time of day would otherwise fit.
        const february = times.findIndex((time) => time >= utc('2024-02-01T00:00:00Z'));
        const view = { from: february - 30.5, slotWidth: 1000 / 60 };
        const selected = ticks.select(view, 1000, 76);
        const month = selected.find((tick) => tick.index === february);
        expect(month).toMatchObject({ label: 'Feb', major: true });
        expect(selected[0]!.label).toBe('15:30');
        expect(selected.some((tick) => tick.label === '15:45')).toBe(true);
    });

    test('the leftmost label carries the month or the year the others leave out', () => {
        const count = times.length;
        const ticks = ticksFor(count, 1000);
        // Days in the middle of January: no month starts in view.
        const days = ticks.select({ from: 390 * 4 - 0.5, slotWidth: 1000 / (390 * 5) }, 1000, 76).filter((tick) => tick.major);
        expect(days.map((tick) => tick.label)).toEqual(['8 Jan', '9', '10', '11', '12']);
        // From the start of February on: the first label is a month, so it carries the year.
        const february = times.findIndex((time) => time >= utc('2024-02-01T00:00:00Z'));
        const months = ticks.select({ from: february - 0.5, slotWidth: 1000 / (count - february) }, 1000, 76);
        expect(months[0]!.label).toBe('Feb 2024');
        expect(months.map((tick) => tick.label)).toContain('Mar');
    });

    test('bars appended after the first selection are picked up', () => {
        const growing = times.slice(0, 390);
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        ticks.setTimes(growing);
        ticks.select(fitView(390, 1000, limits), 1000, 76);
        growing.push(...times.slice(390, 780));
        const labels = ticks.select(fitView(780, 1000, limits), 1000, 76).map((tick) => tick.label);
        expect(labels).toContain('3');
    });

    test('daily bars over five years show years with July between them where quarters do not fit', () => {
        // About one pixel per bar: quarters fall some 65 pixels apart, under the 76 a label needs.
        const daily = weekdayOpens('2019-01-02', '2023-12-29');
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        ticks.setTimes(daily);
        const selected = ticks.select(fitView(daily.length, 1300, limits), 1300, 76);
        expect(selected.map((tick) => tick.label)).toEqual(['Jul 2019', '2020', 'Jul', '2021', 'Jul', '2022', 'Jul', '2023', 'Jul']);
        expect(selected.filter((tick) => tick.label.startsWith('Jul')).every((tick) => tick.rank === TickRank.halfYear && tick.major)).toBe(
            true
        );
    });

    test('daily bars where quarters or months fit show them as before', () => {
        const labelsFor = (from: string, to: string): string[] => {
            const daily = weekdayOpens(from, to);
            const ticks = new TimeTicks(new ZoneClock('America/New_York'));
            ticks.setTimes(daily);
            return ticks.select(fitView(daily.length, 1300, limits), 1300, 76).map((tick) => tick.label);
        };
        expect(labelsFor('2022-01-03', '2023-12-29')).toEqual(['Apr 2022', 'Jul', 'Oct', '2023', 'Apr', 'Jul', 'Oct']);
        expect(labelsFor('2023-01-03', '2023-12-29')).toEqual([
            'Feb 2023',
            'Mar',
            'Apr',
            'May',
            'Jun',
            'Jul',
            'Aug',
            'Sep',
            'Oct',
            'Nov',
            'Dec'
        ]);
    });

    test('daily bars over ten years, too crowded even for half-years, show years only', () => {
        const daily = weekdayOpens('2014-01-02', '2023-12-29');
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        ticks.setTimes(daily);
        const labels = ticks.select(fitView(daily.length, 1300, limits), 1300, 76).map((tick) => tick.label);
        expect(labels).toEqual(['2015', '2016', '2017', '2018', '2019', '2020', '2021', '2022', '2023']);
    });

    test('the crosshair label gives the full date, and the time for intraday bars', () => {
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        expect(ticks.fullLabel(utc('2024-01-02T14:30:00Z'), true)).toBe('Tue 2 Jan 2024  09:30');
        expect(ticks.fullLabel(utc('2024-01-02T14:30:00Z'), false)).toBe('Tue 2 Jan 2024');
    });
});

describe('the major periods of the time axis', () => {
    const DAY = 86_400;
    const ticksOf = (times: number[]): TimeTicks => {
        const ticks = new TimeTicks(new ZoneClock('America/New_York'));
        ticks.setTimes(times);
        return ticks;
    };
    const monthOf = (time: number): number => new ZoneClock('America/New_York').local(time).month;

    test('start from a day for intraday bars, a month for daily, a quarter for weekly and a year for monthly', () => {
        expect(basePeriodRank(60)).toBe(TickRank.day);
        expect(basePeriodRank(4 * 3600)).toBe(TickRank.day);
        expect(basePeriodRank(DAY)).toBe(TickRank.month);
        expect(basePeriodRank(7 * DAY)).toBe(TickRank.quarter);
        expect(basePeriodRank(30 * DAY)).toBe(TickRank.year);
    });

    test('on daily bars are months, each boundary the first bar of its month, counted from the first bar', () => {
        const times = weekdayOpens('2024-01-02', '2024-12-31');
        const ticks = ticksOf(times);
        const view = fitView(times.length, 1200, limits);
        const periods = ticks.periods(view, 1200, DAY, 76);
        expect(periods.rank).toBe(TickRank.month);
        expect(periods.before).toBe(0);
        expect(periods.starts.map((index) => monthOf(times[index]!))).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        for (const index of periods.starts) expect(monthOf(times[index - 1]!)).not.toBe(monthOf(times[index]!));
        // Scrolled on by three months, the same months are counted: the period in view first is the fourth.
        const later = ticks.periods({ ...view, from: periods.starts[2]! + 1 }, 400, DAY, 76);
        expect(later.before).toBe(3);
    });

    test('step up to quarters and years while months would be closer than the spacing', () => {
        const times = weekdayOpens('2015-01-02', '2024-12-31');
        const ticks = ticksOf(times);
        const wide = ticks.periods(fitView(times.length, 1000, limits), 1000, DAY, 76);
        // Ten years in 1000 pixels: at most thirteen boundaries fit, so years, the nine after the first.
        expect(wide.rank).toBe(TickRank.year);
        expect(wide.starts).toHaveLength(9);
        // In 600 pixels at most seven fit, so five years: 2020 alone.
        const narrow = ticks.periods(fitView(times.length, 600, limits), 600, DAY, 76);
        expect(narrow.rank).toBe(TickRank.fiveYears);
        expect(narrow.starts).toHaveLength(1);
        const quarters = ticks.periods(fitView(500, 1200, limits), 1200, DAY, 76);
        expect(quarters.rank).toBe(TickRank.quarter);
    });

    test('on one-minute bars are days, and the first bar starts none', () => {
        const times = sessionMinutes('2024-03-04', '2024-03-08');
        const ticks = ticksOf(times);
        const periods = ticks.periods({ from: -0.5, slotWidth: 0.5 }, 1000, 60, 76);
        expect(periods.rank).toBe(TickRank.day);
        expect(periods.starts).toEqual([390, 780, 1170, 1560]);
        expect(periods.before).toBe(0);
    });
});
