import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, withAlpha } from '@tapeplot/web';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// One session of candles with its volume as a strip along the bottom of the same pane, on a hidden scale
// of its own, and twelve empty slots after the last bar. Key levels carry titles, one in each line style,
// and one level holds only between two times. ?theme=light switches theme.

declare global {
    interface Window {
        /** The bars the page draws, for the browser tests. */
        tapeplotBars?: ReturnType<typeof syntheticBars>;
    }
}

const light = new URLSearchParams(location.search).get('theme') === 'light';
const theme = light ? lightTheme : darkTheme;
const blue = light ? '#2F6FD0' : '#5B9BF0';
const violet = light ? '#7B4FC9' : '#B18CF2';

try {
    const bars = syntheticBars(390);
    const closes = bars.map((bar) => bar.close);
    const high = Math.max(...bars.map((bar) => bar.high));
    const low = Math.min(...bars.map((bar) => bar.low));
    const first = bars[0];
    const rangeStart = bars[120];
    const rangeEnd = bars[260];
    if (!first || !rangeStart || !rangeEnd) throw new Error('The page needs 390 bars');
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        behavior: { rightMargin: 12 }
    });
    viewport.setBars(bars);
    // Room below the candles for the volume strip, which fills the bottom fifth of the pane.
    viewport.setPriceScale(0, { padding: { above: 0.08, below: 0.26 } });
    viewport
        .addHistogram(0, {
            colors: { by: 'barDirection', up: withAlpha(theme.up, 0.45), down: withAlpha(theme.down, 0.45) },
            band: { top: 0.8, bottom: 1 }
        })
        .setValues(bars.map((bar) => bar.volume));

    const middle = (high + low) / 2;
    viewport.addLevel(0, { price: high, color: theme.pos, style: 'solid', title: 'Session high', axisLabel: true });
    viewport.addLevel(0, { price: first.open, color: blue, style: 'dashed', title: 'Open', axisLabel: true });
    viewport.addLevel(0, { price: middle, color: violet, style: 'dotted', width: 2, title: 'Midpoint', axisLabel: true });
    viewport.addLevel(0, { price: low, color: theme.neg, style: 'longDashed', title: 'Session low', axisLabel: true });
    const ranged = closes.slice(120, 261);
    viewport.addLevel(0, {
        price: Math.max(...ranged),
        color: theme.accent,
        style: 'solid',
        width: 2,
        title: 'Range high',
        from: rangeStart.time,
        to: rangeEnd.time
    });
    window.tapeplotBars = bars;
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
