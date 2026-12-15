import type { BarSeries } from './barSeries';
import type { PaneContents, PaneSeries } from './paneStack';
import { samePercentChange, type PriceScale } from './priceScale';
import { indexToX, type TimeView } from './timeAxis';
import type { TimeIndex } from './timeIndex';
import type { FlatBar, LevelLine } from './viewport';

/**
 * What a renderer reads off series and levels besides drawing their values: where a series sits in its
 * pane, the value and color of its last-value tag and its crosshair dot, and where a bounded level runs.
 * Each costs O(log n) at most, so a frame's work for them follows the number of series and levels only.
 */

/**
 * Whether a histogram colored by bar direction takes its rising color for a stretch that opened at `open`
 * and closed at `close`: above counts as rising, below as falling, and a close exactly at the open as `flat`
 * says, rising unless told otherwise.
 */
export function closesUp(open: number, close: number, flat: FlatBar | undefined): boolean {
    return close > open || (close === open && flat !== 'down');
}

/** The scale a series is drawn on and the stretch of its pane it fills, in CSS pixels from the pane's top. */
export interface SeriesBox {
    scale: PriceScale;
    top: number;
    height: number;
}

/**
 * Whether a series is measured from its own base on a pane drawn with `paneScale`: it asks for its own base, and the pane
 * is drawn in percent. Such a series is drawn on its own rebased scale (`PaneSeries.ownScale`), or not at all without one.
 */
const measuredFromOwnBase = (series: PaneSeries, paneScale: PriceScale | null): boolean =>
    series.style.percentBase === 'own' && paneScale?.mode === 'percent';

/**
 * Where a series is drawn: on the pane's scale across the whole pane; for a series in a band, on its own hidden
 * scale within the band; for a series measured from its own base on a pane drawn in percent, on its rebased scale
 * across the whole pane. Null while the scale it needs has not been fitted, which for a series measured from its own
 * base means it has no base in view, and it is then not drawn.
 */
export function seriesBox(series: PaneSeries, paneScale: PriceScale | null, paneHeight: number): SeriesBox | null {
    const { band } = series.style;
    if (band) {
        if (!series.ownScale) return null;
        return { scale: series.ownScale, top: band.top * paneHeight, height: (band.bottom - band.top) * paneHeight };
    }
    if (measuredFromOwnBase(series, paneScale)) return series.ownScale ? { scale: series.ownScale, top: 0, height: paneHeight } : null;
    return paneScale ? { scale: paneScale, top: 0, height: paneHeight } : null;
}

/** A value of a series with the color it is drawn in there. */
export interface SeriesReading {
    value: number;
    color: string;
}

/**
 * The value a series' last-value tag and line show, the last that is not a gap, with the color the series
 * draws it in. Null for a range series, which has two values, and for a series with no value yet. A histogram
 * colored by bar direction takes the color of the bar at that index, and has no reading before its bar arrives.
 */
export function lastReading(series: PaneSeries, bars: BarSeries | null): SeriesReading | null {
    if (series.kind === 'range') return null;
    const index = series.values.lastIndex(0, series.values.length - 1);
    return index < 0 ? null : readingAt(series, index, series.values.values[index]!, bars);
}

/**
 * Where a series' crosshair dot goes at a whole bar index: its value there, read off the joined line inside
 * a gap. Null for a series without a dot, and where the series shows no value.
 */
export function crosshairReading(series: PaneSeries, index: number): SeriesReading | null {
    if (series.kind !== 'line' && series.kind !== 'area') return null;
    if (!series.style.crosshairDot) return null;
    const value = series.values.valueAt(index, series.style.gaps === 'join');
    return value === null ? null : readingAt(series, index, value, null);
}

/**
 * The value a pane reads at slot `index` where no pointer gives a price, as the keyboard's crosshair does:
 * the bar's close when `candles` are drawn in it, else the value there of its first series that is not in a
 * band or a histogram, joined across gaps when that series is, as a price on the pane's scale: a series
 * measured from its own base reads where it is drawn, and is passed over while it has no base. Null when
 * none has a value.
 */
export function paneValueAt(pane: PaneContents, candles: BarSeries | null, index: number): number | null {
    if (candles) return candles.close[index] ?? null;
    for (const series of pane.series) {
        if (series.style.band || series.kind === 'histogram') continue;
        const own = measuredFromOwnBase(series, pane.scale);
        if (own && !series.ownScale) continue;
        const values = series.kind === 'range' ? series.first : series.values;
        const value = values.valueAt(index, series.kind !== 'range' && series.style.gaps === 'join');
        if (value === null) continue;
        // On a pane drawn in percent, which a series measured from its own base needs, both scales have a base.
        return own && series.ownScale && pane.scale ? samePercentChange(value, series.ownScale.base, pane.scale.base) : value;
    }
    return null;
}

function readingAt(
    series: Exclude<PaneSeries, { kind: 'range' }>,
    index: number,
    value: number,
    bars: BarSeries | null
): SeriesReading | null {
    switch (series.kind) {
        case 'line':
            return { value, color: series.style.color };
        case 'area': {
            const { base, belowBase } = series.style;
            const below = belowBase !== undefined && base !== undefined && value < base;
            return { value, color: below ? belowBase.color : series.style.color };
        }
        case 'histogram': {
            const { colors } = series.style;
            switch (colors.by) {
                case 'single':
                    return { value, color: colors.color };
                case 'sign':
                    return { value, color: value >= (series.style.base ?? 0) ? colors.above : colors.below };
                case 'barDirection': {
                    if (!bars || index >= bars.length) return null;
                    return { value, color: closesUp(bars.open[index]!, bars.close[index]!, colors.flat) ? colors.up : colors.down };
                }
            }
        }
    }
}

/** The horizontal stretch of a level line in CSS pixels across the pane; null at an end that reaches the pane's edge. */
export interface LevelSpan {
    left: number | null;
    right: number | null;
}

/**
 * Where a level line runs across a pane `width` pixels wide. A level without `from` or `to` spans the pane.
 * A bounded one runs between the centers of the slots that contain its times, clamped to the slots there
 * are; it is null, drawing nothing, while the chart has no slots or its span lies wholly out of view.
 */
export function levelSpan(level: LevelLine, slots: TimeIndex | null, view: TimeView, width: number): LevelSpan | null {
    if (level.from === undefined && level.to === undefined) return { left: null, right: null };
    if (!slots) return null;
    const last = slots.length - 1;
    const x = (time: number): number => indexToX(view, Math.min(last, Math.max(0, slots.barAt(time))));
    const left = level.from === undefined ? null : x(level.from);
    const right = level.to === undefined ? null : x(level.to);
    if ((right !== null && right < 0) || (left !== null && left > width)) return null;
    return { left, right };
}
