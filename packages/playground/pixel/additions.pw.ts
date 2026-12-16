import { expect, test, type Page } from './pixelTest';
import type { PaneResize, ViewportBehavior } from '@tapeplot/core';

// Charts without candles, level lines and series tags, price formats and scale layout, and the behavior
// switches: screenshots of the three demo pages in both themes, and what each addition does when used.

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

test.describe('demo pages', () => {
    for (const [name, path] of [
        ['balance', 'balance.html'],
        ['equity-area', 'equityArea.html'],
        ['key-levels', 'keyLevels.html']
    ] as const) {
        for (const theme of ['dark', 'light'] as const) {
            test(`${name}-${theme}`, async ({ page }) => {
                await openFixture(page, `${path}${theme === 'light' ? '?theme=light' : ''}`);
                await expect(page.locator('#chart')).toHaveScreenshot(`${name}-${theme}.png`);
            });
        }
    }

    test('balance-crosshair', async ({ page }) => {
        await openFixture(page, 'balance.html');
        await page.mouse.move(700, 300);
        await expect(page.locator('#chart')).toHaveScreenshot('balance-crosshair.png');
    });

    test('price-floor', async ({ page }) => {
        await openFixture(page, 'priceFloor.html');
        // The picture is worth keeping only while the margin under the candles does reach below the floor.
        const scale = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            return { floor: viewport.priceScaleOptions(0).floor, min: viewport.priceScale(0)?.min };
        });
        expect(scale.floor).toBe(0);
        expect(scale.min).toBeLessThan(0);
        await expect(page.locator('#chart')).toHaveScreenshot('price-floor.png');
    });
});

declare global {
    interface Window {
        tapeplotAdditions?: { pointer: unknown[]; resizes: PaneResize[] };
    }
}

/** Starts recording pointer events and pane resizes on the page's viewport. */
async function recordEvents(page: Page): Promise<void> {
    await page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        const record = { pointer: [] as unknown[], resizes: [] as PaneResize[] };
        window.tapeplotAdditions = record;
        viewport.on('pointerMove', (event) => record.pointer.push(event));
        viewport.on('paneResize', (resize) => record.resizes.push(resize));
    });
}

async function recorded(page: Page): Promise<{ pointer: unknown[]; resizes: PaneResize[] }> {
    return page.evaluate(() => {
        if (!window.tapeplotAdditions) throw new Error('Events are not being recorded on this page');
        return window.tapeplotAdditions;
    });
}

function setBehavior(page: Page, changes: Partial<ViewportBehavior>): Promise<void> {
    return page.evaluate((next) => window.tapeplotViewport?.setBehavior(next), changes);
}

async function visibleRange(page: Page): Promise<{ from: number; to: number }> {
    return page.evaluate(() => {
        const range = window.tapeplotViewport?.visibleRange();
        if (!range) throw new Error('The viewport has no visible range');
        return range;
    });
}

function paneSizes(page: Page): Promise<{ width: number; height: number }[]> {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        return viewport.paneSizes();
    });
}

/** The top of each pane in CSS pixels, from the viewport. */
function paneTops(page: Page): Promise<number[]> {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        if (!viewport) throw new Error('The page did not publish its viewport');
        return viewport.paneSizes().map((_, pane) => viewport.paneTop(pane));
    });
}

/** A digest of what the chart draws, once a change it is to show has been drawn. */
function canvasDigest(page: Page): Promise<string> {
    return page.locator('#chart canvas').evaluate(async (element) => {
        if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const ctx = element.getContext('2d');
        if (!ctx) throw new Error('The chart canvas has no 2D context');
        const pixels = ctx.getImageData(0, 0, element.width, element.height).data;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
        return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    });
}

/** How many pixels in a rectangle of the drawn chart, in CSS pixels at ratio 1, are exactly this color (#rrggbb). */
function countColor(page: Page, color: string, rect: { x: number; y: number; width: number; height: number }): Promise<number> {
    return page.evaluate(
        ({ hex, area }) => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('The page did not publish its viewport');
            const ctx = viewport.captureFrame().getContext('2d');
            if (!ctx) throw new Error('The captured frame has no 2D context');
            const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
            const { data } = ctx.getImageData(Math.round(area.x), Math.round(area.y), Math.round(area.width), Math.round(area.height));
            let count = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i] === r && data[i + 1] === g && data[i + 2] === b) count++;
            return count;
        },
        { hex: color, area: rect }
    );
}

function cursor(page: Page): Promise<string> {
    return page.locator('#chart canvas').evaluate((element) => (element instanceof HTMLElement ? element.style.cursor : ''));
}

