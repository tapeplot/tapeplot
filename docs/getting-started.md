# Getting started

In this guide you build one page in seven steps. First comes a candle chart with a second pane, live updates, and
drawing tools whose drawings are saved. Then you build a trade story from bars and fills, play it, share it with sizes
and money removed, play it blind, and export it as a picture. Each step's code is a file in
[`examples/getting-started`](../examples/getting-started).

The chart steps use `@tapeplot/core` and `@tapeplot/web`. The story player is a React component, so steps 4 and 6 also
need `@tapeplot/react`:

```sh
npm install @tapeplot/core @tapeplot/web @tapeplot/react react react-dom
```

Install the packages you import, all at the same version.

## The data

Every bar here is synthetic, made by a small seeded generator, so each run draws the same bars. The data names no real
instrument and holds no real prices.

<!-- example: examples/getting-started/data.ts -->

```ts
import type { Bar } from '@tapeplot/core';

/*
 * Synthetic market data for the examples: a seeded random walk, so every run draws the same bars. It is not market data
 * and names no real instrument.
 */

/** A small seeded random number generator: the same seed gives the same numbers, from 0 up to 1. */
export function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const round = (price: number): number => Math.round(price * 100) / 100;

/** A bar at `time` that opens at `open` and moves at random. */
export function nextBar(time: number, open: number, random: () => number): Bar {
    const close = round(open * (1 + (random() - 0.5) * 0.004));
    return {
        time,
        open,
        high: round(Math.max(open, close) * (1 + random() * 0.0015)),
        low: round(Math.min(open, close) * (1 - random() * 0.0015)),
        close,
        volume: Math.round(1_000 + random() * 4_000)
    };
}

/** `count` bars of `intervalSeconds`, the first opening at `start` (Unix seconds) at a price of 100. */
export function generateBars(count: number, intervalSeconds: number, random: () => number, start = 1_704_205_800): Bar[] {
    const bars: Bar[] = [];
    let open = 100;
    for (let i = 0; i < count; i++) {
        const bar = nextBar(start + i * intervalSeconds, open, random);
        bars.push(bar);
        open = bar.close;
    }
    return bars;
}

/** The mean of the last `period` closes at each bar, NaN until there are that many. */
export function movingAverage(bars: readonly Bar[], period: number): number[] {
    return bars.map((_, index) => averageAt(bars, index, period));
}

/** The mean of the `period` closes up to and including bar `index`, NaN before there are that many. */
export function averageAt(bars: readonly Bar[], index: number, period: number): number {
    if (index + 1 < period) return Number.NaN;
    let sum = 0;
    for (let i = index + 1 - period; i <= index; i++) sum += bars[i]?.close ?? Number.NaN;
    return sum / period;
}
```

## 1. A candle chart with a second pane

`createCanvasViewport` makes a chart that fills its container and follows its size. Pane 0 holds the candles, and a
line series added to it is drawn over them. `addPane` adds a pane below, sized by its weight against pane 0's weight
of 1. A series' `name` is not drawn; it is what a screen reader hears.

<!-- example: examples/getting-started/chart.ts -->

```ts
import type { Bar, LineSeriesStyle, ValueSeriesHandle, HistogramStyle } from '@tapeplot/core';
import { createCanvasViewport, darkTheme, withAlpha, type CanvasViewportHandle } from '@tapeplot/web';
import { movingAverage } from './data';

/** The chart and the two series the live updates change. */
export interface PriceChart {
    viewport: CanvasViewportHandle;
    average: ValueSeriesHandle<LineSeriesStyle>;
    volume: ValueSeriesHandle<HistogramStyle>;
}

/** Candles with a 20-bar moving average over them, and a volume pane under them. The container must have a size. */
export function showChart(container: HTMLElement, bars: readonly Bar[]): PriceChart {
    const viewport = createCanvasViewport({ container, theme: darkTheme, barIntervalSeconds: 60, timeZone: 'America/New_York' });
    viewport.setBars(bars);

    // Pane 0 holds the candles. A line series in it takes one value per bar; NaN leaves a gap.
    const average = viewport.addLine(0, { color: darkTheme.accent, width: 1.5, name: 'SMA 20' });
    average.setValues(movingAverage(bars, 20));

    // A second pane, a quarter as tall as the price pane (whose weight is 1), with a column per bar.
    const pane = viewport.addPane(0.25);
    viewport.setPriceScale(pane, { decimals: 0 });
    const volume = viewport.addHistogram(pane, {
        colors: { by: 'barDirection', up: withAlpha(darkTheme.up, 0.5), down: withAlpha(darkTheme.down, 0.5) },
        name: 'Volume'
    });
    volume.setValues(bars.map((bar) => bar.volume));

    return { viewport, average, volume };
}
```

