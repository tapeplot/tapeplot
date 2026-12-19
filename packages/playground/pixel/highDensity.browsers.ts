import { expect, test } from './pixelTest';

// Pages of the pixel suite in WebKit at two device pixels to the CSS pixel, as most Safari users see them, which no
// Chrome baseline shows. Nothing is compared with a picture: each page must draw without an error, report that it
// is ready, and give every chart canvas a backing store of twice its CSS size, so the chart is drawn sharp. The
// `webkit-2x` project of `bun run pixels:browsers` runs this file alone.

const PAGES = '/packages/playground/pixel';

/** One page of each kind: bars with a scene, several panes, scene items, polish details, levels, linked charts and React. */
const REPRESENTATIVE_PAGES = [
    'renderer.html',
    'panes.html',
    'scene.html',
    'polish.html',
    'keyLevels.html',
    'linked.html',
    'drawings.html?case=manager',
    'react.html',
    'worker.html'
] as const;

test.describe('at two device pixels to the CSS pixel', () => {
    // Safari's own fonts, since nothing here is compared with Chrome.
    test.use({ standInFonts: false });

    for (const path of REPRESENTATIVE_PAGES) {
        test(`${path} draws sharp`, async ({ page }) => {
            const pageErrors: string[] = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            await page.goto(`${PAGES}/${path}`);
            const root = page.locator('html');
            await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
            expect(await root.getAttribute('data-failed'), 'the page should not report a failure').toBeNull();
            expect(pageErrors).toEqual([]);
            expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2);
            const canvases = await page.locator('canvas').evaluateAll((elements) =>
                elements.map((element) => {
                    if (!(element instanceof HTMLCanvasElement)) throw new Error('A canvas locator found another element');
                    const box = element.getBoundingClientRect();
                    return { backing: [element.width, element.height], css: [box.width, box.height] };
                })
            );
            expect(canvases.length, 'the page should draw at least one chart').toBeGreaterThan(0);
            for (const { backing, css } of canvases) {
                expect(css[0], 'a chart should have a size').toBeGreaterThan(0);
                expect(backing).toEqual([Math.round(css[0]! * 2), Math.round(css[1]! * 2)]);
            }
        });
    }
});
