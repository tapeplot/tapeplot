import { crosshairReading, lastReading, levelSpan, paneLabel, priceChangeText, scaleToY, seriesBox } from '@tapeplot/core/internal';
import type { BarSeries, PaneContents, PaneSeries, TimeIndex, TimeView } from '@tapeplot/core';
import type { AxisLabel, FrameDot, FrameLevel, FrameSeriesTag } from './frame';
import { paneAxisLabels, type AxisText } from './priceLabels';
import type { LastPrice } from './settledLayout';

/**
 * What a frame draws over a pane's series besides the crosshair: its level lines, and the last-value tags,
 * lines and crosshair dots of its series. Built once a frame from the pane's contents, with no state of
 * its own; each item costs O(log n) at most, so the work follows the number of series and levels.
 */

/** The time axis a frame is drawn on. */
export interface OverlayAxis {
    view: TimeView;
    paneWidth: number;
    /** Null while the chart has no slots. */
    slots: TimeIndex | null;
    /** The chart's bars, for histograms colored by bar direction; null on a chart set from times. */
    candles: BarSeries | null;
}

/** The pane's level lines as the frame draws them, leaving out a bounded line wholly out of view. */
export function frameLevels(pane: PaneContents, axis: OverlayAxis): FrameLevel[] {
    const { scale, options } = pane;
    const levels: FrameLevel[] = [];
    for (const level of pane.levels) {
        const span = levelSpan(level, axis.slots, axis.view, axis.paneWidth);
        if (!span) continue;
        const price = level.axisLabel && scale ? paneLabel(scale, level.price, options) : null;
        const title = level.title !== undefined && level.title !== '' ? level.title : null;
        // A title placed with its price takes the price into the pane, and the line has no tag on the axis.
        const withPrice = title !== null && level.titlePlacement === 'tag';
        levels.push({
            price: level.price,
            color: level.color,
            style: level.style,
            width: level.width ?? null,
            left: span.left,
            right: span.right,
            title,
            titleEnd: level.titlePlacement === 'right' || withPrice ? 'right' : 'left',
            titleSide: level.titleSide ?? 'above',
            titlePrice: withPrice ? price : null,
            label: withPrice ? null : price,
            ...(level.id === undefined ? {} : { id: level.id })
        });
    }
    return levels;
}

/** The marks of the pane's series that show their last value, in the series' drawing order. */
export function frameSeriesTags(pane: PaneContents, height: number, axis: OverlayAxis): FrameSeriesTag[] {
    const tags: FrameSeriesTag[] = [];
    for (const series of pane.series) {
        const marks = lastValueMarks(series);
        if (!marks || !(marks.tag || marks.line)) continue;
        const box = seriesBox(series, pane.scale, height);
        const reading = box ? lastReading(series, axis.candles) : null;
        if (!box || !reading) continue;
        tags.push({
            y: box.top + scaleToY(box.scale, box.height, reading.value),
            color: reading.color,
            text: paneLabel(box.scale, reading.value, pane.options),
            title: marks.title ?? null,
            tag: marks.tag === true,
            line: marks.line === true
        });
    }
    return tags;
}

/** The dots the pane's series put on the crosshair at bar `index`, leaving out any that fall outside the pane. */
export function frameCrosshairDots(pane: PaneContents, height: number, index: number): FrameDot[] {
    const dots: FrameDot[] = [];
    for (const series of pane.series) {
        if (series.kind !== 'line' && series.kind !== 'area') continue;
        const dot = series.style.crosshairDot;
        if (!dot) continue;
        const box = seriesBox(series, pane.scale, height);
        const reading = box ? crosshairReading(series, index) : null;
        if (!box || !reading) continue;
        const y = box.top + scaleToY(box.scale, box.height, reading.value);
        if (y >= 0 && y <= height) dots.push({ y, color: reading.color, radius: dot.radius });
    }
    return dots;
}

function lastValueMarks(series: PaneSeries): { tag?: boolean; line?: boolean; title?: string } | null {
    return series.kind === 'range' ? null : (series.style.lastValue ?? null);
}

/** What the axis and the overlays of every pane show for one settled view. */
export interface SettledOverlays {
    /** Each pane's tick labels, level lines and series tags, top to bottom. */
    labels: AxisLabel[][];
    levels: FrameLevel[][];
    tags: FrameSeriesTag[][];
    /** The last price as pane 0's axis writes it; null when pane 0 shows none or has no scale to write it on. */
    lastPriceText: string | null;
    /** The line under the last price in its tag; null for none. */
    lastPriceChange: string | null;
    /** Every text the price axis must have room for. */
    texts: AxisText[];
}

/**
 * The tick labels, level lines and series tags of every pane, with their heights from `boxes`, and every
 * text they put on the price axis, so the axis can be sized to hold them.
 */
export function settledOverlays(
    panes: readonly PaneContents[],
    boxes: readonly { height: number }[],
    axis: OverlayAxis,
    lastPrice: LastPrice | null
): SettledOverlays {
    const settled: SettledOverlays = { labels: [], levels: [], tags: [], lastPriceText: null, lastPriceChange: null, texts: [] };
    const { texts } = settled;
    for (const [index, pane] of panes.entries()) {
        const height = boxes[index]?.height ?? 0;
        const labels = paneAxisLabels(pane, height);
        const levels = frameLevels(pane, axis);
        const tags = height > 0 ? frameSeriesTags(pane, height, axis) : [];
        settled.labels.push(labels);
        settled.levels.push(levels);
        settled.tags.push(tags);
        for (const level of levels) if (level.label !== null) texts.push({ text: level.label, kind: 'chip' });
        for (const tag of tags) if (tag.tag) texts.push({ text: tag.text, kind: 'seriesChip' });
        if (index === 0 && lastPrice !== null && pane.scale) {
            settled.lastPriceText = paneLabel(pane.scale, lastPrice.price, pane.options);
            texts.push({ text: settled.lastPriceText, kind: 'lastPrice' });
            settled.lastPriceChange = lastPriceChangeText(lastPrice, pane.options);
            if (settled.lastPriceChange !== null) texts.push({ text: settled.lastPriceChange, kind: 'change' });
        }
        for (const label of labels) texts.push({ text: label.text, kind: 'label' });
    }
    return settled;
}

/**
 * The line under the last price, as its behavior asks: the host's text, or the change from the previous close (see
 * `LastPriceChange`), with the percentage left out where none can be taken; null for none or with a single bar.
 */
export function lastPriceChangeText(lastPrice: LastPrice, options: PaneContents['options']): string | null {
    const { change, previous } = lastPrice;
    if (change === 'none') return null;
    if (change !== 'previousClose') return change.text === '' ? null : change.text;
    if (previous === null) return null;
    const { amount, percent } = priceChangeText(previous, lastPrice.price, options);
    return percent === null ? amount : `${amount} ${percent}`;
}
