import type { BarRange, Drawing, DrawingDocument, DrawingTool } from '@tapeplot/core';
import { expect, test, type Page } from './pixelTest';
import { touchScreen } from './touches';

// Drawings: screenshots of drawings.html (every tool at rest, selected and being placed, on a log scale, crowded,
// among ribbons and levels, the React rail and toolbar, narrow), then what drawing on a chart does: each tool drawn
// with the mouse, handles and bodies dragged, pan and zoom beside the drawings, the keyboard, a finger, the callout
// editor, and a controlled document. Then the toolbar docked along the bottom of the chart and the prompt in its place,
// on phones: pictures, that they fit, what they do, and the safe area.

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

/** Resolves in the page after two animation frames, so a frame asked for before has been drawn. */
function twoFrames(page: Page): Promise<void> {
    return page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/**
 * Where bar `index` at `price` is on the page, in chart `chart`, to the nearest whole pixel: engines differ in what
 * they do with a fraction of a pixel in a mouse event, so a test's pointer stays on whole pixels.
 */
async function pointOf(page: Page, index: number, price: number, chart = 0): Promise<{ x: number; y: number }> {
    const point = await page.evaluate(
        ({ chart, index, price }) => {
            const point = window.drawingsPage?.point;
            if (!point) throw new Error('The drawings page has no point helper');
            return point(chart, index, price);
        },
        { chart, index, price }
    );
    return { x: Math.round(point.x), y: Math.round(point.y) };
}

function documentOf(page: Page): Promise<DrawingDocument> {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page has no chart');
        return viewport.drawings.document;
    });
}

function toolOf(page: Page): Promise<DrawingTool | null> {
    return page.evaluate(() => window.tapeplotViewport?.drawings.tool ?? null);
}

function visibleRange(page: Page): Promise<BarRange | null> {
    return page.evaluate(() => window.tapeplotViewport?.visibleRange() ?? null);
}

/** The visible range once a glide has stopped: the same over two frames and a pause. */
async function settledRange(page: Page): Promise<BarRange | null> {
    let previous = await visibleRange(page);
    for (let tries = 0; tries < 50; tries++) {
        await page.waitForTimeout(100);
        const next = await visibleRange(page);
        if (next?.from === previous?.from && next?.to === previous?.to) return next;
        previous = next;
    }
    throw new Error('The chart never stopped moving');
}

/** Bar `index`'s close: a price the drawings tests place points at, and its page point. */
async function barPoint(page: Page, index: number, offset = 0): Promise<{ x: number; y: number; price: number }> {
    const price = await page.evaluate(
        ({ index, offset }) => {
            const bar = window.drawingsPage?.bars[index];
            if (!bar) throw new Error(`No bar ${index}`);
            return Math.round((bar.close + offset) * 100) / 100;
        },
        { index, offset }
    );
    return { ...(await pointOf(page, index, price)), price };
}

/** The page point `fraction` of the way from a drawing's first anchor to its second. */
function pointOnLine(page: Page, drawing: Drawing, fraction: number): Promise<{ x: number; y: number }> {
    return page.evaluate(
        ({ anchors, fraction }) => {
            const point = window.drawingsPage?.point;
            const bars = window.drawingsPage?.bars;
            if (!point || !bars) throw new Error('No page helpers');
            const place = (anchor: { time: number; price: number }): { x: number; y: number } => {
                const index = bars.findIndex((bar) => bar.time === anchor.time);
                if (index < 0) throw new Error(`No bar at ${anchor.time}`);
                return point(0, index, anchor.price);
            };
            const [a, b] = anchors;
            if (!a || !b) throw new Error('The drawing has fewer than two anchors');
            const p = place(a);
            const q = place(b);
            return { x: p.x + (q.x - p.x) * fraction, y: p.y + (q.y - p.y) * fraction };
        },
        { anchors: drawing.anchors, fraction }
    );
}

/** Sets a document on the play page's chart and selects nothing. */
async function setDocument(page: Page, document: DrawingDocument): Promise<void> {
    await page.evaluate((next) => window.tapeplotViewport?.drawings.setDocument(next), document);
    await twoFrames(page);
}

