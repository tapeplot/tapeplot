import type { CDPSession, Page } from '@playwright/test';
import type { ItemClick, PaneResize } from '@tapeplot/core';
import { PLAYGROUND_URL } from '../server';
import { sleep, waitFor } from './processes';

// What the Android check asserts, page by page and gesture by gesture, in the system WebView it is connected to.
// Touches go in through the DevTools protocol's `Input.dispatchTouchEvent`, so the WebView turns them into
// pointer events exactly as it does for a finger. Each gesture check loads its page afresh, so no check depends
// on what one before it left behind.

declare global {
    interface Window {
        /** The item clicks and separator drags a gesture check listens for, recorded in order. */
        tapeplotAndroidRecord?: { itemClicks: ItemClick[]; resizes: PaneResize[] };
    }
}

const PIXEL_PAGES = `${PLAYGROUND_URL}/packages/playground/pixel`;

/** Every pixel page that draws a chart when opened with no query, the React bindings' page included. */
export const PAGES = [
    'panes',
    'renderer',
    'scene',
    'polish',
    'markerGrowth',
    'priceFloor',
    'keyLevels',
    'equityArea',
    'linked',
    'balance',
    'react'
] as const;

/** The bars the gesture checks put on the pane page, one session of one-minute bars. */
const PANES_BARS = 390;
/** Floating-point slack for values worked out two ways; anything a gesture gets wrong is far larger. */
const EXACT = 1e-9;
/** Between the moves of a gesture, about one frame, as a finger reports. */
const MOVE_INTERVAL = 16;
/** A finger held still this long before it lifts is not a flick, so no glide follows and the result is final. */
const STILL_BEFORE_RELEASE = 150;
/** Longer than the 350 ms a finger is held still before the crosshair shows. */
const HOLD = 600;

interface Point {
    x: number;
    y: number;
}

/** What one check found: a line saying so, and whether it passed. */
export interface CheckResult {
    name: string;
    passed: boolean;
    detail: string;
}

/** A failed expectation, with what was expected and what came instead. */
class CheckFailure extends Error {}

function expectThat(condition: boolean, message: string): asserts condition {
    if (!condition) throw new CheckFailure(message);
}

function expectNear(what: string, actual: number | null | undefined, expected: number, tolerance: number): void {
    expectThat(
        actual !== null && actual !== undefined && Math.abs(actual - expected) <= tolerance,
        `${what}: expected ${expected}${tolerance > 0 ? ` ± ${tolerance}` : ''}, got ${actual}`
    );
}

/** What a page reports about itself once it has drawn. */
interface PageFacts {
    failed: string | null;
    pixelRatio: number;
    userAgent: string;
    /** The part of the page the screen shows, and the page's layout viewport, in CSS pixels. */
    screen: [number, number];
    layout: [number, number];
    canvases: { css: [number, number]; backing: [number, number] }[];
}

/** The pane page's view and panes, read through the viewport the page exposes. */
interface PanesState {
    from: number;
    to: number;
    spacing: number;
    paneWidth: number;
    rightMargin: number;
    heights: number[];
    weights: number[];
    mainRange: 'auto' | { min: number; max: number };
    mark: { source: string; index: number } | null;
    /** How far the page is scrolled down, the visual viewport's offset within it included. */
    scrolled: number;
}

/** The connected WebView: opens pages, records their errors, and touches them. */
export class WebViewSession {
    private readonly page: Page;
    private readonly cdp: CDPSession;
    /** Console errors and uncaught page errors since the page was last opened. */
    private readonly problems: string[] = [];
    /** Whether a touch has started and not yet ended. */
    private touching = false;

    constructor(page: Page, cdp: CDPSession) {
        this.page = page;
        this.cdp = cdp;
        page.on('console', (message) => {
            if (message.type() === 'error') this.problems.push(`console error: ${message.text()}`);
        });
        page.on('pageerror', (error) => this.problems.push(`page error: ${error.message}`));
    }