You change a series later through the handle that `addLine` or `addHistogram` returns. [Charts and panes](charts.md)
describes every kind of series, the price scales and the options.

## 2. Live updates

`updateBar` replaces the newest bar when its time matches, and appends a bar when it is later. `setValue` sets one value
of a series. Each change is drawn on the next animation frame. While the newest bar is in view, the view follows new
bars. Here a timer stands in for your data feed.

<!-- example: examples/getting-started/live.ts -->

```ts
import type { Bar } from '@tapeplot/core';
import type { PriceChart } from './chart';
import { averageAt, nextBar } from './data';

/**
 * Stands in for your data feed: every `everyMs` the newest bar trades again, and every tenth time a new bar opens.
 * Each change reaches the chart through `updateBar` and `setValue`, which redraw on the next animation frame. Returns
 * a function that stops the updates.
 */
export function startLiveUpdates(chart: PriceChart, bars: Bar[], random: () => number, everyMs = 1000): () => void {
    let ticks = 0;
    const timer = setInterval(() => {
        const last = bars[bars.length - 1];
        if (!last) throw new Error('Live updates need at least one bar to follow');
        ticks++;
        const bar =
            ticks % 10 === 0
                ? nextBar(last.time + 60, last.close, random)
                : { ...last, close: nextBar(last.time, last.close, random).close, volume: last.volume + 100 };
        bar.high = Math.max(bar.high, bar.close);
        bar.low = Math.min(bar.low, bar.close);
        if (bar.time === last.time) bars[bars.length - 1] = bar;
        else bars.push(bar);

        // A bar with the newest bar's time replaces it; a later one is appended. The series follow by index.
        const index = bars.length - 1;
        chart.viewport.updateBar(bar);
        chart.average.setValue(index, averageAt(bars, index, 20));
        chart.volume.setValue(index, bar.volume);
    }, everyMs);
    return () => clearInterval(timer);
}
```

