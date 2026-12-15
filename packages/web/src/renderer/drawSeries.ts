import {
    closesUp,
    columnBars,
    joinedColumnExtent,
    joinedFillExtent,
    lineColumnExtent,
    seriesBox,
    type BarSpan
} from '@tapeplot/core/internal';
import type {
    AreaGradient,
    AreaStyle,
    BarSeries,
    HistogramStyle,
    LineStyle,
    PaneSeries,
    PriceExtent,
    PriceScale,
    ValueSeries
} from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import { addDeviceRect, bandGeometry, barX, candleWidths, columnLeft, deviceLineWidth, type PaneGeometry } from './paneGeometry';

/*
 * Draws the series of one pane in three passes, so that fills sit under columns, columns under the bars, and lines
 * over the bars: `drawSeriesFills`, `drawHistograms`, then `drawSeriesLines`. Each pass draws every bar in view, or,
 * for bars narrower than a device pixel, one mark per pixel column from the series' pyramid, so the work follows the
 * pane's width. Everything of one color goes into one path. Gaps (NaN) break a line unless its style joins them.
 */

/** Reused from frame to frame; drawing is single-threaded within one realm, so one of each is enough. */
const span: BarSpan = { first: 0, last: 0 };
const extent: PriceExtent = { min: 0, max: 0 };
const other: PriceExtent = { min: 0, max: 0 };

interface Stroke {
    path: Path2D;
    color: string;
    /** In CSS pixels. */
    width: number;
    dash: readonly number[];
}

/** The paths of one pass, keyed by what they are drawn with. */
class PathBatch {
    /** Keyed by color, or for a gradient by a key that is not a color, in the order first asked for. */
    private readonly fills = new Map<string, Path2D>();
    private readonly gradients = new Map<string, CanvasGradient>();
    private readonly strokes = new Map<string, Stroke>();
    private readonly ctx: DrawContext;

    constructor(ctx: DrawContext) {
        this.ctx = ctx;
    }

    fill(color: string): Path2D {
        let path = this.fills.get(color);
        if (!path) {
            path = new Path2D();
            this.fills.set(color, path);
        }
        return path;
    }

    /**
     * A path to fill with a vertical gradient from `gradient.top` at `top` to `gradient.bottom` at `bottom`,
     * both device pixels from the pane's top. A gradient needs some height, so a flat one gets a pixel.
     */
    gradient(gradient: AreaGradient, top: number, bottom: number, ratio: number): Path2D {
        const low = Math.max(bottom, top + 1);
        const key = `\u0000${gradient.top}|${gradient.bottom}|${top}|${low}`;
        if (!this.gradients.has(key)) {
            const style = this.ctx.createLinearGradient(0, top / ratio, 0, low / ratio);
            style.addColorStop(0, gradient.top);
            style.addColorStop(1, gradient.bottom);
            this.gradients.set(key, style);
        }
        return this.fill(key);
    }

    /** A path to stroke `deviceWidth` device pixels wide. */
    stroke(style: LineStyle, deviceWidth: number, ratio: number): Path2D {
        const dash = style.dash ?? [];
        const key = `${style.color}|${deviceWidth}|${dash.join(',')}`;
        let stroke = this.strokes.get(key);
        if (!stroke) {
            stroke = { path: new Path2D(), color: style.color, width: deviceWidth / ratio, dash };
            this.strokes.set(key, stroke);
        }
        return stroke.path;
    }

    draw(): void {
        const { ctx } = this;
        for (const [key, path] of this.fills) {
            ctx.fillStyle = this.gradients.get(key) ?? key;
            ctx.fill(path);
        }
        if (this.strokes.size === 0) return;
        // Round joins keep a jagged indicator from growing miter spikes; the state is put back for the scene.
        ctx.save();
        ctx.lineJoin = 'round';
        for (const { path, color, width, dash } of this.strokes.values()) {
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.setLineDash(dash);
            ctx.stroke(path);
        }
        ctx.restore();
    }
}

type AreaSeries = Extract<PaneSeries, { kind: 'area' }>;

/**
 * The geometry a series is drawn with on a pane drawn with `paneScale`: the pane's, or that of its own scale (a band's,
 * or its own percent base's; see `seriesBox`). Null for a series whose own scale has not been fitted, which is not drawn.
 */
