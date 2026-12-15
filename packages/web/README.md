# @tapeplot/web

**[tapeplot.dev](https://tapeplot.dev)** · [Documentation](https://github.com/tapeplot/tapeplot/blob/main/README.md#documentation)

Tapeplot's canvas renderer for market-data charts. `createCanvasViewport` draws bars, series, panes, axes, drawings and
scenes on a Canvas 2D context. `StoryChart` plays a trade story, and `exportStoryStill` and `exportStoryClip` make a
PNG or an MP4 of one. It also holds the themes (`darkTheme`, `lightTheme`). It depends on `@tapeplot/core` and on
nothing else at run time.

```sh
npm install @tapeplot/core @tapeplot/web
```

Install the Tapeplot packages you import, all at the same version.

<!-- example: examples/packages/web.ts -->

```ts
import type { Bar } from '@tapeplot/core';
import { createCanvasViewport, darkTheme } from '@tapeplot/web';

/** Candles in `container`, which must have a size; returns the function that takes the chart down. */
export function drawBars(container: HTMLElement, bars: readonly Bar[]): () => void {
    const chart = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
    chart.setBars(bars);
    return () => chart.destroy();
}
```

The package is ES modules only and ships TypeScript declarations. Start with
[Getting started](https://github.com/tapeplot/tapeplot/blob/main/docs/getting-started.md) and [Charts and panes](https://github.com/tapeplot/tapeplot/blob/main/docs/charts.md).

Copyright 2026 Meteoric, LLC. Licensed under the Apache License 2.0; see `LICENSE` and `NOTICE`.