    /** Opens a pixel page and waits until it says it has drawn, or failed. */
    async open(name: string, query = ''): Promise<PageFacts> {
        this.problems.length = 0;
        await this.page.goto(`${PIXEL_PAGES}/${name}.html${query}`, { waitUntil: 'load' });
        await this.page.waitForFunction(
            () => document.documentElement.dataset.ready === 'true' || document.documentElement.dataset.failed !== undefined,
            null,
            { timeout: 60_000 }
        );
        return this.page.evaluate(() => ({
            failed: document.documentElement.dataset.failed ?? null,
            pixelRatio: window.devicePixelRatio,
            userAgent: navigator.userAgent,
            screen: [window.visualViewport?.width ?? Number.NaN, window.visualViewport?.height ?? Number.NaN] as [number, number],
            layout: [window.innerWidth, window.innerHeight] as [number, number],
            canvases: [...document.querySelectorAll('canvas')].map((canvas) => {
                const box = canvas.getBoundingClientRect();
                return { css: [box.width, box.height] as [number, number], backing: [canvas.width, canvas.height] as [number, number] };
            })
        }));
    }

    /** Throws listing the console and page errors since the page was opened, if there were any. */
    expectNoProblems(): void {
        expectThat(this.problems.length === 0, `the page reported errors: ${this.problems.join('; ')}`);
    }

    /** Resolves once the page has drawn two more frames, by when the effects of a touch are drawn and reported. */
    frames(): Promise<void> {
        return this.page.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        );
    }

    evaluate<T>(action: () => T | Promise<T>): Promise<T> {
        return this.page.evaluate(action);
    }

    /**
     * Throws unless every point is on the screen. The pages are wider than a phone, so the WebView shows a part
     * of each, at its top left (`visualViewport`); a finger can only touch what is shown, so a check does too.
     */
    private async expectOnScreen(points: readonly Point[]): Promise<void> {
        const screen = await this.page.evaluate(() => {
            const visual = window.visualViewport;
            if (!visual) throw new Error('This WebView has no visualViewport');
            return { left: visual.offsetLeft, top: visual.offsetTop, width: visual.width, height: visual.height };
        });
        for (const { x, y } of points) {
            const shown = x >= screen.left && x < screen.left + screen.width && y >= screen.top && y < screen.top + screen.height;
            expectThat(
                shown,
                `a touch at ${x}, ${y} is off the screen, which shows ${screen.width} by ${screen.height} from ${screen.left}, ${screen.top}`
            );
        }
    }

    /** Where a point of the chart's canvas is in the WebView's viewport, which is where touches are given. */
    async onCanvas(point: Point): Promise<Point> {
        const box = await this.page.evaluate(() => {
            const canvas = document.querySelector('#chart canvas');
            if (!canvas) throw new Error('The page has no chart canvas');
            const { left, top } = canvas.getBoundingClientRect();
            return { left, top };
        });
        return { x: box.left + point.x, y: box.top + point.y };
    }

    private async touch(type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Point[]): Promise<void> {
        await this.cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: points.map((point, id) => ({ x: point.x, y: point.y, id, radiusX: 4, radiusY: 4, force: 1 }))
        });
        this.touching = type !== 'touchEnd';
    }

    /** Lifts every finger a gesture left down, which a check that failed midway can leave. */
    async liftAny(): Promise<void> {
        if (this.touching) await this.lift();
    }

    // Check both ends before touching down. A WebView round trip between touchStart and the first
    // move can turn a drag into a long press on a slow emulator.
    async press(point: Point, destination?: Point): Promise<void> {
        await this.expectOnScreen(destination ? [point, destination] : [point]);
        await this.touch('touchStart', [point]);
    }

    /** Follows the path checked by press in even steps, leaving the finger down. */
    async glideTo(from: Point, to: Point, steps = 12): Promise<void> {
        // A DevTools reply can take hundreds of milliseconds. Waiting for each one can get the swipe
        // canceled after its first move. Send at finger speed, then finish every move before lifting.
        const moves = Array.from({ length: steps }, async (_, i) => {
            if (i) await sleep(i * MOVE_INTERVAL);
            const t = (i + 1) / steps;
            await this.touch('touchMove', [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }]);
        });
        const failed = (await Promise.allSettled(moves)).find((move) => move.status === 'rejected');
        if (failed) throw failed.reason;
    }

    /** Gives the page room to scroll past its chart: the page alone is no taller than the WebView's layout. */
    async makeScrollable(): Promise<void> {
        await this.page.evaluate(() => {
            const spacer = document.createElement('div');
            spacer.style.height = `${window.innerHeight * 3}px`;
            document.body.append(spacer);
        });
        await this.frames();
    }

    /** The chart's drawings: how many there are, the tool armed, and the points it has placed for good. */
    drawings(): Promise<{ count: number; tool: string | null; placed: number }> {
        return this.page.evaluate(() => {
            const drawings = window.tapeplotViewport?.drawings;
            if (!drawings) throw new Error('The page exposes no viewport');
            const { gesture, tool } = drawings.state;
            return { count: drawings.document.drawings.length, tool, placed: gesture.kind === 'placing' ? gesture.points.length : 0 };
        });
    }

    async lift(): Promise<void> {
        await this.touch('touchEnd', []);
        await this.frames();
    }

    /** One finger from `from` to `to` in even steps, held still, then lifted. */
    async drag(from: Point, to: Point, steps = 12): Promise<void> {
        await this.press(from, to);
        await this.glideTo(from, to, steps);
        await sleep(STILL_BEFORE_RELEASE);
        await this.lift();
    }

    /** Two fingers either side of `center` on a horizontal line, moved from `startGap` apart to `endGap`, held, then lifted. */
    async pinch(center: Point, startGap: number, endGap: number, steps = 12): Promise<void> {
        const fingers = (gap: number): Point[] => [
            { x: center.x - gap / 2, y: center.y },
            { x: center.x + gap / 2, y: center.y }
        ];
        await this.expectOnScreen([...fingers(startGap), ...fingers(endGap)]);
        await this.touch('touchStart', fingers(startGap));
        for (let step = 1; step <= steps; step++) {
            await this.touch('touchMove', fingers(startGap + ((endGap - startGap) * step) / steps));
            await sleep(MOVE_INTERVAL);
        }
        await sleep(STILL_BEFORE_RELEASE);
        await this.lift();
    }

    /** A press and lift on one spot, well inside the time a hold takes. */
    async tap(point: Point): Promise<void> {
        await this.press(point);
        await sleep(60);
        await this.lift();
    }

    /** The pane page's view and panes now. */
    panesState(): Promise<PanesState> {
        return this.page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page exposes no viewport');
            const range = viewport.visibleRange();
            const main = viewport.coordinates(0);
            const spacing = main.slotWidth();
            if (!range || spacing === null) throw new Error('The chart has no view yet');
            return {
                from: range.from,
                to: range.to,
                spacing,
                paneWidth: main.size().width,
                rightMargin: viewport.behavior().rightMargin,
                heights: viewport.paneSizes().map((size) => size.height),
                weights: viewport.paneWeights(),
                mainRange: viewport.priceScaleOptions(0).range,
                mark: viewport.crosshairMark(),
                scrolled: window.visualViewport?.pageTop ?? Number.NaN
            };
        });
    }

    /** The fractional bar index at x in the main pane. */
    indexAt(x: number): Promise<number> {
        return this.page.evaluate((at) => {
            const index = window.tapeplotViewport?.coordinates(0).xToIndex(at);
            if (index === null || index === undefined) throw new Error(`x ${at} has no bar index yet`);
            return index;
        }, x);
    }
}

