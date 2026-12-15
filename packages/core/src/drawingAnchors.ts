import { lowerBound, upperBound } from './search';
import type { UnixSeconds } from './types';

/*
 * Where a drawing's anchors sit on a chart's time axis. Every bar takes one equal slot, and a drawing's lines are
 * straight in slots, so each anchor is stored as the open time of the slot it was placed on, with the bar interval it
 * was drawn on, and is put on a slot of any chart by these rules:
 *
 * - On a chart of its own interval or a coarser one, it sits on the bar that contains its time.
 * - On a finer chart, on the first bar that opens at or after its time, so a line drawn on daily bars starts at the
 *   day's first minute bar.
 * - Past the last bar, or before the first, the axis runs on at the bar interval with no calendar. When bars arrive
 *   and skip time (a night, a weekend), an anchor placed there moves to the bar that contains its time, which may be
 *   earlier on the axis than the slot it was placed on.
 */

/**
 * The slot of an anchor at `time`, drawn on a chart of bars `drawnIntervalSeconds` long, on a chart of bars `chartIntervalSeconds` long
 * whose slots open at `times` (ascending, at least one). A whole slot index, which may lie before 0 or after the last
 * slot. See the rules above.
 */
export function anchorSlot(
    time: UnixSeconds,
    drawnIntervalSeconds: number,
    chartIntervalSeconds: number,
    times: ArrayLike<number>
): number {
    if (!Number.isFinite(time)) throw new Error(`An anchor's time must be a finite number of seconds, got ${time}`);
    if (!(drawnIntervalSeconds > 0) || !(chartIntervalSeconds > 0)) {
        throw new Error(
            `Bar intervals must be positive, got ${drawnIntervalSeconds} for the drawing and ${chartIntervalSeconds} for the chart`
        );
    }
    const count = times.length;
    if (count === 0) throw new Error('An anchor can only be put on a chart that has slots');
    const finer = drawnIntervalSeconds > chartIntervalSeconds;
    const first = times[0]!;
    const lastIndex = count - 1;
    const last = times[lastIndex]!;
    if (time < first) {
        const back = (time - first) / chartIntervalSeconds;
        return finer ? Math.ceil(back) : Math.floor(back);
    }
    if (time > last) {
        const ahead = (time - last) / chartIntervalSeconds;
        return lastIndex + (finer ? Math.ceil(ahead) : Math.floor(ahead));
    }
    // Inside the data: the first bar at or after the time on a finer chart, else the last bar opening at or before it.
    return finer ? lowerBound(times, time) : upperBound(times, time) - 1;
}

/**
 * The open time of a whole slot on a chart whose slots open at `times`: a bar's own time, and past either end the time
 * the axis carries on to at `chartInterval`. The time an anchor placed on that slot stores.
 */
export function slotOpenTime(slot: number, chartInterval: number, times: ArrayLike<number>): UnixSeconds {
    if (!Number.isInteger(slot)) throw new Error(`A slot is a whole index, got ${slot}`);
    const count = times.length;
    if (count === 0) throw new Error('A slot can only be named on a chart that has slots');
    // Rounded to whole seconds, as anchors are stored, for a chart whose interval is not whole seconds.
    if (slot < 0) return Math.round(times[0]! + slot * chartInterval);
    if (slot >= count) return Math.round(times[count - 1]! + (slot - count + 1) * chartInterval);
    return times[slot]!;
}
