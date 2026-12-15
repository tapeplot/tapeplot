import type { DrawingDocument, DrawingTool, ViewportBehavior } from '@tapeplot/core';
import { expect, test, type Page } from './pixelTest';
import { touchScreen, type TouchPoint } from './touches';

// Fingers on a chart in a page that scrolls: which swipes are the page's and which the chart's, drawing with a finger, and
// the magnifier over it. Only Chrome takes real touches from a test (see touches.ts), so what the browser itself does with
// one, scrolling the page or canceling the pointer, is checked in Chrome alone.

const PAGES = '/packages/playground/pixel';
/** Longer than the 350 ms a finger is held still before the crosshair shows. */
const HOLD = 500;

async function openFixture(page: Page, path: string): Promise<void> {
    await page.goto(`${PAGES}/${path}`);
    const root = page.locator('html');
    await expect(root, 'the fixture page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the fixture page should not report a failure').toBeNull();
}

/** Gives the page room to scroll both ways past its chart, and scrolls it a little way down. */
async function scrollable(page: Page): Promise<number> {
    await page.evaluate(() => {
        const spacer = document.createElement('div');
        spacer.style.height = '3000px';
        document.body.append(spacer);
        window.scrollTo(0, 60);
    });
    await twoFrames(page);
    const top = await scrolled(page);
    expect(top).toBe(60);
    return top;
}

const scrolled = (page: Page): Promise<number> => page.evaluate(() => window.scrollY);

function twoFrames(page: Page): Promise<void> {
    return page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/** The chart's view, its main scale and its panes' heights: everything a finger could move. */
function chartState(page: Page) {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page has no chart');
        return {
            range: viewport.visibleRange(),
            scale: viewport.priceScaleOptions(0).range,
            heights: viewport.paneSizes().map((size) => size.height),
            mark: viewport.crosshairMark()
        };
    });
}

async function drag(page: Page, from: TouchPoint, to: TouchPoint, steps = 10): Promise<void> {
    const touch = await touchScreen(page);
    await touch.down(from);
    await touch.move([to], steps);
    // Held still, so a drag that pans does not glide on.
    await page.waitForTimeout(150);
    await touch.up();
    await twoFrames(page);
}

/** A point of the chart's canvas on the page, as the page is scrolled now. */
function onChart(page: Page, x: number, y: number): Promise<TouchPoint> {
    return page.evaluate(
        ({ x, y }) => {
            const canvas = document.querySelector('#chart canvas');
            if (!canvas) throw new Error('The page has no chart canvas');
            const box = canvas.getBoundingClientRect();
            return { x: box.left + x, y: box.top + y };
        },
        { x, y }
    );
}

function setBehavior(page: Page, changes: Partial<ViewportBehavior>): Promise<void> {
    return page.evaluate((next) => window.tapeplotViewport?.setBehavior(next), changes);
}

function arm(page: Page, tool: DrawingTool | null): Promise<void> {
    return page.evaluate((next) => window.tapeplotViewport?.drawings.arm(next), tool);
}

function drawings(page: Page): Promise<{ document: DrawingDocument; tool: DrawingTool | null; placed: number | null }> {
    return page.evaluate(() => {
        const made = window.tapeplotViewport?.drawings;
        if (!made) throw new Error('The page has no chart');
        const { gesture, tool } = made.state;
        return { document: made.document, tool, placed: gesture.kind === 'placing' ? gesture.points.length : null };
    });
}

/** Where bar `index` at its close plus `offset` is on the page. */
async function barPoint(page: Page, index: number, offset = 0): Promise<TouchPoint> {
    const point = await page.evaluate(
        ({ index, offset }) => {
            const helpers = window.drawingsPage;
            const bar = helpers?.bars[index];
            if (!helpers?.point || !bar) throw new Error(`The drawings page has no bar ${index}`);
            return helpers.point(0, index, bar.close + offset);
        },
        { index, offset }
    );
    return { x: Math.round(point.x), y: Math.round(point.y) };
}

/** Opens the drawings page's plain chart with nothing drawn on it. */
async function openEmpty(page: Page, query = ''): Promise<void> {
    await openFixture(page, `drawings.html?case=labels${query}`);
    await page.evaluate(() => window.tapeplotViewport?.drawings.setDocument({ version: 1, drawings: [] }));
    await twoFrames(page);
}

test.use({ hasTouch: true });

/** What went wrong in the page during a test: errors, and Chrome's report of a touch prevented after it could be. */
const problems: string[] = [];
test.beforeEach(({ page }) => {
    problems.length = 0;
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
        if (message.text().includes('Intervention')) problems.push(message.text());
    });
});
test.afterEach(() => expect(problems).toEqual([]));

