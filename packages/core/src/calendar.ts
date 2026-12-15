import type { UnixSeconds } from './types';

export const SECONDS_PER_DAY = 86_400;

/** Short English month names, January first. */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A whole number 0 or more written with at least two digits: `7` is `07`. */
export const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** Calendar fields of an instant in some time zone. */
export interface LocalTime {
    year: number;
    /** 1 to 12. */
    month: number;
    /** Day of the month, 1 to 31. */
    day: number;
    hour: number;
    minute: number;
    /** 0 is Sunday. */
    weekday: number;
    /** Whole days since 1 January 1970 on the local calendar. */
    dayNumber: number;
}

export const MINUTES_PER_DAY = 1440;

/** Minutes since local midnight, 0 to 1439. */
export const minuteOfDay = (local: LocalTime): number => local.hour * 60 + local.minute;

interface DayOffsets {
    start: number;
    end: number;
}

/**
 * Converts instants to calendar fields in one time zone, fast enough to run over every bar.
 *
 * The platform's time zone database is consulted once per UTC day (zones change offset at most
 * once a day); everything else is integer arithmetic.
 */
export class ZoneClock {
    readonly timeZone: string;
    private readonly formatter: Intl.DateTimeFormat | null;
    private readonly offsets = new Map<number, DayOffsets>();

    /** @param timeZone An IANA zone name such as `America/New_York`, or `UTC`. */
    constructor(timeZone: string) {
        this.timeZone = timeZone;
        this.formatter =
            timeZone === 'UTC'
                ? null
                : new Intl.DateTimeFormat('en-US', {
                      timeZone,
                      hourCycle: 'h23',
                      year: 'numeric',
                      month: 'numeric',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: 'numeric',
                      second: 'numeric'
                  });
    }

    /** Seconds to add to a UTC instant to get local wall-clock time. */
    offsetSeconds(time: UnixSeconds): number {
        if (!this.formatter) return 0;
        const day = Math.floor(time / SECONDS_PER_DAY);
        let offsets = this.offsets.get(day);
        if (!offsets) {
            offsets = { start: this.lookUp(day * SECONDS_PER_DAY), end: this.lookUp((day + 1) * SECONDS_PER_DAY - 1) };
            this.offsets.set(day, offsets);
        }
        // Only a day on which the clocks change needs a lookup for the exact instant.
        return offsets.start === offsets.end ? offsets.start : this.lookUp(time);
    }

    local(time: UnixSeconds): LocalTime {
        const localSeconds = Math.floor(time) + this.offsetSeconds(time);
        const dayNumber = Math.floor(localSeconds / SECONDS_PER_DAY);
        const secondOfDay = localSeconds - dayNumber * SECONDS_PER_DAY;
        // Days to a civil date, by counting in 400-year eras that start on 1 March.
        const shifted = dayNumber + 719_468;
        const era = Math.floor(shifted / 146_097);
        const dayOfEra = shifted - era * 146_097;
        const yearOfEra = Math.floor(
            (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36_524) - Math.floor(dayOfEra / 146_096)) / 365
        );
        const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
        const monthFromMarch = Math.floor((5 * dayOfYear + 2) / 153);
        const month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
        return {
            year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0),
            month,
            day: dayOfYear - Math.floor((153 * monthFromMarch + 2) / 5) + 1,
            hour: Math.floor(secondOfDay / 3600),
            minute: Math.floor((secondOfDay % 3600) / 60),
            weekday: (((dayNumber + 4) % 7) + 7) % 7,
            dayNumber
        };
    }

    private lookUp(time: UnixSeconds): number {
        if (!this.formatter) return 0;
        const fields = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
        for (const part of this.formatter.formatToParts(new Date(Math.floor(time) * 1000))) {
            if (part.type in fields) fields[part.type as keyof typeof fields] = Number(part.value);
        }
        return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second) / 1000 - Math.floor(time);
    }
}
