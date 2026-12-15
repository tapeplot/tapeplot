import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme } from '@tapeplot/web';

/** Candles in `container`, which must have a size; returns the function that takes the chart down. */
export function drawBars(container: HTMLElement, bars: readonly Bar[]): () => void {
    const chart = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
    chart.setBars(bars);
    return () => chart.destroy();
}