test.describe('behavior switches', () => {
    test('with the wheel off the page scrolls past the chart, and turned on the wheel zooms again', async ({ page }) => {
        await openFixture(page, 'equityArea.html?tall=on');
        const before = await visibleRange(page);
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, 300);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect(await visibleRange(page)).toEqual(before);
        await page.evaluate(() => window.scrollTo(0, 0));
        await setBehavior(page, { wheel: true });
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -300);
        const zoomed = await visibleRange(page);
        expect(zoomed.to - zoomed.from).toBeLessThan(before.to - before.from);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    test('with pinch off a trackpad pinch is left to the page while the wheel still zooms', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        await setBehavior(page, { pinch: false });
        const before = await visibleRange(page);
        await page.mouse.move(600, 300);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -200);
        await page.keyboard.up('Control');
        expect(await visibleRange(page)).toEqual(before);
        await page.mouse.wheel(0, -200);
        expect((await visibleRange(page)).to - (await visibleRange(page)).from).toBeLessThan(before.to - before.from);
    });

    test('with drag to pan off a drag through a pane or along the time axis moves nothing; touch is left to the page', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -400);
        await setBehavior(page, { dragPan: false });
        const before = await visibleRange(page);
        for (const y of [300, 627]) {
            await page.mouse.move(600, y);
            await page.mouse.down();
            await page.mouse.move(700, y, { steps: 5 });
            await page.mouse.up();
        }
        expect(await visibleRange(page)).toEqual(before);
        expect(await page.locator('#chart canvas').evaluate((element) => (element as HTMLElement).style.touchAction)).toBe('pan-y');
        await setBehavior(page, { pinch: false });
        expect(await page.locator('#chart canvas').evaluate((element) => (element as HTMLElement).style.touchAction)).toBe('pan-x pan-y');
    });

    test('with price axis dragging off the axis does not take hold; its wheel zooms time instead', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        await setBehavior(page, { priceAxisDrag: false });
        const axisX = (await paneSizes(page))[0]!.width + 30;
        await page.mouse.move(axisX, 300);
        expect(await cursor(page)).toBe('crosshair');
        await page.mouse.down();
        await page.mouse.move(axisX, 200, { steps: 5 });
        await page.mouse.up();
        expect(await page.evaluate(() => window.tapeplotViewport?.priceScaleOptions(0).range)).toBe('auto');
        const before = await visibleRange(page);
        await page.mouse.move(axisX, 300);
        await page.mouse.wheel(0, -300);
        const after = await visibleRange(page);
        expect(after.to - after.from).toBeLessThan(before.to - before.from);
        expect(await page.evaluate(() => window.tapeplotViewport?.priceScaleOptions(0).range)).toBe('auto');
    });

    test('with separator dragging off a separator cannot be taken hold of', async ({ page }) => {
        await openFixture(page, 'equityArea.html');
        await setBehavior(page, { separatorDrag: false });
        const separator = (await paneTops(page))[1]! - 1;
        await page.mouse.move(600, separator);
        expect(await cursor(page)).toBe('crosshair');
        await page.mouse.down();
        await page.mouse.move(600, separator - 60, { steps: 5 });
        await page.mouse.up();
        expect(await page.evaluate(() => window.tapeplotViewport?.fixedPaneHeights())).toEqual([null, 84]);
    });

    test('with the keyboard off the chart is not focusable, is an image to assistive technology, and ignores keys', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        await setBehavior(page, { keyboard: false });
        const canvas = page.locator('#chart canvas');
        expect(await canvas.getAttribute('role')).toBe('img');
        expect(await canvas.evaluate((element) => (element as HTMLElement).tabIndex)).toBe(-1);
        const before = await visibleRange(page);
        await canvas.evaluate((element) => (element as HTMLElement).focus());
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        expect(await visibleRange(page)).toEqual(before);
        await setBehavior(page, { keyboard: true });
        expect(await canvas.getAttribute('role')).toBe('application');
        await canvas.focus();
        await page.keyboard.press('ArrowLeft');
        expect(await visibleRange(page)).not.toEqual(before);
    });

    test('with the crosshair price off only the vertical line and time tag show, as a linked crosshair does', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        await recordEvents(page);
        await setBehavior(page, { crosshairPrice: false });
        await page.mouse.move(500, 300);
        const pointed = await canvasDigest(page);
        const { pointer } = await recorded(page);
        const event = pointer.at(-1) as { index: number; price: number | null };
        expect(event.price).not.toBeNull();
        await page.mouse.move(1500, 800);
        await page.evaluate((index) => {
            const viewport = window.tapeplotViewport;
            const time = viewport?.indexToTime(Math.round(index));
            if (!viewport || time === null || time === undefined) throw new Error('No time at the crosshair');
            viewport.showCrosshairAt(time);
        }, event.index);
        expect(await canvasDigest(page)).toBe(pointed);
    });

    test('the last price shows as a line and tag, a tag alone, or not at all', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        const probe = async () =>
            page.evaluate(() => {
                const viewport = window.tapeplotViewport;
                const bars = window.tapeplotBars;
                if (!viewport || !bars) throw new Error('The page did not publish its viewport and bars');
                const last = bars.at(-1)!;
                const coordinates = viewport.coordinates(0);
                const y = Math.round(coordinates.priceToY(last.close) ?? Number.NaN);
                // The empty slots of the right margin, where nothing but the last-price line crosses this row.
                const left = Math.ceil((coordinates.indexToX(bars.length) ?? Number.NaN) + 4);
                const width = coordinates.size().width;
                const ctx = viewport.captureFrame().getContext('2d');
                if (!ctx) throw new Error('No 2D context');
                const row = ctx.getImageData(left, y, width - left - 2, 1).data;
                const tag = ctx.getImageData(width + 4, y, 1, 1).data;
                const background = ctx.getImageData(width - 3, 5, 1, 1).data;
                const differs = (data: Uint8ClampedArray, at: number) =>
                    data[at] !== background[0] || data[at + 1] !== background[1] || data[at + 2] !== background[2];
                let marked = 0;
                for (let i = 0; i < row.length; i += 4) if (differs(row, i)) marked++;
                return { line: marked > 0, tag: differs(tag, 0) };
            });
        expect(await probe()).toEqual({ line: true, tag: true });
        await setBehavior(page, { lastPrice: 'tag' });
        expect(await probe()).toEqual({ line: false, tag: true });
        await setBehavior(page, { lastPrice: 'none' });
        expect(await probe()).toEqual({ line: false, tag: false });
    });

    test('a right margin leaves empty slots after the newest, on a fit, at End and while following live data', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        expect((await visibleRange(page)).to).toBeCloseTo(389.5 + 12, 6);
        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -500);
        const canvas = page.locator('#chart canvas');
        await canvas.focus();
        await page.keyboard.press('End');
        expect((await visibleRange(page)).to).toBeCloseTo(389.5 + 12, 6);
        await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            const last = window.tapeplotBars?.at(-1);
            if (!viewport || !last) throw new Error('No viewport or bars');
            viewport.updateBar({ ...last, time: last.time + 60 });
        });
        expect((await visibleRange(page)).to).toBeCloseTo(390.5 + 12, 6);
        await setBehavior(page, { rightMargin: 0 });
        await page.mouse.dblclick(600, 627);
        expect((await visibleRange(page)).to).toBeCloseTo(390.5, 6);
        await expect(page.evaluate(() => window.tapeplotViewport?.setBehavior({ rightMargin: -1 }))).rejects.toThrow(
            'rightMargin must be a finite number of slots'
        );
    });

    test('isDestroyed tells whether the viewport has been destroyed', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        const result = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('No viewport');
            const before = viewport.isDestroyed();
            viewport.destroy();
            let error = '';
            try {
                viewport.setBehavior({ wheel: false });
            } catch (thrown) {
                error = thrown instanceof Error ? thrown.message : String(thrown);
            }
            return { before, after: viewport.isDestroyed(), error };
        });
        expect(result).toEqual({ before: false, after: true, error: 'This viewport has been destroyed' });
    });
});

