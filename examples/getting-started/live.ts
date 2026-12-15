import type { Bar } from '@tapeplot/core';
import type { PriceChart } from './chart';
import { averageAt, nextBar } from './data';

/**
 * Stands in for your data feed: every `everyMs` the newest bar trades again, and every tenth time a new bar opens.
 * Each change reaches the chart through `updateBar` and `setValue`, which redraw on the next animation frame. Returns
 * a function that stops the updates.
 */
export function startLiveUpdates(chart: PriceChart, bars: Bar[], random: () => number, everyMs = 1000): () => void {
    let ticks = 0;
    const timer = setInterval(() => {
        const last = bars[bars.length - 1];
        if (!last) throw new Error('Live updates need at least one bar to follow');
        ticks++;
        const bar =
            ticks % 10 === 0
                ? nextBar(last.time + 60, last.close, random)
                : { ...last, close: nextBar(last.time, last.close, random).close, volume: last.volume + 100 };
        bar.high = Math.max(bar.high, bar.close);
        bar.low = Math.min(bar.low, bar.close);
        if (bar.time === last.time) bars[bars.length - 1] = bar;
        else bars.push(bar);

        // A bar with the newest bar's time replaces it; a later one is appended. The series follow by index.
        const index = bars.length - 1;
        chart.viewport.updateBar(bar);
        chart.average.setValue(index, averageAt(bars, index, 20));
        chart.volume.setValue(index, bar.volume);
    }, everyMs);
    return () => clearInterval(timer);
}
