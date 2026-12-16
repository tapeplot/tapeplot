import type { Locator } from '@playwright/test';
import { expect, prepareContext, test, type Page } from './pixelTest';
import { touchScreen } from './touches';
import type {
    PaneResize,
    PriceScale,
    PriceScaleChange,
    PriceScaleOptions,
    SeriesHandle,
    PointerEvent as ViewportPointerEvent
} from '@tapeplot/core';
// The theme tokens alone: plain objects, safe to load outside the browser and pass into a page.
import { CHROME, darkTheme, lightTheme } from '../../web/src/theme/tokens';

const PAGES = '/packages/playground/pixel';

async function openFixture(page: Page, path: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGES}/${path}`);
    const root = page.locator('html');
    await expect(root, 'the fixture page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the fixture page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

test.describe('The canvas renderer', () => {
    for (const [name, query] of [
        ['renderer-day-dark', ''],
        ['renderer-day-light', '?theme=light'],
        ['renderer-day-dark-blue-orange', '?palette=blueOrange'],
        ['renderer-week', '?bars=1950'],
        ['renderer-quarter', '?bars=23400'],
        // More than a hundred bars per pixel: each pixel column is drawn as one line.
        ['renderer-two-years', '?bars=200070']
    ] as const) {
        test(name, async ({ page }) => {
            await openFixture(page, `renderer.html${query}`);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test('renderer-crosshair', async ({ page }) => {
        await openFixture(page, 'renderer.html');
        await page.mouse.move(500, 300);
        await expect(page.locator('#chart')).toHaveScreenshot('renderer-crosshair.png');
    });

    test.describe('on a high-density screen', () => {
        test.use({ deviceScaleFactor: 2 });
        test('renderer-day-light-2x', async ({ page }) => {
            await openFixture(page, 'renderer.html?theme=light');
            await expect(page.locator('#chart')).toHaveScreenshot('renderer-day-light-2x.png');
        });
    });

    test('dragging, zooming, clicking and removing the chart', async ({ page }) => {
        await openFixture(page, 'renderer.html?bars=1950');
        const viewport = () => {
            if (!window.tapeplotViewport) throw new Error('The page did not publish its viewport');
            return window.tapeplotViewport;
        };
        const range = () =>
            page.evaluate(() => {
                const current = window.tapeplotViewport?.visibleRange();
                if (!current) throw new Error('The viewport has no visible range');
                return current;
            });
        const indexAt = (x: number) => page.evaluate((at) => window.tapeplotViewport?.coordinates(0).xToIndex(at) ?? null, x);
        expect(viewport).toBeDefined();

        // A fit shows every bar, edge to edge.
        const fitted = await range();
        expect(fitted.from).toBeCloseTo(-0.5, 6);
        expect(fitted.to).toBeCloseTo(1949.5, 6);

        // Zooming with the wheel keeps the bar under the pointer where it is.
        const anchor = await indexAt(600);
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -600);
        const zoomed = await range();
        expect(zoomed.to - zoomed.from).toBeLessThan((fitted.to - fitted.from) / 2);
        expect(await indexAt(600)).toBeCloseTo(anchor ?? Number.NaN, 6);

        // A slow drag to the right moves the bars with the pointer and shows earlier ones.
        const spacing = await page.evaluate(() => window.tapeplotViewport?.coordinates(0).slotWidth() ?? null);
        await page.mouse.down();
        await page.mouse.move(700, 300, { steps: 5 });
        await page.waitForTimeout(200);
        await page.mouse.up();
        const dragged = await range();
        expect(dragged.from).toBeCloseTo(zoomed.from - 100 / (spacing ?? Number.NaN), 6);

        // A click reports the bar and the price under the pointer; a drag does not count as one.
        await page.evaluate(() => {
            document.documentElement.dataset.clicks = '0';
            window.tapeplotViewport?.on('click', (event) => {
                document.documentElement.dataset.clicks = String(Number(document.documentElement.dataset.clicks) + 1);
                document.documentElement.dataset.clicked = JSON.stringify(event);
            });
        });
        await page.mouse.click(400, 250);
        await page.mouse.move(400, 250);
        await page.mouse.down();
        await page.mouse.move(460, 250, { steps: 3 });
        await page.waitForTimeout(200);
        await page.mouse.up();
        expect(await page.locator('html').getAttribute('data-clicks')).toBe('1');
        const clicked: unknown = JSON.parse((await page.locator('html').getAttribute('data-clicked')) ?? 'null');
        expect(clicked).toMatchObject({ pane: 0, x: 400, y: 250 });

        // A double click on the time axis shows every bar again.
        await page.mouse.dblclick(400, 630);
        const refitted = await range();
        expect(refitted.from).toBeCloseTo(-0.5, 6);
        expect(refitted.to).toBeCloseTo(1949.5, 6);

        // A captured frame is the chart at the screen's pixel size; removing the chart removes its canvas.
        const captured = await page.evaluate(() => {
            const frame = window.tapeplotViewport?.captureFrame();
            return frame ? { width: frame.width, height: frame.height } : null;
        });
        expect(captured).toEqual({ width: 1200, height: 640 });
        await page.evaluate(() => window.tapeplotViewport?.destroy());
        await expect(page.locator('#chart canvas')).toHaveCount(0);
        expect(
            await page.evaluate(() => {
                try {
                    window.tapeplotViewport?.fitAll();
                    return 'no error';
                } catch (error) {
                    return error instanceof Error ? error.message : String(error);
                }
            })
        ).toBe('This viewport has been destroyed');
    });

    test('a flick keeps the chart moving, then it comes to rest', async ({ page }) => {
        await openFixture(page, 'renderer.html?bars=23400');
        const from = () => page.evaluate(() => window.tapeplotViewport?.visibleRange()?.from ?? null);
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 20_000, to: 20_400 }));
        await page.mouse.move(400, 300);
        await page.mouse.down();
        await page.mouse.move(700, 300, { steps: 6 });
        await page.mouse.up();
        const atRelease = await from();
        await page.waitForTimeout(150);
        const gliding = await from();
        expect(gliding).toBeLessThan(atRelease ?? Number.NaN);
        await page.waitForTimeout(2500);
        const resting = await from();
        await page.waitForTimeout(300);
        expect(await from()).toBe(resting);
        expect(resting).toBeLessThan(gliding ?? Number.NaN);
    });

    test('a range the host sets during a glide stays where it was put', async ({ page }) => {
        await openFixture(page, 'renderer.html?bars=23400');
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 20_000, to: 20_400 }));
        await page.mouse.move(400, 300);
        await page.mouse.down();
        await page.mouse.move(700, 300, { steps: 6 });
        await page.mouse.up();
        const set = { from: 10_000, to: 10_400 };
        await page.evaluate((range) => window.tapeplotViewport?.setVisibleRange(range), set);
        await page.waitForTimeout(300);
        const shown = await page.evaluate(() => window.tapeplotViewport?.visibleRange());
        expect(shown?.from).toBeCloseTo(set.from, 6);
    });

    test('a flick glides on when its own range comes back to the chart, as between two charts that copy each other', async ({ page }) => {
        await openFixture(page, 'renderer.html?bars=23400');
        await page.evaluate(() => {
            const viewport = window.tapeplotViewport!;
            viewport.setVisibleRange({ from: 20_000, to: 20_400 });
            viewport.on('visibleRangeChange', (range) => viewport.setVisibleRange(range));
        });
        await page.mouse.move(400, 300);
        await page.mouse.down();
        await page.mouse.move(700, 300, { steps: 6 });
        await page.mouse.up();
        const released = await visibleRange(page);
        await page.waitForTimeout(300);
        expect((await visibleRange(page)).from).toBeLessThan(released.from - 5);
    });

    test('arrow keys, zoom keys, Home, End and 0 move the chart; other keys are left alone', async ({ page }) => {
        await openFixture(page, 'renderer.html?bars=1950');
        await recordEvents(page);
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 900, to: 1100 }));
        await page.keyboard.press('Tab');
        await expect(page.locator('#chart canvas')).toBeFocused();
        const paneWidth = await page.evaluate(() => window.tapeplotViewport?.coordinates(0).size().width ?? null);
        const press = async (key: string) => {
            const before = await visibleRange(page);
            const spacing = await slotWidth(page);
            await page.keyboard.press(key);
            const after = await visibleRange(page);
            const last = (await recorded(page)).keys.at(-1);
            expect(last?.key, `the page should have seen ${key}`).toBeDefined();
            return { before, after, spacing, prevented: last?.prevented };
        };
        const span = (range: { from: number; to: number }) => range.to - range.from;
        const center = (range: { from: number; to: number }) => (range.from + range.to) / 2;

        // Left and right move a quarter of the pane; with Shift, one bar.
        for (const [key, direction] of [
            ['ArrowLeft', -1],
            ['ArrowRight', 1]
        ] as const) {
            const step = await press(key);
            expect(step.prevented).toBe(true);
            expect(step.after.from - step.before.from).toBeCloseTo((direction * 0.25 * (paneWidth ?? Number.NaN)) / step.spacing, 6);
            expect(span(step.after)).toBeCloseTo(span(step.before), 6);
        }
        for (const [key, direction] of [
            ['Shift+ArrowLeft', -1],
            ['Shift+ArrowRight', 1]
        ] as const) {
            const step = await press(key);
            expect(step.prevented).toBe(true);
            expect(step.after.from - step.before.from).toBeCloseTo(direction, 6);
        }

        // Up, plus and equals zoom in about the center of the pane; down and minus zoom out.
        for (const [key, factor] of [
            ['ArrowUp', 1.25],
            ['ArrowDown', 1 / 1.25],
            ['+', 1.25],
            ['=', 1.25],
            ['-', 1 / 1.25]
        ] as const) {
            const step = await press(key);
            expect(step.prevented, key).toBe(true);
            expect(span(step.before) / span(step.after), key).toBeCloseTo(factor, 6);
            expect(center(step.after), key).toBeCloseTo(center(step.before), 6);
        }

        // Home and End jump to the oldest and newest bars at the same zoom; 0 shows every bar.
        const home = await press('Home');
        expect(home.prevented).toBe(true);
        expect(home.after.from).toBeCloseTo(-0.5, 6);
        expect(span(home.after)).toBeCloseTo(span(home.before), 6);
        const end = await press('End');
        expect(end.prevented).toBe(true);
        expect(end.after.to).toBeCloseTo(1949.5, 6);
        expect(span(end.after)).toBeCloseTo(span(end.before), 6);
        const fit = await press('0');
        expect(fit.prevented).toBe(true);
        expect(fit.after.from).toBeCloseTo(-0.5, 6);
        expect(fit.after.to).toBeCloseTo(1949.5, 6);

        // Keys the chart does not use, and any key with Control, Alt or Command held, go to the browser untouched.
        // What the browser then does with them is its own: WebKit goes back a page on Control+ArrowLeft. So once the
        // page has recorded whether the chart took a key, a listener after it stops the browser acting on it.
        await page.evaluate(() => {
            window.tapeplotViewport?.setVisibleRange({ from: 900, to: 1100 });
            window.addEventListener('keydown', (event) => event.preventDefault());
        });
        for (const key of ['a', 'Space', 'PageDown', 'Control+ArrowLeft', 'Alt+ArrowUp', 'Meta+ArrowDown', 'Control+0']) {
            const step = await press(key);
            expect(step.prevented, key).toBe(false);
            expect(step.after, key).toEqual(step.before);
        }
        expect((await recorded(page)).clicks).toEqual([]);
    });

    test('the chart is named for screen readers and shows keyboard focus only', async ({ page }) => {
        await openFixture(page, 'renderer.html');
        const chart = page.getByRole('application', { name: 'Price chart' });
        await expect(chart).toBeVisible();
        const outline = () => focusRing(chart);
        expect(await outline()).toBe('none');

        // Focus from a click shows no ring, so clicking does not change how the chart looks.
        await page.mouse.click(500, 300);
        await expect(chart).toBeFocused();
        expect(await outline()).toBe('none');
        // Using the keyboard while focused shows it.
        await page.keyboard.press('ArrowLeft');
        expect(await outline()).toBe('2px solid rgb(244, 183, 64)');

        // Clicking the page beside the chart takes focus away; Tab brings it back, with the ring.
        await page.mouse.click(1500, 800);
        await expect(chart).not.toBeFocused();
        expect(await outline()).toBe('none');
        await page.keyboard.press('Tab');
        await expect(chart).toBeFocused();
        expect(await outline()).toBe('2px solid rgb(244, 183, 64)');
    });

    test('a key pressed while the chart has focus from a click shows the ring, unless it is a shortcut', async ({ page }) => {
        // The chart decides from the key itself, not from the browser's `:focus-visible`, which Firefox never matches
        // for an element focused by a click. Keys sent by script leave `:focus-visible` alone in every engine, so
        // here the chart's own decision is all that can show the ring.
        await openFixture(page, 'renderer.html');
        const chart = page.getByRole('application', { name: 'Price chart' });
        await page.mouse.click(500, 300);
        await expect(chart).toBeFocused();
        const key = (init: { key: string; ctrlKey?: boolean; metaKey?: boolean }) =>
            chart.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true })), init);
        await key({ key: 'c', ctrlKey: true });
        await key({ key: 'z', metaKey: true });
        expect(await focusRing(chart)).toBe('none');
        await key({ key: 'ArrowLeft' });
        expect(await focusRing(chart)).toBe('2px solid rgb(244, 183, 64)');
        // Losing focus takes it away again.
        await page.mouse.click(1500, 800);
        expect(await focusRing(chart)).toBe('none');
    });

    test('moving to a screen of another pixel density redraws the chart sharp', async ({ page, browser, browserName }) => {
        const chromium = browserName === 'chromium';
        // Only Chrome can change a page's density once it is open (through the DevTools protocol). In the other
        // engines the page is told of the move as a real one tells it: the density changes and the media query
        // for the old one reports `change`. The queries the page makes are kept so that one can be found.
        if (!chromium) {
            await page.addInitScript(() => {
                const queries: MediaQueryList[] = [];
                window.tapeplotMediaQueries = queries;
                const matchMedia = window.matchMedia.bind(window);
                window.matchMedia = (query) => {
                    const list = matchMedia(query);
                    queries.push(list);
                    return list;
                };
            });
        }
        await openFixture(page, 'renderer.html?theme=light');
        const canvasSize = () => canvasPixels(page).then(({ width, height }) => ({ width, height }));
        expect(await canvasSize()).toEqual({ width: 1200, height: 640 });
        if (chromium) {
            // The chart's element keeps its size, so its resize observer stays quiet. Chrome's emulation
            // only re-evaluates media queries when the window size changes as well, so the window grows
            // by one pixel; a real move to another screen needs no such nudge.
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1701, height: 900, deviceScaleFactor: 2, mobile: false });
        } else {
            await page.evaluate(() => {
                const queries = window.tapeplotMediaQueries?.filter((list) => /resolution:\s*1dppx/.test(list.media));
                if (!queries || queries.length === 0) throw new Error('The chart is not watching the screen density');
                Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 2 });
                for (const list of queries) list.dispatchEvent(new Event('change'));
            });
        }
        await expect.poll(canvasSize).toEqual({ width: 2400, height: 1280 });

        // The same pixels as a page that opened on the denser screen. The canvas is compared rather
        // than a screenshot, because Playwright scales screenshots by the density it set itself.
        const dense = await browser.newContext({ viewport: { width: 1700, height: 900 }, deviceScaleFactor: 2 });
        await prepareContext(dense, browserName);
        try {
            const reference = await dense.newPage();
            await openFixture(reference, 'renderer.html?theme=light');
            expect(await canvasPixels(page)).toEqual(await canvasPixels(reference));
        } finally {
            await dense.close();
        }
    });

    test.describe('on a touch screen', () => {
        test.use({ hasTouch: true });

        test('holding a finger still brings up the crosshair, which follows the finger until it lifts', async ({ page }) => {
            await openFixture(page, 'renderer.html?bars=1950');
            await recordEvents(page);
            const touch = await touchScreen(page);
            const before = await visibleRange(page);

            await touch.down({ x: 500, y: 300 });
            await page.waitForTimeout(150);
            expect(
                (await recorded(page)).pointer.filter((event) => event !== null),
                'no crosshair before the hold'
            ).toEqual([]);
            await page.waitForTimeout(350);
            expect((await recorded(page)).pointer.at(-1)).toMatchObject({ pane: 0, x: 500, y: 300 });

            await touch.move([{ x: 640, y: 360 }]);
            const followed = (await recorded(page)).pointer.at(-1);
            expect(followed).toMatchObject({ pane: 0, x: 640, y: 360 });
            expect(followed?.index).toBeCloseTo((await indexAt(page, 640)) ?? Number.NaN, 6);
            expect(await visibleRange(page), 'moving the held finger does not pan').toEqual(before);

            await touch.up();
            const events = await recorded(page);
            expect(events.pointer.at(-1), 'lifting the finger removes the crosshair').toBeNull();
            expect(events.clicks, 'a hold is not a click').toEqual([]);
            expect(events.ranges).toBe(0);
            await page.waitForTimeout(200);
            expect(await visibleRange(page), 'no glide follows a hold').toEqual(before);
        });

        test('a touch drag pans without a crosshair, and a tap clicks', async ({ page }) => {
            await openFixture(page, 'renderer.html?bars=1950');
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 900, to: 1100 }));
            await recordEvents(page);
            const touch = await touchScreen(page);
            const before = await visibleRange(page);
            const spacing = await slotWidth(page);

            await touch.down({ x: 500, y: 300 });
            await touch.move([{ x: 650, y: 300 }], 6);
            await page.waitForTimeout(200);
            await touch.up();
            const dragged = await visibleRange(page);
            expect(dragged.from).toBeCloseTo(before.from - 150 / spacing, 6);
            let events = await recorded(page);
            expect(events.pointer.filter((event) => event !== null)).toEqual([]);
            expect(events.clicks).toEqual([]);

            await touch.down({ x: 400, y: 250 });
            await touch.up();
            events = await recorded(page);
            expect(events.clicks).toHaveLength(1);
            expect(events.clicks[0]).toMatchObject({ pane: 0, x: 400, y: 250 });
            expect(await visibleRange(page)).toEqual(dragged);
        });

        test('a two-finger pinch zooms about the midpoint, and moving both fingers pans', async ({ page }) => {
            await openFixture(page, 'renderer.html?bars=1950');
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 900, to: 1100 }));
            await recordEvents(page);
            const touch = await touchScreen(page);
            const spacing = await slotWidth(page);
            const anchor = (await indexAt(page, 600)) ?? Number.NaN;

            // Spreading the fingers from 200 to 400 pixels apart doubles the slot width; the bar at the midpoint stays put.
            await touch.down({ x: 500, y: 300 }, { x: 700, y: 300 });
            await touch.move([
                { x: 400, y: 300 },
                { x: 800, y: 300 }
            ]);
            expect(await slotWidth(page)).toBeCloseTo(spacing * 2, 6);
            expect(await indexAt(page, 600)).toBeCloseTo(anchor, 6);

            // Moving both fingers 100 pixels to the right carries that bar with them, at the same spacing.
            await touch.move([
                { x: 500, y: 300 },
                { x: 900, y: 300 }
            ]);
            expect(await slotWidth(page)).toBeCloseTo(spacing * 2, 6);
            expect(await indexAt(page, 700)).toBeCloseTo(anchor, 6);

            // Pinching in at an angle zooms out about the new midpoint.
            await touch.move([
                { x: 650, y: 250 },
                { x: 750, y: 350 }
            ]);
            expect(await slotWidth(page)).toBeCloseTo((spacing * 2 * Math.hypot(100, 100)) / 400, 6);
            expect(await indexAt(page, 700)).toBeCloseTo(anchor, 6);

            await touch.up();
            const events = await recorded(page);
            expect(events.clicks, 'a pinch is not a click').toEqual([]);
            expect(
                events.pointer.filter((event) => event !== null),
                'a pinch shows no crosshair'
            ).toEqual([]);

            // At the widest slot width, moving both fingers together pans without the spacing creeping.
            // Chrome moves one finger per event, so moving left the fingers first spread (past the limit)
            // and then close again on every step.
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 1000, to: 1005 }));
            expect(await slotWidth(page)).toBe(64);
            const atLimit = (await indexAt(page, 600)) ?? Number.NaN;
            await touch.down({ x: 500, y: 300 }, { x: 700, y: 300 });
            await touch.move(
                [
                    { x: 200, y: 300 },
                    { x: 400, y: 300 }
                ],
                10
            );
            expect(await slotWidth(page)).toBe(64);
            expect(await indexAt(page, 300)).toBeCloseTo(atLimit, 6);
            await touch.up();
        });

        test('zooming out with the wheel, a pinch or the keys stops where every bar fits; a view zoomed out further stays put', async ({
            page
        }) => {
            await openFixture(page, 'renderer.html?bars=1950');
            // The page opens on every bar, at the spacing a gesture zooms out to and no further.
            const fit = await slotWidth(page);
            const fitted = await visibleRange(page);
            expect(fitted.from).toBeCloseTo(-0.5, 6);
            expect(fitted.to).toBeCloseTo(1949.5, 6);
            await page.mouse.move(600, 300);
            await page.mouse.wheel(0, 600);
            expect(await visibleRange(page)).toEqual(fitted);

            // Zoomed in, then far out again, the wheel stops at that spacing.
            await page.mouse.wheel(0, -600);
            expect(await slotWidth(page)).toBeGreaterThan(fit);
            await page.mouse.wheel(0, 3000);
            expect(await slotWidth(page)).toBe(fit);

            // So do the zoom-out key and fingers pinching in.
            await page.keyboard.press('Tab');
            await expect(page.locator('#chart canvas')).toBeFocused();
            await page.keyboard.press('-');
            expect(await slotWidth(page)).toBe(fit);
            const touch = await touchScreen(page);
            await touch.down({ x: 400, y: 300 }, { x: 800, y: 300 });
            await touch.move([
                { x: 550, y: 300 },
                { x: 650, y: 300 }
            ]);
            expect(await slotWidth(page)).toBe(fit);
            await touch.up();

            // A program may zoom out further. A gesture then never pulls the view in: out leaves it where it is,
            // and in zooms from where it is, as usual.
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: -2000, to: 1949.5 }));
            const wide = await visibleRange(page);
            const narrow = await slotWidth(page);
            expect(narrow).toBeLessThan(fit / 2);
            await page.mouse.move(600, 300);
            await page.mouse.wheel(0, 300);
            expect(await visibleRange(page)).toEqual(wide);
            await touch.down({ x: 400, y: 300 }, { x: 800, y: 300 });
            await touch.move([
                { x: 550, y: 300 },
                { x: 650, y: 300 }
            ]);
            expect(await visibleRange(page)).toEqual(wide);
            await touch.up();
            await page.mouse.wheel(0, -100);
            expect((await slotWidth(page)) / narrow).toBeCloseTo(Math.exp(100 * 0.0015), 6);
        });

        test('nothing fires after the chart is removed', async ({ page }) => {
            const pageErrors: string[] = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            /**
             * Removes the chart, then counts animation frames the page asks for, replays input on the old canvas and
             * says whether anything was reported after the chart was removed. What had been reported is read in the
             * same task as the removal: a glide's next frame could otherwise come between the two.
             */
            const destroyAndProbe = () =>
                page.evaluate(async () => {
                    const viewport = window.tapeplotViewport;
                    const canvas = document.querySelector('#chart canvas');
                    if (!viewport || !(canvas instanceof HTMLCanvasElement)) throw new Error('The page has no chart');
                    const reported = () => {
                        if (!window.tapeplotEvents) throw new Error('Events are not being recorded on this page');
                        return JSON.stringify(window.tapeplotEvents);
                    };
                    const before = reported();
                    let frames = 0;
                    const request = window.requestAnimationFrame.bind(window);
                    window.requestAnimationFrame = (callback) => {
                        frames++;
                        return request(callback);
                    };
                    viewport.destroy();
                    const range = viewport.visibleRange();
                    const at = { clientX: 500, clientY: 300 };
                    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerId: 7, pointerType: 'mouse', button: 0 }));
                    canvas.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: 600, pointerId: 7, pointerType: 'mouse' }));
                    canvas.dispatchEvent(new PointerEvent('pointerup', { ...at, clientX: 600, pointerId: 7, pointerType: 'mouse' }));
                    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerId: 8, pointerType: 'touch' }));
                    canvas.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: -500, cancelable: true }));
                    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
                    canvas.dispatchEvent(new MouseEvent('dblclick', { ...at, clientY: 630 }));
                    await new Promise((resolve) => setTimeout(resolve, 600));
                    window.requestAnimationFrame = request;
                    return {
                        frames,
                        moved: JSON.stringify(viewport.visibleRange()) !== JSON.stringify(range),
                        reportedAfter: reported() !== before
                    };
                });

            // Removed while gliding after a flick.
            await openFixture(page, 'renderer.html?bars=23400');
            await recordEvents(page);
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 20_000, to: 20_400 }));
            await page.mouse.move(400, 300);
            await page.mouse.down();
            await page.mouse.move(700, 300, { steps: 6 });
            await page.mouse.up();
            const gliding = await visibleRange(page);
            await page.waitForTimeout(50);
            expect((await visibleRange(page)).from, 'the flick should glide').toBeLessThan(gliding.from);
            expect(await destroyAndProbe()).toEqual({ frames: 0, moved: false, reportedAfter: false });

            // Removed while a finger is waiting to become a hold.
            await openFixture(page, 'renderer.html');
            await recordEvents(page);
            const touch = await touchScreen(page);
            await touch.down({ x: 500, y: 300 });
            expect(await destroyAndProbe()).toEqual({ frames: 0, moved: false, reportedAfter: false });
            await touch.up();
            expect((await recorded(page)).pointer).toEqual([]);
            expect(pageErrors).toEqual([]);
        });
    });
});

test.describe("The canvas renderer: the chart's chrome", () => {
    for (const [name, query] of [
        ['chrome-tag', ''],
        ['chrome-tag-no-change', '?change=none'],
        ['chrome-tag-host-change', '?change=text'],
        ['chrome-tag-light', '?theme=light'],
        ['chrome-levels', '?view=levels'],
        ['chrome-levels-light', '?view=levels&theme=light'],
        ['chrome-bands-hour', '?view=bands&interval=hour'],
        ['chrome-bands-day', '?view=bands&interval=day'],
        ['chrome-bands-week', '?view=bands&interval=week'],
        ['chrome-bands-day-light', '?view=bands&interval=day&theme=light'],
        ['chrome-ribbons', '?view=ribbons'],
        ['chrome-ribbons-light', '?view=ribbons&theme=light']
    ] as const) {
        test(name, async ({ page }) => {
            await openFixture(page, `chrome.html${query}`);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test.describe('on a high-density screen', () => {
        test.use({ deviceScaleFactor: 2 });
        test('chrome-ribbons-2x', async ({ page }) => {
            await openFixture(page, 'chrome.html?view=ribbons');
            await expect(page.locator('#chart')).toHaveScreenshot('chrome-ribbons-2x.png');
        });
    });
});

test.describe('The canvas renderer with several panes', () => {
    for (const [name, query] of [
        ['panes-day', ''],
        // About three months of one-minute bars: several bars to each pixel, so every series is drawn by pixel column.
        ['panes-quarter', '?bars=23400'],
        ['panes-light', '?theme=light'],
        ['panes-log', '?scale=log&bars=1950'],
        ['panes-percent', '?scale=percent']
    ] as const) {
        test(name, async ({ page }) => {
            await openFixture(page, `panes.html${query}`);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test('panes-crosshair', async ({ page }) => {
        await openFixture(page, 'panes.html');
        // In the RSI pane: the horizontal line and price tag show there only, on its 0 to 100 scale.
        await page.mouse.move(600, 470);
        await expect(page.locator('#chart')).toHaveScreenshot('panes-crosshair.png');
    });

    test.describe('on a high-density screen', () => {
        test.use({ deviceScaleFactor: 2 });
        test('panes-day-2x', async ({ page }) => {
            await openFixture(page, 'panes.html');
            await expect(page.locator('#chart')).toHaveScreenshot('panes-day-2x.png');
        });
    });

    test('panes are added below and removed, and their space is shared by weight', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const before = await canvasPixels(page);
        const sizes = await paneSizes(page);
        expect(sizes).toHaveLength(4);
        // The panes and the three gaps between them fill the height above the 26 pixel time axis.
        expect(sizes.reduce((sum, size) => sum + size.height, 0) + 3 * CHROME.paneGap).toBe(640 - 26);
        for (const size of sizes) expect(size.width).toBe(sizes[0]?.width);
        expect(sizes[1]!.height / sizes[0]!.height).toBeCloseTo(0.22, 1);

        const after = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const pane = viewport.addPane(0.5);
            viewport.addLine(pane, { color: '#FF00FF', width: 2 }).setValues([110, 120, 115]);
            const added = { pane, count: viewport.paneCount(), heights: viewport.paneSizes().map((size) => size.height) };
            viewport.removePane(1);
            return { added, count: viewport.paneCount(), heights: viewport.paneSizes().map((size) => size.height) };
        });
        expect(after.added.pane).toBe(4);
        expect(after.added.count).toBe(5);
        expect(after.added.heights[4]! / after.added.heights[0]!).toBeCloseTo(0.5, 1);
        expect(after.count).toBe(4);
        // The pane that was added last is now pane 3, below the RSI and MACD panes.
        expect(after.heights[3]! / after.heights[0]!).toBeCloseTo(0.5, 1);

        // Putting the panes back as they were draws the same chart, pixel for pixel.
        await openFixture(page, 'panes.html');
        await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const pane = viewport.addPane(0.5);
            viewport.addLine(pane, { color: '#FF00FF', width: 2 }).setValues([300, 320]);
            viewport.removePane(pane);
        });
        expect(await canvasPixels(page)).toEqual(before);
    });

    test('a live value redraws the series and refits its pane; a fixed range holds still', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const result = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const pane = viewport.addPane(0.3);
            const line = viewport.addLine(pane, { color: '#FF00FF', width: 2 });
            line.setValues(Array.from({ length: 390 }, (_, i) => 10 + Math.sin(i / 20)));
            const fitted = viewport.priceScale(pane);
            line.setValue(389, 50);
            const live = viewport.priceScale(pane);
            line.setValue(450, 70);
            // A value beyond the last bar is kept, but is out of view and does not move the scale.
            const beyond = viewport.priceScale(pane);
            // RSI's pane is fixed at 0 to 100 until it is set back to fit its values.
            const fixed = viewport.priceScale(2);
            const options = viewport.priceScaleOptions(2);
            viewport.setPriceScale(2, { range: 'auto' });
            const auto = viewport.priceScale(2);
            return { fitted, live, beyond, fixed, options, auto };
        });
        expect(result.fitted?.max).toBeLessThan(12);
        expect(result.live?.max).toBeGreaterThan(50);
        expect(result.beyond).toEqual(result.live);
        expect(result.fixed).toEqual({ mode: 'linear', min: 0, max: 100, base: 0 });
        expect(result.options).toEqual({ mode: 'linear', range: { min: 0, max: 100 }, fitScene: true, decimals: 0 });
        expect(result.auto?.min).toBeGreaterThan(0);
        expect(result.auto?.max).toBeLessThan(100);
    });

    for (const [form, bars, gap] of [
        ['exact', 390, [150, 200]],
        ['pixel-column', 23_400, [9_000, 12_000]]
    ] as const) {
        test(`a gap breaks a line rather than bridging it (${form} form)`, async ({ page }) => {
            await openFixture(page, `panes.html?bars=${bars}`);
            const [gapStart, gapEnd] = gap;
            const probe = await page.evaluate(
                ({ count, start, end }) => {
                    const viewport = window.tapeplotViewport;
                    if (!viewport) throw new Error('The page did not publish its viewport');
                    const pane = viewport.addPane(0.3);
                    viewport.setPriceScale(pane, { range: { min: 0, max: 200 } });
                    const values = Array.from({ length: count }, (_, i) => (i >= start && i <= end ? Number.NaN : 100));
                    viewport.addLine(pane, { color: '#FF00FF', width: 2 }).setValues(values);
                    const top = viewport.paneTop(pane);
                    const coordinates = viewport.coordinates(pane);
                    const y = top + Math.round(coordinates.priceToY(100) ?? Number.NaN);
                    const frame = viewport.captureFrame();
                    const ctx = frame.getContext('2d');
                    if (!ctx) throw new Error('The captured frame has no 2D context');
                    /** Whether the line's color is in the three pixels about this bar's center, on the line's row. */
                    const lineAt = (index: number): boolean => {
                        const x = Math.round(coordinates.indexToX(index) ?? Number.NaN);
                        const { data } = ctx.getImageData(x - 1, y - 1, 3, 3);
                        for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 1]! < 80 && data[i + 2]! > 200) return true;
                        return false;
                    };
                    return {
                        before: lineAt(start - 40 * (count / 390)),
                        inGap: [0.25, 0.5, 0.75].map((t) => lineAt(start + (end - start) * t)),
                        after: lineAt(end + 40 * (count / 390))
                    };
                },
                { count: bars, start: gapStart, end: gapEnd }
            );
            expect(probe).toEqual({ before: true, inGap: [false, false, false], after: true });
        });
    }

    test('auto-fit takes in the scene, unless the pane is told not to', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const scale = () => page.evaluate(() => window.tapeplotViewport?.priceScale(0) ?? null);
        const without = await scale();
        // The scene is built by the page's own copy of the core, as the dev server serves it to the chart;
        // the script is a string because the test runner would otherwise rewrite the import for Node.
        await page.evaluate(`import('/packages/core/src/index.ts').then((core) =>
            window.tapeplotViewport.setScene(0, core.buildScene([
                { kind: 'marker', at: { index: 200, price: 400 }, shape: 'circle', radius: 4, fill: '#FF00FF' }
            ]))
        )`);
        const withScene = await scale();
        await page.evaluate(() => window.tapeplotViewport?.setPriceScale(0, { fitScene: false }));
        const scales = { without, withScene, switchedOff: await scale() };
        expect(scales.without?.max).toBeLessThan(340);
        expect(scales.withScene?.max).toBeGreaterThan(400);
        expect(scales.switchedOff).toEqual(scales.without);
    });

    test('a log pane holding anything at or below zero is drawn linear, and in log again once it holds nothing of the kind', async ({
        page
    }) => {
        await openFixture(page, 'panes.html');
        const modes = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            /** The mode pane `index` asks for and the mode it is drawn in after `action`, which must not throw. */
            const after = (index: number, action: () => void): [string, string | undefined] => {
                action();
                return [viewport.priceScaleOptions(index).mode, viewport.priceScale(index)?.mode];
            };
            const line = viewport.addLine(0, { color: '#FF00FF', width: 1 });
            const state = {
                // The volume histogram stands on zero, and MACD's histogram goes below it.
                volume: after(1, () => viewport.setPriceScale(1, { mode: 'log' })),
                macd: after(3, () => viewport.setPriceScale(3, { mode: 'log' })),
                main: after(0, () => viewport.setPriceScale(0, { mode: 'log' })),
                value: after(0, () => line.setValues([330, -1])),
                positive: after(0, () => line.setValues([330, 331]))
            };
            const level = viewport.addLevel(0, { price: 0, color: '#FF00FF', style: 'solid' });
            const atLevel: [string, string | undefined] = [viewport.priceScaleOptions(0).mode, viewport.priceScale(0)?.mode];
            return { ...state, level: atLevel, removed: after(0, () => level.remove()) };
        });
        expect(modes).toEqual({
            volume: ['log', 'linear'],
            macd: ['log', 'linear'],
            main: ['log', 'log'],
            value: ['log', 'linear'],
            positive: ['log', 'log'],
            level: ['log', 'linear'],
            removed: ['log', 'log']
        });
    });

    test('hover and click report the pane under the pointer, in that pane’s own coordinates', async ({ page }) => {
        await openFixture(page, 'panes.html');
        await recordEvents(page);
        const { tops } = await layout(page);
        const rsiY = tops[2]! + 20;
        await page.mouse.move(600, rsiY);
        // In the gap between the main pane and the volume pane, the pointer is over no pane.
        await page.mouse.move(600, tops[1]! - 1);
        const macdY = tops[3]! + 10;
        await page.mouse.click(300, macdY);
        const events = await recorded(page);
        const price = await page.evaluate((y) => window.tapeplotViewport?.coordinates(2).yToPrice(y) ?? null, 20);
        expect(events.pointer[0]).toMatchObject({ pane: 2, x: 600, y: 20 });
        expect(events.pointer[0]?.price).toBeCloseTo(price ?? Number.NaN, 9);
        expect(events.pointer[1]).toBeNull();
        expect(events.clicks).toHaveLength(1);
        expect(events.clicks[0]).toMatchObject({ pane: 3, x: 300, y: 10 });
    });

    test('handles throw once their series, their pane or the viewport is gone', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const messages = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const attempt = (action: () => unknown): string => {
                try {
                    action();
                    return 'no error';
                } catch (error) {
                    return error instanceof Error ? error.message : String(error);
                }
            };
            const removed = viewport.addLine(0, { color: '#FF00FF', width: 1 });
            removed.remove();
            const pane = viewport.addPane(0.3);
            const coordinates = viewport.coordinates(pane);
            const histogram = viewport.addHistogram(pane, { colors: { by: 'single', color: '#FF00FF' } });
            const level = viewport.addLevel(pane, { price: 1, color: '#FF00FF', style: 'dashed' });
            viewport.removePane(pane);
            const range = viewport.addRange(0, { fill: '#FF00FF' });
            const results = {
                series: attempt(() => removed.setValues([1])),
                paneSeries: attempt(() => histogram.setValue(0, 1)),
                paneLevel: attempt(() => level.remove()),
                paneCoordinates: attempt(() => coordinates.priceToY(1)),
                paneGone: attempt(() => viewport.coordinates(pane)),
                unknownPane: attempt(() => viewport.addLine(9, { color: '#FF00FF', width: 1 }))
            };
            viewport.destroy();
            return {
                ...results,
                destroyed: attempt(() => range.setValues([2], [1])),
                destroyedViewport: attempt(() => viewport.addPane(1))
            };
        });
        expect(messages).toEqual({
            series: 'This line series has been removed',
            paneSeries: 'The pane of this histogram series has been removed',
            paneLevel: 'The pane of this level line has been removed',
            paneCoordinates: 'This pane has been removed',
            paneGone: 'Pane 4 does not exist; the chart has 4 panes, from 0 up',
            unknownPane: 'Pane 9 does not exist; the chart has 4 panes, from 0 up',
            destroyed: 'This viewport has been destroyed',
            destroyedViewport: 'This viewport has been destroyed'
        });
    });
});

test.describe('The canvas renderer: scales, separators, sessions, linked charts and the keyboard crosshair', () => {
    test('dragging a price axis stretches that pane’s scale about its middle and holds it there', async ({ page }) => {
        await openFixture(page, 'panes.html');
        await recordEvents(page);
        const { axisX, tops, sizes } = await layout(page);
        const before = await priceScale(page, 0);
        const range = await visibleRange(page);
        const middle = tops[0]! + sizes[0]!.height / 2;
        // Begun off the middle and dragged 50 pixels up: the scale stretches about the middle all the same.
        await page.mouse.move(axisX, middle + 40);
        expect(await cursor(page)).toBe('ns-resize');
        await page.mouse.down();
        await page.mouse.move(axisX, middle - 10, { steps: 5 });
        await page.mouse.up();
        const after = await priceScale(page, 0);
        expect((before.max - before.min) / (after.max - after.min)).toBeCloseTo(Math.exp(50 * 0.005), 6);
        expect((after.min + after.max) / 2).toBeCloseTo((before.min + before.max) / 2, 6);
        expect((await scaleOptions(page, 0)).range).toEqual({ min: after.min, max: after.max });
        expect(await visibleRange(page)).toEqual(range);
        const { scales, pointer } = await recorded(page);
        expect(scales.length).toBeGreaterThan(0);
        for (const change of scales) expect(change.pane).toBe(0);
        expect(scales.at(-1)?.options.range).toEqual({ min: after.min, max: after.max });
        // The other panes keep auto-fitting.
        for (const pane of [1, 3]) expect((await scaleOptions(page, pane)).range).toBe('auto');
        // Over the axis there is no crosshair to report.
        expect(pointer.filter((event) => event !== null)).toEqual([]);
    });

    test('a drag in a pane with a fixed range moves its scale with the pointer; in an auto pane it only pans time', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=1950');
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 900, to: 1100 }));
        await recordEvents(page);
        const { tops, sizes } = await layout(page);
        const spacing = await slotWidth(page);
        const rsiMiddle = tops[2]! + sizes[2]!.height / 2;
        await page.mouse.move(500, rsiMiddle);
        expect(await cursor(page)).toBe('crosshair');
        await page.mouse.down();
        await page.mouse.move(600, rsiMiddle + 30, { steps: 5 });
        await page.waitForTimeout(200);
        await page.mouse.up();
        // Content follows the pointer down, so the 0 to 100 scale moves up by 30 pixels' worth.
        const shift = (30 / sizes[2]!.height) * 100;
        const rsi = await priceScale(page, 2);
        expect(rsi.min).toBeCloseTo(shift, 6);
        expect(rsi.max).toBeCloseTo(100 + shift, 6);
        expect((await scaleOptions(page, 2)).range).toEqual({ min: rsi.min, max: rsi.max });
        expect((await visibleRange(page)).from).toBeCloseTo(900 - 100 / spacing, 6);
        const changes = (await recorded(page)).scales;
        expect(changes.length).toBeGreaterThan(0);
        for (const change of changes) expect(change.pane).toBe(2);

        // The volume pane fits itself: dragging it pans time and leaves its scale to auto-fit.
        const volumeMiddle = tops[1]! + sizes[1]!.height / 2;
        const scalesBefore = (await recorded(page)).scales.length;
        const from = (await visibleRange(page)).from;
        await page.mouse.move(500, volumeMiddle);
        await page.mouse.down();
        await page.mouse.move(450, volumeMiddle + 30, { steps: 5 });
        await page.waitForTimeout(200);
        await page.mouse.up();
        expect((await scaleOptions(page, 1)).range).toBe('auto');
        expect((await visibleRange(page)).from).toBeCloseTo(from + 50 / spacing, 6);
        expect((await recorded(page)).scales).toHaveLength(scalesBefore);
    });

    test('a double click on a price axis fits that pane again; on the time axis it still shows every bar', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const { axisX, tops, sizes } = await layout(page);
        const fitted = await priceScale(page, 0);
        const middle = tops[0]! + sizes[0]!.height / 2;
        await page.mouse.move(axisX, middle);
        await page.mouse.down();
        await page.mouse.move(axisX, middle + 60, { steps: 4 });
        await page.mouse.up();
        expect((await scaleOptions(page, 0)).range).not.toBe('auto');
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 100, to: 200 }));
        await recordEvents(page);
        await page.mouse.dblclick(axisX, middle);
        expect((await scaleOptions(page, 0)).range).toBe('auto');
        expect((await recorded(page)).scales.at(-1)).toMatchObject({ pane: 0, options: { range: 'auto' } });
        // Only the scale is fitted, to the bars in view; the time range stays.
        expect(await visibleRange(page)).toEqual({ from: 100, to: 200 });
        await page.mouse.dblclick(600, 627);
        const all = await visibleRange(page);
        expect(all.from).toBeCloseTo(-0.5, 6);
        expect(all.to).toBeCloseTo(389.5, 6);
        expect(await priceScale(page, 0)).toEqual(fitted);
    });

    test('a log pane survives drags taken to extremes, and stops at limits it can still draw', async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openFixture(page, 'panes.html?scale=log&bars=1950');
        const fitted = await priceScale(page, 0);
        const { axisX, tops, sizes } = await layout(page);
        // Clear of the separator below the pane, which a drag beginning within three pixels of would move.
        const top = tops[0]! + 10;
        const bottom = tops[0]! + sizes[0]!.height - 10;
        const drag = async (x: number, fromY: number, toY: number) => {
            await page.mouse.move(x, fromY);
            await page.mouse.down();
            await page.mouse.move(x, toY, { steps: 4 });
            await page.waitForTimeout(50);
            await page.mouse.up();
        };
        const expectDrawable = (scale: PriceScale) => {
            expect(scale.mode).toBe('log');
            expect(Number.isFinite(scale.min) && Number.isFinite(scale.max)).toBe(true);
            expect(scale.min).toBeGreaterThanOrEqual(1e-10 * (1 - 1e-9));
            expect(scale.max).toBeLessThanOrEqual(1e15 * (1 + 1e-9));
            expect(scale.max).toBeGreaterThan(scale.min);
        };
        // Stretched until it can stretch no more: a millionth of its price tall.
        for (let i = 0; i < 12; i++) await drag(axisX, bottom, top);
        const narrowest = await priceScale(page, 0);
        expectDrawable(narrowest);
        expect(Math.log(narrowest.max / narrowest.min)).toBeCloseTo(1e-6, 12);
        // Squeezed until it can squeeze no more, then dragged up and down as far as it goes.
        for (let i = 0; i < 12; i++) await drag(axisX, top, bottom);
        expectDrawable(await priceScale(page, 0));
        for (let i = 0; i < 6; i++) await drag(500, top, bottom);
        expectDrawable(await priceScale(page, 0));
        for (let i = 0; i < 6; i++) await drag(500, bottom, top);
        expectDrawable(await priceScale(page, 0));
        expect(errors).toEqual([]);
        await page.mouse.dblclick(axisX, top + 50);
        expect(await priceScale(page, 0)).toEqual(fitted);
    });

    test('a flick that began on an axis or a separator does not glide', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=23400');
        const { axisX, tops } = await layout(page);
        const flick = async (fromX: number, y: number, toX: number) => {
            await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 20_000, to: 20_400 }));
            await page.mouse.move(fromX, y);
            await page.mouse.down();
            await page.mouse.move(toX, y, { steps: 6 });
            await page.mouse.up();
            const atRelease = await visibleRange(page);
            await page.waitForTimeout(300);
            return { atRelease, after: await visibleRange(page) };
        };
        // The same flick started in a pane glides on, so the flicks below are fast enough to glide.
        const inPane = await flick(400, 100, 700);
        expect(inPane.after.from).toBeLessThan(inPane.atRelease.from);
        for (const [where, x, y, toX] of [
            ['price axis', axisX, 100, axisX - 300],
            ['separator', 400, tops[1]! - 1, 700],
            ['time axis', 400, 627, 700]
        ] as const) {
            const result = await flick(x, y, toX);
            expect(result.after, where).toEqual(result.atRelease);
        }
    });

    test('the wheel over a price axis zooms that pane’s scale about the pointer; over a pane it zooms time', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const { axisX, tops } = await layout(page);
        const before = await priceScale(page, 0);
        const range = await visibleRange(page);
        const priceAt = (y: number) => page.evaluate((at) => window.tapeplotViewport?.coordinates(0).yToPrice(at) ?? null, y);
        const anchor = await priceAt(100);
        await page.mouse.move(axisX, tops[0]! + 100);
        await page.mouse.wheel(0, -300);
        const after = await priceScale(page, 0);
        expect(after.max - after.min).toBeLessThan(before.max - before.min);
        expect(await priceAt(100)).toBeCloseTo(anchor ?? Number.NaN, 6);
        expect((await scaleOptions(page, 0)).range).toEqual({ min: after.min, max: after.max });
        expect(await visibleRange(page)).toEqual(range);
        await page.mouse.move(600, tops[0]! + 100);
        await page.mouse.wheel(0, -300);
        const zoomed = await visibleRange(page);
        expect(zoomed.to - zoomed.from).toBeLessThan(range.to - range.from);
        expect(await priceScale(page, 0)).toEqual(after);
    });

    test('dragging a separator moves height between the two panes, never below the minimum', async ({ page }) => {
        await openFixture(page, 'panes.html');
        await recordEvents(page);
        const { tops, sizes } = await layout(page);
        const weights = await page.evaluate(() => window.tapeplotViewport?.paneWeights() ?? []);
        const separator = tops[2]! - 1;
        await page.mouse.move(600, separator + 2);
        expect(await cursor(page)).toBe('row-resize');
        const drag = async (dy: number) => {
            await page.mouse.move(600, separator);
            await page.mouse.down();
            await page.mouse.move(600, separator + dy, { steps: 4 });
            // The pointer has left the separator, but the drag keeps its cursor.
            expect(await cursor(page)).toBe('row-resize');
            await page.mouse.up();
        };
        await drag(30);
        const moved = await paneSizes(page);
        expect(moved.map((size) => size.height)).toEqual([
            sizes[0]!.height,
            sizes[1]!.height + 30,
            sizes[2]!.height - 30,
            sizes[3]!.height
        ]);
        const read = await page.evaluate(() => window.tapeplotViewport?.paneWeights() ?? []);
        expect(read[0]).toBe(weights[0]!);
        expect(read[3]).toBe(weights[3]!);
        expect(read[1]! + read[2]!).toBeCloseTo(weights[1]! + weights[2]!, 12);
        const { resizes } = await recorded(page);
        expect(resizes.length).toBeGreaterThan(0);
        expect(resizes.at(-1)?.weights).toEqual(read);

        // Far past either pane's minimum, but inside the page: Playwright's Firefox does not deliver a mouse move
        // beyond the viewport's edge where it was sent (measured: dropped, or delivered at y = -85 instead of 929).
        await openFixture(page, 'panes.html');
        await drag(400);
        expect((await paneSizes(page))[2]!.height).toBe(32);
        await openFixture(page, 'panes.html');
        await drag(-400);
        expect((await paneSizes(page))[1]!.height).toBe(32);
        expect((await paneSizes(page))[0]!.height).toBe(sizes[0]!.height);
    });

    for (const [name, query] of [
        // One day of extended-hours bars: pre-market and after-hours shaded either side of the regular session.
        ['panes-sessions-day', '?hours=extended&bars=960&sessions=us'],
        // Three months: many sessions to each pixel column, merged column by column.
        ['panes-sessions-quarter', '?hours=extended&bars=57600&sessions=us'],
        ['panes-day-lines', '?hours=extended&bars=2880&sessions=us&dayLines=on']
    ] as const) {
        test(name, async ({ page }) => {
            await openFixture(page, `panes.html${query}`);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test('panes-sessions-dst', async ({ page }) => {
        await openFixture(page, 'panes.html?hours=extended&bars=7680&sessions=us&dayLines=on');
        // Friday 8 and Monday 11 March 2024, either side of New York's change to summer time: the shading
        // follows New York's clock, so both days look alike although their bars open an hour apart in UTC.
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 3839.5, to: 5759.5 }));
        await expect(page.locator('#chart')).toHaveScreenshot('panes-sessions-dst.png');
    });

    test('daily bars are never shaded, whatever the calendar', async ({ page }) => {
        await openFixture(page, 'panes.html?interval=day&bars=390');
        const plain = await canvasPixels(page);
        await openFixture(page, 'panes.html?interval=day&bars=390&sessions=us&dayLines=on');
        expect(await canvasPixels(page)).toEqual(plain);
    });

    test.describe('on a screen of one and a half pixels to the point', () => {
        test.use({ deviceScaleFactor: 1.5 });
        test('panes-crosshair-over-level-1.5x', async ({ page }) => {
            await openFixture(page, 'panes.html');
            const { tops } = await layout(page);
            const level = await page.evaluate(() => window.tapeplotViewport?.coordinates(2).priceToY(70) ?? null);
            // Close enough to the 70 level that the crosshair's price tag covers most of the level's tag.
            await page.mouse.move(600, tops[2]! + (level ?? Number.NaN) + 6.5);
            await expect(page.locator('#chart')).toHaveScreenshot('panes-crosshair-over-level-1.5x.png');
        });
    });

    test('linked-crosshair', async ({ page }) => {
        await openFixture(page, 'linked.html');
        await page.mouse.move(700, 150);
        await expect(page.locator('#chart')).toHaveScreenshot('linked-crosshair.png');
    });

    for (const [interval, query] of [
        ['the same interval', '?lower=1'],
        ['different intervals', '']
    ] as const) {
        test(`hovering one linked chart marks the bar of the same time on the other, without echo (${interval})`, async ({ page }) => {
            await openFixture(page, `linked.html${query}`);
            await recordLinkedPointers(page);
            const restUpper = await chartPixels(page, 0);
            const restLower = await chartPixels(page, 1);
            await page.mouse.move(700, 150);
            // The lower chart marks the bar that holds the time of the upper chart's bar under the pointer.
            const expected = await page.evaluate((x) => {
                const [upper, lower] = window.tapeplotViewports ?? [];
                if (!upper || !lower) throw new Error('The page did not publish both viewports');
                const index = upper.coordinates(0).xToIndex(x);
                const time = index === null ? null : upper.indexToTime(Math.round(index));
                const target = time === null ? null : lower.timeToIndex(time);
                return target === null ? null : lower.coordinates(0).indexToX(Math.floor(target));
            }, 700);
            // The line is drawn on the device pixel nearest the bar's center.
            expect(await markedColumn(page, 1, restLower.pixels)).toBe(Math.round(expected ?? Number.NaN));
            const events = await linkedPointers(page);
            expect(events.upper.length).toBeGreaterThan(0);
            expect(events.lower).toEqual([]);
            // Leaving the chart clears the mark on the other.
            await page.mouse.move(1250, 700);
            expect((await chartPixels(page, 1)).digest).toBe(restLower.digest);
            // And the other way about.
            await page.mouse.move(400, 450);
            expect((await chartPixels(page, 0)).digest).not.toBe(restUpper.digest);
            expect((await linkedPointers(page)).upper.at(-1)).toBeNull();
            await page.mouse.move(1250, 700);
            expect((await chartPixels(page, 0)).digest).toBe(restUpper.digest);
        });
    }

    test('the keyboard crosshair on one linked chart is marked on the other; undoing the link clears it', async ({ page }) => {
        await openFixture(page, 'linked.html');
        const rest = await chartPixels(page, 1);
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        const marked = await chartPixels(page, 1);
        expect(marked.digest).not.toBe(rest.digest);
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Escape');
        expect((await chartPixels(page, 1)).digest).toBe(rest.digest);
        await page.keyboard.press('Enter');
        expect((await chartPixels(page, 1)).digest).not.toBe(rest.digest);
        await page.evaluate(() => window.tapeplotUnlink?.());
        expect((await chartPixels(page, 1)).digest).toBe(rest.digest);
        await page.keyboard.press('ArrowLeft');
        expect((await chartPixels(page, 1)).digest).toBe(rest.digest);
    });

    test('linked charts of one interval can keep their visible ranges in step, without echo', async ({ page }) => {
        await openFixture(page, 'linked.html?lower=1&range=linked');
        const ranges = () =>
            page.evaluate(() => {
                const [upper, lower] = window.tapeplotViewports ?? [];
                if (!upper || !lower) throw new Error('The page did not publish both viewports');
                return { upper: upper.visibleRange(), lower: lower.visibleRange() };
            });
        await page.evaluate(() => {
            const counts = { upper: 0, lower: 0 };
            window.tapeplotRangeCounts = counts;
            const [upper, lower] = window.tapeplotViewports ?? [];
            upper?.on('visibleRangeChange', () => counts.upper++);
            lower?.on('visibleRangeChange', () => counts.lower++);
            upper?.setVisibleRange({ from: 200, to: 600 });
        });
        let current = await ranges();
        expect(current.lower).toEqual(current.upper);
        expect(current.upper).toEqual({ from: 200, to: 600 });
        expect(await page.evaluate(() => window.tapeplotRangeCounts)).toEqual({ upper: 1, lower: 1 });
        // The wheel on the lower chart moves the upper one too.
        await page.mouse.move(600, 450);
        await page.mouse.wheel(0, -300);
        current = await ranges();
        expect(current.upper?.from).toBeCloseTo(current.lower?.from ?? Number.NaN, 9);
        expect(current.upper?.to).toBeCloseTo(current.lower?.to ?? Number.NaN, 9);
        await page.evaluate(() => window.tapeplotUnlink?.());
        await page.evaluate(() => window.tapeplotViewports?.[0]?.setVisibleRange({ from: 10, to: 20 }));
        expect((await ranges()).lower).toEqual(current.lower);
    });

    test('Enter inspects the chart from the keyboard: left and right step the crosshair a bar, Escape leaves', async ({ page }) => {
        await openFixture(page, 'panes.html');
        await recordEvents(page);
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 100, to: 200 }));
        await page.keyboard.press('Tab');
        await expect(page.locator('#chart canvas')).toBeFocused();
        const press = async (key: string) => {
            await page.keyboard.press(key);
            const events = await recorded(page);
            return { prevented: events.keys.at(-1)?.prevented, pointer: events.pointer.at(-1), range: await visibleRange(page) };
        };
        // Escape does nothing outside inspect mode, and is left to the page.
        expect((await press('Escape')).prevented).toBe(false);
        // The crosshair starts on the newest bar wholly in view, at its close in the main pane.
        const start = await press('Enter');
        expect(start.prevented).toBe(true);
        expect(start.pointer).toMatchObject({ pane: 0, index: 199 });
        const y = start.pointer?.y ?? Number.NaN;
        expect(start.pointer?.price).toBeCloseTo(
            (await page.evaluate((at) => window.tapeplotViewport?.coordinates(0).yToPrice(at) ?? null, y)) ?? Number.NaN,
            9
        );
        expect(start.range).toEqual({ from: 100, to: 200 });
        expect((await press('ArrowLeft')).pointer).toMatchObject({ index: 198 });
        expect((await press('ArrowRight')).pointer).toMatchObject({ index: 199 });
        // Stepping past the edge scrolls just far enough to keep the bar in view.
        const past = await press('Shift+ArrowRight');
        expect(past.pointer).toMatchObject({ index: 200 });
        expect(past.range.to).toBeCloseTo(200.5, 9);
        expect(past.range.to - past.range.from).toBeCloseTo(100, 9);
        const oldest = await press('Home');
        expect(oldest.pointer).toMatchObject({ index: 0 });
        expect(oldest.range.from).toBeCloseTo(-0.5, 9);
        expect((await press('ArrowLeft')).pointer).toMatchObject({ index: 0 });
        const newest = await press('End');
        expect(newest.pointer).toMatchObject({ index: 389 });
        expect(newest.range.to).toBeCloseTo(389.5, 9);
        // Escape leaves inspect mode, and the keys move the view again.
        const left = await press('Escape');
        expect(left.prevented).toBe(true);
        expect(left.pointer).toBeNull();
        const spacing = await slotWidth(page);
        const width = await page.evaluate(() => window.tapeplotViewport?.coordinates(0).size().width ?? null);
        const panned = await press('ArrowLeft');
        expect(panned.range.from - left.range.from).toBeCloseTo((-0.25 * (width ?? Number.NaN)) / spacing, 6);
        // Enter toggles; with the pointer over the chart the crosshair starts on the pointer's bar.
        await page.mouse.move(600, 100);
        const hovered = (await recorded(page)).pointer.at(-1);
        const fromPointer = await press('Enter');
        expect(fromPointer.pointer).toMatchObject({ pane: 0, index: Math.round(hovered?.index ?? Number.NaN) });
        expect((await press('Enter')).pointer).toBeNull();
        expect((await recorded(page)).clicks).toEqual([]);
    });
});

test.describe('The canvas renderer: pane order, series order, themes and frames', () => {
    test('a pane moved away and back, and series reordered and put back, draw the same picture', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const before = await chartPixels(page, 0);
        const moved = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            // The volume pane goes to the bottom; RSI and MACD move up one.
            viewport.movePane(1, 3);
            return viewport.paneWeights();
        });
        expect(moved).toEqual([1, 0.26, 0.26, 0.22]);
        expect((await chartPixels(page, 0)).digest).not.toBe(before.digest);
        await page.evaluate(() => window.tapeplotViewport?.movePane(3, 1));
        expect((await chartPixels(page, 0)).digest).toBe(before.digest);

        await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const pane = viewport.addPane(0.3);
            const under = viewport.addLine(pane, { color: '#FF00FF', width: 6 });
            const over = viewport.addLine(pane, { color: '#00FFFF', width: 6 });
            under.setValues([1, 2, 3, 4]);
            over.setValues([1, 2, 3, 4]);
            window.tapeplotOrder = { under, over, pane };
        });
        const added = await chartPixels(page, 0);
        await page.evaluate(() => {
            const order = window.tapeplotOrder;
            if (!order) throw new Error('No series to order');
            window.tapeplotViewport?.setSeriesOrder(order.pane, [order.over, order.under]);
        });
        expect((await chartPixels(page, 0)).digest).not.toBe(added.digest);
        await page.evaluate(() => {
            const order = window.tapeplotOrder;
            if (!order) throw new Error('No series to order');
            window.tapeplotViewport?.setSeriesOrder(order.pane, [order.under, order.over]);
        });
        expect((await chartPixels(page, 0)).digest).toBe(added.digest);
    });

    test('paneTop gives where each pane starts: below the panes above it and the gaps between them', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const { tops, sizes } = await layout(page);
        expect(tops).toEqual(sizes.map((_, pane) => sizes.slice(0, pane).reduce((sum, size) => sum + size.height + CHROME.paneGap, 0)));
    });

    test('a theme changed and changed back draws the same picture, and draw is reported once a frame', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const before = await chartPixels(page, 0);
        const draws = await page.evaluate(async (light) => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            let count = 0;
            viewport.on('draw', () => count++);
            const frames = (n: number): Promise<void> =>
                new Promise((resolve) => {
                    const step = (left: number): void => {
                        if (left === 0) resolve();
                        else requestAnimationFrame(() => step(left - 1));
                    };
                    step(n);
                });
            await frames(3);
            const idle = count;
            viewport.setTheme(light);
            viewport.setVisibleRange({ from: 10, to: 200 });
            await frames(3);
            return { idle, changed: count - idle };
        }, lightTheme);
        // Nothing changed, nothing was drawn; two changes in one frame are drawn once.
        expect(draws).toEqual({ idle: 0, changed: 1 });
        await page.evaluate((dark) => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            viewport.setTheme(dark);
            viewport.setVisibleRange({ from: -0.5, to: 389.5 });
        }, darkTheme);
        expect((await chartPixels(page, 0)).digest).toBe(before.digest);
    });
});

declare global {
    interface Window {
        tapeplotOrder?: { under: SeriesHandle<unknown>; over: SeriesHandle<unknown>; pane: number };
        /** Every media query the page made, kept where a test tells the page its screen density changed. */
        tapeplotMediaQueries?: MediaQueryList[];
    }
}

test.describe('@tapeplot/react', () => {
    test('the React page draws the panes-day picture, pixel for pixel', async ({ page }) => {
        await openFixture(page, 'panes.html');
        const imperative = await canvasPixels(page);
        await openFixture(page, 'react.html');
        expect(await canvasPixels(page)).toEqual(imperative);
        await expect(page.locator('#chart')).toHaveScreenshot('panes-day.png');
    });

    test('a series and a pane hidden and shown again through React state, and panes reordered and put back, draw the same picture', async ({
        page
    }) => {
        await openFixture(page, 'react.html');
        const before = await chartPixels(page, 0);

        await onReactPage(page, { show: 'sma', shown: false });
        expect((await chartPixels(page, 0)).digest).not.toBe(before.digest);
        await onReactPage(page, { show: 'sma', shown: true });
        expect((await chartPixels(page, 0)).digest).toBe(before.digest);

        await onReactPage(page, { show: 'volume', shown: false });
        expect(await paneSizes(page)).toHaveLength(3);
        await onReactPage(page, { show: 'volume', shown: true });
        expect((await chartPixels(page, 0)).digest).toBe(before.digest);

        await onReactPage(page, { macdFirst: true });
        expect((await chartPixels(page, 0)).digest).not.toBe(before.digest);
        await onReactPage(page, { macdFirst: false });
        expect((await chartPixels(page, 0)).digest).toBe(before.digest);
        await expect(page.locator('#chart')).toHaveScreenshot('panes-day.png');
    });

    test('switching the theme through props draws the light picture, and back the dark one', async ({ page }) => {
        await openFixture(page, 'react.html');
        await onReactPage(page, { light: true });
        await expect(page.locator('#chart')).toHaveScreenshot('panes-light.png');
        await onReactPage(page, { light: false });
        await expect(page.locator('#chart')).toHaveScreenshot('panes-day.png');
        // Starting light draws the same light picture.
        await openFixture(page, 'react.html?theme=light');
        await expect(page.locator('#chart')).toHaveScreenshot('panes-light.png');
    });

    test('a legend built on useCrosshair shows the bar, pane and price under the pointer', async ({ page }) => {
        await openFixture(page, 'react.html?legend=on');
        const legend = page.locator('#legend');
        const { tops } = await layout(page);
        // A point in the RSI pane, one in the main pane and one in the volume pane.
        for (const [x, y, pane] of [
            [600, (tops[2] ?? Number.NaN) + 40, 2],
            [233, 120, 0],
            [905, (tops[1] ?? Number.NaN) + 20, 1]
        ] as const) {
            await page.mouse.move(x, y);
            const expected = await page.evaluate(
                ({ x, y, pane, top }) => {
                    const viewport = window.tapeplotViewport;
                    const series = window.tapeplotSeries;
                    if (!viewport || !series) throw new Error('The React page did not publish its viewport and values');
                    const index = Math.round(viewport.coordinates(0).xToIndex(x) ?? Number.NaN);
                    return {
                        index: String(index),
                        time: String(viewport.indexToTime(index)),
                        pane: String(pane),
                        price: viewport.coordinates(pane).yToPrice(y - top) ?? Number.NaN,
                        text: `SMA ${series.sma[index]?.toFixed(2) ?? ''}`
                    };
                },
                { x, y, pane, top: tops[pane] ?? Number.NaN }
            );
            await expect(legend).toHaveAttribute('data-index', expected.index);
            await expect(legend).toHaveAttribute('data-time', expected.time);
            await expect(legend).toHaveAttribute('data-pane', expected.pane);
            await expect(legend).toHaveText(expected.text);
            expect(Number(await legend.getAttribute('data-price'))).toBeCloseTo(expected.price, 6);
        }
        await page.mouse.move(1500, 850);
        await expect(legend).not.toHaveAttribute('data-index');
    });

    test('an HTML marker from usePanePoint stays on its bar and price through pan, zoom and resize, in the frame the chart draws', async ({
        page
    }) => {
        await openFixture(page, 'react.html?overlay=on');
        // After each frame the chart draws, once React has handled it, the marker must be where the chart puts the point.
        await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The React page did not publish its viewport');
            const checks = { frames: 0, misplaced: [] as string[] };
            window.tapeplotMarkerChecks = checks;
            viewport.on('draw', () =>
                queueMicrotask(() => {
                    const misplaced = markerOffset();
                    checks.frames++;
                    if (misplaced) checks.misplaced.push(misplaced);
                })
            );
            function markerOffset(): string | null {
                const chart = viewport?.coordinates(0);
                const canvas = document.querySelector('#chart canvas');
                const marker = document.getElementById('marker');
                const time = window.tapeplotMarker;
                if (!chart || !canvas || !time || !viewport) throw new Error('The page is missing its chart or marker');
                const index = viewport.timeToIndex(time.time);
                const x = index === null ? null : chart.indexToX(index);
                const y = chart.priceToY(time.price);
                if (x === null || y === null) return marker ? 'a marker is shown for a point the chart cannot place' : null;
                if (!marker) return `no marker for the point at ${x}, ${y}`;
                const box = canvas.getBoundingClientRect();
                const at = marker.getBoundingClientRect();
                const dx = at.left + at.width / 2 - (box.left + x);
                const dy = at.top + at.height / 2 - (box.top + viewport.paneTop(0) + y);
                return Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02 ? `the marker is off by ${dx}, ${dy}` : null;
            }
        });
        const checked = async (): Promise<{ frames: number; misplaced: string[] }> =>
            page.evaluate(async () => {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const checks = window.tapeplotMarkerChecks;
                if (!checks) throw new Error('The marker is not being checked');
                return { frames: checks.frames, misplaced: [...checks.misplaced] };
            });

        // Zoom in on the marker's bar, drag it about, then narrow the chart.
        await page.mouse.move(400, 200);
        await page.mouse.wheel(0, -500);
        const zoomed = await checked();
        expect(zoomed.frames).toBeGreaterThan(0);
        await page.mouse.down();
        await page.mouse.move(520, 260, { steps: 8 });
        await page.mouse.up();
        const dragged = await checked();
        expect(dragged.frames).toBeGreaterThan(zoomed.frames);
        await page.evaluate(() => {
            const chart = document.getElementById('chart');
            if (!chart) throw new Error('The page has no chart');
            chart.style.width = '900px';
            chart.style.height = '500px';
        });
        const resized = await checked();
        expect(resized.frames).toBeGreaterThan(dragged.frames);
        expect(resized.misplaced).toEqual([]);
        await expect(page.locator('#marker')).toBeVisible();
    });
});

declare global {
    interface Window {
        tapeplotMarkerChecks?: { frames: number; misplaced: string[] };
    }
}

/** A change to the React page's state, made through the controls it publishes. */
type ReactPageChange = { show: 'sma' | 'volume'; shown: boolean } | { macdFirst: boolean } | { light: boolean };

function onReactPage(page: Page, change: ReactPageChange): Promise<void> {
    return page.evaluate((next) => {
        const controls = window.tapeplotReact;
        if (!controls) throw new Error('The React page did not publish its controls');
        if ('show' in next) controls.show(next.show, next.shown);
        else if ('macdFirst' in next) controls.setMacdFirst(next.macdFirst);
        else controls.setLight(next.light);
    }, change);
}

/** Where things are on a panes page: the x of the price axis, and the top and size of each pane. */
async function layout(page: Page): Promise<{ axisX: number; tops: number[]; sizes: { width: number; height: number }[] }> {
    const sizes = await paneSizes(page);
    const tops = await page.evaluate((count) => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        return Array.from({ length: count }, (_, pane) => viewport.paneTop(pane));
    }, sizes.length);
    return { axisX: sizes[0]!.width + 30, tops, sizes };
}

function priceScale(page: Page, pane: number): Promise<PriceScale> {
    return page.evaluate((index) => {
        const scale = window.tapeplotViewport?.priceScale(index);
        if (!scale) throw new Error(`Pane ${index} has no price scale`);
        return scale;
    }, pane);
}

function scaleOptions(page: Page, pane: number): Promise<PriceScaleOptions> {
    return page.evaluate((index) => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        return viewport.priceScaleOptions(index);
    }, pane);
}

function cursor(page: Page): Promise<string> {
    return page
        .locator('#chart canvas')
        .first()
        .evaluate((element) => (element instanceof HTMLElement ? element.style.cursor : ''));
}

/** A digest of what one chart of a linked page draws, and its pixels, once a change it is to show has been drawn. */
function chartPixels(page: Page, chart: number): Promise<{ digest: string; pixels: number[] }> {
    return page
        .locator('#chart canvas')
        .nth(chart)
        .evaluate(async (element) => {
            if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
            // A chart draws on the next animation frame after a change; two frames on, it has.
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const ctx = element.getContext('2d');
            if (!ctx) throw new Error('The chart canvas has no 2D context');
            const data = ctx.getImageData(0, 0, element.width, element.height).data;
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
            return { digest: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''), pixels: Array.from(data) };
        });
}

/** The pixel column of a chart's main pane that changed in the most rows since `rest`: where a crosshair's line was drawn. */
function markedColumn(page: Page, chart: number, rest: readonly number[]): Promise<number> {
    return page
        .locator('#chart canvas')
        .nth(chart)
        .evaluate(async (element, before) => {
            if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const ctx = element.getContext('2d');
            if (!ctx) throw new Error('The chart canvas has no 2D context');
            const { width } = element;
            const height = window.tapeplotViewports?.[1]?.coordinates(0).size().height ?? 0;
            const now = ctx.getImageData(0, 0, width, element.height).data;
            let best = -1;
            let bestCount = 0;
            for (let x = 0; x < width; x++) {
                let count = 0;
                for (let y = 0; y < height; y++) {
                    const at = (y * width + x) * 4;
                    if (now[at] !== before[at] || now[at + 1] !== before[at + 1] || now[at + 2] !== before[at + 2]) count++;
                }
                if (count > bestCount) {
                    best = x;
                    bestCount = count;
                }
            }
            return best;
        }, rest);
}

declare global {
    interface Window {
        tapeplotLinkedPointers?: { upper: (ViewportPointerEvent | null)[]; lower: (ViewportPointerEvent | null)[] };
        tapeplotRangeCounts?: { upper: number; lower: number };
    }
}

async function recordLinkedPointers(page: Page): Promise<void> {
    await page.evaluate(() => {
        const [upper, lower] = window.tapeplotViewports ?? [];
        if (!upper || !lower) throw new Error('The page did not publish both viewports');
        const events: { upper: (ViewportPointerEvent | null)[]; lower: (ViewportPointerEvent | null)[] } = { upper: [], lower: [] };
        window.tapeplotLinkedPointers = events;
        upper.on('pointerMove', (event) => events.upper.push(event));
        lower.on('pointerMove', (event) => events.lower.push(event));
    });
}

function linkedPointers(page: Page): Promise<{ upper: (ViewportPointerEvent | null)[]; lower: (ViewportPointerEvent | null)[] }> {
    return page.evaluate(() => {
        if (!window.tapeplotLinkedPointers) throw new Error('Pointer events are not being recorded on this page');
        return window.tapeplotLinkedPointers;
    });
}

interface RecordedEvents {
    pointer: (ViewportPointerEvent | null)[];
    clicks: ViewportPointerEvent[];
    /** How many times the visible range changed. */
    ranges: number;
    /** Every key the page saw, and whether the chart claimed it. */
    keys: { key: string; prevented: boolean }[];
    /** Price scales changed by the user. */
    scales: PriceScaleChange[];
    /** Pane weights after each separator drag. */
    resizes: PaneResize[];
}

declare global {
    interface Window {
        tapeplotEvents?: RecordedEvents;
    }
}

/** Starts recording what the viewport on the page reports, and the keys the page sees. */
async function recordEvents(page: Page): Promise<void> {
    await page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        const events: RecordedEvents = { pointer: [], clicks: [], ranges: 0, keys: [], scales: [], resizes: [] };
        window.tapeplotEvents = events;
        viewport.on('pointerMove', (event) => events.pointer.push(event));
        viewport.on('click', (event) => events.clicks.push(event));
        viewport.on('visibleRangeChange', () => events.ranges++);
        viewport.on('priceScaleChange', (change) => events.scales.push(change));
        viewport.on('paneResize', (resize) => events.resizes.push(resize));
        // Listening on the window, after the chart has had the event, shows whether the chart took it.
        window.addEventListener('keydown', (event) => events.keys.push({ key: event.key, prevented: event.defaultPrevented }));
    });
}

async function recorded(page: Page): Promise<RecordedEvents> {
    return page.evaluate(() => {
        if (!window.tapeplotEvents) throw new Error('Events are not being recorded on this page');
        return window.tapeplotEvents;
    });
}

async function visibleRange(page: Page): Promise<{ from: number; to: number }> {
    return page.evaluate(() => {
        const range = window.tapeplotViewport?.visibleRange();
        if (!range) throw new Error('The viewport has no visible range');
        return range;
    });
}

async function slotWidth(page: Page): Promise<number> {
    return page.evaluate(() => {
        const spacing = window.tapeplotViewport?.coordinates(0).slotWidth();
        if (spacing === undefined || spacing === null) throw new Error('The viewport has no slot width');
        return spacing;
    });
}

/** The size of the chart's canvas in device pixels and a digest of what is drawn on it. */
function canvasPixels(page: Page): Promise<{ width: number; height: number; digest: string }> {
    return page.locator('#chart canvas').evaluate(async (element) => {
        if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
        const ctx = element.getContext('2d');
        if (!ctx) throw new Error('The chart canvas has no 2D context');
        const pixels = ctx.getImageData(0, 0, element.width, element.height).data;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
        return {
            width: element.width,
            height: element.height,
            digest: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
        };
    });
}

function paneSizes(page: Page): Promise<{ width: number; height: number }[]> {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        return viewport.paneSizes();
    });
}

function indexAt(page: Page, x: number): Promise<number | null> {
    return page.evaluate((at) => window.tapeplotViewport?.coordinates(0).xToIndex(at) ?? null, x);
}

/**
 * The chart's focus ring as width, style and color, or `none`. Read from the longhands: engines write the `outline`
 * shorthand differently (Firefox leaves out the style when it is `none`, measured as "rgb(0, 0, 0) 3px").
 */
function focusRing(chart: Locator): Promise<string> {
    return chart.evaluate((element) => {
        const style = getComputedStyle(element);
        return style.outlineStyle === 'none' ? 'none' : `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`;
    });
}
