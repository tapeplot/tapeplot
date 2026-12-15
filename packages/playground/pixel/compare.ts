import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, withAlpha } from '@tapeplot/web';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// One session of candles on a percent scale with a second instrument, several times the price, drawn over them as
// a line measured from its own base: both read 0% at the first slot in view and share the percent axis, so the line
// shows how the two moved against each other. The second instrument has no value for a stretch of slots, which is a
// gap. A key level, a level between two times and the volume strip stay at their prices. ?theme=light switches theme;
// ?from=<slot> shows slots from that one to the last, rebasing both.

declare global {
    interface Window {
        /** The second instrument's value at each slot, NaN where it has none, for the browser tests. */
        tapeplotCompared?: number[];
    }
}

const query = new URLSearchParams(location.search);
const light = query.get('theme') === 'light';
const theme = light ? lightTheme : darkTheme;
const orange = light ? '#C2410C' : '#F59E0B';
const blue = light ? '#2F6FD0' : '#5B9BF0';
const BAR_COUNT = 390;
/** Slots the second instrument has no value at. */
const GAP = { from: 200, to: 214 };

try {
    const bars = syntheticBars(BAR_COUNT);
    const other = syntheticBars(BAR_COUNT, 2718);
    const compared = other.map((bar, index) => (index >= GAP.from && index <= GAP.to ? Number.NaN : bar.close * 2));
    const rangeStart = bars[120];
    const rangeEnd = bars[300];
    const first = bars[0];
    if (!first || !rangeStart || !rangeEnd) throw new Error(`The page needs ${BAR_COUNT} bars`);
    const from = Number(query.get('from') ?? 0);
    if (!Number.isInteger(from) || from < 0 || from >= BAR_COUNT - 1)
        throw new Error(`?from must be a slot from 0 to ${BAR_COUNT - 2}, got "${query.get('from')}"`);
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    viewport.setBars(bars);
    viewport.setPriceScale(0, { mode: 'percent', padding: { above: 0.08, below: 0.26 } });
    viewport
        .addHistogram(0, {
            colors: { by: 'barDirection', up: withAlpha(theme.up, 0.45), down: withAlpha(theme.down, 0.45) },
            band: { top: 0.8, bottom: 1 }
        })
        .setValues(bars.map((bar) => bar.volume));
    viewport.addLevel(0, { price: first.open, color: blue, style: 'dashed', title: 'Open', axisLabel: true });
    viewport.addLevel(0, {
        price: Math.max(...bars.slice(120, 301).map((bar) => bar.high)),
        color: theme.accent,
        style: 'solid',
        title: 'Range high',
        from: rangeStart.time,
        to: rangeEnd.time
    });
    viewport
        .addLine(0, {
            color: orange,
            width: 2,
            percentBase: 'own',
            lastValue: { tag: true, title: 'CMP' },
            crosshairDot: { radius: 3 }
        })
        .setValues(compared);
    if (from > 0) viewport.setVisibleRange({ from: from - 0.5, to: BAR_COUNT - 0.5 });
    window.tapeplotCompared = compared;
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
