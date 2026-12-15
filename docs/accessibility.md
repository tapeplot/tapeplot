# Screen readers

The canvas has an accessible name and a description it points at (`aria-describedby`). While the chart takes keys, it
also has a polite live region beside it. Both are visually hidden, so nothing drawn changes.

**The name** is your `label`, or "DEMO, 5 minute price chart" from `access.instrument` and `access.interval`, or
"Price chart" with neither.

**The description** starts with a short sentence: how many bars are in view, from when to when, and the change. Then
it gives:

- the first and last close in view, and the change between them;
- the high and low in view, with their times;
- the last bar in view: open, high, low, close, change, and volume when the feed has any;
- the newest bar, when it is past the view's edge;
- the last value in view of each series you named (`name` in its style). An unnamed series is left out, since the
  chart invents no names;
- any pane drawn on a log or percent scale;
- the keys.

Prices are written in each pane's own format, and times as the crosshair's time tag writes them. Only what the chart
was given and shows is read, so a replay describes nothing past its cursor.

The description is rewritten once what the chart shows has been still for 400 ms, and at most every 2 s under a live
feed. It is never rewritten while the canvas has focus; it is brought up to date when focus arrives. So ticking data
is never read out on its own.

**Keyboard inspection** starts with Enter. The arrow keys, Home and End then move along the bars, and Escape stops.
The live region says the bar under the crosshair: its time, open, high, low, close, change from the previous close,
volume, and the named series' values there, in the readout tape's order. It speaks once no key has come for 300 ms, so
a held arrow key runs along the bars in silence and announces only the bar it stops on. A key that moves the view while
not inspecting says what is in view. The pointer announces nothing, and stops what a key was about to say.

<!-- example: examples/guides/access.ts -->

```ts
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
```

In React the same settings are `<Chart access={{ instrument: 'DEMO', interval: '5 minute', announce: true }}>`, applied
in place when they change.

Every sentence comes from one table, a `ChartWords` (`ENGLISH_CHART_WORDS` by default, exported by `@tapeplot/core`).
It has a function per sentence that takes the facts already formatted. For another language, give another table as
`access.words`; the chart checks that it has every sentence. `describeChart` and `describeBar` in `@tapeplot/core` are
the pure functions behind it.

**No screen reader has been run against it.** The browser tests read Chrome's accessibility tree. What a particular
screen reader says from that tree has not been checked.

The story player's own accessibility (its region, controls, live region and contrast) is described under
[Accessibility](story-player.md#accessibility) in Playing a story.