function geometryOf(geometry: PaneGeometry, series: PaneSeries, paneScale: PriceScale | null): PaneGeometry | null {
    const box = seriesBox(series, paneScale, geometry.height);
    if (!box) return null;
    return box.scale === paneScale ? geometry : bandGeometry(geometry, box);
}

const joins = (style: { gaps?: string }): boolean => style.gaps === 'join';

/** Areas under their lines and the space inside ranges. */
export function drawSeriesFills(
    ctx: DrawContext,
    series: readonly PaneSeries[],
    geometry: PaneGeometry,
    paneScale: PriceScale | null
): void {
    const batch = new PathBatch(ctx);
    const split: { item: AreaSeries; geometry: PaneGeometry }[] = [];
    for (const item of series) {
        const own = geometryOf(geometry, item, paneScale);
        if (!own) continue;
        if (item.kind === 'area') {
            if (item.style.belowBase) split.push({ item, geometry: own });
            else addAreaFill(batch, own, item.values, item.style.fill, item.style.base, joins(item.style));
        } else if (item.kind === 'range') {
            addRangeFill(batch, own, item.first, item.second, item.style.fill, item.style.fillBelow ?? item.style.fill);
        }
    }
    batch.draw();
    for (const { item, geometry: own } of split) drawSplitArea(ctx, own, item, 'fill');
}

/**
 * Histogram columns. `bars` are the chart's bars, for columns colored by bar direction; null on a chart
 * set from times, which refuses such columns.
 */
export function drawHistograms(
    ctx: DrawContext,
    series: readonly PaneSeries[],
    geometry: PaneGeometry,
    paneScale: PriceScale | null,
    bars: BarSeries | null
): void {
    const batch = new PathBatch(ctx);
    for (const item of series) {
        if (item.kind !== 'histogram') continue;
        const own = geometryOf(geometry, item, paneScale);
        if (own) addHistogram(batch, own, item.values, item.style, bars);
    }
    batch.draw();
}

/** Lines, the lines of areas and the edges of ranges. */
export function drawSeriesLines(
    ctx: DrawContext,
    series: readonly PaneSeries[],
    geometry: PaneGeometry,
    paneScale: PriceScale | null
): void {
    const batch = new PathBatch(ctx);
    const split: { item: AreaSeries; geometry: PaneGeometry }[] = [];
    for (const item of series) {
        const own = geometryOf(geometry, item, paneScale);
        if (!own) continue;
        if (item.kind === 'area' && item.style.belowBase) {
            split.push({ item, geometry: own });
        } else if (item.kind === 'line' || item.kind === 'area') {
            addLine(batch, own, item.values, item.style, joins(item.style));
        } else if (item.kind === 'range') {
            if (item.style.firstLine) addLine(batch, own, item.first, item.style.firstLine, false);
            if (item.style.secondLine) addLine(batch, own, item.second, item.style.secondLine, false);
        }
    }
    batch.draw();
    for (const { item, geometry: own } of split) drawSplitArea(ctx, own, item, 'line');
}

/**
 * An area in one set of colors above its base and another below it: drawn twice, each time clipped to
 * one side of the base, so the line and the fill change color exactly where they cross it.
 */
function drawSplitArea(ctx: DrawContext, geometry: PaneGeometry, item: AreaSeries, part: 'fill' | 'line'): void {
    const { style } = item;
    const { base, belowBase } = style;
    if (base === undefined || !belowBase) throw new Error('An area drawn in two colors needs a base and its colors below it');
    const { ratio, width, height } = geometry;
    const baseY = geometry.yOf(base) / ratio;
    for (const side of ['above', 'below'] as const) {
        ctx.save();
        ctx.beginPath();
        if (side === 'above') ctx.rect(0, Math.min(0, baseY), width, baseY - Math.min(0, baseY));
        else ctx.rect(0, baseY, width, Math.max(height, baseY) - baseY);
        ctx.clip();
        const batch = new PathBatch(ctx);
        const join = joins(style);
        if (part === 'fill') addAreaFill(batch, geometry, item.values, side === 'above' ? style.fill : belowBase.fill, base, join);
        else addLine(batch, geometry, item.values, side === 'above' ? style : { ...style, color: belowBase.color }, join);
        batch.draw();
        ctx.restore();
    }
}

/**
 * The bars drawn exactly for a line or fill, clipped to the values: one more on each side than touch
 * the pane, so a line leaves the pane towards its next point instead of stopping at the edge.
 */
