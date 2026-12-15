import type { SessionKind, SessionRun } from './sessions';
import { indexToX, type TimeView } from './timeAxis';

/** A stretch of whole device pixel columns of a pane, `left` included and `right` not, filled in one color. */
export interface ColumnBand {
    left: number;
    right: number;
    fill: string;
}

/** The fill of each kind of session to shade. A kind left out is not shaded. */
export type SessionFills = Partial<Readonly<Record<SessionKind, string>>>;

/**
 * The first device pixel column whose center lies at or right of the edge of a bar slot. A column
 * belongs to whatever is under its center, which is the rule the dense candles follow as well: a column
 * is drawn from the bars whose centers fall in it, and is shaded for the session under its center.
 */
const edgeColumn = (view: TimeView, ratio: number, index: number): number => Math.ceil(indexToX(view, index) * ratio - 0.5);

/**
 * Where to shade sessions across a pane `columns` device pixels wide: each run of a shaded kind covers
 * its bars' slots edge to edge, from the first bar's index less a half to the last bar's index plus a half.
 *
 * Narrow runs are merged per pixel column rather than switched off: each column takes the session under
 * its center, and neighboring columns of one fill join into one band. That draws at most one band per
 * column whatever the zoom, so two years of one-minute bars cost no more than a week does, and the
 * shading never disagrees with the candles drawn in the same columns. Stopping below some width would
 * make the shading appear and vanish as the user zooms, for no gain in cost.
 *
 * `runs` are those overlapping the bars in view, in order, as `SessionRuns.runs` gives them.
 */
export function sessionBands(
    runs: readonly SessionRun[],
    view: TimeView,
    ratio: number,
    columns: number,
    fills: SessionFills
): ColumnBand[] {
    const bands: ColumnBand[] = [];
    for (const run of runs) {
        const fill = fills[run.kind];
        if (fill === undefined) continue;
        const left = Math.max(0, edgeColumn(view, ratio, run.from - 0.5));
        const right = Math.min(columns, edgeColumn(view, ratio, run.to + 0.5));
        if (right <= left) continue;
        // Runs are in order and share their edges, so a band can only continue the one before it.
        const last = bands[bands.length - 1];
        if (last && last.fill === fill && last.right === left) last.right = right;
        else bands.push({ left, right, fill });
    }
    return bands;
}

/**
 * The device pixel columns of the lines where trading days start, across a pane `columns` pixels wide:
 * each line sits in the first column of its day, the column `sessionBands` would start the day's first
 * band in. Days narrower than a column share it, and the column is given once, so there are never more
 * lines than columns.
 *
 * `dayStarts` are the bar indexes that start a trading day, ascending, as `SessionRuns.dayStarts` gives them.
 */
export function dayLineColumns(dayStarts: readonly number[], view: TimeView, ratio: number, columns: number): number[] {
    const lines: number[] = [];
    for (const index of dayStarts) {
        const column = edgeColumn(view, ratio, index - 0.5);
        if (column < 0 || column >= columns || lines[lines.length - 1] === column) continue;
        lines.push(column);
    }
    return lines;
}
