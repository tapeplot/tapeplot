# React

`@tapeplot/react` puts Tapeplot's canvas charts in React 19. It keeps one viewport per `<Chart>`, and adds, updates
and removes panes, series and levels as their components mount, change and unmount. Panes stack, and series in a pane
are drawn, in the order their components are written.

`theme`, `behavior`, `access`, `bars`, styles, levels, pane weights and scales change in place. Changing any other
`<Chart>` option makes the viewport again from the same components. The view then starts afresh, and so does anything
the user changed that your props do not hold, such as a dragged scale or separator.

There is no style sheet to import. The components style their elements through React's `style` prop, and the drawing
controls render one `<style>` element of their own (see [Content Security Policy](#content-security-policy)).

```sh
npm install @tapeplot/core @tapeplot/web @tapeplot/react react react-dom
```

Install the packages you import, all at the same version. `react` and `react-dom` 19.2 or later are peer dependencies:
your app provides them, and must load one copy of each.

<!-- example: examples/guides/react-chart.tsx -->

```tsx
import { type BarFeed, Chart, Level, LineSeries, MainPane, Pane, useCrosshair, ValueChip } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Re-renders this component alone as the pointer moves, never the chart. */
function CrosshairTime(): ReactNode {
    const crosshair = useCrosshair();
    if (!crosshair) return null;
    return (
        <span style={{ position: 'absolute', left: 8, bottom: 4, color: darkTheme.muted }}>
            {new Date(crosshair.time * 1000).toISOString()}
        </span>
    );
}

/**
 * Candles with a moving average, and an RSI pane with a level at 70 and its title chip. `feed.update(bar)` draws a live
 * bar without rendering React. The value arrays are compared by identity: keep them in state or a memo.
 */
export function PriceChart({ feed, sma, rsi }: { feed: BarFeed; sma: readonly number[]; rsi: readonly number[] }): ReactNode {
    const lastRsi = rsi[rsi.length - 1];
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={feed} style={{ height: 600 }}>
            <MainPane>
                <LineSeries style={{ color: '#E8A33D', width: 1.5, name: 'SMA 20' }} values={sma} />
            </MainPane>
            <Pane weight={0.3} scale={{ range: { min: 0, max: 100 } }}>
                <ValueChip variant="title" label="RSI 14" value={lastRsi === undefined ? null : lastRsi.toFixed(1)} color="#B18CF2" />
                <Level price={70} color="#888888" style="dashed" />
                <LineSeries style={{ color: '#B18CF2', width: 1.5, name: 'RSI 14' }} values={rsi} />
            </Pane>
            <CrosshairTime />
        </Chart>
    );
}
```

Arrays are compared by identity, so keep them in state or a memo. Styles and options are compared by content and may
be written inline. The exception is `sessions.calendar`, which is compared by identity. Errors from the viewport,
including those raised by a feed update, reach the nearest error boundary.

To save a chart people set up themselves, or change it with commands, use `<EditorChart>`: see
[Saved charts and commands](editor.md).

## Live data without rendering

Live data goes through a feed, which calls the viewport directly, so no component renders when a bar arrives:

- `BarFeed`: `update(bar)` appends a bar, or replaces the newest one when its time matches (`updateBar` on the
  viewport); `set(bars)` replaces them all.
- `ValueFeed` (for `<LineSeries>`, `<AreaSeries>` and `<HistogramSeries>` `values`): `setValue(index, value)` for a
  live value, `set(values)` and `setPoints(points)` for all of them.
- `RangeFeed` for `<RangeSeries>`, and `TimeFeed` for a chart of lines without bars (`<Chart times>`).

## Hooks

Each hook re-renders only the component that calls it, and only when what it reads changes:

- `useCrosshair()`: the bar, time, pane and price under the chart's own crosshair, from the pointer or the keyboard;
  null while there is none.
- `useCrosshairTime()`: the time a crosshair is shown at, including one from a linked chart.
- `useHoveredItem()`: the scene item or level with an id under the pointer.
- `useVisibleRange()`: the bars in view.
- `usePanePoint(time, price)`: a time and price as a position in the pane it is called in, for HTML pinned to a bar.
- `usePaneIndex()`, `useChartEvent(event, handler)`, and `useViewport()` for anything the components do not cover.

`<LinkedCharts>` links every `<Chart>` inside it. The time under the pointer on one is marked on the others. With
`visibleRange`, panning or zooming one moves the others. With `sharePriceAxisWidth`, every chart's price axis is as
wide as the widest needs.

## Legend chips and readout tape

These components are HTML, drawn in the chart's theme and font.

- `<ValueChip label="SMA 20" value="183.65" color={blue} />` is a legend chip: an outline with a color dot.
  `variant="title"` makes it a lower pane's title, at the pane's top-left corner ("RSI 14 60.8"). A title wider than
  its pane is cut short with an ellipsis, and its value is kept whole.
- `<ReadoutTape bars={bars} series={[...]} atRest={legend} />`, inside the main pane, is a one-line readout shown while
  the pointer is over the chart. It shows your `lead` (such as the symbol and interval), then the time, open, high, low,
  close, change, volume and series values at the crosshair's bar. Otherwise it shows `atRest`.
- `useChartTheme()` gives the theme to your own HTML.

The drawing tools' React controls are described in [Drawings](drawings.md#the-controls-in-react), and the trade-story
player in [Playing a story](story-player.md#the-player).

## Drawing manager

Add `<DrawingManager>` to browse every drawing, including hidden ones. The list shows the frontmost drawing first
on each pane. Select a row to select that drawing on the chart, or select it again to clear the selection. The arrows
move it one place toward the front or back of its pane. A lock prevents dragging. Hiding a drawing keeps it in the
document, and the panel's eye switch hides the whole chart's drawings without changing those individual choices.
Use Up and Down to move between drawings and Left and Right to move between a drawing's controls.
Each pane's drawings stand under its `id`; give `paneName` to head them with a name of your own.

The panel shares the chart's undo and redo history. With `<EditorChart>`, this includes changes to the rest of the
chart. Set `readOnly` for a list that follows the selection and offers no controls. This applies only to the panel.

When your app controls the drawing document, the list follows the document you pass back. Accept a proposed
change by passing back the same object you received from `onDocumentChange`. To decline it, pass a fresh
document with the drawings you want to keep.

Use `useChartDrawings()` inside a chart or take its drawings from `viewportRef` to place the panel beside it.
The lower pane's stable `id` keeps its drawings associated with RSI when the panes move. Its drawings stay in the
list even while that pane is absent.

<!-- example: examples/guides/drawing-manager.tsx -->

```tsx
import type { Bar, DrawingDocument } from '@tapeplot/core';
import { Chart, DrawingManager, DrawingTools, LineSeries, MainPane, Pane } from '@tapeplot/react';
import { darkTheme, type CanvasViewportHandle } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';

/** The panel sits beside the chart, or wraps below it on a narrow screen. */
export function ChartWithManager({
    bars,
    rsi,
    saved
}: {
    bars: readonly Bar[];
    rsi: readonly number[];
    saved?: DrawingDocument;
}): ReactNode {
    const [viewport, setViewport] = useState<CanvasViewportHandle | null>(null);
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Chart
                viewportRef={setViewport}
                theme={darkTheme}
                bars={bars}
                barIntervalSeconds={60}
                timeZone="UTC"
                style={{ flex: '2 1 480px', minWidth: 0, height: 400 }}
            >
                <MainPane />
                <Pane id="rsi" weight={0.3} scale={{ range: { min: 0, max: 100 } }}>
                    <LineSeries values={rsi} style={{ name: 'RSI 14', color: '#B18CF2', width: 1.5 }} />
                </Pane>
                <DrawingTools {...(saved ? { defaultDocument: saved } : {})} />
            </Chart>
            <DrawingManager drawings={viewport?.drawings ?? null} theme={darkTheme} style={{ flex: '1 1 320px', maxHeight: 400 }} />
        </div>
    );
}
```

## Content Security Policy

What the packages put in a page, for an app whose Content-Security-Policy restricts styles:

- **One `<style>` element** shared by `<DrawingManager>`, `<DrawingRail>`, `<DrawingToolbar>`, `<DrawingPrompt>` and
  `<DrawingTools>`. React hoists it once into the document's head or the controls' shadow root, however many controls
  render it. Its text is `DRAWING_CONTROLS_STYLE`.
  A policy without `'unsafe-inline'` in `style-src` can allow it in one of two ways:
    - By a nonce, given to each control as `nonce` (`<DrawingTools nonce={nonce} />`, the same on every control of a
      page). A page rendered on the server gives React's server render the same nonce through its own `nonce` option.
      That path is React's, and this package's tests do not cover it; they check the element in the browser.
    - By its hash: `'sha256-…'` in `style-src`, the SHA-256 of `DRAWING_CONTROLS_STYLE` in base64. You can work it out
      at build time, or pin it and check it in a test.
- **Styles set from script.** Every other style the components and `@tapeplot/web` give their elements is set through
  the element's `style` property: React's `style` prop in the browser, and `element.style` in `@tapeplot/web`. A
  policy does not restrict these, so no directive is needed. HTML rendered on the server carries those styles as
  `style` attributes instead, and `style-src-attr` (or `style-src`) governs those.
- **Charts drawn with `@tapeplot/web` alone** add no `<style>` element: a chart puts its canvas and two visually hidden
  text elements (its description and its live region) in the container, styled through `style`.
- No package fetches a script, font, image or other file, or runs code from a string. A `script-src` that allows your
  own bundle, with no `'unsafe-eval'`, is enough. The fonts the axes and the player name are yours to load (see
  [Fonts](look.md#fonts)).

The site at tapeplot.dev keeps such a policy: its `_headers` allows the style element by hash, and its test checks the
hash against `DRAWING_CONTROLS_STYLE`.
