import { dayLineColumns, sessionBands, viewRange, type SessionRuns } from '@tapeplot/core/internal';
import type { SessionFills, TimeView } from '@tapeplot/core';
import type { FrameSessions } from './frame';

/** Session shading as a viewport keeps it: which session each slot falls in, and how each is drawn. */
export interface SessionShading {
    runs: SessionRuns;
    fills: SessionFills;
    dayLine: string | null;
}

/**
 * The session bands and day lines across the pane for this view. The runs and day starts come from
 * a binary search plus what is in view, and the bands and lines are at most one per pixel column.
 */
export function frameSessions(sessions: SessionShading, view: TimeView, paneWidth: number, ratio: number): FrameSessions {
    const columns = Math.ceil(paneWidth * ratio);
    const { from, to } = viewRange(view, paneWidth);
    // The bars whose slots touch the pane: the first and last may be only partly in view.
    const first = from - 0.5;
    const last = to + 0.5;
    const toCss = (column: number): number => column / ratio;
    const bands = sessionBands(sessions.runs.runs(first, last), view, ratio, columns, sessions.fills).map((band) => ({
        left: toCss(band.left),
        right: toCss(band.right),
        fill: band.fill
    }));
    const { dayLine } = sessions;
    const dayLines = dayLine === null ? [] : dayLineColumns(sessions.runs.dayStarts(first, last), view, ratio, columns).map(toCss);
    return { bands, dayLines, dayLineColor: dayLine };
}
