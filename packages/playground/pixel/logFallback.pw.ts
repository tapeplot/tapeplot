import { expect, test, type Page } from './pixelTest';
import type { PriceScaleChange, PriceScaleMode } from '@tapeplot/core';

// A log pane holding only values above zero, beside the same pane once a series reaching zero is added: the second
// is drawn, ticked and labeled as a linear pane, and goes back to log when the series leaves.

async function openPage(page: Page): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto('/packages/playground/pixel/logFallback.html');
    const root = page.locator('html');
    await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

/** The mode each chart's main pane asks for and the mode it is drawn in, left then right. */
async function modes(page: Page): Promise<{ asked: PriceScaleMode; drawn: PriceScaleMode | undefined }[]> {
    return page.evaluate(() => {
        const viewports = window.tapeplotViewports;
        if (!viewports) throw new Error('The page did not publish its viewports');
        return viewports.map((viewport) => ({ asked: viewport.priceScaleOptions(0).mode, drawn: viewport.priceScale(0)?.mode }));
    });
}

test.describe('a log scale holding a value at or below zero', () => {
    test('log-fallback', async ({ page }) => {
        await openPage(page);
        expect(await modes(page)).toEqual([
            { asked: 'log', drawn: 'log' },
            { asked: 'log', drawn: 'linear' }
        ]);
        await expect(page.locator('#chart')).toHaveScreenshot('log-fallback.png');
    });

    test('dragging the price axis reports the mode drawn beside the one asked for, and the pane goes back to log', async ({ page }) => {
        await openPage(page);
        await page.evaluate(() => {
            const viewports = window.tapeplotViewports;
            if (!viewports) throw new Error('The page did not publish its viewports');
            window.tapeplotScaleChanges = viewports.map(() => []);
            viewports.forEach((viewport, side) =>
                viewport.on('priceScaleChange', (change) => window.tapeplotScaleChanges?.[side]?.push(change))
            );
        });
        // Down the price axis of each chart, which squeezes its scale.
        for (const id of ['#positive', '#zero']) {
            const box = await page.locator(id).boundingBox();
            if (!box) throw new Error(`${id} has no box`);
            await page.mouse.move(box.x + box.width - 15, box.y + 200);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width - 15, box.y + 260, { steps: 4 });
            await page.mouse.up();
        }
        const changes = await page.evaluate(() => window.tapeplotScaleChanges ?? []);
        const reported = changes.map((side) => side.map((change) => [change.options.mode, change.drawnMode]));
        expect(reported.map((side) => side.length > 0)).toEqual([true, true]);
        expect(new Set(reported[0]!.map((pair) => pair.join()))).toEqual(new Set(['log,log']));
        expect(new Set(reported[1]!.map((pair) => pair.join()))).toEqual(new Set(['log,linear']));

        // The left chart's scale is now a fixed range above zero. A series reaching below zero turns it linear,
        // keeping that range, and once the series is removed it is drawn in log again.
        const left = await page.evaluate(() => {
            const positive = window.tapeplotViewports?.[0];
            if (!positive) throw new Error('The page did not publish its viewports');
            const range = positive.priceScaleOptions(0).range;
            const line = positive.addLine(0, { color: '#FF00FF', width: 1 });
            line.setValues([5, -6]);
            const withNegative = positive.priceScale(0);
            line.remove();
            return { range, withNegative, removed: positive.priceScale(0) };
        });
        if (left.range === 'auto') throw new Error('The drag should have fixed the left chart’s range');
        expect(left.withNegative).toEqual({ mode: 'linear', min: left.range.min, max: left.range.max, base: 0 });
        expect(left.removed).toEqual({ mode: 'log', min: left.range.min, max: left.range.max, base: 0 });
    });
});

declare global {
    interface Window {
        /** Each chart's scale changes, left then right, as `priceScaleChange` reported them. */
        tapeplotScaleChanges?: PriceScaleChange[][];
    }
}
