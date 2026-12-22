# Tapeplot

**[tapeplot.dev](https://tapeplot.dev)** · [Getting started](docs/getting-started.md) · [npm](https://www.npmjs.com/package/@tapeplot/web)

![A trade story replayed by Tapeplot](https://tapeplot.dev/og.png)

Tapeplot is a chart library for market data, written in TypeScript. It draws candles, series, panes, axes, drawings
and trade marks on a Canvas 2D context, and it has no runtime dependencies. It comes as three packages:

| Package           | What it holds                                                                   |
| ----------------- | ------------------------------------------------------------------------------- |
| `@tapeplot/core`  | Trade stories, saved charts, drawings, scenes and price-scale math. No DOM.     |
| `@tapeplot/web`   | The canvas renderer, drawing tools, replay, PNG and MP4 export, and the themes. |
| `@tapeplot/react` | React components and hooks, the drawing controls and the trade-story player.    |

A fourth, [`@tapeplot/react-native`](docs/react-native.md), shows the same charts and replays in iOS and Android apps. It
is in this repository but not on npm yet.

## Features

- **Charts** support [filled candles, hollow candles and OHLC bars](docs/charts.md#price-bar-styles), line, area,
  histogram and range series, stacked panes, levels and session shading.
- **Trade stories**: a trade and the market around it in one JSON document, replayed bar by bar without look-ahead.
- **Sharing**: a copy of a story for a link, with size and money removed, and optionally the strategy, rules and prices.
- **Blind play**: a story played up to the decision with the trade hidden, until the viewer makes a call.
- **Export**: a story as a PNG still or an H.264 MP4 clip, on the page or in a worker.
- **Drawing tools** include twenty tools on price charts and seventeen on [indicator panes](docs/drawings.md#indicator-panes).
  The React [drawing manager](docs/react.md#drawing-manager) lists drawings by pane and shares the chart's undo and redo history.
- **React**: components for charts, panes and series, and live updates that skip React rendering.
- **Screen readers**: every chart has a name, a description of what is in view, and keyboard read-out of bars.

## What it is not

Tapeplot draws what you give it. It does not compute indicators, fetch data, model exchange holidays, or place
orders. You pass an indicator's values. Two drawings are the exception, the anchored VWAP and the regression channel,
which it works out from the chart's bars.

## Install

```sh
npm install @tapeplot/core @tapeplot/web                                  # charts without React
npm install @tapeplot/core @tapeplot/web @tapeplot/react react react-dom  # with React 19.2 or later
```

Install the packages you import, all at the same version. Each package is ES modules only, ships TypeScript
declarations, and has no style sheet to import. Tapeplot loads no fonts. The axes ask for JetBrains Mono and the story
player for Space Grotesk; without them, they use the system's fonts. See [Fonts](docs/look.md#fonts).

## Quick start

A chart in a page with `<div id="chart" style="height: 400px"></div>`:

<!-- example: examples/quick-start/minimal.ts -->

```ts
import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme } from '@tapeplot/web';

// Bars in ascending time. `time` is the bar's open, in Unix seconds.
const bars: Bar[] = [
    { time: 1_704_205_800, open: 100, high: 100.8, low: 99.7, close: 100.5, volume: 2_400 },
    { time: 1_704_205_860, open: 100.5, high: 101.2, low: 100.3, close: 101, volume: 1_900 },
    { time: 1_704_205_920, open: 101, high: 101.1, low: 100.2, close: 100.4, volume: 2_100 }
];

// The chart fills its element and follows its size, so give the element a height.
const container = document.getElementById('chart');
if (!container) throw new Error('The page has no #chart element');
const chart = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
chart.setBars(bars);
chart.addLine(0, { color: darkTheme.accent, width: 1.5 }).setValues(bars.map((bar) => bar.close));
```

`chart.updateBar(bar)` adds a live bar or changes the newest one, and `chart.destroy()` removes the chart.
[`examples/quick-start`](examples/quick-start) has longer versions with a volume pane, in plain TypeScript
([`web.ts`](examples/quick-start/web.ts)) and in React ([`react.tsx`](examples/quick-start/react.tsx)).

## Documentation

- [Getting started](docs/getting-started.md): a chart, live updates and saved drawings, then a trade story played,
  shared, played blind and exported.
- [Charts and panes](docs/charts.md): the viewport, panes, series, levels, price scales, events and linked charts.
- [Themes and styling](docs/look.md): themes, color-blind presets, fonts, and how labels are laid out.
- [React](docs/react.md): components, feeds, hooks and Content Security Policy.
- [React Native](docs/react-native.md): charts and replays in a native app, and what they cost there. Not on npm yet.
- [Drawings](docs/drawings.md): the tools, the document, undo and redo, and the React controls.
- [Saved charts and commands](docs/editor.md): a chart as JSON you can save, commands, and one undo history.
- [Trade story format](docs/replay.md): every field of a trade story, and companion charts.
- [Playing a story](docs/story-player.md): the player, its keys, the default storyboard and replay sessions.
- [How replay avoids look-ahead](docs/look-ahead.md): what a replay shows at each moment, and how that is tested.
- [Sharing and blind play](docs/sharing.md): what a share removes, what it cannot hide, and the blind quiz.
- [Exporting a story](docs/exporting.md): formats, stills, clips, fonts and limits.
- [Screen readers](docs/accessibility.md): the chart's name, description and keyboard announcements.
- [Session calendars](docs/sessions.md): US equities, CME Globex, always open, and calendars of your own.
- [Installing and building](docs/building.md): package managers, bundlers, the build and the package sizes.
- [The public API](docs/api.md): entry points, errors, units and what may change before 1.0.

For contributors: [CONTRIBUTING.md](CONTRIBUTING.md), [Working on Tapeplot](docs/development.md),
[Testing in other browsers](docs/browsers.md), [The benchmark](docs/benchmark.md) and
[Releasing Tapeplot](docs/releasing.md).

## Browser support

Tapeplot needs a browser with ES2022 and Canvas 2D. We compare screenshots pixel for pixel in Chrome and with
per-image tolerances in Playwright's Firefox and WebKit builds. We also check WebKit at 2× density.
We tested 0.5.0 in the Android emulator and 0.4.1 with VoiceOver in Safari on a Mac. We also tested touch on an iPhone.
See [Testing in other browsers](docs/browsers.md) for details.

MP4 export needs WebCodecs with an H.264 encoder. `storyClipSupport` tells you whether the browser has one.

## Versioning

0.x: a minor release may change exports; see the [changelog](CHANGELOG.md). [The public API](docs/api.md) says what
counts as an export.

## Contributing

Contributions are welcome under the same license. [CONTRIBUTING.md](CONTRIBUTING.md) lists the checks and the rules.

## Security

Report a security problem by email, not in a public issue. [SECURITY.md](SECURITY.md) says what to include.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). No on-screen credit or link is required. If you
redistribute Tapeplot, including inside an app bundle, pass on the license and the NOTICE file (section 4 of the
license).

## Contact

Tapeplot is published by Meteoric, LLC. Other questions: <brian@meteoric.com>.
