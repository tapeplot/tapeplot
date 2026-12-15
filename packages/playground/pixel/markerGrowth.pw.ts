import { expect, test, type Page } from './pixelTest';

// Screenshots of markers that grow with the slot width, on close bars where they keep their radius and on wide
// ones where they have grown, each shape above and below its bar, stacked, inside a bar and labeled.

async function openPage(page: Page, query: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`/packages/playground/pixel/markerGrowth.html${query}`);
    const root = page.locator('html');
    await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

test.describe('markers that grow with the slot width', () => {
    for (const spacing of ['narrow', 'wide'] as const) {
        test(`marker-growth-${spacing}`, async ({ page }) => {
            await openPage(page, `?spacing=${spacing}`);
            const slotWidth = await page.evaluate(() => window.tapeplotViewport?.coordinates(0).slotWidth() ?? null);
            // Narrow, 0.35 × the spacing is under the radius of 4; wide, it is over the maxRadius of 12.
            if (spacing === 'narrow') expect(slotWidth).toBeLessThan(4 / 0.35);
            else expect(slotWidth).toBeGreaterThan(12 / 0.35);
            await expect(page.locator('#chart')).toHaveScreenshot(`marker-growth-${spacing}.png`);
        });
    }
});