function exactRange(geometry: PaneGeometry, length: number): BarSpan {
    span.first = Math.max(0, geometry.first - 1);
    span.last = Math.min(length - 1, geometry.last + 1);
    return span;
}

/**
 * Calls `visit` with the first and last index of every run of values without a gap among the bars
 * drawn exactly, so lines and fills break at the same places.
 */
function forEachRun(geometry: PaneGeometry, values: readonly number[], visit: (first: number, last: number) => void): void {
    const { first, last } = exactRange(geometry, values.length);
    let start = -1;
    for (let i = first; i <= last; i++) {
        if (Number.isNaN(values[i]!)) {
            if (start >= 0) visit(start, i - 1);
            start = -1;
        } else if (start < 0) {
            start = i;
        }
    }
    if (start >= 0) visit(start, last);
}

/**
 * Calls `visit` with the index of every value a joined line passes through among the bars drawn exactly,
 * in order, and with the nearest value on each side beyond them, however far off, so a line crossing a gap
 * at the pane's edge still leaves the pane towards its next value. Both are found in O(log n).
 */
function forEachJoinedPoint(geometry: PaneGeometry, series: ValueSeries, visit: (index: number) => void): void {
    const { first, last } = exactRange(geometry, series.length);
    const values = series.values;
    const before = series.lastIndex(0, first - 1);
    if (before >= 0) visit(before);
    for (let i = first; i <= last; i++) if (!Number.isNaN(values[i]!)) visit(i);
    const after = series.firstIndex(Math.max(last, before) + 1, Infinity);
    if (after >= 0) visit(after);
}

function addLine(batch: PathBatch, geometry: PaneGeometry, series: ValueSeries, style: LineStyle, join: boolean): void {
    const { ratio, yOf } = geometry;
    const width = deviceLineWidth(style.width, ratio);
    if (geometry.dense) {
        const path = batch.fill(style.color);
        const dash = style.dash ? deviceDash(style.dash, ratio) : null;
        // A stroke `width` pixels wide, centered on the column and reaching half its width past the values.
        const left = Math.floor((width - 1) / 2);
        const above = Math.floor(width / 2);
        for (let column = 0; column < geometry.columns; column++) {
            if (dash && !dashCovers(dash, column)) continue;
            if (!columnBars(geometry.view.from, geometry.spacing, column, series.length, span)) continue;
            const found = join
                ? joinedColumnExtent(series, span.first, span.last, extent)
                : lineColumnExtent(series, span.first, span.last, extent);
            if (!found) continue;
            const top = yOf(extent.max) - above;
            addDeviceRect(path, ratio, column - left, top, width, yOf(extent.min) - above + width);
        }
        return;
    }
    const path = batch.stroke(style, width, ratio);
    // A line an odd number of pixels wide is centered on a pixel's middle, so it covers whole pixels.
    const offset = (width % 2) / 2;
    const values = series.values;
    const x = (index: number): number => (barX(geometry, index) + offset) / ratio;
    const y = (index: number): number => (yOf(values[index]!) + offset) / ratio;
    /** A lone value has no neighbor to draw to; it shows as a square dot the width of the line. */
    const dot = (index: number): void => {
        const half = width / 2 / ratio;
        path.moveTo(x(index) - half, y(index));
        path.lineTo(x(index) + half, y(index));
    };
    if (join) {
        let count = 0;
        let previous = -1;
        forEachJoinedPoint(geometry, series, (index) => {
            if (count === 0) path.moveTo(x(index), y(index));
            else path.lineTo(x(index), y(index));
            count++;
            previous = index;
        });
        if (count === 1) dot(previous);
        return;
    }
    forEachRun(geometry, values, (first, last) => {
        if (first === last) {
            dot(first);
            return;
        }
        path.moveTo(x(first), y(first));
        for (let i = first + 1; i <= last; i++) path.lineTo(x(i), y(i));
    });
}

