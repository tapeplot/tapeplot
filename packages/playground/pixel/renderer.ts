import { TimeIndex, buildScene, tradeRibbonItems, type TradeSpan } from '@tapeplot/core';
import {
    AXIS_FONT_FAMILY,
    blueOrangeDark,
    blueOrangeLight,
    createCanvasViewport,
    darkTheme,
    lightTheme,
    tradeRibbonStyle,
    type ChartTheme
} from '@tapeplot/web';
import { flaggedTrade } from '../fixtures/flaggedTrades';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// The canvas renderer: bars, both axes and two trade ribbons with their flags,
// a winning long and a losing short.
// ?bars=1950 sets how many one-minute bars are shown (390 is one session);
// ?theme=light switches theme; ?palette=blueOrange applies the color-blind preset.

const query = new URLSearchParams(location.search);
const light = query.get('theme') === 'light';
const base = light ? lightTheme : darkTheme;
const theme: ChartTheme = query.get('palette') === 'blueOrange' ? { ...base, ...(light ? blueOrangeLight : blueOrangeDark) } : base;
const barCount = Number(query.get('bars') ?? 390);

try {
    if (!Number.isInteger(barCount) || barCount < 390)
        throw new Error(`?bars must be a whole number of at least 390, got "${query.get('bars')}"`);
    const bars = syntheticBars(barCount);
    // The trades sit in the last session, so they are in view at every bar count.
    const recent = bars.slice(barCount - 390);
    const trades: TradeSpan[] = [flaggedTrade(recent, 'long', 60, 200), flaggedTrade(recent, 'short', 250, 370)];
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    viewport.setBars(bars);
    const timeIndex = new TimeIndex(
        bars.map((bar) => bar.time),
        60
    );
    viewport.setScene(0, buildScene(tradeRibbonItems(trades, timeIndex, tradeRibbonStyle(theme))));
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