test.describe('touch: the chart and the page', () => {
    test.beforeEach(({ browserName }) => {
        test.skip(browserName !== 'chromium', 'only Chrome takes real touches, which the browser itself scrolls by, from a test');
    });

    test('a swipe up or down over the chart scrolls the page and does not move the chart', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        // Zoomed in, so that a swipe that nudged the chart sideways would show.
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 100, to: 200 }));
        const top = await scrollable(page);
        const before = await chartState(page);
        // Not quite straight, as a thumb swipes.
        await drag(page, { x: 400, y: 250 }, { x: 440, y: 50 });
        expect(await scrolled(page)).toBeGreaterThan(top + 100);
        expect(await chartState(page)).toEqual(before);
        // Back down again past it.
        await drag(page, { x: 400, y: 50 }, { x: 380, y: 250 });
        expect(await scrolled(page)).toBeLessThan(top + 60);
        expect(await chartState(page)).toEqual(before);
    });

    test('a sideways swipe pans time alone, wherever the finger goes from there', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        await page.evaluate(() => {
            window.tapeplotViewport?.setVisibleRange({ from: 100, to: 200 });
            const bars = window.tapeplotViewport?.priceScale(0);
            if (!bars) throw new Error('The main pane has no scale');
            window.tapeplotViewport?.setPriceScale(0, { range: { min: bars.min, max: bars.max } });
        });
        const top = await scrollable(page);
        const before = await chartState(page);
        const touch = await touchScreen(page);
        await touch.down({ x: 400, y: 250 });
        await touch.move([{ x: 500, y: 262 }]);
        await touch.move([{ x: 520, y: 100 }]);
        await page.waitForTimeout(150);
        await touch.up();
        await twoFrames(page);
        const after = await chartState(page);
        expect(await scrolled(page)).toBe(top);
        expect(after.range!.from).toBeLessThan(before.range!.from);
        expect(after.scale, 'a price scale set by hand stays').toEqual(before.scale);
    });

    test('held still, then moved up or down: the crosshair follows and the page stays', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        const top = await scrollable(page);
        const before = await chartState(page);
        const touch = await touchScreen(page);
        await touch.down({ x: 400, y: 200 });
        await page.waitForTimeout(HOLD);
        await touch.move([{ x: 400, y: 60 }], 10);
        const held = await chartState(page);
        expect(held.mark?.source).toBe('pointer');
        await touch.move([{ x: 460, y: 220 }], 10);
        expect((await chartState(page)).mark!.index).toBeGreaterThan(held.mark!.index);
        await touch.up();
        await twoFrames(page);
        expect(await scrolled(page)).toBe(top);
        expect(await chartState(page)).toEqual(before);
    });

    test('a drag that begins on a price axis or a separator is the chart’s', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        const top = await scrollable(page);
        const { axis, separator } = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page has no chart');
            return { axis: viewport.coordinates(0).size().width + 20, separator: viewport.paneTop(1) - 1 };
        });
        const before = await chartState(page);
        await drag(page, await onChart(page, axis, 250), await onChart(page, axis, 120));
        const stretched = await chartState(page);
        expect(stretched.scale).not.toBe('auto');
        await drag(page, await onChart(page, 300, separator), await onChart(page, 300, separator - 60));
        const resized = await chartState(page);
        expect(resized.heights[0]).toBeCloseTo(before.heights[0]! - 60, 0);
        expect(resized.range).toEqual(before.range);
        expect(await scrolled(page)).toBe(top);
    });

    test('two fingers pinch and never scroll the page, nor does the one left when the other lifts', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        const top = await scrollable(page);
        const before = await chartState(page);
        const touch = await touchScreen(page);
        await touch.down({ x: 350, y: 200 }, { x: 450, y: 200 });
        await touch.move(
            [
                { x: 250, y: 80 },
                { x: 550, y: 80 }
            ],
            10
        );
        await touch.up();
        await twoFrames(page);
        const after = await chartState(page);
        expect(after.range!.to - after.range!.from).toBeLessThan((before.range!.to - before.range!.from) / 2);
        expect(await scrolled(page)).toBe(top);
    });

    test('touchPageScroll off, the chart takes a swipe up or down; changed, it applies from the next touch', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        const top = await scrollable(page);
        await setBehavior(page, { touchPageScroll: false });
        await drag(page, { x: 400, y: 250 }, { x: 400, y: 50 });
        expect(await scrolled(page)).toBe(top);
        await setBehavior(page, { touchPageScroll: true });
        await drag(page, { x: 400, y: 250 }, { x: 400, y: 50 });
        expect(await scrolled(page)).toBeGreaterThan(top + 100);
    });

    test('a double tap zooms nothing, and on the price axis still fits the scale again', async ({ page }) => {
        await openFixture(page, 'panes.html?bars=390');
        await scrollable(page);
        const axis = await page.evaluate(() => window.tapeplotViewport!.coordinates(0).size().width + 20);
        await drag(page, await onChart(page, axis, 250), await onChart(page, axis, 120));
        expect((await chartState(page)).scale).not.toBe('auto');
        const touch = await touchScreen(page);
        for (const at of [await onChart(page, axis, 200), await onChart(page, 300, 200)]) {
            for (let tap = 0; tap < 2; tap++) {
                await touch.down(at);
                await page.waitForTimeout(30);
                await touch.up();
                await page.waitForTimeout(60);
            }
            await page.waitForTimeout(400);
        }
        expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
        expect((await chartState(page)).scale).toBe('auto');
    });

    test('while a tool is armed every touch is the chart’s, and the page scrolls again once it is put down', async ({ page }) => {
        await openEmpty(page);
        const top = await scrollable(page);
        await arm(page, 'trendLine');
        const before = await chartState(page);
        await drag(page, { x: 400, y: 400 }, { x: 420, y: 150 });
        expect(await scrolled(page)).toBe(top);
        expect((await drawings(page)).document.drawings).toHaveLength(1);
        expect((await drawings(page)).tool).toBeNull();
        expect((await chartState(page)).range).toEqual(before.range);
        // The line is selected: a drag begun on it moves it, and the page stays.
        const line = (await drawings(page)).document.drawings[0]!;
        await drag(page, { x: 410, y: 275 }, { x: 410, y: 180 });
        expect((await drawings(page)).document.drawings[0]!.anchors).not.toEqual(line.anchors);
        expect(await scrolled(page)).toBe(top);
        // Away from it, a swipe is the page's.
        await drag(page, { x: 900, y: 400 }, { x: 900, y: 200 });
        expect(await scrolled(page)).toBeGreaterThan(top + 100);
    });
});

