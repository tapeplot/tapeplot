import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, withAlpha } from '@tapeplot/web';
import { dailyBars, spannedBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Five years of daily bars from 15,000 to 125,000, as a coin might trade, with its volume as a strip along the
// bottom of the same pane. The margin left under the candles for the strip reaches below zero, and the pane's
// floor of zero keeps the axis from labeling prices there that cannot occur. ?floor=off draws it without one.

const LOWEST = 15_000;
const HIGHEST = 125_000;

try {
    const bars = spannedBars(dailyBars(1300), LOWEST, HIGHEST);
    const theme = darkTheme;
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 86_400,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    viewport.setBars(bars);
    const floored = new URLSearchParams(location.search).get('floor') !== 'off';
    // Room below the candles for the volume strip, which fills the bottom fifth of the pane.
    viewport.setPriceScale(0, { decimals: 0, padding: { above: 0.08, below: 0.26 }, ...(floored ? { floor: 0 } : {}) });
    viewport
        .addHistogram(0, {
            colors: { by: 'barDirection', up: withAlpha(theme.up, 0.45), down: withAlpha(theme.down, 0.45) },
            band: { top: 0.8, bottom: 1 }
        })
        .setValues(bars.map((bar) => bar.volume));
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