/** The fill of an area between its values and its base, or the floor of its geometry without one. */
function addAreaFill(
    batch: PathBatch,
    geometry: PaneGeometry,
    series: ValueSeries,
    fill: AreaStyle['fill'],
    base: number | undefined,
    join: boolean
): void {
    const { ratio, yOf } = geometry;
    const baseY = base === undefined ? geometry.floor : yOf(base);
    const path = typeof fill === 'string' ? batch.fill(fill) : gradientPath(batch, geometry, series, fill, baseY);
    if (!path) return;
    if (geometry.dense) {
        for (let column = 0; column < geometry.columns; column++) {
            if (!columnBars(geometry.view.from, geometry.spacing, column, series.length, span)) continue;
            const found = join ? joinedFillExtent(series, span.first, span.last, extent) : series.extent(span.first, span.last, extent);
            if (!found) continue;
            const high = yOf(extent.max);
            const low = yOf(extent.min);
            addDeviceRect(path, ratio, column, Math.min(high, baseY), 1, Math.max(low, baseY));
        }
        return;
    }
    const values = series.values;
    if (join) {
        let first = -1;
        let last = -1;
        forEachJoinedPoint(geometry, series, (index) => {
            if (first < 0) {
                first = index;
                path.moveTo(barX(geometry, index) / ratio, baseY / ratio);
            }
            path.lineTo(barX(geometry, index) / ratio, yOf(values[index]!) / ratio);
            last = index;
        });
        if (first < 0) return;
        path.lineTo(barX(geometry, last) / ratio, baseY / ratio);
        path.closePath();
        return;
    }
    forEachRun(geometry, values, (first, last) => {
        path.moveTo(barX(geometry, first) / ratio, baseY / ratio);
        for (let i = first; i <= last; i++) path.lineTo(barX(geometry, i) / ratio, yOf(values[i]!) / ratio);
        path.lineTo(barX(geometry, last) / ratio, baseY / ratio);
        path.closePath();
    });
}

/**
 * The path for a gradient fill, which runs from the top of the fill in view to its bottom: from the highest
 * value to the base for an area above its base, from the base to the lowest value for one hanging below it.
 * Null when nothing is in view.
 */
function gradientPath(batch: PathBatch, geometry: PaneGeometry, series: ValueSeries, gradient: AreaGradient, baseY: number): Path2D | null {
    if (!series.extent(geometry.first - 1, geometry.last + 1, other)) return null;
    const { yOf, ratio } = geometry;
    return batch.gradient(gradient, Math.min(yOf(other.max), baseY), Math.max(yOf(other.min), baseY), ratio);
}

/**
 * The space between two lines of values, in `fill` where the first is on top and `fillBelow` where
 * the second is. Drawn exactly, each step from one bar to the next is a quadrilateral, split into two
 * triangles where the lines cross so each side of the crossing gets its own color. All of one color
 * share a path filled once, so neighboring pieces join without seams.
 */
function addRangeFill(
    batch: PathBatch,
    geometry: PaneGeometry,
    first: ValueSeries,
    second: ValueSeries,
    fill: string,
    fillBelow: string
): void {
    const { ratio, yOf } = geometry;
    const length = Math.min(first.length, second.length);
    if (geometry.dense) {
        for (let column = 0; column < geometry.columns; column++) {
            if (!columnBars(geometry.view.from, geometry.spacing, column, length, span)) continue;
            if (!first.extent(span.first, span.last, extent) || !second.extent(span.first, span.last, other)) continue;
            // The column's color follows which line is higher on the whole across it.
            const firstOnTop = extent.min + extent.max >= other.min + other.max;
            addDeviceRect(
                batch.fill(firstOnTop ? fill : fillBelow),
                ratio,
                column,
                yOf(Math.max(extent.max, other.max)),
                1,
                yOf(Math.min(extent.min, other.min))
            );
        }
        return;
    }
    const { first: from, last: to } = exactRange(geometry, length);
    const a = first.values;
    const b = second.values;
    const toCss = (value: number): number => value / ratio;
    for (let i = from; i < to; i++) {
        const a0 = a[i]!;
        const b0 = b[i]!;
        const a1 = a[i + 1]!;
        const b1 = b[i + 1]!;
        if (Number.isNaN(a0) || Number.isNaN(b0) || Number.isNaN(a1) || Number.isNaN(b1)) continue;
        const x0 = barX(geometry, i);
        const x1 = barX(geometry, i + 1);
        const ya0 = yOf(a0);
        const yb0 = yOf(b0);
        const ya1 = yOf(a1);
        const yb1 = yOf(b1);
        // y grows downwards, so the first line is on top where its y is the smaller.
        const gap0 = yb0 - ya0;
        const gap1 = yb1 - ya1;
        if (gap0 >= 0 === gap1 >= 0) {
            const path = batch.fill(gap0 + gap1 >= 0 ? fill : fillBelow);
            path.moveTo(toCss(x0), toCss(ya0));
            path.lineTo(toCss(x1), toCss(ya1));
            path.lineTo(toCss(x1), toCss(yb1));
            path.lineTo(toCss(x0), toCss(yb0));
            path.closePath();
            continue;
        }
        const t = gap0 / (gap0 - gap1);
        const xc = toCss(x0 + t * (x1 - x0));
        const yc = toCss(ya0 + t * (ya1 - ya0));
        const left = batch.fill(gap0 >= 0 ? fill : fillBelow);
        left.moveTo(toCss(x0), toCss(ya0));
        left.lineTo(xc, yc);
        left.lineTo(toCss(x0), toCss(yb0));
        left.closePath();
        const right = batch.fill(gap1 >= 0 ? fill : fillBelow);
        right.moveTo(xc, yc);
        right.lineTo(toCss(x1), toCss(ya1));
        right.lineTo(toCss(x1), toCss(yb1));
        right.closePath();
    }
}