test.describe('touch: drawing with a finger', () => {
    test('a line is drawn by one press and drag, from where the finger landed', async ({ page }) => {
        await openEmpty(page);
        await arm(page, 'trendLine');
        const from = await barPoint(page, 20);
        const to = await barPoint(page, 60, 0.4);
        const touch = await touchScreen(page);
        await touch.down(from);
        await touch.move([to], 12);
        expect(await drawings(page)).toMatchObject({ tool: 'trendLine', placed: 0 });
        await touch.up();
        const { document, tool } = await drawings(page);
        expect(tool).toBeNull();
        const bars = await page.evaluate(() => window.drawingsPage!.bars);
        expect(document.drawings[0]!.anchors.map((anchor) => anchor.time)).toEqual([bars[20]!.time, bars[60]!.time]);
        expect(document.drawings[0]!.anchors[0]!.price).toBeCloseTo(bars[20]!.close, 1);
        await page.evaluate(() => window.tapeplotViewport?.drawings.undo());
        expect((await drawings(page)).document.drawings, 'one press is one step').toHaveLength(0);
    });

    test('slow taps that wobble place a point each, with no crosshair', async ({ page }) => {
        await openEmpty(page);
        await arm(page, 'trendLine');
        const touch = await touchScreen(page);
        for (const [n, at] of [await barPoint(page, 20), await barPoint(page, 60, 0.4)].entries()) {
            await touch.down(at);
            for (const dx of [4, -3, 4, 0]) await touch.move([{ x: at.x + dx, y: at.y }], 2);
            await page.waitForTimeout(HOLD);
            expect((await chartState(page)).mark).toBeNull();
            await touch.up();
            if (n === 0) expect(await drawings(page)).toMatchObject({ tool: 'trendLine', placed: 1 });
        }
        expect((await drawings(page)).document.drawings).toHaveLength(1);
        expect((await drawings(page)).tool).toBeNull();
    });

    test('a point of a tool with one is placed where the finger lifts, not where it landed', async ({ page }) => {
        await openEmpty(page);
        await arm(page, 'verticalLine');
        const touch = await touchScreen(page);
        await touch.down(await barPoint(page, 20));
        await touch.move([await barPoint(page, 45)], 10);
        await touch.up();
        const bars = await page.evaluate(() => window.drawingsPage!.bars);
        expect((await drawings(page)).document.drawings[0]!.anchors[0]!.time).toBe(bars[45]!.time);
    });

    test('a second finger pinches instead of placing, the points already placed stay, and the finger left pans', async ({ page }) => {
        await openEmpty(page);
        await arm(page, 'trendLine');
        const touch = await touchScreen(page);
        await touch.down(await barPoint(page, 20));
        await touch.up();
        expect((await drawings(page)).placed).toBe(1);
        const before = await chartState(page);
        await touch.down({ x: 500, y: 300 });
        await touch.move([{ x: 520, y: 300 }], 3);
        await touch.down({ x: 520, y: 300 }, { x: 620, y: 300 });
        await touch.move(
            [
                { x: 420, y: 300 },
                { x: 720, y: 300 }
            ],
            8
        );
        const zoomed = await chartState(page);
        expect(zoomed.range!.to - zoomed.range!.from).toBeLessThan((before.range!.to - before.range!.from) / 2);
        await touch.up();
        expect(await drawings(page)).toMatchObject({ tool: 'trendLine', placed: 1, document: { drawings: [] } });
    });

    test('a callout placed by a tap opens its editor, which keeps the focus', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await arm(page, 'callout');
        const touch = await touchScreen(page);
        for (const at of [await barPoint(page, 100), await barPoint(page, 140, 0.8)]) {
            await touch.down(at);
            await page.waitForTimeout(40);
            await touch.up();
            await page.waitForTimeout(400);
        }
        const editor = page.locator('[data-tapeplot-callout-editor]');
        await expect(editor).toBeVisible();
        await expect(editor).toBeFocused();
    });
});

