import { expect, test, type Page } from './pixelTest';
import type { ItemHover } from '@tapeplot/core';

// Axis tags that would cover one another are spread apart, level titles go where they are asked (or where they
// fit), levels can count towards auto-fit, linked charts can share one price axis width, and the draw event says
// what a frame drew. Screenshots of polish.html in each case, and what each does when used.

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

declare global {
    interface Window {
        /** Every item the page's chart reported under the pointer, recorded by the test. */
        polishHovers?: (ItemHover | null)[];
    }
}

test.describe('Tapeplot axis tags, level titles, levels in auto-fit and a shared axis width', () => {
    test('polish-tags', async ({ page }) => {
        await openFixture(page, 'polish.html?case=tags');
        await expect(page.locator('#chart')).toHaveScreenshot('polish-tags.png');
    });

    test('the draw event tells a frame with no bars from one that drew them', async ({ page }) => {
        await openFixture(page, 'polish.html?case=tags');
        const draws = await page.evaluate(() => window.polishDraws ?? null);
        if (!draws) throw new Error('The tags page keeps no draws');
        expect(draws[0]).toEqual({ slots: 0, panes: 1, panesWithData: 0 });
        expect(draws.at(-1)).toEqual({ slots: 160, panes: 1, panesWithData: 1 });
    });

    test('a level is found by its tag where the tag was moved to, and tags never cover one another', async ({ page }) => {
        await openFixture(page, 'polish.html?case=tags');
        const box = await page.locator('#chart').boundingBox();
        if (!box) throw new Error('The chart has no box');
        const layout = await page.evaluate(() => {
            const viewport = window.tapeplotViewport;
            const bars = window.polishBars;
            const last = bars?.at(-1);
            if (!viewport || !last) throw new Error('The tags page has no chart');
            const pane = viewport.coordinates(0);
            const y = (price: number): number => {
                const at = pane.priceToY(price);
                if (at === null) throw new Error(`The price ${price} has no y`);
                return at;
            };
            window.polishHovers = [];
            const hovers = window.polishHovers;
            viewport.on('itemHover', (hover) => hovers.push(hover));
            return { axisX: pane.size().width + 12, above: y(last.close + 0.04), at: y(last.close), below: y(last.close - 0.03) };
        });
        // Down the price axis two pixels at a time, through the crowded tags and a little past them.
        const first = Math.floor(layout.above) - 60;
        const runs = new Map<string, number[]>();
        for (let y = first; y <= layout.below + 60; y += 2) {
            await page.mouse.move(box.x + layout.axisX, box.y + y);
            const item = await page.evaluate(() => window.polishHovers?.at(-1)?.item ?? null);
            if (item !== null) runs.set(item, [...(runs.get(item) ?? []), y]);
        }
        const span = (id: string): { top: number; bottom: number } => {
            const ys = runs.get(id);
            if (!ys) throw new Error(`The tag of ${id} was never under the pointer`);
            const top = Math.min(...ys);
            const bottom = Math.max(...ys);
            // One tag's run is unbroken and no taller than a tag.
            expect(ys.length, `the run of ${id}`).toBe((bottom - top) / 2 + 1);
            expect(bottom - top).toBeLessThan(18);
            return { top, bottom };
        };
        const above = span('above');
        const at = span('at');
        const below = span('below');
        // In price order, none covering another.
        expect(above.bottom).toBeLessThan(at.top);
        expect(at.bottom).toBeLessThan(below.top);
        // The outer tags were moved off their prices: each is found away from its price's own y.
        expect(above.bottom).toBeLessThan(layout.above);
        expect(below.top).toBeGreaterThan(layout.below);
        expect(runs.has('far')).toBe(false);
    });

    test('polish-titles', async ({ page }) => {
        await openFixture(page, 'polish.html?case=titles');
        await expect(page.locator('#chart')).toHaveScreenshot('polish-titles.png');
    });

    test('polish-fit', async ({ page }) => {
        await openFixture(page, 'polish.html?case=fit');
        await expect(page.locator('#chart')).toHaveScreenshot('polish-fit.png');
    });

    test('a bounded level with autoFit is taken in while it is in view by time; one without never is', async ({ page }) => {
        await openFixture(page, 'polish.html?case=fit');
        const read = (): Promise<{ min: number; max: number; target: number; below: number }> =>
            page.evaluate(() => {
                const viewport = window.tapeplotViewport;
                const bars = window.polishBars;
                const scale = viewport?.priceScale(0);
                if (!viewport || !bars || !scale) throw new Error('The fit page has no fitted chart');
                const high = Math.max(...bars.map((bar) => bar.high));
                const low = Math.min(...bars.map((bar) => bar.low));
                return { min: scale.min, max: scale.max, target: 2 * high - low, below: 2 * low - high };
            });
        const whole = await read();
        expect(whole.max).toBeGreaterThan(whole.target);
        expect(whole.min).toBeGreaterThan(whole.below);
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 120, to: 199 }));
        await twoFrames(page);
        const later = await read();
        expect(later.max).toBeLessThan(later.target);
        // Scrolled back so that only the level's last bar is in view, it is taken in again.
        await page.evaluate(() => window.tapeplotViewport?.setVisibleRange({ from: 90, to: 150 }));
        await twoFrames(page);
        expect((await read()).max).toBeGreaterThan(whole.target);
    });

    test('polish-shared', async ({ page }) => {
        await openFixture(page, 'polish.html?case=shared');
        await expect(page.locator('#chart')).toHaveScreenshot('polish-shared.png');
    });

    test('linked charts sharing the axis width line up, settle, follow a wider need and go back when unlinked', async ({ page }) => {
        const layout = (): Promise<{ widths: number[]; xs: (number | null)[] }> =>
            page.evaluate(() => {
                const viewports = window.tapeplotViewports;
                if (!viewports) throw new Error('The shared page has no charts');
                return {
                    widths: viewports.map((viewport) => viewport.coordinates(0).size().width),
                    xs: viewports.map((viewport) => viewport.coordinates(0).indexToX(150))
                };
            });
        await openFixture(page, 'polish.html?case=shared&share=0');
        const apart = await layout();
        // Unshared, the chart of wider prices has narrower panes.
        expect(apart.widths[0]).toBeGreaterThan(apart.widths[1]!);

        await openFixture(page, 'polish.html?case=shared');
        const together = await layout();
        expect(together.widths).toEqual([apart.widths[1], apart.widths[1]]);
        expect(together.xs[0]).toBe(together.xs[1]!);
        // Settled: with nothing changing, no chart draws again.
        const drawn = await page.evaluate(() => window.polishDraws?.length ?? 0);
        for (let i = 0; i < 5; i++) await twoFrames(page);
        expect(await page.evaluate(() => window.polishDraws?.length ?? 0)).toBe(drawn);

        // The lower chart's labels grow longer: its axis widens, and the upper follows within a frame or two.
        await page.evaluate(() => {
            const lower = window.tapeplotViewports?.[1];
            if (!lower) throw new Error('The shared page has no lower chart');
            lower.setPriceScale(0, { decimals: 6 });
        });
        await twoFrames(page);
        await twoFrames(page);
        const wider = await layout();
        expect(wider.widths[0]).toBe(wider.widths[1]!);
        expect(wider.widths[1]).toBeLessThan(together.widths[1]!);
        expect(wider.xs[0]).toBe(wider.xs[1]!);

        // Unlinked, each chart goes back to the width it needs itself.
        await page.evaluate(() => window.tapeplotUnlink?.());
        await twoFrames(page);
        const unlinked = await layout();
        expect(unlinked.widths[0]).toBe(apart.widths[0]);
        expect(unlinked.widths[1]).toBe(wider.widths[1]);
    });
});
