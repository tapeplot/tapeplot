import type { HistogramStyle, LineSeriesStyle } from '@tapeplot/core';
import { createCanvasViewport, withAlpha, type ChartTheme } from '@tapeplot/web';
import { generateBars, movingAverage, seededRandom } from '../../../examples/getting-started/data';
import { reportDrawn } from './chartHost';
import { onSiteThemeChange, siteTheme } from './scheme';

/*
 * The first chart on the page: a day of synthetic one-minute bars as candles, a 20-bar moving average over them and a
 * volume pane under them, as the getting-started guide's first step draws them. The chart's own crosshair, pan, zoom and
 * keyboard inspection are on, as they are by default.
 */

const ONE_MINUTE = 60;
const SESSION_BARS = 390;
/** A seed whose synthetic day rises by about six percent by half past twelve, then gives back about half of it. */
const BARS_SEED = 2707;
const AVERAGE_BARS = 20;

const averageStyle = (theme: ChartTheme): LineSeriesStyle => ({ color: theme.accent, width: 1.5, name: `SMA ${AVERAGE_BARS}` });
const volumeStyle = (theme: ChartTheme): HistogramStyle => ({
    colors: { by: 'barDirection', up: withAlpha(theme.up, 0.5), down: withAlpha(theme.down, 0.5) },
    name: 'Volume'
});

/** Draws the chart in `host`, which has a size, replacing its text alternative; it follows the visitor's color scheme. */
export function showHeroChart(host: HTMLElement): void {
    const bars = generateBars(SESSION_BARS, ONE_MINUTE, seededRandom(BARS_SEED));
    const theme = siteTheme();
    host.replaceChildren();
    const viewport = createCanvasViewport({
        container: host,
        theme,
        barIntervalSeconds: ONE_MINUTE,
        timeZone: 'America/New_York',
        access: { instrument: 'DEMO', interval: '1 minute' }
    });
    reportDrawn(host, viewport);
    viewport.setBars(bars);

    const average = viewport.addLine(0, averageStyle(theme));
    average.setValues(movingAverage(bars, AVERAGE_BARS));
    const volumePane = viewport.addPane(0.25);
    viewport.setPriceScale(volumePane, { decimals: 0 });
    const volume = viewport.addHistogram(volumePane, volumeStyle(theme));
    volume.setValues(bars.map((bar) => bar.volume));

    onSiteThemeChange(() => {
        const next = siteTheme();
        viewport.setTheme(next);
        average.setStyle(averageStyle(next));
        volume.setStyle(volumeStyle(next));
    });
}