async function trendLine(page: Page, from: number, to: number): Promise<DrawingDocument> {
    return page.evaluate(
        ({ from, to }) => {
            const bars = window.drawingsPage?.bars;
            const a = bars?.[from];
            const b = bars?.[to];
            if (!a || !b) throw new Error('No bars for the trend line');
            return {
                version: 1 as const,
                drawings: [
                    {
                        id: 'trend',
                        tool: 'trendLine' as const,
                        pane: 'price' as const,
                        intervalSeconds: 60,
                        anchors: [
                            { time: a.time, price: Math.round(a.close * 100) / 100 },
                            { time: b.time, price: Math.round(b.close * 100) / 100 }
                        ],
                        style: { color: 'neutral', width: 1, dash: 'solid' as const, fill: 0 },
                        options: { extendLeft: false, extendRight: false, measure: false },
                        locked: false,
                        hidden: false
                    }
                ]
            };
        },
        { from, to }
    );
}

test.describe('drawings: pictures', () => {
    for (const theme of ['dark', 'light'] as const) {
        const suffix = theme === 'light' ? '-light' : '';
        const themeQuery = theme === 'light' ? '&theme=light' : '';
        for (const state of ['rest', 'selected'] as const) {
            test(`drawings-grid-${state}${suffix}`, async ({ page }) => {
                await openFixture(page, `drawings.html?case=grid&state=${state}${themeQuery}`);
                await expect(page.locator('#chart')).toHaveScreenshot(`drawings-grid-${state}${suffix}.png`);
            });
        }

        test(`drawings-grid-placing${suffix}`, async ({ page }) => {
            await openFixture(page, `drawings.html?case=grid&state=placing${themeQuery}`);
            const tools: DrawingTool[] = [
                'trendLine',
                'ray',
                'horizontalLine',
                'verticalLine',
                'zone',
                'parallelChannel',
                'fibRetracement',
                'position',
                'anchoredVwap',
                'ruler',
                'callout'
            ];
            const placed = {
                trendLine: 1,
                ray: 1,
                horizontalLine: 0,
                verticalLine: 0,
                zone: 1,
                parallelChannel: 2,
                fibRetracement: 1,
                position: 1,
                anchoredVwap: 0,
                ruler: 1,
                callout: 1
            };
            const bars = await page.evaluate(() => window.drawingsPage?.bars.map((bar) => bar.close) ?? []);
            const priceAt = (index: number, rise: number): number => Math.round((bars[index]! + rise) * 100) / 100;
            const points = [
                [30, -0.6],
                [80, 0.4],
                [55, 1.2]
            ] as const;
            const at = (chart: number, n: number): Promise<{ x: number; y: number }> => {
                const [index, rise] = points[n]!;
                return pointOf(page, index, priceAt(index, rise), chart);
            };
            // Each tool gets all but its last point, and the pointer moves on to where the last would go: a shape with
            // points placed stays as the pointer left it.
            for (const [chart, tool] of tools.entries()) {
                await page.evaluate(({ chart, tool }) => window.tapeplotViewports?.[chart]?.drawings.arm(tool), { chart, tool });
                for (let n = 0; n < placed[tool]; n++) {
                    const point = await at(chart, n);
                    await page.mouse.click(point.x, point.y);
                }
                const next = await at(chart, placed[tool]);
                await page.mouse.move(next.x, next.y);
            }
            // A tool with one point shows its shape only under the pointer, which ends over the horizontal line's chart.
            const over = await at(2, 0);
            await page.mouse.move(over.x, over.y);
            await twoFrames(page);
            await expect(page.locator('#chart')).toHaveScreenshot(`drawings-grid-placing${suffix}.png`);
        });

        for (const name of ['log', 'crowded', 'scene', 'labels'] as const) {
            test(`drawings-${name}${suffix}`, async ({ page }) => {
                await openFixture(page, `drawings.html?case=${name}${themeQuery}`);
                await expect(page.locator('#chart')).toHaveScreenshot(`drawings-${name}${suffix}.png`);
            });
        }

        test(`drawings-tools${suffix}`, async ({ page }) => {
            await openFixture(page, `drawings.html?case=tools${themeQuery}`);
            await twoFrames(page);
            await expect(page.locator('#chart')).toHaveScreenshot(`drawings-tools${suffix}.png`);
        });
    }

    test('drawings-tools-top', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=tools&rail=top');
        await twoFrames(page);
        await expect(page.locator('#chart')).toHaveScreenshot('drawings-tools-top.png');
    });

    test('drawings-tools-narrow', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=tools&rail=top&narrow=on&layout=floating');
        await twoFrames(page);
        await expect(page.locator('#chart')).toHaveScreenshot('drawings-tools-narrow.png');
    });

    test('the toolbar sits by its selection inside the chart and never covers it', async ({ page }) => {
        for (const path of ['drawings.html?case=tools', 'drawings.html?case=tools&rail=top&narrow=on&layout=floating']) {
            await openFixture(page, path);
            await twoFrames(page);
            const toolbar = await page.locator('[data-tapeplot-controls="toolbar"]').boundingBox();
            const chart = await page.locator('#chart').boundingBox();
            const selection = await page.evaluate(() => window.tapeplotViewport?.drawings.selectionBounds() ?? null);
            if (!toolbar || !chart || !selection) throw new Error(`No toolbar, chart or selection on ${path}`);
            expect(toolbar.x).toBeGreaterThanOrEqual(chart.x);
            expect(toolbar.y).toBeGreaterThanOrEqual(chart.y);
            expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(chart.x + chart.width);
            expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(chart.y + chart.height);
            const covers =
                toolbar.x < selection.left + selection.width &&
                toolbar.x + toolbar.width > selection.left &&
                toolbar.y < selection.top + selection.height &&
                toolbar.y + toolbar.height > selection.top;
            expect(covers, path).toBe(false);
        }
    });
});

