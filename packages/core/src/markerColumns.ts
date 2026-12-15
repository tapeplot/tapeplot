import { BarReference, isBarAnchor, markerSizes, markerY, type SceneGeometry } from './markerPlacement';
import type { MarkerLane, SceneRange } from './scene';

/**
 * Markers that share one pixel column, merged into a single vertical mark.
 * Used when more markers are in view than there are pixels to draw them in.
 */
interface MarkerColumn {
    /** Left edge of the column in CSS pixels. */
    x: number;
    minPrice: number;
    maxPrice: number;
    count: number;
    fill: string;
}

/** A horizontal axis where x is a linear function of bar index: `x = x0 + index * slotWidth`. */
export interface LinearTimeAxis {
    x0: number;
    slotWidth: number;
}

/**
 * Merges the markers of a range of the marker lane into one column per pixel and fill color.
 * Cost is linear in the number of markers in the range and independent of zoom,
 * and the output is bounded by the pane width times the number of fill colors.
 *
 * It reads the lane's typed arrays rather than the marker objects. The markers are sorted by index,
 * so each fill's columns arrive left to right and a marker only ever joins the last column of its
 * fill. Columns come out grouped by fill, in the order each fill is first met, and left to right
 * within a fill.
 *
 * It merges markers by their price, so markers anchored to a bar, which have no price of their own, are
 * left out. {@link MarkerColumnMerger} merges every marker by where it is drawn.
 */
export function markerColumns(
    lane: MarkerLane,
    range: SceneRange,
    axis: LinearTimeAxis,
    fromIndex: number,
    toIndex: number
): MarkerColumn[] {
    const { starts, lows: prices, fillIds, fills } = lane;
    const { x0, slotWidth } = axis;
    const byFill = new Map<number, MarkerColumn[]>();
    // Neighboring markers usually share a fill, so the last one looked up is kept at hand.
    let lastFill = -1;
    let lastColumns: MarkerColumn[] = [];
    for (let i = range.start; i < range.end; i++) {
        const index = starts[i]!;
        if (index < fromIndex || index > toIndex || isBarAnchor(lane.anchors[i]!)) continue;
        const fill = fillIds[i]!;
        if (fill !== lastFill) {
            let columns = byFill.get(fill);
            if (!columns) {
                columns = [];
                byFill.set(fill, columns);
            }
            lastFill = fill;
            lastColumns = columns;
        }
        const x = Math.floor(x0 + index * slotWidth);
        const price = prices[i]!;
        const column = lastColumns[lastColumns.length - 1];
        if (column && column.x === x) {
            column.count++;
            if (price < column.minPrice) column.minPrice = price;
            if (price > column.maxPrice) column.maxPrice = price;
        } else {
            if (column && x < column.x) throw new Error(`Markers must be sorted by index; bar ${index} came after a later one`);
            lastColumns.push({ x, minPrice: price, maxPrice: price, count: 1, fill: fills[fill]! });
        }
    }
    const result: MarkerColumn[] = [];
    for (const columns of byFill.values()) for (const column of columns) result.push(column);
    return result;
}

/** Receives a fill the first time a merge meets it, so a renderer can create its paths in that order. */
export type MarkerFillSink = (fill: number) => void;

/**
 * Receives one merged column: the position of its fill in the lane's fills, its left edge in CSS pixels, and
 * the highest and lowest y of the centers of the markers in it. The column is drawn one pixel wide, from
 * `MERGED_MARKER_PAD` above the top to the same below the bottom.
 */
export type MarkerColumnSink = (fill: number, x: number, top: number, bottom: number) => void;

/**
 * Merges the markers of a range of the marker lane into one column per CSS pixel and fill, by where each is
 * drawn: its anchor, its bar and its place in its stack, through the same placement the exact markers use.
 * For markers centered on a price this is the same as {@link markerColumns}. A marker that is only a label
 * has no shape and adds nothing.
 *
 * Cost is O(1) per marker, read from typed arrays, plus one bar lookup per pixel column when markers are
 * on bars. Keep one per renderer: it reuses its buffers, so once warm it allocates nothing.
 */
export class MarkerColumnMerger {
    /** Columns handed to the sink in the last merge. */
    columns = 0;
    private column = new Float64Array(0);
    private top = new Float64Array(0);
    private bottom = new Float64Array(0);
    private readonly bars = new BarReference();

    merge(
        lane: MarkerLane,
        range: SceneRange,
        geometry: SceneGeometry,
        fromIndex: number,
        toIndex: number,
        open: MarkerFillSink,
        sink: MarkerColumnSink
    ): void {
        const fills = lane.fills.length;
        if (this.column.length < fills) {
            this.column = new Float64Array(fills);
            this.top = new Float64Array(fills);
            this.bottom = new Float64Array(fills);
        }
        const { column, top, bottom, bars } = this;
        column.fill(Number.NaN, 0, fills);
        bars.reset();
        this.columns = 0;
        const { starts, fillIds, radii } = lane;
        const { x0, slotWidth } = geometry;
        const sizes = markerSizes(lane, slotWidth);
        for (let i = range.start; i < range.end; i++) {
            const index = starts[i]!;
            // A radius of zero stays zero at any spacing, so the lane's own radii tell which markers are only labels.
            if (index < fromIndex || index > toIndex || radii[i] === 0) continue;
            const y = markerY(lane, i, geometry, bars, sizes);
            if (Number.isNaN(y)) continue;
            const fill = fillIds[i]!;
            const x = Math.floor(x0 + index * slotWidth);
            const current = column[fill]!;
            if (current === x) {
                if (y < top[fill]!) top[fill] = y;
                if (y > bottom[fill]!) bottom[fill] = y;
                continue;
            }
            if (Number.isNaN(current)) open(fill);
            else if (x < current) throw new Error(`Markers must be sorted by index; bar ${index} came after a later one`);
            else {
                sink(fill, current, top[fill]!, bottom[fill]!);
                this.columns++;
            }
            column[fill] = x;
            top[fill] = y;
            bottom[fill] = y;
        }
        for (let fill = 0; fill < fills; fill++) {
            if (Number.isNaN(column[fill]!)) continue;
            sink(fill, column[fill]!, top[fill]!, bottom[fill]!);
            this.columns++;
        }
    }
}
