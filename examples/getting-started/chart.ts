import type { Bar, LineSeriesStyle, ValueSeriesHandle, HistogramStyle } from '@tapeplot/core';
import { createCanvasViewport, darkTheme, withAlpha, type CanvasViewportHandle } from '@tapeplot/web';
import { movingAverage } from './data';

/** The chart and the two series the live updates change. */
export interface PriceChart {
    viewport: CanvasViewportHandle;
    average: ValueSeriesHandle<LineSeriesStyle>;
    volume: ValueSeriesHandle<HistogramStyle>;
}

/** Candles with a 20-bar moving average over them, and a volume pane under them. The container must have a size. */
export function showChart(container: HTMLElement, bars: readonly Bar[]): PriceChart {
    const viewport = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
    viewport.setBars(bars);

    // Pane 0 holds the candles. A line series in it takes one value per bar; NaN leaves a gap.
    const average = viewport.addLine(0, { color: darkTheme.accent, width: 1.5, name: 'SMA 20' });
    average.setValues(movingAverage(bars, 20));

    // A second pane, a quarter as tall as the price pane (whose weight is 1), with a column per bar.
    const pane = viewport.addPane(0.25);
    viewport.setPriceScale(pane, { decimals: 0 });
    const volume = viewport.addHistogram(pane, {
        colors: { by: 'barDirection', up: withAlpha(darkTheme.up, 0.5), down: withAlpha(darkTheme.down, 0.5) },
        name: 'Volume'
    });
    volume.setValues(bars.map((bar) => bar.volume));

    return { viewport, average, volume };
}