/** The boxes of every button in `locator`, with their names. */
function buttonBoxes(page: Page, selector: string): Promise<{ name: string; left: number; right: number; top: number; bottom: number }[]> {
    return page.evaluate(
        (selector) =>
            Array.from(document.querySelectorAll(`${selector} button`), (button) => {
                const { left, right, top, bottom } = button.getBoundingClientRect();
                return { name: button.getAttribute('aria-label') ?? button.textContent ?? '', left, right, top, bottom };
            }),
        selector
    );
}

const DOCKED_ROW = '[data-tapeplot-controls="toolbar"] [role="toolbar"]';
const PROMPT = '[data-tapeplot-controls="prompt"]';

async function boxOf(page: Page, selector: string): Promise<{ left: number; right: number; top: number; bottom: number }> {
    const box = await page.locator(selector).boundingBox();
    if (!box) throw new Error(`${selector} is not on the page`);
    return { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height };
}

/** What each picture of the docked controls selects or arms, and whether its style panel is open. */
const DOCKED_PICTURES = {
    bar: { query: 'select=trend', open: false },
    note: { query: 'select=note', open: false },
    style: { query: 'select=trend', open: true },
    fib: { query: 'select=fib', open: true },
    prompt: { query: 'arm=trendLine', open: false },
    'prompt-fib': { query: 'arm=fibRetracement', open: false }
} as const;

