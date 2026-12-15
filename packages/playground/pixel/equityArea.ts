import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, withAlpha } from '@tapeplot/web';
import { drawdownPercent, sampledBalance, timesOf } from '../fixtures/balances';
import { chartElement, markFailed, markReady } from './ready';

// A portfolio's equity as an area filled with a gradient, over a drawdown pane 84 pixels tall whose axis
// writes values that are percentages already, as -4.2%. The chart has no bars: its slots are the days the
// equity was recorded on. The wheel is left to the page, so a page with this chart in it scrolls past it.
// ?theme=light switches theme; ?tall=on makes the page taller than the window, for the scrolling test.

const query = new URLSearchParams(location.search);
const light = query.get('theme') === 'light';
const theme = light ? lightTheme : darkTheme;

try {
    const equity = sampledBalance(260, 271, 100_000, 0.7, 0.0006);
    document.body.style.background = theme.bg;
    if (query.get('tall') === 'on') document.body.style.height = '3000px';
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 86_400,
        timeZone: 'UTC',
        fontFamily: AXIS_FONT_FAMILY,
        label: 'Equity chart',
        behavior: { wheel: false }
    });
    viewport.setTimes(timesOf(equity));
    viewport.setPriceScale(0, { decimals: 0 });
    viewport
        .addArea(0, {
            color: theme.accent,
            width: 2,
            fill: { top: withAlpha(theme.accent, 0.32), bottom: withAlpha(theme.accent, 0.02) },
            crosshairDot: { radius: 3 },
            lastValue: { tag: true }
        })
        .setPoints(equity);

    const drawdown = viewport.addPane(1);
    viewport.setPaneHeight(drawdown, 84);
    viewport.setPriceScale(drawdown, { format: { kind: 'percent', decimals: 1 }, padding: { above: 0.08, below: 0.08 } });
    viewport
        .addArea(drawdown, {
            color: theme.neg,
            width: 1,
            fill: { top: withAlpha(theme.neg, 0.05), bottom: withAlpha(theme.neg, 0.35) },
            base: 0
        })
        .setPoints(drawdownPercent(equity));
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
