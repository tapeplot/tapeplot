import { usEquities, type Bar, type PriceScaleMode } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, withAlpha, type SessionShadingOptions } from '@tapeplot/web';
import { bollingerBands, exponentialAverage, movingAverageConvergence, relativeStrength, simpleAverage } from '../fixtures/demoIndicators';
import { dailyBars, extendedHoursBars, syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Several panes drawn by the canvas renderer: candles with two moving averages and a Bollinger
// band, then a volume pane, an RSI pane and a MACD pane. The indicator values are worked out here from
// the generated bars with demo math (../fixtures/demoIndicators.ts); a host supplies its own.
// ?bars=1950 sets how many one-minute bars are shown (390 is one session); ?theme=light switches theme;
// ?scale=log or ?scale=percent sets the main pane's price scale.
// ?hours=extended shows bars from 04:00 to 20:00 New York time (960 a day) from 4 March 2024, across the
// change to summer time; ?interval=day shows daily bars instead. ?sessions=us shades pre-market and
// after-hours on the US equity calendar, and ?dayLines=on adds a line where each trading day starts.
// ?axisZone=UTC labels the time axis in UTC, whatever zone the session calendar is in.

const SCALE_MODES: readonly PriceScaleMode[] = ['linear', 'log', 'percent'];
const SECONDS_PER_DAY = 86_400;

const query = new URLSearchParams(location.search);
const light = query.get('theme') === 'light';
const theme = light ? lightTheme : darkTheme;
const barCount = Number(query.get('bars') ?? 390);
const scaleMode = SCALE_MODES.find((mode) => mode === (query.get('scale') ?? 'linear'));
const hours = query.get('hours') ?? 'regular';
const interval = query.get('interval') ?? 'minute';
const sessions = query.get('sessions');
const dayLines = query.get('dayLines') === 'on';
const axisZone = query.get('axisZone') ?? 'America/New_York';
/** Line colors the theme has no token for; each pair is dark theme, light theme. */
const blue = light ? '#2F6FD0' : '#5B9BF0';
const violet = light ? '#7B4FC9' : '#B18CF2';

try {
    if (!Number.isInteger(barCount) || barCount < 390)
        throw new Error(`?bars must be a whole number of at least 390, got "${query.get('bars')}"`);
    if (!scaleMode) throw new Error(`?scale must be linear, log or percent, got "${query.get('scale')}"`);
    if (hours !== 'regular' && hours !== 'extended') throw new Error(`?hours must be regular or extended, got "${hours}"`);
    if (interval !== 'minute' && interval !== 'day') throw new Error(`?interval must be minute or day, got "${interval}"`);
    if (interval === 'day' && hours === 'extended') throw new Error('?hours=extended is for one-minute bars; daily bars have no hours');
    if (sessions !== null && sessions !== 'us') throw new Error(`?sessions must be us, got "${sessions}"`);
    if (dayLines && sessions === null) throw new Error('?dayLines=on needs a session calendar, such as ?sessions=us');
    const bars: Bar[] =
        interval === 'day' ? dailyBars(barCount) : hours === 'extended' ? extendedHoursBars(barCount) : syntheticBars(barCount);
    const closes = bars.map((bar) => bar.close);
    const shading: SessionShadingOptions | undefined =
        sessions === 'us'
            ? {
                  calendar: usEquities(),
                  fills: { pre: withAlpha(blue, 0.09), post: withAlpha(blue, 0.09) },
                  dayLine: dayLines ? withAlpha(theme.muted, 0.4) : undefined
              }
            : undefined;
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: interval === 'day' ? SECONDS_PER_DAY : 60,
        timeZone: axisZone,
        fontFamily: AXIS_FONT_FAMILY,
        sessions: shading
    });
    viewport.setBars(bars);
    viewport.setPriceScale(0, { mode: scaleMode });

    // Main pane: a Bollinger band (20 bars, two deviations) under two moving averages.
    const band = bollingerBands(closes, 20, 2);
    const bandEdge = { color: withAlpha(blue, 0.45), width: 1 };
    viewport.addRange(0, { fill: withAlpha(blue, 0.08), firstLine: bandEdge, secondLine: bandEdge }).setValues(band.upper, band.lower);
    viewport.addLine(0, { color: theme.accent, width: 1.5 }).setValues(simpleAverage(closes, 20));
    viewport.addLine(0, { color: violet, width: 1.5 }).setValues(exponentialAverage(closes, 50));

    // Volume, colored by whether each bar closed up or down.
    const volume = viewport.addPane(0.22);
    viewport.setPriceScale(volume, { decimals: 0 });
    viewport
        .addHistogram(volume, { colors: { by: 'barDirection', up: withAlpha(theme.up, 0.55), down: withAlpha(theme.down, 0.55) } })
        .setValues(bars.map((bar) => bar.volume));

    // RSI over 14 bars, on a fixed 0 to 100 scale with dashed lines at 30 and 70.
    const rsi = viewport.addPane(0.26);
    viewport.setPriceScale(rsi, { range: { min: 0, max: 100 }, decimals: 0 });
    for (const price of [30, 70]) viewport.addLevel(rsi, { price, color: theme.muted, style: 'dashed', axisLabel: true });
    viewport.addLine(rsi, { color: violet, width: 1.5 }).setValues(relativeStrength(closes, 14));

    // MACD (12, 26, 9): the histogram in two colors, then the MACD and signal lines over it.
    const macd = viewport.addPane(0.26);
    const lines = movingAverageConvergence(closes, 12, 26, 9);
    viewport
        .addHistogram(macd, { colors: { by: 'sign', above: withAlpha(theme.pos, 0.6), below: withAlpha(theme.neg, 0.6) } })
        .setValues(lines.histogram);
    viewport.addLine(macd, { color: blue, width: 1.5 }).setValues(lines.macd);
    viewport.addLine(macd, { color: theme.accent, width: 1.5 }).setValues(lines.signal);

    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