/** A check's name and what it does; it returns a line describing what it saw, and throws when an expectation fails. */
interface Check {
    name: string;
    run: (session: WebViewSession) => Promise<string>;
}

/** Each page loads without an error, and every canvas has one backing pixel per device pixel. */
function pageCheck(name: (typeof PAGES)[number], pixelRatio: number): Check {
    return {
        name: `page ${name}`,
        run: async (session) => {
            const facts = await session.open(name);
            expectThat(facts.failed === null, `the page reported a failure: ${facts.failed}`);
            session.expectNoProblems();
            expectThat(
                facts.pixelRatio === pixelRatio,
                `devicePixelRatio: expected ${pixelRatio} from the screen density, got ${facts.pixelRatio}`
            );
            expectThat(facts.canvases.length > 0, 'the page has no canvas');
            for (const [i, { css, backing }] of facts.canvases.entries()) {
                expectThat(css[0] > 0 && css[1] > 0, `canvas ${i} has no size: ${css.join(' by ')} CSS pixels`);
                // A backing store is a whole number of pixels, so its size is the CSS size times the ratio, rounded.
                for (const axis of [0, 1] as const) {
                    expectNear(
                        `canvas ${i} backing ${axis === 0 ? 'width' : 'height'} for ${css[axis]} CSS pixels`,
                        backing[axis],
                        css[axis] * pixelRatio,
                        0.5
                    );
                }
            }
            const first = facts.canvases[0]!;
            return `${facts.canvases.length} canvas${facts.canvases.length === 1 ? '' : 'es'}, the first ${first.css.join('x')} CSS px backed by ${first.backing.join('x')}`;
        }
    };
}