function addHistogram(batch: PathBatch, geometry: PaneGeometry, series: ValueSeries, style: HistogramStyle, bars: BarSeries | null): void {
    const { ratio, yOf } = geometry;
    const { colors } = style;
    const base = style.base ?? 0;
    const baseY = yOf(base);
    let length = series.length;
    if (colors.by === 'barDirection') {
        if (!bars) throw new Error('A histogram colored by bar direction needs the chart’s bars, and this frame has none');
        // Columns colored by bar direction are drawn only where there is a bar to take the direction from.
        length = Math.min(series.length, bars.length);
    }
    if (geometry.dense) {
        for (let column = 0; column < geometry.columns; column++) {
            if (!columnBars(geometry.view.from, geometry.spacing, column, length, span)) continue;
            if (!series.extent(span.first, span.last, extent)) continue;
            const high = yOf(Math.max(extent.max, base));
            const low = yOf(Math.min(extent.min, base));
            switch (colors.by) {
                case 'single':
                    addDeviceRect(batch.fill(colors.color), ratio, column, high, 1, low);
                    break;
                case 'barDirection': {
                    // A column of many bars rises as the candle drawn for it does: from the first open to the last close.
                    const color = closesUp(bars!.open[span.first]!, bars!.close[span.last]!, colors.flat) ? colors.up : colors.down;
                    addDeviceRect(batch.fill(color), ratio, column, high, 1, low);
                    break;
                }
                case 'sign':
                    // A column with values on both sides of the base shows both colors, each on its own side.
                    if (extent.max >= base) addDeviceRect(batch.fill(colors.above), ratio, column, high, 1, baseY);
                    if (extent.min < base) addDeviceRect(batch.fill(colors.below), ratio, column, baseY, 1, low);
                    break;
            }
        }
        return;
    }
    const first = Math.max(0, geometry.first);
    const last = Math.min(length - 1, geometry.last);
    const { body } = candleWidths(geometry.spacing, ratio);
    const values = series.values;
    for (let i = first; i <= last; i++) {
        const value = values[i]!;
        if (Number.isNaN(value)) continue;
        let color: string;
        switch (colors.by) {
            case 'single':
                color = colors.color;
                break;
            case 'sign':
                color = value >= base ? colors.above : colors.below;
                break;
            case 'barDirection':
                color = closesUp(bars!.open[i]!, bars!.close[i]!, colors.flat) ? colors.up : colors.down;
                break;
        }
        const y = yOf(value);
        addDeviceRect(batch.fill(color), ratio, columnLeft(geometry, i, body), Math.min(y, baseY), body, Math.max(y, baseY));
    }
}

interface DevicePattern {
    /** Drawn and skipped lengths in device pixels, alternately, starting with a drawn one. */
    lengths: number[];
    period: number;
}

/** A dash pattern in device pixels, doubled when it has an odd number of lengths, as the canvas itself does. */
function deviceDash(dash: readonly number[], ratio: number): DevicePattern {
    const once = dash.map((length) => length * ratio);
    const lengths = once.length % 2 === 1 ? [...once, ...once] : once;
    return { lengths, period: lengths.reduce((sum, length) => sum + length, 0) };
}

/** Whether the middle of a pixel column falls on a drawn part of a dash pattern that starts at the left edge of the pane. */
function dashCovers({ lengths, period }: DevicePattern, column: number): boolean {
    let at = (column + 0.5) % period;
    for (let k = 0; k < lengths.length; k++) {
        const length = lengths[k]!;
        if (at < length) return k % 2 === 0;
        at -= length;
    }
    return false;
}
