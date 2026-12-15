# @tapeplot/core

**[tapeplot.dev](https://tapeplot.dev)** · [Documentation](https://github.com/tapeplot/tapeplot/blob/main/README.md#documentation)

The core of Tapeplot, a chart library for market data. It holds the documents (trade stories, drawings), the scene
model, bar storage, price-scale math, session calendars, and the viewport contract that a renderer implements. It uses
no DOM and has no runtime dependencies, so it runs in a browser, a worker, a server or a test.

```sh
npm install @tapeplot/core
```

Install the Tapeplot packages you import, all at the same version.

<!-- example: examples/packages/core.ts -->

```ts
import { parseTradeStory, prepareStory, type PreparedStory } from '@tapeplot/core';

/** A trade story read from JSON text and made ready to play. */
export function readStory(text: string): PreparedStory {
    const story = parseTradeStory(JSON.parse(text)); // throws a TradeStoryError naming the first wrong field
    return prepareStory(story);
}
```

`@tapeplot/web` draws what this package describes on a canvas, and `@tapeplot/react` puts it in React.

The package is ES modules only and ships TypeScript declarations. The story format is in
[Trade story format](https://github.com/tapeplot/tapeplot/blob/main/docs/replay.md), and the drawing document in [Drawings](https://github.com/tapeplot/tapeplot/blob/main/docs/drawings.md).

Copyright 2026 Meteoric, LLC. Licensed under the Apache License 2.0; see `LICENSE` and `NOTICE`.