/** The pane page with a known number of bars, and its state before any touch. */
async function openPanes(session: WebViewSession): Promise<PanesState> {
    const facts = await session.open('panes', `?bars=${PANES_BARS}`);
    expectThat(facts.failed === null, `the page reported a failure: ${facts.failed}`);
    return session.panesState();
}

/** Throws unless the chart shows what it did: the same bars, at the same width, on a scale still fitted. */
function expectUnmoved(after: PanesState, before: PanesState): void {
    expectNear('first bar in view', after.from, before.from, 0);
    expectNear('slot width', after.spacing, before.spacing, 0);
    expectThat(after.mainRange === 'auto', `the main pane's range changed to ${JSON.stringify(after.mainRange)}`);
}

/** The main pane's middle row of the pane page, well clear of the separator below it. */
const MAIN_Y = 150;

// Start each swipe on a fresh page. In Android WebView, scrollTo(0, 0) can leave the visual viewport
// below the top of the page even when scrollY is zero, putting the end of the next swipe off screen.
async function verticalSwipe(session: WebViewSession, pageScroll: 'default' | 'off'): Promise<number> {
    await openPanes(session);
    await session.makeScrollable();
    // Zoom in so a swipe that nudges the chart sideways will show.
    await session.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 100, to: 200 }));
    if (pageScroll === 'off') await session.evaluate(() => window.tapeplotViewport?.setBehavior({ touchPageScroll: false }));
    await session.frames();
    const before = await session.panesState();
    expectThat(before.scrolled === 0, `the page should start at the top, it is scrolled ${before.scrolled} px`);
    await session.drag(await session.onCanvas({ x: 200, y: 300 }), await session.onCanvas({ x: 220, y: 60 }));
    await sleep(500);
    const after = await session.panesState();
    if (pageScroll === 'default') expectUnmoved(after, before);
    session.expectNoProblems();
    return after.scrolled;
}