test.describe('touch: the magnifier', () => {
    for (const theme of ['dark', 'light'] as const) {
        const suffix = theme === 'light' ? '-light' : '';
        const query = theme === 'light' ? '&theme=light' : '';

        test(`touch-magnifier-drawing${suffix}`, async ({ page }) => {
            await openEmpty(page, query);
            await page.evaluate(() => window.tapeplotViewport?.drawings.setSwitches({ magnet: true }));
            await arm(page, 'trendLine');
            const touch = await touchScreen(page);
            await touch.down(await barPoint(page, 30));
            await touch.move([await barPoint(page, 70)], 10);
            await twoFrames(page);
            await expect(page.locator('#chart')).toHaveScreenshot(`touch-magnifier-drawing${suffix}.png`);
            await touch.up();
        });
    }

    test('touch-magnifier-handle: beside a finger at the top, on a handle', async ({ page }) => {
        await openEmpty(page);
        const bars = await page.evaluate(() => window.drawingsPage!.bars);
        await page.evaluate(
            ({ a, b }) => {
                const editor = window.tapeplotViewport!.drawings;
                editor.arm('trendLine');
                editor.arm(null);
                editor.apply({
                    type: 'add',
                    drawing: {
                        id: 'line',
                        tool: 'trendLine',
                        pane: 'price',
                        intervalSeconds: 60,
                        anchors: [
                            { time: a.time, price: a.close },
                            { time: b.time, price: b.close }
                        ],
                        style: { color: 'blue', width: 2, dash: 'solid', fill: 0 },
                        options: { extendLeft: false, extendRight: false, measure: false },
                        locked: false,
                        hidden: false
                    }
                });
                editor.select('line');
            },
            { a: bars[30]!, b: bars[80]! }
        );
        await twoFrames(page);
        const touch = await touchScreen(page);
        const end = await barPoint(page, 80);
        await touch.down(end);
        await touch.move([{ x: end.x - 40, y: 45 }], 10);
        await twoFrames(page);
        await expect(page.locator('#chart')).toHaveScreenshot('touch-magnifier-handle.png');
        await touch.up();
    });

    test('it goes when the finger lifts or a second lands, and is never in a captured picture or under a mouse', async ({ page }) => {
        await openEmpty(page);
        await arm(page, 'trendLine');
        /** The canvas as it shows, and the picture `captureFrame` gives, as data URLs, each read without a frame between. */
        const pictures = () =>
            page.evaluate(() => {
                const canvas = document.querySelector<HTMLCanvasElement>('#chart canvas');
                const viewport = window.tapeplotViewport;
                if (!canvas || !viewport) throw new Error('The page has no chart');
                const shown = canvas.toDataURL();
                const captured = viewport.captureFrame().toDataURL();
                return { shown, captured, after: canvas.toDataURL() };
            });
        const touch = await touchScreen(page);
        const from = await barPoint(page, 30);
        await touch.down(from);
        await twoFrames(page);
        const pressed = await pictures();
        expect(pressed.captured).not.toBe(pressed.shown);
        expect(pressed.after, 'the magnifier is back on the screen after a capture').toBe(pressed.shown);
        await touch.down(from, { x: from.x + 100, y: from.y });
        await twoFrames(page);
        const pinching = await pictures();
        expect(pinching.captured).toBe(pinching.shown);
        await touch.up();

        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 200, from.y, { steps: 4 });
        await twoFrames(page);
        const mouse = await pictures();
        expect(mouse.captured).toBe(mouse.shown);
        await page.mouse.up();
    });
});
