import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme, type CanvasViewportHandle } from '@tapeplot/web';

/**
 * A chart that tells a screen reader what it shows. Its accessible name is "DEMO, 5 minute price chart"; its
 * description says the bars in view, their range and change, and the named series' last values. Enter, then the arrow
 * keys, read out bar by bar through a polite live region.
 */
export function describedChart(container: HTMLElement, bars: readonly Bar[]): CanvasViewportHandle {
    const viewport = createCanvasViewport({
        container,
        theme: darkTheme,
        barIntervalSeconds: 300,
        timeZone: 'America/New_York',
        access: { instrument: 'DEMO', interval: '5 minute', announce: true }
    });
    viewport.setBars(bars);
    // A series is read out only under the name you give it; the chart invents no names.
    viewport.addLine(0, { color: darkTheme.accent, width: 1.5, name: 'Close' }).setValues(bars.map((bar) => bar.close));
    return viewport;
}

/** Stops the keyboard's announcements, and keeps the name and description. In React: `<Chart access={{ announce: false }}>`. */
export function quieten(viewport: CanvasViewportHandle): void {
    viewport.setAccess({ announce: false });
}
