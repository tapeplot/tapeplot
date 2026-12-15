import * as core from '@tapeplot/core';
import * as web from '@tapeplot/web';
import { syntheticBars } from '../fixtures/syntheticBars';
import { markFailed, markReady } from './ready';

// An empty page for integration tests: each test builds the charts it needs through `window.tapeplotKit`,
// with Tapeplot's modules, so what it checks is set up next to the check instead of in a fixture.

/** The item and crosshair events one chart reported, in order. */
interface Recording {
    itemHover: (core.ItemHover | null)[];
    itemClick: core.ItemClick[];
    crosshairChange: (core.CrosshairMark | null)[];
}

type RecordedEvent = keyof Recording;

/** What an integration test builds its charts with. */
interface TapeplotKit {
    core: typeof core;
    web: typeof web;
    /** Deterministic one-minute bars, as the other pixel pages use. */
    bars: (count: number) => core.Bar[];
    /** A new chart in an 800 by 400 element of its own, appended to the page, with no data yet. */
    chart: (label: string) => web.CanvasViewportHandle;
    /** Every chart made, in order. */
    charts: web.CanvasViewportHandle[];
    /** Resolves after two frames, by when anything changed before has been drawn. */
    frames: () => Promise<void>;
    /** Starts recording some of a chart's events under a name; the returned function stops it. */
    record: (name: string, viewport: web.CanvasViewportHandle, events: readonly RecordedEvent[]) => core.Unsubscribe;
    /** What each named recording holds so far. */
    recordings: Record<string, Recording>;
    /** Where a bar index and price of a pane are on the page, in CSS pixels, for the mouse to go to. */
    pagePoint: (viewport: web.CanvasViewportHandle, pane: number, index: number, price: number) => { x: number; y: number };
    /** The chart's canvas, for its cursor and its focus. */
    canvasOf: (viewport: web.CanvasViewportHandle) => HTMLCanvasElement;
    /** How many bytes differ between what two charts show now; both are drawn first. */
    frameDifference: (a: web.CanvasViewportHandle, b: web.CanvasViewportHandle) => number;
}

declare global {
    interface Window {
        tapeplotKit?: TapeplotKit;
    }
}

/** The pixels of a drawn frame. */
function pixelsOf(viewport: web.CanvasViewportHandle): ImageData {
    const frame = viewport.captureFrame();
    const ctx = frame.getContext('2d');
    if (!ctx) throw new Error('This browser did not provide a 2D canvas context');
    return ctx.getImageData(0, 0, frame.width, frame.height);
}

try {
    const containers = new Map<web.CanvasViewportHandle, HTMLElement>();
    const charts: web.CanvasViewportHandle[] = [];
    const recordings: Record<string, Recording> = {};
    const canvasOf = (viewport: web.CanvasViewportHandle): HTMLCanvasElement => {
        const canvas = containers.get(viewport)?.querySelector('canvas');
        if (!canvas) throw new Error('This chart was not made by the integration page');
        return canvas;
    };
    window.tapeplotKit = {
        core,
        web,
        bars: (count) => syntheticBars(count),
        charts,
        chart: (label) => {
            const container = document.createElement('div');
            container.className = 'chart';
            document.body.append(container);
            const viewport = web.createCanvasViewport({
                container,
                theme: web.darkTheme,
                barIntervalSeconds: 60,
                timeZone: 'America/New_York',
                fontFamily: web.AXIS_FONT_FAMILY,
                label
            });
            containers.set(viewport, container);
            charts.push(viewport);
            return viewport;
        },
        frames: () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        record: (name, viewport, events) => {
            if (recordings[name]) throw new Error(`A recording named ${name} already exists`);
            const recording: Recording = { itemHover: [], itemClick: [], crosshairChange: [] };
            recordings[name] = recording;
            const stops = events.map((event) => {
                switch (event) {
                    case 'itemHover':
                        return viewport.on('itemHover', (hover) => recording.itemHover.push(hover));
                    case 'itemClick':
                        return viewport.on('itemClick', (click) => recording.itemClick.push(click));
                    case 'crosshairChange':
                        return viewport.on('crosshairChange', (mark) => recording.crosshairChange.push(mark));
                    default:
                        throw new Error(`The integration page cannot record ${String(event)}`);
                }
            });
            return () => {
                for (const stop of stops) stop();
            };
        },
        recordings,
        pagePoint: (viewport, pane, index, price) => {
            const coordinates = viewport.coordinates(pane);
            const x = coordinates.indexToX(index);
            const y = coordinates.priceToY(price);
            if (x === null || y === null) throw new Error(`Bar ${index} at ${price} has no place in pane ${pane} yet`);
            const box = canvasOf(viewport).getBoundingClientRect();
            return { x: box.left + x, y: box.top + viewport.paneTop(pane) + y };
        },
        canvasOf,
        frameDifference: (a, b) => {
            const first = pixelsOf(a);
            const second = pixelsOf(b);
            if (first.width !== second.width || first.height !== second.height) {
                throw new Error(`The frames differ in size: ${first.width} by ${first.height} against ${second.width} by ${second.height}`);
            }
            let differing = 0;
            for (let i = 0; i < first.data.length; i++) if (first.data[i] !== second.data[i]) differing++;
            return differing;
        }
    };
    await markReady();
} catch (error) {
    markFailed(error);
}
