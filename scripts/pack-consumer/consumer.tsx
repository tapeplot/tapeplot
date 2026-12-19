import { BarSeries, createDrawing, indicatorPane, parseTradeStory, prepareStory, type Bar, type PreparedStory } from '@tapeplot/core';
import { SlotAxis, storyResultInView } from '@tapeplot/core/internal';
import { BarFeed, Chart, DrawingManager, LineSeries, MainPane, Pane, useViewport } from '@tapeplot/react';
import {
    createCanvasViewport,
    darkTheme,
    exportStoryClip,
    exportStoryStill,
    storyClipSupport,
    storyFormatSize,
    StoryExportError,
    StoryFrameRenderer,
    type CanvasViewportHandle,
    type StoryClip,
    type StoryClipOptions,
    type StoryStill,
    type StoryStillOptions
} from '@tapeplot/web';
import { loadStoryFonts } from '@tapeplot/web/internal';
import { BrowserErrorCaptureEnum, Window } from 'happy-dom';
import { act, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
// The same document node-consumer.mjs parses under Node.
import storyDocument from './story.json' with { type: 'json' };

/*
 * Run by `bun run pack:check` in a project outside the repository that installed the three packed packages: it uses
 * each package's built entry the way an application would, and throws on anything unexpected.
 */

function check(condition: boolean, what: string): void {
    if (!condition) throw new Error(`Consumer check failed: ${what}`);
}

// @tapeplot/core: a story document, parsed and prepared for replay.
const story = parseTradeStory(storyDocument);
const prepared = prepareStory(story);
check(prepared.bars.length === 6, `the story has 6 bars, not ${prepared.bars.length}`);
check(
    prepared.entryBar === 3 && prepared.exitBar === 4,
    `entry and exit bars are 3 and 4, not ${prepared.entryBar} and ${prepared.exitBar}`
);
let refused = '';
try {
    parseTradeStory({ version: 2 });
} catch (error) {
    refused = error instanceof Error ? error.message : String(error);
}
check(refused.startsWith('story.version'), `a version 2 document is refused at story.version (got "${refused}")`);

// The internal entries, which only Tapeplot's own packages import, share the root entries' modules: an object made
// through one entry is an instance of the class the other exports, a class's private fields read across them, and an
// error thrown through one is an instance of the class the other exports.
check(new SlotAxis().bars instanceof BarSeries, "@tapeplot/core/internal's SlotAxis holds @tapeplot/core's BarSeries");
const shown = prepared.source.cursor(prepared.bars.length).view;
check(storyResultInView(prepared, shown).state === 'closed', '@tapeplot/core/internal reads a view made through @tapeplot/core');
let fontsRefused: unknown = null;
try {
    await loadStoryFonts({ load: () => Promise.resolve([]) });
} catch (error) {
    fontsRefused = error;
}
check(
    fontsRefused instanceof StoryExportError && fontsRefused.reason === 'fonts',
    "@tapeplot/web/internal's missing fonts are @tapeplot/web's StoryExportError"
);

const bars: Bar[] = Array.from({ length: 120 }, (_, i) => ({
    time: 1_700_000_000 + i * 60,
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100.5 + i,
    volume: 1000
}));

// @tapeplot/react on a server: the chart's markup, with no page, canvas or viewport.
const html = renderToString(
    <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="UTC" bars={bars} style={{ height: 300 }}>
        <MainPane>
            <LineSeries style={{ color: '#E8A33D', width: 1.5 }} values={bars.map((bar) => bar.close)} />
        </MainPane>
    </Chart>
);
check(html.includes('height:300px'), 'the server-rendered chart has its height');

// A page for the browser half: happy-dom, with a 2D context that records what is drawn, since happy-dom has no canvas.
// Its error capture is off, so an error in a frame callback ends this run instead of reaching only the page's console.
const page = new Window({ url: 'http://localhost/', settings: { errorCapture: BrowserErrorCaptureEnum.disabled } });
const drawn: string[] = [];
const context = recordingContext(drawn);
Object.defineProperty(page.HTMLCanvasElement.prototype, 'getContext', { value: () => context, configurable: true });
/** happy-dom has no Path2D either: paths the renderer builds take every call and draw nothing. */
function RecordingPath(): object {
    return new Proxy({}, { get: () => (): undefined => undefined });
}
Object.assign(globalThis, {
    window: page,
    document: page.document,
    navigator: page.navigator,
    Node: page.Node,
    Element: page.Element,
    HTMLElement: page.HTMLElement,
    MutationObserver: page.MutationObserver,
    ResizeObserver: page.ResizeObserver,
    getComputedStyle: page.getComputedStyle.bind(page),
    matchMedia: page.matchMedia.bind(page),
    requestAnimationFrame: page.requestAnimationFrame.bind(page),
    cancelAnimationFrame: page.cancelAnimationFrame.bind(page),
    Path2D: RecordingPath,
    IS_REACT_ACT_ENVIRONMENT: true
});

// happy-dom lays nothing out, and a chart draws nothing at size 0: every element is 800 by 400 pixels here.
Object.defineProperties(page.HTMLElement.prototype, {
    clientWidth: { get: () => 800, configurable: true },
    clientHeight: { get: () => 400, configurable: true }
});

function pageContainer(): HTMLElement {
    const container = document.createElement('div');
    document.body.append(container);
    return container;
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

// @tapeplot/web: a chart on its own, drawn in a frame.
const chart = createCanvasViewport({ container: pageContainer(), theme: darkTheme, barIntervalSeconds: 60, timeZone: 'UTC' });
chart.setBars(bars);
await nextFrame();
check(drawn.length > 0, 'the canvas chart drew in its first frame');
check(drawn.includes('fillText'), 'the canvas chart wrote its axis labels');
chart.destroy();
check(chart.isDestroyed(), 'the canvas chart is destroyed');

// @tapeplot/react in the page: <Chart> makes a real viewport through @tapeplot/web, and a hook reads it. A second
// copy of React would fail here ("Invalid hook call").
const seen: { viewport: CanvasViewportHandle | null } = { viewport: null };
function ViewportProbe(): ReactNode {
    const viewport = useViewport();
    useEffect(() => {
        seen.viewport = viewport;
    }, [viewport]);
    return <DrawingManager drawings={viewport?.drawings ?? null} theme={darkTheme} />;
}
const feed = new BarFeed(bars);
const container = pageContainer();
const root = createRoot(container);
await act(async () => {
    root.render(
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="UTC" bars={feed} behavior={{ barStyle: 'ohlc' }} style={{ height: 400 }}>
            <MainPane>
                <LineSeries style={{ color: '#E8A33D', width: 1.5 }} values={bars.map((bar) => bar.close)} />
            </MainPane>
            <Pane id="rsi" weight={0.3} scale={{ range: { min: 0, max: 100 } }}>
                <LineSeries style={{ color: '#B18CF2', width: 1 }} values={bars.map((_, i) => 50 + 20 * Math.sin(i / 8))} />
            </Pane>
            <ViewportProbe />
        </Chart>
    );
});
check(container.querySelector('canvas') !== null, 'the React chart put its canvas in the page');
check(seen.viewport !== null, 'useViewport gave the React chart its viewport');
const viewport = seen.viewport!;
check(viewport.behavior().barStyle === 'ohlc', 'React applied the price bar style');
await act(async () => {
    const drawing = createDrawing('horizontalLine', 'test', [{ time: bars[30]!.time, price: 70 }], 60, indicatorPane('rsi'));
    viewport.drawings.apply({ type: 'add', drawing });
    await nextFrame();
});
const row = container.querySelector<HTMLButtonElement>('[data-tapeplot-controls="manager"] li button');
check(!!row, 'the drawing manager listed the indicator drawing');
await act(async () => {
    row!.click();
    await nextFrame();
});
const selected = viewport.drawings.selectionBounds();
check(selected !== null && selected.top >= viewport.paneTop(1), 'the manager selected the line on the RSI scale');
const before = drawn.length;
await act(async () => {
    feed.update({ time: 1_700_000_000 + 120 * 60, open: 220, high: 222, low: 219, close: 221, volume: 1000 });
    await nextFrame();
});
check(drawn.length > before, 'the React chart drew after a live bar arrived');
await act(async () => root.unmount());

// @tapeplot/web's export: the story's last frame drawn by the frame renderer, which needs no page; a clip refused with
// the reason where there is no VideoEncoder, as here. The still and the clip themselves need a real canvas and fonts.
const landscape = storyFormatSize('landscape');
// The renderer checks its canvas is the frame's size; the recording context stands for one.
Reflect.set(context, 'canvas', { width: landscape.width, height: landscape.height });
const frameDrawnBefore = drawn.length;
const frame = new StoryFrameRenderer(context as unknown as CanvasRenderingContext2D, prepared, { format: 'landscape', theme: darkTheme });
const frameDrawn = frame.draw(prepared.timeline.duration);
frame.dispose();
check(drawn.length > frameDrawnBefore && drawn.includes('fillText'), 'the story frame renderer drew and wrote text');
check(
    frameDrawn.texts.some((text) => text.includes('DEMO')),
    `the story frame names its instrument (wrote ${frameDrawn.texts.join(' | ')})`
);
const size = storyFormatSize('portrait');
check(size.width === 1080 && size.height === 1920, `a portrait clip is 1080 by 1920, not ${size.width} by ${size.height}`);
const support = await storyClipSupport({ format: 'portrait' });
check(
    !support.supported && support.reason.includes('VideoEncoder'),
    `a clip is refused without a VideoEncoder (${JSON.stringify(support)})`
);
const still: (story: PreparedStory, options: StoryStillOptions) => Promise<StoryStill> = exportStoryStill;
const clip: (story: PreparedStory, options: StoryClipOptions) => Promise<StoryClip> = exportStoryClip;
check(typeof still === 'function' && typeof clip === 'function', 'the still and clip exporters are functions');

await page.happyDOM.close();

console.log(
    'The installed @tapeplot/core, @tapeplot/web and @tapeplot/react parsed a story, drew a chart and a story frame, and rendered in React.'
);

/**
 * A 2D context that notes the name of every method called on it and keeps the properties set on it. It answers the
 * few calls whose results the renderer uses (text metrics, dashes, gradients, the transform) with plausible values.
 */
function recordingContext(calls: string[]): object {
    const properties = new Map<PropertyKey, unknown>([
        ['font', '10px sans-serif'],
        ['fillStyle', '#000000'],
        ['strokeStyle', '#000000'],
        ['globalAlpha', 1],
        ['lineWidth', 1],
        ['lineCap', 'butt'],
        ['lineJoin', 'miter'],
        ['lineDashOffset', 0],
        ['textAlign', 'start'],
        ['textBaseline', 'alphabetic'],
        ['globalCompositeOperation', 'source-over'],
        ['imageSmoothingEnabled', true]
    ]);
    const gradient = { addColorStop: (): void => undefined };
    const answers: Record<string, (...args: unknown[]) => unknown> = {
        measureText: (text) => {
            const width = String(text).length * 6;
            return {
                width,
                actualBoundingBoxLeft: 0,
                actualBoundingBoxRight: width,
                actualBoundingBoxAscent: 7,
                actualBoundingBoxDescent: 2,
                fontBoundingBoxAscent: 8,
                fontBoundingBoxDescent: 2
            };
        },
        getLineDash: () => [],
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        isPointInPath: () => false,
        isPointInStroke: () => false
    };
    return new Proxy(
        {},
        {
            get(_target, key) {
                if (properties.has(key)) return properties.get(key);
                if (typeof key !== 'string' || key === 'then') return undefined;
                const answer = answers[key];
                return (...args: unknown[]): unknown => {
                    calls.push(key);
                    return answer === undefined ? undefined : answer(...args);
                };
            },
            set(_target, key, value: unknown) {
                properties.set(key, value);
                return true;
            }
        }
    );
}
