import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme, withAlpha } from '@tapeplot/web';

// 300 synthetic one-minute bars from 09:30 New York time on 2 January 2024.
const bars: Bar[] = [];
for (let i = 0, close = 100; i < 300; i++) {
    const open = close;
    close = open + Math.sin(i / 9) * 0.4 + Math.sin(i / 2.3) * 0.25;
    const [high, low] = [Math.max(open, close) + 0.15, Math.min(open, close) - 0.15];
    bars.push({ time: 1_704_205_800 + i * 60, open, high, low, close, volume: 2_000 + (i % 13) * 300 });
}

// The chart fills the element and follows its size, so the element needs a height: <div id="chart" style="height: 400px">.
const container = document.getElementById('chart');
if (!container) throw new Error('The page has no #chart element');
const chart = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
chart.setBars(bars);

// A line over the candles in pane 0, then a pane for volume under them.
chart.addLine(0, { color: darkTheme.accent, width: 1.5 }).setValues(bars.map((bar) => (bar.open + bar.close) / 2));
const volume = chart.addPane(0.25);
chart
    .addHistogram(volume, { colors: { by: 'barDirection', up: withAlpha(darkTheme.up, 0.5), down: withAlpha(darkTheme.down, 0.5) } })
    .setValues(bars.map((bar) => bar.volume));

// A new bar, or a change to the newest one, redraws on the next frame: chart.updateBar(bar). When done: chart.destroy().
