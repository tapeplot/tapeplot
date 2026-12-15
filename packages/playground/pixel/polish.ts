import type { Bar, FrameSummary } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, linkCharts, type CanvasViewportHandle } from '@tapeplot/web';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Small charts for the axis tags, level titles, levels in auto-fit and the shared price axis width. ?case= picks one:
//   tags    tags that would cover one another: three levels, a series' last value and the last price, all within a
//           few cents, and one level far from them; the frames drawn before and after the bars are kept
//   titles  level titles on the line at the left end, at the right end, and in the axis tag; bounded lines whose
//           title would run out of the pane on the side asked for
//   fit     a bounded level well above the bars that counts towards auto-fit, and a full-width one below that does not
//   shared  two linked charts sharing their price axis width; the lower one's prices need a wider axis

declare global {
    interface Window {
        /** The summary of every frame the first chart drew, from the first, before it had bars. */
        polishDraws?: FrameSummary[];
        /** The bars of the first chart. */
        polishBars?: Bar[];
    }
}

const theme = darkTheme;
const query = new URLSearchParams(location.search);
const kind = query.get('case') ?? 'tags';

function viewportIn(container: HTMLElement, label: string): CanvasViewportHandle {
    return createCanvasViewport({
        container,
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        label,
        behavior: { rightMargin: 6 }
    });
}

/** Resolves after two animation frames, so a frame asked for now has been drawn. */
const twoFrames = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function lastOf(bars: readonly Bar[]): Bar {
    const last = bars.at(-1);
    if (!last) throw new Error('The polish page needs bars');
    return last;
}

async function tags(): Promise<void> {
    const viewport = viewportIn(chartElement(), 'Crowded tags');
    const draws: FrameSummary[] = [];
    window.polishDraws = draws;
    viewport.on('draw', (summary) => draws.push(summary));
    // A frame with no bars first, so the test can tell it from the frame that draws them.
    await twoFrames();
    const bars = syntheticBars(160);
    window.polishBars = bars;
    viewport.setBars(bars);
    const close = lastOf(bars).close;
    viewport.addLevel(0, { id: 'above', price: close + 0.04, color: '#5B9CF6', style: 'dashed', axisLabel: true });
    viewport.addLevel(0, { id: 'at', price: close, color: '#B18CF2', style: 'dotted', axisLabel: true });
    viewport.addLevel(0, { id: 'below', price: close - 0.03, color: '#E8A33D', style: 'dashed', axisLabel: true });
    viewport.addLevel(0, { id: 'far', price: Math.min(...bars.map((bar) => bar.low)), color: theme.neg, style: 'solid', axisLabel: true });
    viewport
        .addLine(0, { color: theme.accent, width: 1.5, lastValue: { tag: true } })
        .setValues(bars.map((bar, i) => (i === bars.length - 1 ? close + 0.02 : bar.close)));
    window.tapeplotViewport = viewport;
}

async function titles(): Promise<void> {
    const viewport = viewportIn(chartElement(), 'Level titles');
    const bars = syntheticBars(120);
    viewport.setBars(bars);
    const highs = bars.map((bar) => bar.high);
    const high = Math.max(...highs);
    const low = Math.min(...bars.map((bar) => bar.low));
    const step = (high - low) / 7;
    const timeAt = (index: number): number => {
        const bar = bars[index];
        if (!bar) throw new Error(`The polish page has no bar ${index}`);
        return bar.time;
    };
    viewport.addLevel(0, { price: high - step, color: '#5B9CF6', style: 'dashed', axisLabel: true, title: 'Left end' });
    viewport.addLevel(0, {
        price: high - 2 * step,
        color: '#5B9CF6',
        style: 'dashed',
        axisLabel: true,
        title: 'Right end',
        titlePlacement: 'right'
    });
    viewport.addLevel(0, {
        price: high - 3 * step,
        color: '#C4B5FD',
        style: 'dashed',
        axisLabel: true,
        title: 'Fib 61.8%',
        titlePlacement: 'tag'
    });
    viewport.addLevel(0, {
        price: high - 3.4 * step,
        color: '#C4B5FD',
        style: 'dashed',
        axisLabel: true,
        title: 'KL pivotPoint',
        titlePlacement: 'tag'
    });
    // Bounded at the right edge: its title would run out of the pane at the left end, so it ends at the line's right end.
    viewport.addLevel(0, {
        price: high - 5 * step,
        color: '#22C7A0',
        style: 'dashed',
        width: 2,
        axisLabel: true,
        title: 'Target near the edge',
        from: timeAt(bars.length - 2)
    });
    // Bounded at the left edge with its title asked for at the right end, where it has no room: it starts at the left end.
    viewport.addLevel(0, {
        price: high - 6 * step,
        color: '#F87171',
        style: 'dashed',
        width: 2,
        axisLabel: true,
        title: 'Entry near the edge',
        titlePlacement: 'right',
        to: timeAt(1)
    });
    // Once the axis has widened for the titles in its tags (which keeps the right edge), every bar is brought into view.
    await twoFrames();
    viewport.setVisibleRange({ from: -0.5, to: bars.length + 5 });
    window.tapeplotViewport = viewport;
}

function fit(): void {
    const viewport = viewportIn(chartElement(), 'Levels in auto-fit');
    const bars = syntheticBars(200);
    window.polishBars = bars;
    viewport.setBars(bars);
    const high = Math.max(...bars.map((bar) => bar.high));
    const low = Math.min(...bars.map((bar) => bar.low));
    const span = high - low;
    const first = bars[60];
    const last = bars[90];
    if (!first || !last) throw new Error('The polish page needs 200 bars');
    viewport.addLevel(0, {
        price: high + span,
        color: '#22C7A0',
        style: 'dashed',
        width: 2,
        axisLabel: true,
        title: 'Target',
        autoFit: true,
        from: first.time,
        to: last.time
    });
    viewport.addLevel(0, { price: low - span, color: '#F87171', style: 'dashed', axisLabel: true, title: 'Not fitted' });
    viewport.setVisibleRange({ from: 0, to: 199 });
    window.tapeplotViewport = viewport;
}

function shared(): void {
    const root = chartElement();
    const upperElement = document.createElement('div');
    const lowerElement = document.createElement('div');
    upperElement.className = 'half';
    lowerElement.className = 'half';
    root.append(upperElement, lowerElement);
    const bars = syntheticBars(200);
    const upper = viewportIn(upperElement, 'Narrow prices');
    const lower = viewportIn(lowerElement, 'Wide prices');
    upper.setBars(bars);
    // The same moves at a thousand times the price: its labels take more room.
    lower.setBars(
        bars.map((bar) => ({ ...bar, open: bar.open * 1000, high: bar.high * 1000, low: bar.low * 1000, close: bar.close * 1000 }))
    );
    const draws: FrameSummary[] = [];
    window.polishDraws = draws;
    upper.on('draw', (summary) => draws.push(summary));
    window.tapeplotViewport = upper;
    window.tapeplotViewports = [upper, lower];
    window.tapeplotUnlink = linkCharts([upper, lower], { visibleRange: true, sharePriceAxisWidth: query.get('share') !== '0' });
}

try {
    document.body.style.background = theme.bg;
    if (kind === 'tags') await tags();
    else if (kind === 'titles') await titles();
    else if (kind === 'fit') fit();
    else if (kind === 'shared') shared();
    else throw new Error(`?case must be tags, titles, fit or shared, got "${kind}"`);
    await markReady();
} catch (error) {
    markFailed(error);
}
