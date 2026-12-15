import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme } from '@tapeplot/web';

// Bars in ascending time. `time` is the bar's open, in Unix seconds.
const bars: Bar[] = [
    { time: 1_704_205_800, open: 100, high: 100.8, low: 99.7, close: 100.5, volume: 2_400 },
    { time: 1_704_205_860, open: 100.5, high: 101.2, low: 100.3, close: 101, volume: 1_900 },
    { time: 1_704_205_920, open: 101, high: 101.1, low: 100.2, close: 100.4, volume: 2_100 }
];

// The chart fills its element and follows its size, so give the element a height.
const container = document.getElementById('chart');
if (!container) throw new Error('The page has no #chart element');
const chart = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
chart.setBars(bars);
chart.addLine(0, { color: darkTheme.accent, width: 1.5 }).setValues(bars.map((bar) => bar.close));