test.describe('drawings: docked controls', () => {
    // A finger is the primary pointer, so the rail's buttons are a finger's size too, as on a phone.
    test.use({ hasTouch: true });

    for (const theme of ['dark', 'light'] as const) {
        const suffix = theme === 'light' ? '-light' : '';
        const themeQuery = theme === 'light' ? '&theme=light' : '';
        for (const [name, size, pictures] of [
            ['390', '390x560', ['bar', 'style', 'fib', 'prompt']],
            ['320', '320x360', ['note', 'style', 'fib', 'prompt-fib']],
            ['wide', '900x560', ['style', 'prompt']]
        ] as const) {
            for (const picture of pictures) {
                test(`drawings-docked-${picture}-${name}${suffix}`, async ({ page }) => {
                    const { query, open } = DOCKED_PICTURES[picture];
                    await openFixture(page, `drawings.html?case=tools&size=${size}&${query}${themeQuery}`);
                    if (open) await page.getByRole('button', { name: 'Style', exact: true }).tap();
                    await twoFrames(page);
                    await expect(page.locator('#chart')).toHaveScreenshot(`drawings-docked-${picture}-${name}${suffix}.png`);
                });
            }
        }
    }

    test('the toolbar is one row of finger-sized buttons inside the chart, from 320 pixels wide', async ({ page }) => {
        for (const width of [320, 340, 341, 390, 480, 575, 576, 900]) {
            for (const select of ['trend', 'fib', 'note']) {
                await openFixture(page, `drawings.html?case=tools&layout=docked&size=${width}x480&select=${select}`);
                const where = `${select} at ${width}`;
                const chart = await boxOf(page, '#chart');
                const row = await boxOf(page, DOCKED_ROW);
                expect([row.left - chart.left, chart.right - row.right, chart.bottom - row.bottom], where).toEqual([8, 8, 8]);
                expect(row.bottom - row.top, where).toBe(52);
                const buttons = await buttonBoxes(page, DOCKED_ROW);
                expect(buttons.at(-1)?.name).toBe('Done');
                let end = row.left;
                for (const button of buttons) {
                    expect(button.left, `${button.name}, ${where}`).toBeGreaterThanOrEqual(end);
                    expect(button.right - button.left, `${button.name}, ${where}`).toBeGreaterThanOrEqual(44);
                    expect(button.bottom - button.top, `${button.name}, ${where}`).toBe(44);
                    end = button.right;
                }
                expect(end, where).toBeLessThanOrEqual(row.right);
                // Nothing in the row is wider than the place it has.
                const cut = await page.evaluate(
                    (selector) =>
                        Array.from(document.querySelectorAll(`${selector}, ${selector} button`)).filter(
                            (e) => e.scrollWidth > e.clientWidth
                        ).length,
                    DOCKED_ROW
                );
                expect(cut, where).toBe(0);
            }
        }
    });

    test('the style panel fits above the row in a chart 320 by 360, and scrolls to its last level', async ({ page }) => {
        for (const select of ['trend', 'fib']) {
            await openFixture(page, `drawings.html?case=tools&size=320x360&select=${select}`);
            await page.getByRole('button', { name: 'Style', exact: true }).tap();
            const selector = '[role="group"][aria-label="Style"]';
            const chart = await boxOf(page, '#chart');
            const panel = await boxOf(page, selector);
            const row = await boxOf(page, DOCKED_ROW);
            expect(panel.top, select).toBeGreaterThanOrEqual(chart.top + 8);
            expect(panel.bottom, select).toBeLessThanOrEqual(row.top);
            expect([panel.left, panel.right], select).toEqual([row.left, row.right]);
            for (const button of await buttonBoxes(page, selector)) {
                expect(button.right, button.name).toBeLessThanOrEqual(panel.right);
                expect(Math.min(button.right - button.left, button.bottom - button.top), button.name).toBeGreaterThanOrEqual(44);
            }
            const last = page.locator(`${selector} button`).last();
            await last.scrollIntoViewIfNeeded();
            const pressed = await last.getAttribute('aria-pressed');
            await last.tap();
            expect(await last.getAttribute('aria-pressed'), select).not.toBe(pressed);
        }
    });

    test('the rail at the side ends above the row, whose place is kept free for it', async ({ page }) => {
        for (const what of ['select=trend', 'arm=trendLine']) {
            await openFixture(page, `drawings.html?case=tools&size=390x560&${what}`);
            const rail = await boxOf(page, '[data-tapeplot-controls="rail"]');
            const row = await boxOf(page, what.startsWith('arm') ? `${PROMPT} > :last-child` : DOCKED_ROW);
            expect(rail.bottom, what).toBeLessThanOrEqual(row.top - 8);
        }
        // Its last tool is reached by scrolling it.
        const last = page.getByRole('button', { name: 'Remove all drawings', exact: true });
        await last.tap();
        await expect(page.getByRole('button', { name: 'Remove all 3 drawings', exact: true })).toBeVisible();
    });

    test('the prompt gives each step of a placement, lets a tap through to the chart, and gives way to the toolbar', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play&size=390x560');
        const status = page.getByRole('status').filter({ hasText: /^(Drag|Tap)/ });
        await page.getByRole('button', { name: 'Parallel channel', exact: true }).tap();
        await expect(status).toHaveText('Drag to draw a parallel channel');
        const prompt = await boxOf(page, `${PROMPT} > :last-child`);
        expect(prompt.bottom - prompt.top).toBe(46);
        const chart = await boxOf(page, '#chart');
        await page.touchscreen.tap(chart.left + 120, chart.top + 300);
        await expect(status).toHaveText('Tap the other end');
        await page.touchscreen.tap(chart.left + 240, chart.top + 200);
        await expect(status).toHaveText('Tap to set the width');
        await expect(page.locator(DOCKED_ROW)).toHaveCount(0);
        await page.touchscreen.tap(chart.left + 180, chart.top + 340);
        await expect(status).toHaveCount(0);
        expect((await documentOf(page)).drawings.map((drawing) => drawing.tool)).toEqual(['parallelChannel']);
        await expect(page.locator(DOCKED_ROW)).toHaveAttribute('aria-label', 'Parallel channel options');

        // A press on the line's words is the chart's; one on Cancel is not.
        await page.getByRole('button', { name: 'Ruler', exact: true }).tap();
        const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, {
            x: prompt.left + 60,
            y: (prompt.top + prompt.bottom) / 2
        });
        expect(under).toBe('CANVAS');
        await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
        expect(await toolOf(page)).toBeNull();
        expect((await documentOf(page)).drawings).toHaveLength(1);

        await page.getByRole('button', { name: 'Done', exact: true }).tap();
        await expect(page.locator(DOCKED_ROW)).toHaveCount(0);
        expect(await page.evaluate(() => window.tapeplotViewport?.drawings.selection)).toBeNull();
        await expect(page.locator('#chart canvas')).toBeFocused();
    });

    test('a press on the row or its panel never reaches the chart', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=tools&size=390x560');
        await page.getByRole('button', { name: 'Style', exact: true }).tap();
        const range = await settledRange(page);
        const panel = await boxOf(page, '[role="group"][aria-label="Style"]');
        const row = await boxOf(page, DOCKED_ROW);
        const touch = await touchScreen(page);
        for (const y of [panel.bottom - 10, row.top + 26]) {
            await touch.down({ x: row.right - 110, y });
            await touch.move([{ x: row.right - 190, y }], 6);
            await touch.up();
        }
        expect(await settledRange(page)).toEqual(range);
        expect(await page.evaluate(() => window.tapeplotViewport?.drawings.selection)).toBe('trend');
    });

    test('the row keeps off the safe area where the chart fills the screen, and only there', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Only the DevTools protocol can give a page a safe area');
        await page.setViewportSize({ width: 390, height: 700 });
        const devtools = await page.context().newCDPSession(page);
        await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
        /** How far the row is from the chart's bottom, and the rail from the row, with the chart at these places in the window. */
        const below = async (top: number, height: number): Promise<{ row: number; rail: number }> => {
            await page.evaluate(
                ({ top, height }) => {
                    const chart = document.querySelector<HTMLElement>('#chart');
                    if (!chart) throw new Error('No chart');
                    Object.assign(chart.style, { position: 'fixed', left: '0', margin: '0', top: `${top}px`, height: `${height}px` });
                    window.dispatchEvent(new Event('resize'));
                },
                { top, height }
            );
            await twoFrames(page);
            const row = await boxOf(page, DOCKED_ROW);
            const rail = await boxOf(page, '[data-tapeplot-controls="rail"]');
            return { row: top + height - row.bottom, rail: row.top - rail.bottom };
        };
        await openFixture(page, 'drawings.html?case=tools&size=390x700');
        expect(await below(0, 700)).toEqual({ row: 42, rail: 8 });
        // 20 pixels of the area's 34 are below a chart that ends 20 short of the window's bottom.
        expect(await below(0, 680)).toEqual({ row: 22, rail: 8 });
        expect(await below(0, 600)).toEqual({ row: 8, rail: 8 });
    });
});