test.describe('charts without bars', () => {
    test('switching from times to bars and back draws the same pictures, with nothing kept from the other axis', async ({ page }) => {
        await openFixture(page, 'balance.html');
        await recordEvents(page);
        const original = await canvasDigest(page);
        await page.mouse.move(600, 300);
        const switchTo = (kind: 'bars' | 'times') =>
            page.evaluate((target) => {
                const viewport = window.tapeplotViewport;
                const balance = window.tapeplotBalance;
                if (!viewport || !balance) throw new Error('The page did not publish its viewport and data');
                if (target === 'times') {
                    viewport.setTimes(balance.times);
                } else {
                    // A bar on each day the balances have, so the slots are the same and only the candles differ.
                    viewport.setBars(
                        balance.times.map((time, i) => {
                            const close = 20_000 + Math.sin(i / 7) * 3000;
                            return { time, open: close - 200, high: close + 400, low: close - 400, close, volume: 1 };
                        })
                    );
                }
                return { mode: viewport.axisMode(), range: viewport.visibleRange() };
            }, kind);
        const bars = await switchTo('bars');
        expect(bars.mode).toBe('bars');
        // The crosshair from before the switch is gone, and so reported.
        expect((await recorded(page)).pointer.at(-1)).toBeNull();
        await page.mouse.move(1500, 800);
        const withBars = await canvasDigest(page);
        expect(withBars).not.toBe(original);
        const times = await switchTo('times');
        expect(times.mode).toBe('times');
        expect(times.range).toEqual({ from: -0.5, to: (await page.evaluate(() => window.tapeplotBalance!.times.length)) - 0.5 + 6 });
        expect(await canvasDigest(page)).toBe(original);
        await switchTo('bars');
        expect(await canvasDigest(page)).toBe(withBars);
    });

    test('a histogram colored by bar direction keeps a chart on bars, saying why, and changes nothing', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        const before = await canvasDigest(page);
        const error = await page.evaluate(() => {
            try {
                window.tapeplotViewport?.setTimes([1, 2, 3]);
                return null;
            } catch (thrown) {
                return thrown instanceof Error ? thrown.message : String(thrown);
            }
        });
        expect(error).toContain('cannot color its columns by bar direction');
        expect(await page.evaluate(() => window.tapeplotViewport?.axisMode())).toBe('bars');
        expect(await canvasDigest(page)).toBe(before);
    });

    test('live slots arrive with appendTime and the view follows them, as it follows live bars', async ({ page }) => {
        await openFixture(page, 'equityArea.html');
        const result = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('No viewport');
            const before = viewport.visibleRange();
            const last = viewport.indexToTime((before?.to ?? 0) - 0.5);
            if (last === null) throw new Error('No last slot');
            viewport.appendTime(last + 86_400);
            const refusals: string[] = [];
            for (const call of [
                () => viewport.appendTime(last - 86_400),
                () => viewport.updateBar({ time: last + 2 * 86_400, open: 1, high: 1, low: 1, close: 1, volume: 1 })
            ]) {
                try {
                    call();
                } catch (thrown) {
                    refusals.push(thrown instanceof Error ? thrown.message : String(thrown));
                }
            }
            return { before, after: viewport.visibleRange(), refusals };
        });
        expect(result.after!.to).toBeCloseTo(result.before!.to + 1, 6);
        expect(result.refusals[0]).toContain('is before the last slot’s time');
        expect(result.refusals[1]).toContain('set from times, so it takes no bars');
    });
});

