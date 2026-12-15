import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, linkCharts, withAlpha, type CanvasViewportHandle } from '@tapeplot/web';
import type { Bar } from '@tapeplot/core';
import { simpleAverage } from '../fixtures/demoIndicators';
import { mergeBars, syntheticBars } from '../fixtures/syntheticBars';
import { markFailed, markReady } from './ready';

// Two charts drawn by the canvas renderer and linked: one-minute bars above, the same bars merged into
// five-minute bars below. Hovering either chart marks the same time on the other, and so does the keyboard
// crosshair (focus a chart and press Enter).
// ?bars=1950 sets how many one-minute bars there are (390 is one session); ?lower=1 shows one-minute bars
// below as well; ?range=linked keeps the visible ranges in step, which suits charts of one interval.

const query = new URLSearchParams(location.search);
const barCount = Number(query.get('bars') ?? 1950);
const lowerMinutes = Number(query.get('lower') ?? 5);
const linkedRange = query.get('range') === 'linked';
const theme = darkTheme;

/** A chart of `bars`, each `minutes` long, with a 20-bar average, in the element with this id. */
function chart(id: string, bars: readonly Bar[], minutes: number, label: string): CanvasViewportHandle {
    const container = document.getElementById(id);
    if (!container) throw new Error(`The linked page has no #${id} element`);
    const viewport = createCanvasViewport({
        container,
        theme,
        barIntervalSeconds: minutes * 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        label
    });
    viewport.setBars(bars);
    viewport.addLine(0, { color: theme.accent, width: 1.5 }).setValues(
        simpleAverage(
            bars.map((bar) => bar.close),
            20
        )
    );
    const volume = viewport.addPane(0.25);
    viewport.setPriceScale(volume, { decimals: 0 });
    viewport
        .addHistogram(volume, { colors: { by: 'barDirection', up: withAlpha(theme.up, 0.55), down: withAlpha(theme.down, 0.55) } })
        .setValues(bars.map((bar) => bar.volume));
    return viewport;
}

try {
    if (!Number.isInteger(barCount) || barCount < 390)
        throw new Error(`?bars must be a whole number of at least 390, got "${query.get('bars')}"`);
    if (lowerMinutes !== 1 && lowerMinutes !== 5) throw new Error(`?lower must be 1 or 5 minutes, got "${query.get('lower')}"`);
    document.body.style.background = theme.bg;
    const bars = syntheticBars(barCount);
    const upper = chart('upper', bars, 1, 'One-minute chart');
    const lower = chart('lower', lowerMinutes === 1 ? bars : mergeBars(bars, lowerMinutes), lowerMinutes, `${lowerMinutes}-minute chart`);
    window.tapeplotViewport = upper;
    window.tapeplotViewports = [upper, lower];
    window.tapeplotUnlink = linkCharts([upper, lower], { visibleRange: linkedRange });
    await markReady();
} catch (error) {
    markFailed(error);
}