test.describe('drawings: drawing on a chart', () => {
    test('each tool is drawn by clicks, and the pointer comes back after each', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        const counts: Record<DrawingTool, number> = {
            trendLine: 2,
            ray: 2,
            horizontalLine: 1,
            verticalLine: 1,
            zone: 2,
            parallelChannel: 3,
            fibRetracement: 2,
            position: 2,
            anchoredVwap: 1,
            ruler: 2,
            callout: 2
        };
        const names: Record<DrawingTool, string> = {
            trendLine: 'Trend line',
            ray: 'Ray',
            horizontalLine: 'Horizontal line',
            verticalLine: 'Vertical line',
            zone: 'Zone',
            parallelChannel: 'Parallel channel',
            fibRetracement: 'Fibonacci retracement',
            position: 'Position',
            anchoredVwap: 'Anchored VWAP',
            ruler: 'Ruler',
            callout: 'Callout'
        };
        const spots = [
            [120, -0.5],
            [250, 0.6],
            [180, 0.2]
        ] as const;
        let made = 0;
        for (const tool of Object.keys(counts) as DrawingTool[]) {
            await page.getByRole('button', { name: names[tool], exact: true }).click();
            expect(await toolOf(page)).toBe(tool);
            for (let n = 0; n < counts[tool]; n++) {
                const [index, offset] = spots[n]!;
                const at = await barPoint(page, index, offset);
                await page.mouse.move(at.x, at.y, { steps: 2 });
                await page.mouse.down();
                await page.mouse.up();
            }
            made++;
            const document = await documentOf(page);
            expect(document.drawings.map((drawing) => drawing.tool)).toHaveLength(made);
            expect(document.drawings.at(-1)?.tool).toBe(tool);
            expect(await toolOf(page)).toBeNull();
            if (tool === 'callout') {
                // A callout placed opens its editor; Escape keeps its text.
                const editor = page.locator('[data-tapeplot-callout-editor]');
                await expect(editor).toBeVisible();
                await editor.press('Escape');
                await expect(editor).toHaveCount(0);
            }
        }
        await expect(page.getByRole('button', { name: 'Pointer', exact: true })).toHaveAttribute('aria-pressed', 'true');
    });

    test('a line is drawn by pressing, dragging and letting go, and Shift keeps it level', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await page.getByRole('button', { name: 'Trend line', exact: true }).click();
        const from = await barPoint(page, 100);
        const to = await barPoint(page, 200, 0.8);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 6 });
        await page.mouse.up();
        let drawing = (await documentOf(page)).drawings[0];
        expect(drawing?.anchors).toHaveLength(2);
        expect(drawing?.anchors[1]?.price).toBeCloseTo(to.price, 1);

        await page.getByRole('button', { name: 'Trend line', exact: true }).click();
        await page.mouse.move(from.x, from.y + 40);
        await page.mouse.down();
        await page.keyboard.down('Shift');
        await page.mouse.move(to.x, to.y, { steps: 6 });
        await page.mouse.up();
        await page.keyboard.up('Shift');
        drawing = (await documentOf(page)).drawings[1];
        expect(drawing?.anchors[1]?.price).toBe(drawing?.anchors[0]?.price);
    });

    test('a handle and a body are dragged, each as one step of history', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await setDocument(page, await trendLine(page, 100, 250));
        const before = (await documentOf(page)).drawings[0]!;
        const end = await pointOf(page, 250, before.anchors[1]!.price);
        const middle = await pointOnLine(page, before, 0.5);
        await page.mouse.click(middle.x, middle.y);
        expect(await page.evaluate(() => window.tapeplotViewport?.drawings.selection)).toBe('trend');
        await twoFrames(page);
        // The end's handle drags that end alone.
        await page.mouse.move(end.x, end.y);
        await page.mouse.down();
        await page.mouse.move(end.x + 50, end.y - 60, { steps: 6 });
        await page.mouse.up();
        const reshaped = (await documentOf(page)).drawings[0]!;
        expect(reshaped.anchors[0]).toEqual(before.anchors[0]);
        expect(reshaped.anchors[1]).not.toEqual(before.anchors[1]);
        // The body drags both ends.
        const along = await pointOnLine(page, reshaped, 0.5);
        await page.mouse.move(along.x, along.y);
        await page.mouse.down();
        await page.mouse.move(along.x - 80, along.y + 40, { steps: 6 });
        await page.mouse.up();
        const moved = (await documentOf(page)).drawings[0]!;
        expect(moved.anchors[0]).not.toEqual(reshaped.anchors[0]);
        expect(moved.anchors[1]).not.toEqual(reshaped.anchors[1]);

        await page.keyboard.press('ControlOrMeta+z');
        expect((await documentOf(page)).drawings[0]).toEqual(reshaped);
        await page.keyboard.press('ControlOrMeta+z');
        expect((await documentOf(page)).drawings[0]).toEqual(before);
    });

    test('a drag off the drawings pans the chart; a drag on one moves the drawing and not the chart', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await setDocument(page, await trendLine(page, 150, 300));
        const start = await settledRange(page);
        const line = (await documentOf(page)).drawings[0]!;
        const onLine = await pointOnLine(page, line, 0.4);
        await page.mouse.move(Math.round(onLine.x), Math.round(onLine.y));
        await page.mouse.down();
        await page.mouse.move(Math.round(onLine.x) + 120, Math.round(onLine.y), { steps: 8 });
        await page.mouse.up();
        expect(await settledRange(page)).toEqual(start);
        expect((await documentOf(page)).drawings[0]!.anchors[0]).not.toEqual(line.anchors[0]);

        await page.mouse.move(700, 560);
        await page.mouse.down();
        await page.mouse.move(820, 560, { steps: 8 });
        await page.mouse.up();
        expect((await settledRange(page))?.from).not.toBe(start?.from);
    });

    test('the wheel zooms while a tool is armed, which stays armed', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await page.getByRole('button', { name: 'Ruler', exact: true }).click();
        const before = await visibleRange(page);
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -400);
        // Polled rather than timed: a busy machine may take more than a frame or two to draw the zoom.
        if (!before) throw new Error('The play chart has no visible range');
        const span = async (): Promise<number> => {
            const range = await visibleRange(page);
            return range ? range.to - range.from : Number.POSITIVE_INFINITY;
        };
        await expect.poll(span).toBeLessThan(before.to - before.from);
        expect(await toolOf(page)).toBe('ruler');
    });

    test('keys: undo, redo, delete, Escape, nudge, duplicate and shortcuts, and none scrolls the page', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        const a = await barPoint(page, 150);
        await page.keyboard.press('Tab');
        await page.locator('canvas').focus();
        await page.keyboard.press('h');
        expect(await toolOf(page)).toBe('horizontalLine');
        await page.mouse.click(a.x, a.y);
        expect((await documentOf(page)).drawings).toHaveLength(1);
        const placed = (await documentOf(page)).drawings[0]!;
        await page.keyboard.press('ArrowUp');
        expect((await documentOf(page)).drawings[0]!.anchors[0]!.price).toBeCloseTo(placed.anchors[0]!.price + 0.01, 5);
        await page.keyboard.press('ControlOrMeta+d');
        expect((await documentOf(page)).drawings).toHaveLength(2);
        await page.keyboard.press('Delete');
        expect((await documentOf(page)).drawings).toHaveLength(1);
        await page.keyboard.press('ControlOrMeta+z');
        expect((await documentOf(page)).drawings).toHaveLength(2);
        await page.keyboard.press('ControlOrMeta+Shift+z');
        expect((await documentOf(page)).drawings).toHaveLength(1);
        // Escape: a point placed is dropped first, then the tool, then the selection.
        await page.keyboard.press('t');
        const b = await barPoint(page, 220, 0.5);
        await page.mouse.click(b.x, b.y);
        await page.keyboard.press('Escape');
        expect(await toolOf(page)).toBe('trendLine');
        await page.keyboard.press('Escape');
        expect(await toolOf(page)).toBeNull();
        expect((await documentOf(page)).drawings).toHaveLength(1);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Space');
        await page.keyboard.press('PageDown');
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    test('the callout editor takes every key: no shortcut, delete or undo reaches the chart', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await page.getByRole('button', { name: 'Callout', exact: true }).click();
        const a = await barPoint(page, 150);
        const b = await barPoint(page, 170, 0.8);
        await page.mouse.click(a.x, a.y);
        await page.mouse.click(b.x, b.y);
        const editor = page.locator('[data-tapeplot-callout-editor]');
        await expect(editor).toBeFocused();
        await editor.press('ControlOrMeta+a');
        await page.keyboard.type('the vht level');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Delete');
        await page.keyboard.press('ControlOrMeta+z');
        await page.keyboard.press('Enter');
        await page.keyboard.type('held');
        expect(await toolOf(page)).toBeNull();
        expect((await documentOf(page)).drawings).toHaveLength(1);
        await page.keyboard.press('ControlOrMeta+Enter');
        await expect(editor).toHaveCount(0);
        const callout = (await documentOf(page)).drawings[0]!;
        expect(callout.tool === 'callout' && callout.options.text.endsWith('\nheld')).toBe(true);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    test('a controlled document is drawn only as the host passes it back', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play&controlled=on');
        await page.getByRole('button', { name: 'Horizontal line', exact: true }).click();
        const a = await barPoint(page, 150);
        await page.mouse.click(a.x, a.y);
        expect((await documentOf(page)).drawings).toHaveLength(1);
        expect(await page.evaluate(() => window.drawingsPage?.hostDocument?.().drawings.length)).toBe(1);
        await page.evaluate(() => window.drawingsPage?.setAccepting?.(false));
        await page.getByRole('button', { name: 'Horizontal line', exact: true }).click();
        const b = await barPoint(page, 200, 0.5);
        await page.mouse.click(b.x, b.y);
        expect(await page.evaluate(() => window.drawingsPage?.proposals?.length)).toBe(2);
        expect((await documentOf(page)).drawings).toHaveLength(1);
    });

    test('the cursor says what a press will do', async ({ page }) => {
        await openFixture(page, 'drawings.html?case=play');
        await setDocument(page, await trendLine(page, 150, 300));
        const cursor = (): Promise<string> => page.evaluate(() => document.querySelector('#chart canvas')?.getAttribute('style') ?? '');
        const line = (await documentOf(page)).drawings[0]!;
        const at = await pointOf(page, 150, line.anchors[0]!.price);
        await page.mouse.move(at.x + 1, at.y + 1);
        await page.mouse.move(at.x, at.y);
        expect(await cursor()).toContain('move');
        await page.getByRole('button', { name: 'Zone', exact: true }).click();
        await page.mouse.move(600, 400);
        expect(await cursor()).toContain('crosshair');
    });

    test.describe('on a touch screen', () => {
        test.use({ hasTouch: true });

        test('a tap places a point, the selected drawing’s handle follows a finger, and a drag elsewhere pans', async ({ page }) => {
            await openFixture(page, 'drawings.html?case=play');
            await page.getByRole('button', { name: 'Horizontal line', exact: true }).click();
            const touch = await touchScreen(page);
            const a = await barPoint(page, 150);
            await touch.down(a);
            await touch.up();
            await twoFrames(page);
            const placed = (await documentOf(page)).drawings[0];
            expect(placed?.tool).toBe('horizontalLine');
            expect(await page.evaluate(() => window.tapeplotViewport?.drawings.selection)).toBe(placed?.id);
            // A finger on the selected line's handle, within the touch radius of it, drags the line and not the chart.
            const range = await settledRange(page);
            const handle = await pointOf(page, 150, placed!.anchors[0]!.price);
            await touch.down({ x: handle.x + 6, y: handle.y + 4 });
            await touch.move([{ x: handle.x + 6, y: handle.y - 70 }], 6);
            await touch.up();
            await twoFrames(page);
            const moved = (await documentOf(page)).drawings[0]!;
            expect(moved.anchors[0]!.price).toBeGreaterThan(placed!.anchors[0]!.price);
            expect(await settledRange(page)).toEqual(range);
            // A drag away from the selected drawing pans.
            await touch.down({ x: 700, y: 560 });
            await touch.move([{ x: 800, y: 560 }], 6);
            await touch.up();
            expect((await settledRange(page))?.from).not.toBe(range?.from);
        });
    });
});