In React, use a `BarFeed` and a `ValueFeed`. They change the chart without rendering any component (see
[React](react.md#live-data-without-rendering)).

## 3. Drawing tools and a saved document

Every chart has its drawing tools at `viewport.drawings`. Arm a tool, and the user can place it on the price pane. A
drawing can then be selected, moved and deleted (Delete), and changes undone (Cmd/Ctrl+Z). The drawings are one plain
JSON document in prices and times. `onDocumentChange` hands it over after every change, and `parseDrawingDocument`
checks it when you read it back.

<!-- example: examples/getting-started/drawings.ts -->

```ts
import { parseDrawingDocument, type DrawingTool } from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';

const STORAGE_KEY = 'example-drawings';
const TOOLS: readonly [DrawingTool, string][] = [
    ['trendLine', 'Trend line'],
    ['horizontalLine', 'Horizontal line'],
    ['fibRetracement', 'Fibonacci retracement']
];

/**
 * Buttons that arm three of the drawing tools, and the drawings saved after every change and read back when the page
 * opens again. Returns a function that stops saving.
 */
export function addDrawingTools(viewport: CanvasViewportHandle, toolbar: HTMLElement, storage: Storage): () => void {
    const { drawings } = viewport;

    // A saved document is checked field by field; one that does not parse throws a DrawingDocumentError.
    const saved = storage.getItem(STORAGE_KEY);
    if (saved !== null) drawings.setDocument(parseDrawingDocument(JSON.parse(saved)));

    for (const [tool, name] of TOOLS) {
        const button = document.createElement('button');
        button.textContent = name;
        // Armed, the tool places its points where the user clicks on the price pane.
        button.addEventListener('click', () => drawings.arm(tool));
        toolbar.append(button);
    }
    // Keys that arm tools while the chart has the focus; Escape, Delete and Cmd/Ctrl+Z work without this.
    drawings.setShortcuts({ t: 'trendLine', h: 'horizontalLine', f: 'fibRetracement' });

    // The document is plain JSON in prices and times, never pixels, so it can be stored as it is.
    return drawings.onDocumentChange((document) => storage.setItem(STORAGE_KEY, JSON.stringify(document)));
}
```

`@tapeplot/react` includes a [rail of all eleven tools, a toolbar and a callout editor](drawings.md#the-controls-in-react).
Use the [drawing manager](react.md#drawing-manager) to list, hide, lock or reorder drawings by pane.

## 4. A trade story from bars and fills

A trade story is one JSON document. It holds the bars and the fills, and optionally why the trade was taken
(evidence), its strategy and what to say. `parseTradeStory` checks it.

The player plays the story bar by bar and never shows what was not yet known at the moment on screen. A fill appears
from its time, evidence from when it was known, and the result from the exit. Unless you write a storyboard, the story
is told in chapters made from the trade (setup, signal, entry, holding, exit, after), with captions made from the
story.

<!-- example: examples/getting-started/story.ts -->

```ts
import { parseTradeStory, type Bar, type StoryBar, type TradeStory } from '@tapeplot/core';
import { generateBars, seededRandom } from './data';

/** A fill as your records hold it: when, at what price, and how many units. */
export interface Fill {
    time: number;
    price: number;
    quantity: number;
}

/**
 * A trade story: a long trade of one entry and one exit, the five-minute bars around it, and the rule the trade was
 * taken on (a break above the range of the first twelve bars). `parseTradeStory` checks every field and throws a
 * TradeStoryError naming the first wrong one, so a story built from your records is checked before it is played.
 */
export function buildStory(bars: readonly Bar[], entry: Fill, exit: Fill): TradeStory {
    const opening = bars.slice(0, 12);
    const first = opening[0];
    const last = opening[opening.length - 1];
    if (!first || !last) throw new Error('A story needs at least twelve bars');
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: bars.map((bar): StoryBar => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume]),
        executions: [
            { kind: 'entry', time: entry.time, price: entry.price, quantity: entry.quantity },
            { kind: 'stop', time: entry.time, price: Math.round(entry.price * 99) / 100, id: 'initial-stop' },
            { kind: 'exit', time: exit.time, price: exit.price, quantity: exit.quantity }
        ],
        evidence: [
            {
                id: 'opening-range',
                type: 'range',
                role: 'rule',
                label: 'Opening range',
                from: first.time,
                to: last.time,
                high: Math.max(...opening.map((bar) => bar.high)),
                low: Math.min(...opening.map((bar) => bar.low))
            }
        ],
        strategy: { name: 'Range breakout', exitRule: 'Exit on a close under the last bar' },
        // Shown in every share, so it names neither the rule nor the strategy.
        summary: 'A long trade on five-minute bars',
        privacy: 'private'
    });
}

/** The example's trade: sixty synthetic five-minute bars, in during the 31st bar and out during the 45th. */
export function exampleStory(): TradeStory {
    const bars = generateBars(60, 300, seededRandom(7));
    const fillAt = (index: number): Fill => {
        const bar = bars[index];
        if (!bar) throw new Error(`The example has no bar ${index}`);
        return { time: bar.time + 240, price: bar.close, quantity: 100 };
    };
    return buildStory(bars, fillAt(30), fillAt(44));
}
```

<!-- example: examples/getting-started/replay.tsx -->

```tsx
import type { TradeStory } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/**
 * The story played bar by bar, never showing what was not yet known at the moment on screen: the result above the
 * chart, the chapter's caption under it, and play, pause, chapter chips, a slider and the clock. Space plays and
 * pauses; the arrow keys step.
 */
export function TradeReplay({ story }: { story: TradeStory }): ReactNode {
    return <StoryPlayer story={story} theme={darkTheme} autoPlay style={{ width: 960, height: 600 }} />;
}
```

[Trade story format](replay.md) describes every field of the document, and [Playing a story](story-player.md) the
player's layouts, controls and keys.

## 5. Sharing with sizes and money removed

`shareStory` makes the copy of a story that a link may show. Every share removes the money (`resultMoney`) and the
position's size: each fill's quantity becomes a share of the entry's. If you ask, it also hides the strategy's name,
the rules (every item of evidence) and the real prices, which are then written as percents from the entry. The
result, R and holding time stay as they were.

<!-- example: examples/getting-started/share.ts -->

```ts
import { shareStory, type TradeStory } from '@tapeplot/core';

/**
 * The copy of a story a link may show. Every share drops the money and the position's size: each fill's quantity
 * becomes a share of the entry's, which is 1. Here the strategy's name and the rules are hidden too, and prices are
 * written as percents from the entry. Make it where the private story is kept, and publish only what this returns.
 */
export function storyForLink(story: TradeStory): string {
    const shared = shareStory(story, { strategy: 'hidden', rules: 'hidden', prices: 'indexed' });
    return JSON.stringify(shared);
}
```

What a share cannot hide, such as the instrument, the times and what you write in words, is listed under
[Sharing a story](sharing.md#sharing-a-story).

## 6. Playing it blind

`blind` plays the same document as a quiz. It stops where the trade was decided, with nothing of the trade on screen,
and asks for the viewer's call. The whole document is on the viewer's device either way. If the outcome must stay
secret, send the story only after the call.

<!-- example: examples/getting-started/blind.tsx -->

```tsx
import type { StoryCall, TradeStory } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/**
 * The story as a quiz: it plays up to the moment the trade was decided with nothing of the trade on screen, then asks
 * "Your call" with Long, Short and Pass. After the call it plays on as an ordinary replay with the call beside the
 * result. The whole story is on the viewer's device, so this is a courtesy to the viewer, not a secret.
 */
export function BlindReplay({ story, onCall }: { story: TradeStory; onCall: (call: StoryCall | null) => void }): ReactNode {
    return <StoryPlayer story={story} theme={darkTheme} blind onCall={onCall} style={{ width: 960, height: 600 }} />;
}
```

## 7. Exporting a still

`exportStoryStill` draws a frame of the story on a canvas, with the header, chart, fills and summary, and encodes it
as a PNG. Its formats are `preview` (1200 by 630), `portrait` (1080 by 1920) and `landscape` (1920 by 1080). Where the
browser can encode H.264, the same frames make an MP4 clip (see [Exporting a story](exporting.md)).

**Fonts.** An export draws in Space Grotesk (weights 400, 500 and 700) and JetBrains Mono (400 to 700). Tapeplot ships
no font files, so you serve them and load them before exporting. Until the page's font set (or the worker's) has a
loaded font covering each weight, the export refuses to draw and throws a `StoryExportError` naming each missing one.
A font installed on the machine but not loaded through `@font-face` or `FontFace` counts as missing.

Both fonts are free under the SIL Open Font License:

- Space Grotesk: <https://github.com/floriankarsten/space-grotesk>, or Google Fonts.
- JetBrains Mono: <https://github.com/JetBrains/JetBrainsMono>, or Google Fonts.

Download the variable version of each. `export.ts` below loads them from `/fonts/SpaceGrotesk-Variable.woff2` and
`/fonts/JetBrainsMono-Variable.woff2`, so put the files where your server serves `/fonts/` (in a Vite app, the
`public/fonts/` folder), renamed to match. If you use other names or a TTF file, change the URLs in `FACES`.

<!-- example: examples/getting-started/export.ts -->

```ts
import { prepareStory, type TradeStory } from '@tapeplot/core';
import { darkTheme, exportStoryStill } from '@tapeplot/web';

/**
 * The fonts an export draws with. Tapeplot ships no fonts, so serve these files yourself (both are free to use under
 * the SIL Open Font License) and load them before exporting. An export refuses to draw while any of them is missing,
 * rather than draw in a fallback font.
 */
const FACES = [
    { family: 'Space Grotesk', url: '/fonts/SpaceGrotesk-Variable.woff2', weight: '300 700' },
    { family: 'JetBrains Mono', url: '/fonts/JetBrainsMono-Variable.woff2', weight: '100 800' }
];

export async function loadExportFaces(): Promise<void> {
    for (const { family, url, weight } of FACES) {
        const face = new FontFace(family, `url(${url})`, { weight });
        document.fonts.add(await face.load());
    }
}

/**
 * A 1200 by 630 PNG of the story's end, the size link previews use, and a text alternative listing what it shows.
 * Throws a StoryExportError naming each font that is not loaded.
 */
export async function exportPreview(story: TradeStory): Promise<{ png: Blob; alt: string }> {
    await loadExportFaces();
    const still = await exportStoryStill(prepareStory(story), {
        format: 'preview',
        theme: darkTheme,
        attribution: 'Made with Example'
    });
    return { png: still.png, alt: still.drawn.texts.join('. ') };
}
```

`still.drawn.texts` lists every text drawn, top to bottom. The picture's text is not in the page otherwise, so use it as
the picture's alternative text.

## Putting it together

The page loads one module, which runs the steps in order.

<!-- example: examples/getting-started/index.html -->

```html
<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <title>Tapeplot: getting started</title>
    </head>
    <body style="background: #0a0d12; color: #eef1f5">
        <div id="tools"></div>
        <div id="chart" style="height: 480px"></div>
        <div id="replay"></div>
        <div id="quiz"></div>
        <p>Your call: <output id="call"></output></p>
        <button id="share">Share</button>
        <pre id="shared" style="white-space: pre-wrap"></pre>
        <button id="export">Export a picture</button>
        <div id="picture"></div>
        <script type="module" src="./main.tsx"></script>
    </body>
</html>
```

<!-- example: examples/getting-started/main.tsx -->

```tsx
import { createRoot } from 'react-dom/client';
import { BlindReplay } from './blind';
import { showChart } from './chart';
import { generateBars, seededRandom } from './data';
import { addDrawingTools } from './drawings';
import { exportPreview } from './export';
import { startLiveUpdates } from './live';
import { TradeReplay } from './replay';
import { storyForLink } from './share';
import { exampleStory } from './story';

function element(id: string): HTMLElement {
    const found = document.getElementById(id);
    if (!found) throw new Error(`The page has no element with the id "${id}"`);
    return found;
}

// Steps 1 to 3: a chart of 390 one-minute bars, updated live, with drawing tools whose drawings are saved.
const random = seededRandom(1);
const bars = generateBars(390, 60, random);
const chart = showChart(element('chart'), bars);
startLiveUpdates(chart, bars, random);
addDrawingTools(chart.viewport, element('tools'), localStorage);

// Steps 4 to 7: a trade story played, shared, played blind and exported.
const story = exampleStory();
createRoot(element('replay')).render(<TradeReplay story={story} />);
createRoot(element('quiz')).render(<BlindReplay story={story} onCall={(call) => (element('call').textContent = call ?? '')} />);
element('share').addEventListener('click', () => {
    element('shared').textContent = storyForLink(story);
});
element('export').addEventListener('click', () => {
    exportPreview(story).then(
        ({ png, alt }) => {
            const image = new Image(1200, 630);
            image.src = URL.createObjectURL(png);
            image.alt = alt;
            element('picture').replaceChildren(image);
        },
        (error: unknown) => {
            element('picture').textContent = error instanceof Error ? error.message : String(error);
        }
    );
});
```

To run the page from a checkout of this repository, start `bun run dev` and open
`http://localhost:8090/examples/getting-started/index.html`. The repository holds no font files, so the export shows
its error in place of the picture until you add the two fonts. Put them in a `public/fonts/` folder at the
repository's root, named as above, and don't commit them.