test.describe('panes of fixed height', () => {
    test('keep their height when the chart is resized, while the weighted panes take the change', async ({ page }) => {
        await openFixture(page, 'equityArea.html');
        expect((await paneSizes(page)).map((size) => size.height)).toEqual([522, 84]);
        await page.locator('#chart').evaluate((element) => ((element as HTMLElement).style.height = '500px'));
        await expect.poll(async () => (await paneSizes(page)).map((size) => size.height)).toEqual([382, 84]);
    });

    test('a separator drag changes the fixed height, and reports it with the weights', async ({ page }) => {
        await openFixture(page, 'equityArea.html');
        await recordEvents(page);
        const separator = (await paneTops(page))[1]! - 1;
        await page.mouse.move(600, separator);
        expect(await cursor(page)).toBe('row-resize');
        await page.mouse.down();
        await page.mouse.move(600, separator - 40, { steps: 4 });
        await page.mouse.up();
        const fixed = await page.evaluate(() => window.tapeplotViewport?.fixedPaneHeights());
        expect(fixed).toEqual([null, 124]);
        expect((await paneSizes(page)).map((size) => size.height)).toEqual([482, 124]);
        const { resizes } = await recorded(page);
        expect(resizes.at(-1)).toEqual({
            weights: await page.evaluate(() => window.tapeplotViewport!.paneWeights()),
            heights: [null, 124],
            done: true
        });
        expect(
            resizes.filter((resize) => resize.done),
            'a drag ends once'
        ).toHaveLength(1);
        // The drag stops at the minimum height.
        await page.mouse.move(600, separator - 40);
        await page.mouse.down();
        await page.mouse.move(600, separator + 400, { steps: 4 });
        await page.mouse.up();
        expect(await page.evaluate(() => window.tapeplotViewport?.fixedPaneHeights())).toEqual([null, 32]);
    });
});

