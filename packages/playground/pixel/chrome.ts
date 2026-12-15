import { buildScene, TimeIndex, tradeRibbonItems, type Bar, type LastPriceChange, type LevelLine, type TradeSpan } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, tradeRibbonStyle } from '@tapeplot/web';
import { flaggedTrade, openTrade } from '../fixtures/flaggedTrades';
import { dailyBars, mergeBars, syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// The chart's chrome, one part at a time.
// ?view=tag (the default): one session of candles and the last-price tag; &change=none leaves out its change line,
//   &change=text gives the host's own text for it.
// ?view=levels: titled levels with their labels above and below their lines, two pairs whose labels would collide,
//   and a level without a title, which keeps a quiet outline tag on the axis.
// ?view=bands&interval=hour|day|week: the lines and bands of the time axis's major periods at that bar interval.
// ?view=ribbons: trade ribbons with flags: a win, a loss, two trades that overlap, and a trade still open, which runs
//   through the last bar with its entry flag alone.
// ?theme=light switches theme.

const query = new URLSearchParams(location.search);
const theme = query.get('theme') === 'light' ? lightTheme : darkTheme;
const view = query.get('view') ?? 'tag';

const SECONDS = { minute: 60, hour: 3600, day: 86_400, week: 604_800 } as const;
const SECONDS_PER_DAY = 86_400;

/** Daily bars merged into weeks that open on the Monday. */
function weeklyBars(days: readonly Bar[]): Bar[] {
    const weeks: Bar[] = [];
    for (const day of days) {
        const midnight = day.time - (day.time % SECONDS_PER_DAY);
        const monday = midnight - ((new Date(midnight * 1000).getUTCDay() + 6) % 7) * SECONDS_PER_DAY;
        const last = weeks[weeks.length - 1];
        if (last && last.time === monday) {
            last.high = Math.max(last.high, day.high);
            last.low = Math.min(last.low, day.low);
            last.close = day.close;
            last.volume += day.volume;
        } else {
            weeks.push({ ...day, time: monday });
        }
    }
    return weeks;
}

function barsFor(interval: string): { bars: Bar[]; seconds: number } {
    switch (interval) {
        case 'minute':
            return { bars: syntheticBars(390), seconds: SECONDS.minute };
        case 'hour':
            return { bars: mergeBars(syntheticBars(390 * 30), 60), seconds: SECONDS.hour };
        case 'day':
            return { bars: dailyBars(260), seconds: SECONDS.day };
        case 'week':
            return { bars: weeklyBars(dailyBars(1300)), seconds: SECONDS.week };
        default:
            throw new Error(`?interval must be hour, day or week, got "${interval}"`);
    }
}

function lastPriceChange(): LastPriceChange {
    const change = query.get('change');
    if (change === null) return 'previousClose';
    if (change === 'none') return 'none';
    if (change === 'text') return { text: 'Pre-market +1.20' };
    throw new Error(`?change must be none or text, got "${change}"`);
}

function levels(bars: readonly Bar[]): LevelLine[] {
    const high = Math.max(...bars.map((bar) => bar.high));
    const low = Math.min(...bars.map((bar) => bar.low));
    const middle = (high + low) / 2;
    const step = (high - low) / 40;
    const tagged = (price: number, title: string, color: string, changes: Partial<LevelLine> = {}): LevelLine => ({
        price,
        color,
        style: 'solid',
        title,
        titlePlacement: 'tag',
        axisLabel: true,
        ...changes
    });
    return [
        tagged(high, 'Session high', theme.pos),
        // A low's label hangs under its line.
        tagged(low, 'Session low', theme.neg, { titleSide: 'below' }),
        // Two levels close together: above its line, VWAP's label would be crossed by Pivot's line, so it goes under its own.
        tagged(middle + 6 * step, 'VWAP', theme.accent, { style: 'dashed' }),
        tagged(middle + 6.4 * step, 'Pivot', theme.muted, { style: 'dotted' }),
        // Three on one price: the third has no room on either side and is left out.
        tagged(middle - 8 * step, 'S1', theme.muted, { style: 'dashed' }),
        tagged(middle - 8 * step, 'Open', theme.text, { style: 'dashed' }),
        tagged(middle - 8 * step, 'Dropped', theme.neg, { style: 'dashed' }),
        // A level without a title keeps a quiet outline tag on the axis.
        { price: middle - 14 * step, color: theme.accent, style: 'longDashed', axisLabel: true }
    ];
}

function trades(bars: readonly Bar[]): TradeSpan[] {
    return [
        flaggedTrade(bars, 'long', 30, 110),
        flaggedTrade(bars, 'short', 150, 230),
        // Two trades that overlap.
        flaggedTrade(bars, 'long', 260, 340),
        flaggedTrade(bars, 'short', 290, 370),
        // Still open: no exit, so it runs on through the last bar.
        openTrade(bars, 'long', 378)
    ];
}

try {
    const interval = view === 'bands' ? (query.get('interval') ?? 'day') : 'minute';
    const { bars, seconds } = barsFor(interval);
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: seconds,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        behavior: { lastPriceChange: lastPriceChange() }
    });
    viewport.setBars(bars);
    switch (view) {
        case 'tag':
        case 'bands':
            break;
        case 'levels':
            for (const level of levels(bars)) viewport.addLevel(0, level);
            break;
        case 'ribbons': {
            const timeIndex = new TimeIndex(
                bars.map((bar) => bar.time),
                seconds
            );
            viewport.setScene(0, buildScene(tradeRibbonItems(trades(bars), timeIndex, tradeRibbonStyle(theme))));
            break;
        }
        default:
            throw new Error(`?view must be tag, levels, bands or ribbons, got "${view}"`);
    }
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
