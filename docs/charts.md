# Charts and panes

A chart is a viewport made by `createCanvasViewport` (`@tapeplot/web`). It is one canvas that fills the element it is
given and follows its size, with panes stacked over one time axis. `@tapeplot/react`'s `<Chart>` makes the same
viewport and manages it through components (see [React](react.md)). Everything here applies to both. The
[Getting started](getting-started.md#1-a-candle-chart-with-a-second-pane) guide builds a chart step by step.

`createCanvasViewport` takes one object of options:

- `container`: the element the chart fills. It must have a size; the chart draws nothing at size 0.
- `theme`: `darkTheme`, `lightTheme`, or a theme of your own (see [Themes and styling](look.md)).
- `barIntervalSeconds`: the length of one bar, used to place things before the first bar and after the last.
- `timeZone`: the IANA zone the time axis is labeled in, such as `America/New_York`, or `UTC`.
- Optional:
    - `fontFamily`: the font stack for the axes.
    - `priceDecimals`: the fewest decimals prices are shown with (2 by default).
    - `minSlotWidth` and `maxSlotWidth`: CSS pixels per bar (0.0005 and 64 by default).
    - `maxMarkers`: above this many, markers are merged into one mark per pixel column (4,000 by default).
    - `sessions`: see [Session calendars](sessions.md).
    - `behavior`: see [below](#panning-zooming-and-behavior).
    - `label` and `access`: see [Screen readers](accessibility.md).

`viewport.destroy()` releases the canvas, its listeners and its DOM. Every call after it throws. So does a call on a
series or level handle whose series, pane or viewport is gone, so a handle kept by mistake fails loudly instead of
drawing into nothing.

## Bars and live data

`setBars(bars)` replaces the bars of pane 0: `{ time, open, high, low, close, volume }` in ascending time, where `time`
is the bar's open in Unix seconds. `updateBar(bar)` appends a bar, or replaces the newest one when its time matches.
While the newest bar is in view, the view follows new bars. A chart of lines without candles takes its time axis from
`setTimes(times)` and `appendTime(time)` instead. Changes are drawn on the next animation frame.

### Price bar styles

Use `behavior: { barStyle: 'ohlc' }` when creating a viewport or `<Chart behavior={{ barStyle: 'ohlc' }} … />` in React.
Switch in place with `viewport.setBehavior({ barStyle: 'hollowCandles' })`. The bars, view and studies stay in place.
For a [saved chart](editor.md#price-bar-style), set the style through the editor.

- `candles` is the default. The body spans the open and close, with a wick from high to low.
- `ohlc` draws a vertical bar from high to low. The left tick marks the open and the right tick marks the close.
  These two styles use the theme's `up` color when the close is at or above the open and `down` otherwise.
- `hollowCandles` leaves the body hollow when the close is above the open and fills it otherwise. The color compares
  the close to the **previous close**, even when that bar is off screen. A flat or higher close uses `up`. The first
  bar uses its own open as the reference. A bar that opens below the previous close and rises only partway back
  therefore has a hollow body in the `down` color.

The last-price tag follows the bar's color rule. Histograms colored by bar direction still compare close with open.
As you zoom out, ticks and hollow centers disappear when they no longer fit. Below one device pixel per bar, each
pixel column shows the full high-to-low range of its bars. Its color
compares the last close in the column with the first open, or with the close before that column for hollow candles.

## Panes

Pane 0 holds the bars and always exists. `addPane(weight, id?)` adds a pane below the others and returns its index.
Give it a stable id for [drawing on that pane](drawings.md#indicator-panes). Its height is its weight relative to
the others. Pane 0 starts at 1. `removePane`, `movePane`, `setPaneWeight` and
`setPaneHeight` (a fixed height in CSS pixels, or null to go back to the weight) change the stack. The user can move
height between two panes by dragging the separator between them. Panes are separated by an 8px gap of the background
color.

## Series and levels

Each `add…` call puts a series on top of the others in its pane and returns a handle (`setValues`, `setPoints`,
`setValue`, `setStyle`, `remove`):

- `addLine(pane, style)`: a line, `{ color, width, dash? }`, with `gaps: 'break' | 'join'`, last-value marks and
  a crosshair dot.
- `addArea(pane, style)`: a line with a fill under it.
- `addHistogram(pane, style)`: columns from a base, colored by sign or by the bar's direction.
- `addRange(pane, style)`: the space between two lines of values filled, such as a Bollinger band.

Values are one per bar (value `i` belongs to bar `i`; NaN is a gap, never drawn as zero), or time-stamped points placed
on the bar they fall in. Every series may have a `name`. It is not drawn; it is what a screen reader hears, and a
series without one is left out of what is read. `band` draws a series on a hidden scale of its own inside a band of
its pane, such as volume along the bottom of the price pane.

`addLevel(pane, level)` draws a horizontal line at a price, across the pane or between two times. It takes a `color`
and a `style` (`solid`, `dashed`, `dotted` or `longDashed`), with an optional price tag on the axis and a title inside
the pane. `autoFit` keeps its price in view.

## Price scales

`setPriceScale(pane, options)` changes some of a pane's scale settings and keeps the rest:

- `mode`: `linear`, `log` or `percent` (0% is the first value in view). A pane is drawn in its mode whenever it can be,
  and as linear while it cannot: in `log` while it holds a value at or below zero, and in `percent` while nothing reads
  as 0%. `priceScale(pane).mode` says which mode it is drawn in. A series with `percentBase: 'own'` reads as its change
  from its own first value in view, for comparing two instruments on one percent axis.
- `range`: `auto` fits what is in view on every frame; `{ min, max }` holds the scale still, as an RSI's 0 to 100.
- `decimals`, `format` (`compact`, abbreviated as 1.2K or 3.4M; a percent sign; or a function), `padding`, `floor`,
  and `fitScene` (whether auto-fit takes in the pane's scene).

## Panning, zooming and behavior

`visibleRange()`, `setVisibleRange(range)` and `fitAll()` read and set the bars in view; setting them ends a glide that
follows a flick. `showsAll()` says whether the chart still shows every bar as `fitAll()` does, and `slotCount()` how many
there are. `coordinates(pane)` converts between bar indexes, prices and pixels.

`on(event, handler)` subscribes to an event and returns the function that unsubscribes. The events are:

- `visibleRangeChange`, `pointerMove`, `click`, `priceScaleChange`, `paneResize` and `crosshairChange`.
  `paneResize` has `done` true once, when a separator's drag ends;
- `draw`, after each frame, for HTML placed over the chart;
- `itemHover` and `itemClick`, for the scene item or level with an id under the pointer.

The `behavior` option holds switches that `setBehavior` changes later. Their defaults are in `DEFAULT_BEHAVIOR`:

- `wheel` (off leaves the wheel to the page), `pinch`, `dragPan`, `priceAxisDrag`, `separatorDrag` and `keyboard`:
  all on by default.
- `touchPageScroll`: on. A finger's swipe up or down over the chart scrolls the page (see [Touch](#touch)).
- `crosshairPrice`: on.
- `barStyle` selects [filled candles, OHLC bars or hollow candles](#price-bar-styles).
- `lastPrice`: `lineAndTag`, `tag` or `none`.
- `lastPriceChange`: `previousClose`, `none` or `{ text }`.
- `periodBands`: on.
- `rightMargin`: the number of empty slots after the last bar (0).

### Touch

With `touchPageScroll` on, the default, a page scrolls past its charts under a finger:

| A finger                                                   | Does                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Swipes mainly up or down                                   | Scrolls the page; the chart does not move                                           |
| Drags mainly sideways                                      | Pans time, and a flick glides on; never moves a price scale set by hand             |
| Is held still                                              | Shows the crosshair, which then follows it every way while the page stays           |
| Drags from a price axis, a separator, the selected drawing | Stretches the scale, resizes the panes, moves the drawing; the page stays           |
| Taps                                                       | Clicks; twice on a price axis or the time axis, fits it again; never zooms the page |
| Is joined by a second                                      | Pinches: zooms and pans time, or stretches the price scale from its axis            |

While a drawing tool is armed every touch is the chart's (see [drawing with a finger](drawings.md#using-the-tools)).

With `touchPageScroll` off the chart takes every touch, and one finger also moves a price scale set by hand up and down.
Turn it off for a chart that fills the screen, where there is no page to scroll. A change applies from the next touch.

A pen follows a finger's rules here, and a mouse is never affected. A chart with both `dragPan` and `pinch` off leaves
every swipe to the page, whatever `touchPageScroll` says.

The chart does this with the canvas's `touch-action` style (`pan-y`, or `none` where it takes every touch) and by
preventing the touch events of a gesture that turns out to be its own. Don't set `touch-action` on the canvas yourself.

## Scenes

Everything drawn over the bars that is not a series, a level or a drawing is a scene: markers, segments, rectangles,
bands, polygons, text and trade ribbons. Build one with `buildScene(items)` (`@tapeplot/core`) and give it to a pane
with `setScene(pane, scene)`. `tradeRibbonItems(trades, timeIndex, tradeRibbonStyle(theme))` makes the ribbons of a
list of trades. How a scene's labels and flags are laid out is described in
[Themes and styling](look.md#chart-elements).

## Linked charts

`linkCharts(viewports, { visibleRange?, sharePriceAxisWidth? })` marks the time under the pointer on one chart on the
others. With `visibleRange`, panning or zooming one moves the others too (for charts of one bar interval). With
`sharePriceAxisWidth`, every chart's price axis is as wide as the widest needs. It returns the function that undoes
the link; undo it before destroying any of the charts. In React, `<LinkedCharts>` does the same.

## Rendering in a worker

`renderFrame(ctx, frame)` draws one frame on any 2D context, including an `OffscreenCanvas` in a worker. It depends on
the `Frame` alone. Set `frame.barStyle` to choose the [price bar style](#price-bar-styles).
`captureFrame()` returns a viewport's canvas as drawn. `@tapeplot/core` describes charts without
drawing them, and runs in a browser, a worker, a server or a test.
