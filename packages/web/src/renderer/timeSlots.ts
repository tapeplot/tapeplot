import { indexToX, SECONDS_PER_DAY, SessionRuns } from '@tapeplot/core/internal';
import { TimeIndex, TimeTicks, ZoneClock, type TimeTick, type TimeView, type UnixSeconds } from '@tapeplot/core';
import type { FramePeriods, FrameSessions } from './frame';
import { frameSessions, type SessionShading } from './sessionShading';
import type { SessionShadingOptions } from './viewportOptions';

const TIME_TICK_SPACING = 76;

/**
 * What the viewport reads off the times of its slots: the index from time to slot, the time axis's labels,
 * and the session shading. All three follow the axis together, replaced whole or extended by one slot.
 */
export class TimeSlots {
    private readonly barIntervalSeconds: number;
    private readonly ticks: TimeTicks;
    /** Session runs kept in step with the slots, and how to shade them; null when the chart shades nothing. */
    private readonly sessions: SessionShading | null;
    private slots: TimeIndex | null = null;

    constructor(barIntervalSeconds: number, timeZone: string, shading: SessionShadingOptions | undefined) {
        this.barIntervalSeconds = barIntervalSeconds;
        this.ticks = new TimeTicks(new ZoneClock(timeZone));
        // Sessions mean nothing on bars of a day or longer, which each hold whole sessions.
        this.sessions =
            shading && barIntervalSeconds < SECONDS_PER_DAY
                ? { runs: new SessionRuns(shading.calendar), fills: { ...shading.fills }, dayLine: shading.dayLine ?? null }
                : null;
    }

    /** The index from time to slot; null while there are no slots. */
    get index(): TimeIndex | null {
        return this.slots;
    }

    /** Follows an axis whose slots were replaced. */
    load(time: readonly UnixSeconds[]): void {
        this.ticks.setTimes(time);
        this.sessions?.runs.setTimes(time);
        this.slots = time.length > 0 ? new TimeIndex(time, this.barIntervalSeconds) : null;
    }

    /** Follows a slot appended to the axis. The labels and sessions read the axis's times by reference, so only the index needs telling. */
    append(time: UnixSeconds): void {
        const slots = this.slots;
        if (!slots) throw new Error('A slot was added to a chart with no time index');
        slots.append(time);
    }

    timeToIndex(time: UnixSeconds): number | null {
        return this.slots ? this.slots.indexOf(time) : null;
    }

    indexToTime(index: number): UnixSeconds | null {
        return this.slots ? this.slots.timeOf(index) : null;
    }

    /** The crosshair's time tag: with the time of day, unless bars are a day or longer. */
    fullLabel(time: UnixSeconds): string {
        return this.ticks.fullLabel(time, this.barIntervalSeconds < SECONDS_PER_DAY);
    }

    /** The labels along the time axis for a view. */
    select(view: TimeView, paneWidth: number): TimeTick[] {
        return this.ticks.select(view, paneWidth, TIME_TICK_SPACING);
    }

    /**
     * The grid's lines at the boundaries of the time axis's major periods in a view, and, with `bands`, the stretches of
     * every other period (see `TimeTicks.periods`). A boundary is drawn at the left edge of the slot of the bar that
     * starts its period, on a whole device pixel. The periods are counted from the first bar, so the same periods are
     * banded however the view is scrolled.
     */
    periods(view: TimeView, paneWidth: number, ratio: number, bands: boolean): FramePeriods {
        const { starts, before } = this.ticks.periods(view, paneWidth, this.barIntervalSeconds, TIME_TICK_SPACING);
        const snap = (value: number): number => Math.round(value * ratio) / ratio;
        const lines = starts.map((index) => snap(indexToX(view, index) - view.slotWidth / 2));
        const banded: FramePeriods['bands'][number][] = [];
        if (bands) {
            // The period starting at `starts[at]` is number `before + at + 1`; the one before the first start, `before`.
            for (let at = -1; at < lines.length; at++) {
                if ((before + at + 1) % 2 === 0) continue;
                const left = at < 0 ? 0 : lines[at]!;
                const right = at + 1 < lines.length ? lines[at + 1]! : snap(paneWidth);
                if (right > left) banded.push({ left: Math.max(0, left), right });
            }
        }
        return { lines: lines.filter((x) => x >= 0 && x < paneWidth), bands: banded };
    }

    /** The session bands and day lines for a view; null when the chart shades no sessions. */
    shading(view: TimeView, paneWidth: number, ratio: number): FrameSessions | null {
        return this.sessions ? frameSessions(this.sessions, view, paneWidth, ratio) : null;
    }
}