test.describe('price formats and scale layout', () => {
    test('a compact format abbreviates the axis, so it needs less room; a custom one is called for the labels', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        const widths = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            if (!viewport) throw new Error('No viewport');
            const pane = viewport.addPane(0.3);
            viewport
                .addHistogram(pane, { colors: { by: 'single', color: '#888888' } })
                .setValues(Array.from({ length: 390 }, (_, i) => 2_000_000_000 + i * 1_000_000));
            // Each width is read after a frame, which widens the axis for the labels it draws.
            viewport.captureFrame();
            const plain = viewport.paneSizes()[0]!.width;
            viewport.setPriceScale(pane, { format: { kind: 'compact' } });
            viewport.captureFrame();
            const volume = viewport.paneSizes()[0]!.width;
            let calls = 0;
            viewport.setPriceScale(pane, {
                format: {
                    kind: 'custom',
                    format: (price) => {
                        calls++;
                        return `${Math.round(price / 1e9)} bn`;
                    }
                }
            });
            viewport.captureFrame();
            return { plain, volume, calls, options: viewport.priceScaleOptions(pane).format?.kind };
        });
        expect(widths.volume).toBeGreaterThan(widths.plain);
        expect(widths.calls).toBeGreaterThan(0);
        expect(widths.options).toBe('custom');
    });

    test('a level wholly out of view draws nothing and shows no tag', async ({ page }) => {
        await openFixture(page, 'keyLevels.html');
        const magenta = '#ff00ff';
        const y = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            const bars = window.tapeplotBars;
            if (!viewport || !bars) throw new Error('No viewport or bars');
            const price = (bars[30]!.high + bars[30]!.low) / 2;
            viewport.addLevel(0, { price, color: '#FF00FF', style: 'solid', axisLabel: true, from: bars[10]!.time, to: bars[50]!.time });
            return Math.round(viewport.coordinates(0).priceToY(price) ?? Number.NaN);
        });
        const width = (await paneSizes(page))[0]!.width;
        const tag = { x: width + 2, y: y - 4, width: 40, height: 8 };
        expect(await countColor(page, magenta, tag)).toBeGreaterThan(0);
        expect(await countColor(page, magenta, { x: 0, y, width, height: 1 })).toBeGreaterThan(0);
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 100, to: 380 }));
        expect(await countColor(page, magenta, tag)).toBe(0);
        expect(await countColor(page, magenta, { x: 0, y: y - 2, width, height: 5 })).toBe(0);
    });
});

test.describe('lines joined across gaps', () => {
    for (const [form, bars, gap] of [
        ['exact', 390, [150, 200]],
        ['pixel-column', 23_400, [9_000, 12_000]]
    ] as const) {
        test(`a joined line crosses a gap and stops at its last value (${form} form)`, async ({ page }) => {
            await openFixture(page, `panes.html?bars=${bars}`);
            const [gapStart, gapEnd] = gap;
            const probe = await page.evaluate(
                ({ count, start, end }) => {
                    const viewport = window.tapeplotViewport;
                    if (!viewport) throw new Error('The page did not publish its viewport');
                    const pane = viewport.addPane(0.3);
                    viewport.setPriceScale(pane, { range: { min: 0, max: 200 } });
                    // Rising across the gap, and ending well before the last bar.
                    const last = count - Math.round(count / 10);
                    const values = Array.from({ length: count }, (_, i) =>
                        i > last || (i >= start && i <= end) ? Number.NaN : i < start ? 80 : 120
                    );
                    viewport.addLine(pane, { color: '#FF00FF', width: 2, gaps: 'join' }).setValues(values);
                    const tops = viewport.paneSizes().map((_, index) => viewport.paneTop(index));
                    const coordinates = viewport.coordinates(pane);
                    const frame = viewport.captureFrame();
                    const ctx = frame.getContext('2d');
                    if (!ctx) throw new Error('The captured frame has no 2D context');
                    /** Whether the line's color is in a small box about the joined line at this bar. */
                    const lineAt = (index: number, value: number): boolean => {
                        const x = Math.round(coordinates.indexToX(index) ?? Number.NaN);
                        const y = tops[pane]! + Math.round(coordinates.priceToY(value) ?? Number.NaN);
                        const { data } = ctx.getImageData(x - 2, y - 2, 5, 5);
                        for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 1]! < 80 && data[i + 2]! > 200) return true;
                        return false;
                    };
                    const across = (t: number) => lineAt(start - 1 + (end - start + 2) * t, 80 + 40 * t);
                    return {
                        inGap: [0.25, 0.5, 0.75].map(across),
                        beyondLast: lineAt(last + Math.round(count / 20), 120)
                    };
                },
                { count: bars, start: gapStart, end: gapEnd }
            );
            expect(probe).toEqual({ inGap: [true, true, true], beyondLast: false });
        });
    }
});
