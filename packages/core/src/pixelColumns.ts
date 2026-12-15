import type { PriceExtent } from './minMaxPyramid';
import { interpolate, type ValueSeries } from './valueSeries';

/**
 * Level of detail for bars and series once bars are narrower than a pixel. Each pixel column of the
 * pane is drawn as one mark summarizing the bars whose centers fall in it, so the work follows the
 * width of the pane and not the number of bars in view.
 */

/** The bars of one pixel column, both ends included. */
export interface BarSpan {
    first: number;
    last: number;
}

/**
 * Finds the bars whose centers fall in a pixel column, among the first `count`. Returns false, leaving
 * `out` untouched, when there are none.
 *
 * `from` is the bar index at the left edge of the pane and `spacing` the width of one bar in the same
 * pixels as `column`. Neighboring columns share no bar and skip none, so column c + 1 begins with the
 * bar after the last of column c.
 */
export function columnBars(from: number, spacing: number, column: number, count: number, out: BarSpan): boolean {
    const first = Math.max(0, Math.ceil(from + column / spacing));
    const last = Math.min(count - 1, Math.ceil(from + (column + 1) / spacing) - 1);
    if (last < first) return false;
    out.first = first;
    out.last = last;
    return true;
}

/**
 * The span of a line's values in one pixel column, for drawing the column as a single vertical stroke.
 *
 * The span reaches back to the value just before the column when the line runs on from there without
 * a gap, so each stroke meets the one before it and the strokes read as one line. A gap on either side
 * of that boundary breaks the line, and the span is not stretched across it. Returns false, leaving
 * `out` untouched, when the column holds only gaps.
 */
export function lineColumnExtent(series: ValueSeries, first: number, last: number, out: PriceExtent): boolean {
    if (!series.extent(first, last, out)) return false;
    const before = series.values[first - 1];
    const at = series.values[first];
    // A gap before the column fails both comparisons below, so only the column's own first value needs a test.
    if (before !== undefined && at !== undefined && !Number.isNaN(at)) {
        if (before < out.min) out.min = before;
        if (before > out.max) out.max = before;
    }
    return true;
}

/**
 * `lineColumnExtent` for a line that joins across gaps: the span of the line as drawn in one pixel column,
 * where a gap is crossed by a straight line from the value before it to the value after it.
 *
 * The column covers the line from the slot just before its first slot to its last slot, so each stroke
 * meets the one before it, as `lineColumnExtent` does. The line is read at both ends of that stretch
 * (interpolated inside a gap) and at every value between, which the series' pyramid finds in O(log n).
 * A column inside a long gap draws its share of the crossing; a column beyond either end of the line
 * draws nothing. On values without gaps it gives exactly what `lineColumnExtent` gives.
 */
export function joinedColumnExtent(series: ValueSeries, first: number, last: number, out: PriceExtent): boolean {
    const values = series.values;
    const inside = series.extent(first, last, out);
    let found = inside;
    const before = series.lastIndex(0, first - 1);
    const after = series.firstIndex(last + 1, Infinity);
    // Where the line enters the column, at the slot before it, as long as the line goes on into the column.
    if (before >= 0 && (inside || after >= 0)) {
        let entry = values[before]!;
        if (before !== first - 1) {
            const next = inside ? series.firstIndex(first, last) : after;
            entry = interpolate(before, entry, next, values[next]!, first - 1);
        }
        found = widen(out, found, entry);
    }
    // Where it leaves, at the column's last slot, when that slot is a gap the line crosses.
    const end = values[last];
    if (after >= 0 && end !== undefined && Number.isNaN(end)) {
        const previous = inside ? series.lastIndex(first, last) : before;
        if (previous >= 0) found = widen(out, found, interpolate(previous, values[previous]!, after, values[after]!, last));
    }
    return found;
}

/** Takes a value into an extent, which holds nothing yet unless `found`; returns true. */
function widen(out: PriceExtent, found: boolean, value: number): boolean {
    if (!found) {
        out.min = value;
        out.max = value;
    } else if (value < out.min) out.min = value;
    else if (value > out.max) out.max = value;
    return true;
}

/**
 * The span of a joined area's top edge in one pixel column, for its fill: the values in the column or,
 * for a column inside a gap, the stretch of the crossing line over the column's slots. False when the
 * column lies beyond either end of the values.
 */
export function joinedFillExtent(series: ValueSeries, first: number, last: number, out: PriceExtent): boolean {
    if (series.extent(first, last, out)) return true;
    const before = series.lastIndex(0, first - 1);
    const after = series.firstIndex(last + 1, Infinity);
    if (before < 0 || after < 0) return false;
    const values = series.values;
    const start = interpolate(before, values[before]!, after, values[after]!, first);
    const end = interpolate(before, values[before]!, after, values[after]!, last);
    out.min = Math.min(start, end);
    out.max = Math.max(start, end);
    return true;
}