const touchChecks: Check[] = [
    {
        name: 'touch pan',
        run: async (session) => {
            const start = await openPanes(session);
            await session.drag(await session.onCanvas({ x: 300, y: MAIN_Y }), await session.onCanvas({ x: 160, y: MAIN_Y }));
            const left = await session.panesState();
            expectNear('first bar in view after a 140 px drag left', left.from, start.from + 140 / start.spacing, EXACT);
            expectNear('slot width after the drag', left.spacing, start.spacing, 0);
            await session.drag(await session.onCanvas({ x: 160, y: MAIN_Y }), await session.onCanvas({ x: 340, y: MAIN_Y }));
            const right = await session.panesState();
            expectNear('first bar in view after a 180 px drag right', right.from, left.from - 180 / start.spacing, EXACT);
            // A finger held still before it lifts starts no glide, so the view stays where the drag left it.
            await sleep(300);
            expectNear('first bar in view 300 ms later', (await session.panesState()).from, right.from, 0);
            session.expectNoProblems();
            return `140 px left moved ${(left.from - start.from).toFixed(6)} bars and 180 px right ${(left.from - right.from).toFixed(6)}, at ${start.spacing.toFixed(6)} px a bar`;
        }
    },
    {
        name: 'touch pinch',
        run: async (session) => {
            const start = await openPanes(session);
            const center = { x: 200, y: MAIN_Y };
            const anchor = await session.indexAt(center.x);
            await session.pinch(await session.onCanvas(center), 80, 240);
            const zoomed = await session.panesState();
            expectNear('slot width after a 3x pinch', zoomed.spacing, start.spacing * 3, EXACT);
            expectNear('bar index under the fingers', await session.indexAt(center.x), anchor, EXACT);
            await session.pinch(await session.onCanvas(center), 240, 80);
            const back = await session.panesState();
            expectNear('slot width after the reverse pinch', back.spacing, start.spacing, EXACT);
            expectNear('first bar in view after the reverse pinch', back.from, start.from, EXACT);
            session.expectNoProblems();
            return `spacing ${start.spacing.toFixed(6)} -> ${zoomed.spacing.toFixed(6)} -> ${back.spacing.toFixed(6)} px, bar ${anchor.toFixed(3)} kept under the fingers`;
        }
    },
    {
        name: 'touch pinch floor',
        run: async (session) => {
            const start = await openPanes(session);
            const fit = start.paneWidth / (PANES_BARS + start.rightMargin);
            expectNear('slot width of the fitted first view', start.spacing, fit, EXACT);
            const center = await session.onCanvas({ x: 200, y: MAIN_Y });
            await session.pinch(center, 80, 240);
            // Pinching in to a tenth from three times the fit would reach 0.3 of it, past every bar.
            await session.pinch(center, 300, 30);
            const floor = await session.panesState();
            expectNear('slot width after pinching in to a tenth', floor.spacing, fit, EXACT);
            expectNear('bars across the pane', floor.to - floor.from, PANES_BARS + start.rightMargin, EXACT);
            session.expectNoProblems();
            return `a 0.1x pinch from ${(fit * 3).toFixed(6)} px stopped at the fit, ${floor.spacing.toFixed(6)} px (all ${PANES_BARS} bars), not ${(fit * 0.3).toFixed(6)}`;
        }
    },
    {
        name: 'touch vertical drag',
        run: async (session) => {
            const scrolled = await verticalSwipe(session, 'default');
            expectThat(scrolled > 100, `a 240 px swipe up on the chart should scroll the page, it is scrolled ${scrolled} px`);
            const kept = await verticalSwipe(session, 'off');
            expectThat(kept === 0, `with touchPageScroll off the swipe scrolled the page ${kept} px`);
            return `a 240 px swipe up on the chart scrolled the page ${scrolled} px and moved nothing; with touchPageScroll off it scrolled 0 px`;
        }
    },
    {
        name: 'touch price axis drag',
        run: async (session) => {
            await openPanes(session);
            await session.makeScrollable();
            // The pages are wider than a phone, so the chart is made narrow enough for its axis to be on the screen.
            await session.evaluate(() => {
                const chart = document.querySelector<HTMLElement>('#chart');
                if (!chart) throw new Error('The page has no chart');
                chart.style.width = '340px';
            });
            await session.frames();
            const before = await session.panesState();
            expectThat(before.mainRange === 'auto', `the main pane should start fitted, its range is ${JSON.stringify(before.mainRange)}`);
            const x = before.paneWidth + 20;
            await session.drag(await session.onCanvas({ x, y: 220 }), await session.onCanvas({ x, y: 100 }));
            await sleep(500);
            const after = await session.panesState();
            expectThat(after.scrolled === 0, `a drag on the price axis scrolled the page ${after.scrolled} px`);
            expectThat(after.mainRange !== 'auto', 'a 120 px drag up the price axis should stretch the main scale');
            expectNear('first bar in view', after.from, before.from, 0);
            session.expectNoProblems();
            return `a 120 px drag up the price axis set the range to ${JSON.stringify(after.mainRange)} and scrolled 0 px`;
        }
    },
    {
        name: 'touch long press',
        run: async (session) => {
            const start = await openPanes(session);
            await session.makeScrollable();
            const first = { x: 150, y: MAIN_Y };
            // Mostly down, where a swipe that did not begin with a hold would scroll the page.
            const second = { x: 210, y: MAIN_Y + 120 };
            const firstBar = Math.round(await session.indexAt(first.x));
            const secondBar = Math.round(await session.indexAt(second.x));
            const from = await session.onCanvas(first);
            const to = await session.onCanvas(second);
            await session.press(from, to);
            await sleep(HOLD);
            await session.frames();
            const held = await session.panesState();
            expectThat(
                held.mark?.source === 'pointer' && held.mark.index === firstBar,
                `a held finger should show the crosshair on bar ${firstBar}, it shows ${JSON.stringify(held.mark)}`
            );
            await session.glideTo(from, to);
            await session.frames();
            const moved = await session.panesState();
            expectThat(
                moved.mark?.source === 'pointer' && moved.mark.index === secondBar,
                `the crosshair should follow the held finger to bar ${secondBar}, it shows ${JSON.stringify(moved.mark)}`
            );
            expectNear('first bar in view while the crosshair moves', moved.from, start.from, 0);
            expectThat(moved.scrolled === 0, `moving the held finger down scrolled the page ${moved.scrolled} px`);
            await session.lift();
            const lifted = await session.panesState();
            expectThat(lifted.mark === null, `the crosshair should go when the finger lifts, it shows ${JSON.stringify(lifted.mark)}`);
            session.expectNoProblems();
            return `crosshair on bar ${firstBar}, followed the finger down to bar ${secondBar}, gone on lift; neither the view nor the page moved`;
        }
    },
    {
        name: 'touch separator drag',
        run: async (session) => {
            const start = await openPanes(session);
            const pixelRatio = await session.evaluate(() => window.devicePixelRatio);
            const separatorY = await session.evaluate(() => {
                const viewport = window.tapeplotViewport;
                if (!viewport) throw new Error('The page exposes no viewport');
                window.tapeplotAndroidRecord = { itemClicks: [], resizes: [] };
                viewport.on('paneResize', (resize) => window.tapeplotAndroidRecord?.resizes.push(resize));
                // A pixel above the top of pane 1 is within the few pixels either side that grab the separator.
                return viewport.paneTop(1) - 1;
            });
            await session.drag(await session.onCanvas({ x: 200, y: separatorY }), await session.onCanvas({ x: 200, y: separatorY + 40 }));
            const after = await session.panesState();
            const resizes = await session.evaluate(() => window.tapeplotAndroidRecord?.resizes ?? []);
            // Pane edges fall on whole device pixels, so a height can differ from the exact one by up to one of them.
            const devicePixel = 1 / pixelRatio;
            expectNear('main pane height after a 40 px drag down', after.heights[0], start.heights[0]! + 40, devicePixel);
            expectNear('second pane height', after.heights[1], start.heights[1]! - 40, devicePixel);
            for (let pane = 2; pane < start.heights.length; pane++)
                expectNear(`pane ${pane} height`, after.heights[pane], start.heights[pane]!, 0);
            expectThat(resizes.length > 0, 'the drag reported no paneResize');
            expectThat(
                JSON.stringify(resizes.at(-1)?.weights) === JSON.stringify(after.weights),
                `the last paneResize reported weights ${JSON.stringify(resizes.at(-1)?.weights)}, the chart has ${JSON.stringify(after.weights)}`
            );
            expectNear('first bar in view', after.from, start.from, 0);
            session.expectNoProblems();
            return `pane heights ${start.heights.map((height) => height.toFixed(2)).join('/')} -> ${after.heights.map((height) => height.toFixed(2)).join('/')} px, ${resizes.length} paneResize events`;
        }
    },
    {
        name: 'touch drawing',
        run: async (session) => {
            const start = await openPanes(session);
            await session.makeScrollable();
            const arm = (): Promise<void> => session.evaluate(() => window.tapeplotViewport?.drawings.arm('trendLine'));
            await arm();
            await session.drag(await session.onCanvas({ x: 120, y: 240 }), await session.onCanvas({ x: 220, y: 90 }));
            const drawn = await session.drawings();
            expectThat(drawn.count === 1 && drawn.tool === null, `a press and drag should draw a line, it left ${JSON.stringify(drawn)}`);
            await session.evaluate(() => window.tapeplotViewport?.drawings.removeAll());
            await arm();
            // Slower than the hold that shows the crosshair when no tool is armed.
            await session.press(await session.onCanvas({ x: 120, y: MAIN_Y }));
            await sleep(HOLD);
            await session.frames();
            const held = await session.panesState();
            expectThat(held.mark === null, `a held finger with a tool armed shows the crosshair: ${JSON.stringify(held.mark)}`);
            await session.lift();
            const tapped = await session.drawings();
            expectThat(tapped.placed === 1 && tapped.count === 0, `a slow tap should place one point, it left ${JSON.stringify(tapped)}`);
            await session.pinch(await session.onCanvas({ x: 200, y: MAIN_Y }), 80, 240);
            const pinched = await session.drawings();
            expectThat(
                JSON.stringify(pinched) === JSON.stringify(tapped),
                `a pinch should place nothing and keep the point placed, it left ${JSON.stringify(pinched)}`
            );
            const after = await session.panesState();
            expectNear('slot width after a 3x pinch with a tool armed', after.spacing, start.spacing * 3, EXACT);
            expectThat(after.scrolled === 0, `drawing scrolled the page ${after.scrolled} px`);
            session.expectNoProblems();
            return 'a 180 px drag drew a line, a 600 ms tap placed a point, a pinch placed nothing and zoomed, and the page did not scroll';
        }
    },
    {
        name: 'touch replay',
        run: async (session) => {
            const facts = await session.open('story', '?layout=embedded&width=340&height=440');
            expectThat(facts.failed === null, `the page reported a failure: ${facts.failed}`);
            const button = await session.evaluate(() => {
                const box = document.querySelector('button[aria-label="Play"]')?.getBoundingClientRect();
                if (!box) throw new Error('The replay has no Play button');
                return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
            });
            await session.tap(button);
            await waitFor('the replay to advance', 10_000, () =>
                session.evaluate(() => {
                    const story = window.tapeplotStory;
                    return story?.playing() && (story.frame()?.time ?? 0) > 0 ? true : null;
                })
            );
            await session.tap(button);
            expectThat(
                (await session.evaluate(() => window.tapeplotStory?.playing())) === false,
                'the second tap did not pause the replay'
            );
            session.expectNoProblems();
            return 'tapping Play advanced the replay and tapping Pause stopped it';
        }
    },
    {
        name: 'touch tap on a marker',
        run: async (session) => {
            const facts = await session.open('scene');
            expectThat(facts.failed === null, `the page reported a failure: ${facts.failed}`);
            const marker = 'long-entry-0';
            const markerBar = 40;
            // Down the column of the marker's bar, the rows the page's own hit test (the core's, on the same scene) puts it in.
            const target = await session.evaluate(() => {
                const viewport = window.tapeplotViewport;
                const sceneHit = window.tapeplotSceneHit;
                if (!viewport || !sceneHit) throw new Error('The scene page exposes no viewport or hit test');
                const coordinates = viewport.coordinates(0);
                const x = coordinates.indexToX(40);
                if (x === null) throw new Error('Bar 40 has no place yet');
                const rows: number[] = [];
                for (let y = 0; y < coordinates.size().height; y++) if (sceneHit(x, y, 0) === 'long-entry-0') rows.push(y);
                window.tapeplotAndroidRecord = { itemClicks: [], resizes: [] };
                viewport.on('itemClick', (click) => window.tapeplotAndroidRecord?.itemClicks.push(click));
                return { x, rows };
            });
            expectThat(target.rows.length > 0, `the page's hit test finds ${marker} nowhere in the column of bar ${markerBar}`);
            const y = target.rows[Math.floor(target.rows.length / 2)]!;
            await session.tap(await session.onCanvas({ x: target.x, y }));
            await session.frames();
            const clicks = await session.evaluate(() =>
                (window.tapeplotAndroidRecord?.itemClicks ?? []).map((click) => ({
                    item: click.item,
                    pane: click.pane,
                    bar: Math.round(click.index)
                }))
            );
            const expected = [{ item: marker, pane: 0, bar: markerBar }];
            expectThat(
                JSON.stringify(clicks) === JSON.stringify(expected),
                `expected item clicks ${JSON.stringify(expected)}, got ${JSON.stringify(clicks)}`
            );
            session.expectNoProblems();
            return `a tap at ${target.x.toFixed(1)}, ${y} reported itemClick ${marker} in pane 0 on bar ${markerBar}`;
        }
    }
];

/** Every check, pages first, in the order they run. */
export function allChecks(pixelRatio: number): Check[] {
    return [...PAGES.map((name) => pageCheck(name, pixelRatio)), ...touchChecks];
}

/** Runs each check, prints a line for it as it finishes, and returns them all; one failing does not stop the rest. */
export async function runChecks(session: WebViewSession, checks: readonly Check[]): Promise<CheckResult[]> {
    const results: CheckResult[] = [];
    for (const check of checks) {
        let result: CheckResult;
        try {
            result = { name: check.name, passed: true, detail: await check.run(session) };
        } catch (error) {
            // An expectation that failed says what it expected; anything else is reported with its stack, being unexpected.
            let detail =
                error instanceof CheckFailure ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error);
            // A touch left down by a failed gesture would turn the next check's first touch into a pinch.
            try {
                await session.liftAny();
            } catch (liftError) {
                detail += `; lifting every finger afterwards failed too: ${liftError instanceof Error ? liftError.message : String(liftError)}`;
            }
            result = { name: check.name, passed: false, detail };
        }
        console.log(`${result.passed ? 'PASS' : 'FAIL'}  ${result.name}: ${result.detail}`);
        results.push(result);
    }
    return results;
}
