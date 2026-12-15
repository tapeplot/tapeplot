import type { Bar } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, type CanvasViewportHandle } from '@tapeplot/web';
import { dailyBars, spannedBars } from '../fixtures/syntheticBars';
import { markFailed, markReady } from './ready';

// Two copies of one chart with a log price scale: five years of daily bars rising from 1,000 to 100,000. On the
// left that is all the pane holds, so it is drawn in log. On the right a line of each day's change from open to
// close is added, which goes below zero on every down day, so the same pane is drawn linear while still asking
// for log.

const theme = darkTheme;

/** A chart of `bars` on a log scale in the element with this id. */
function chart(id: string, bars: readonly Bar[], label: string): CanvasViewportHandle {
    const container = document.getElementById(id);
    if (!container) throw new Error(`The log fallback page has no #${id} element`);
    const viewport = createCanvasViewport({
        container,
        theme,
        barIntervalSeconds: 86_400,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        label
    });
    viewport.setBars(bars);
    viewport.setPriceScale(0, { mode: 'log', decimals: 0 });
    return viewport;
}

try {
    document.body.style.background = theme.bg;
    const bars = spannedBars(dailyBars(1300), 1_000, 100_000);
    const positive = chart('positive', bars, 'Log scale, every value above zero');
    const zero = chart('zero', bars, 'Log scale holding values at or below zero');
    zero.addLine(0, { color: theme.accent, width: 1 }).setValues(bars.map((bar) => bar.close - bar.open));
    window.tapeplotViewport = positive;
    window.tapeplotViewports = [positive, zero];
    await markReady();
} catch (error) {
    markFailed(error);
}
