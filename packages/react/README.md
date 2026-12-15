# @tapeplot/react

**[tapeplot.dev](https://tapeplot.dev)** · [Documentation](https://github.com/tapeplot/tapeplot/blob/main/README.md#documentation)

React components and hooks for Tapeplot charts: `<Chart>` with panes, series and levels, live data feeds, linked
charts, the drawing tools and the trade-story player.

```sh
npm install @tapeplot/core @tapeplot/web @tapeplot/react react react-dom
```

Install the Tapeplot packages you import, all at the same version. `react` and `react-dom` (19.2 or later) are peer
dependencies: your app provides them, and must load one copy of each. TypeScript users also need `@types/react`.

<!-- example: examples/packages/react.tsx -->

```tsx
import { type BarFeed, Chart, LineSeries, MainPane } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Candles from a feed, which `feed.update(bar)` changes without rendering React, and a line over them. */
export function PriceChart({ feed, sma }: { feed: BarFeed; sma: readonly number[] }): ReactNode {
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={feed} style={{ height: 600 }}>
            <MainPane>
                <LineSeries style={{ color: '#E8A33D', width: 1.5 }} values={sma} />
            </MainPane>
        </Chart>
    );
}
```

There is no style sheet to import. The drawing controls render their own `<style>` element
(`DRAWING_CONTROLS_STYLE`; a `nonce` prop serves a Content-Security-Policy), and everything else is styled through
React's `style` prop.

The package is ES modules only and ships TypeScript declarations. The components are described in
[React](https://github.com/tapeplot/tapeplot/blob/main/docs/react.md), and the player in [Playing a story](https://github.com/tapeplot/tapeplot/blob/main/docs/story-player.md).

Copyright 2026 Meteoric, LLC. Licensed under the Apache License 2.0; see `LICENSE` and `NOTICE`.
