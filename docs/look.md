# Themes and styling

Tapeplot has one look, the same in both themes and in the color-blind presets. It has a dark or light background,
quiet dotted grid lines, chips and tags with thin outlines, the crosshair's price and time as inverted chips, and
monospaced figures on the axes.

Every color, size and opacity is a token exported by `@tapeplot/web`. The colors are the theme's (`ChartTheme`). The
sizes, opacities and dash patterns of the chart's chrome are in `CHROME`, the same in every theme. Every label has a
contrast of at least 4.5:1 against its background, by computation rather than by eye.

## Themes

- `darkTheme` and `lightTheme` (`@tapeplot/web`) are the two themes. A theme is a plain object of six-digit hex colors
  (`#RRGGBB`): `bg`, `panel`, `line`, `grid`, `text`, `muted`, `up`, `down`, `accent`, `onAccent`, `pos`, `neg`,
  `label`, `chipLine` and an optional `crosshairLine`. The chart mixes opacities into them, so other color notations
  are not taken.
- `blueOrangeDark` and `blueOrangeLight` are presets for people with red-green color blindness. They replace only
  `up`, `down`, `pos` and `neg`: `{ ...darkTheme, ...blueOrangeDark }`.
- `viewport.setTheme(theme)` redraws the chart in other colors, and keeps the view, the panes and the user's changes to
  them. In React, `<Chart theme>` changes in place. Colors you gave your own series and levels are yours to change.
- `withAlpha(hex, alpha)` writes a theme color at an opacity, as the examples' volume columns use;
  `tradeRibbonStyle(theme)` is the look of trade ribbons in a theme.

## Fonts

Tapeplot loads no fonts and ships none.

- Axis labels and price tags are drawn in `AXIS_FONT_FAMILY`, which names JetBrains Mono first and falls back to the
  system's monospaced fonts. `createCanvasViewport`'s `fontFamily` option gives the axes another stack.
- The trade-story player and exported stories use `STORY_FONT_FAMILY`, which names Space Grotesk first and falls back
  to the system's sans-serif.

To use those fonts, serve and load them yourself (`@font-face` or `FontFace`). The chart redraws when the page's fonts
finish loading. An export is stricter: it refuses to draw without them. The
[Getting started](getting-started.md#7-exporting-a-still) guide says where to get both.

## Chart elements

- **Last-price tag**: a notched tag pointing at its price line, which is a dotted hairline that fades to the left.
  A second line shows the change: by default from the previous bar's close, as an amount in the pane's format and a
  percent (behavior `lastPriceChange`: `'previousClose'`, `'none'` or `{ text }`). The tag never leaves its line;
  other tags spread above and below it, levels before series, and on a side without room the rest are left out.
- **Axis tags**: series values are outline chips with a color dot; a level without a title has a quiet outline tag.
  The crosshair's price and time are inverted chips (light on the dark theme, dark on the light).
- **Levels with a title** placed with `titlePlacement: 'tag'`: a hairline with the title in small capitals and the
  price inside the pane at the right end, above the line (`titleSide: 'below'` for under it). Labels are placed in
  drawing order. A label moves to the other side of its line when it would cover an earlier label, leave the pane, or
  be crossed by another level's line while the other side is free of lines. Crossed on both sides, it keeps the first
  side that covers no label. It is left out when both sides cover a label or leave the pane.
- **Grid**: dotted horizontal lines; vertical lines only where a major period starts, with alternate periods banded
  (behavior `periodBands`). The period is a day for bars under a day, a month for daily bars, a quarter for weekly
  bars and a year for longer ones. It steps up (month, quarter, year, five years, decade) while more than one boundary
  would fall in 76 pixels (`basePeriodRank`, `TimeTicks.periods`).
- **Panes** are separated by an 8px gap of the background color, which is the separator's grab area with 3px into each
  pane.
- **Trades** (`tradeRibbonItems` with `tradeRibbonStyle(theme)`): the span is tinted with the accent color, with
  hairlines at the entry and exit prices across it and flags on masts at its edges. The entry flag shows your
  `entryText` in the accent color. The exit flag shows `exitText` in `pos` or `neg`, by `outcome` (by default the sign
  of the profit). A trade still open (no `exitTime` or
  `exitPrice`) runs on through the last bar, following new bars, with its entry hairline and flag alone. Flags keep
  off the bars where there is room, stay in the pane and never cover one another; the later exit is placed first.
  Flags are drawn only while at most `MAX_FLAGGED_RIBBONS` (120) ribbons are in view, and hairlines only up to
  `maxMarkers`.
- **Scene labels** (markers' labels and text items) are laid out after the flags, best first: higher `priority`, then
  the later bar, then the later item. A label is kept only where its box covers no label kept before it and no flag,
  so a label never covers a flag. A text item may name other places (`fallbacks`, each an anchor and a placement), and
  takes the first free one, its own first. With `clearOfBars`, a place must also keep off the bars drawn in its span.
  `gap` sets the distance from the anchor. A label with no free place is left out.
- **Series over a scene's bands**: by default, every series is drawn under the scene. A series added with
  `overSceneBands: true` is drawn after the bands of its pane's scene that lie over the bars (a veil), and before the
  rest of the scene. So a veil does not dim it, while marks and labels stay above it. Without a scene, it is drawn
  last of the series.
