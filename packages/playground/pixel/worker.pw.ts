import { existsSync } from 'node:fs';
import { expect, test, type Page } from './pixelTest';
import type { WorkerComparison } from './worker';

// `renderFrame` inside a Web Worker, on an OffscreenCanvas, draws exactly what it draws on the main thread.

const PAGE = '/packages/playground/pixel/worker.html';

/** Monospaced fonts of the machines the suite runs on (macOS, then Linux); the first found is served as a web font. */
const FONT_FILES = ['/System/Library/Fonts/Monaco.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'];
const FONT_PATH = '/tapeplot-worker-font.ttf';

async function comparison(page: Page, query = ''): Promise<WorkerComparison> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGE}${query}`);
    const root = page.locator('html');
    await expect(root, 'the worker page should finish').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the worker page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
    const result = await page.evaluate(() => window.tapeplotWorkerComparison);
    if (!result) throw new Error('The worker page reported no comparison');
    return result;
}

test.describe('renderFrame in a worker', () => {
    // The page's font set is the only one the WebKit stand-in for the default font stack reaches (see pixelTest),
    // so here both threads draw in the fonts that are installed, as they would in Safari.
    test.use({ standInFonts: false });

    test('draws the same pixels on an OffscreenCanvas in a worker as on the page, in installed fonts', async ({ page }) => {
        const result = await comparison(page);
        expect(result.workerHasDocument).toBe(false);
        expect(result.workerHasFonts).toBe(true);
        expect(result.workerRemeasured).toBeNull();
        expect({ width: result.width, height: result.height }).toEqual({ width: 1200, height: 640 });
        expect(result.differing).toBe(0);
    });

    test('draws the same pixels in a web font loaded into the worker’s own font set', async ({ page }) => {
        const result = await comparison(page, await servedFont(page));
        expect(result.workerRemeasured).toBeNull();
        expect(result.differing).toBe(0);
    });

    test('measures label text again when its web font arrives in the worker after it first drew', async ({ page, browserName }) => {
        // Labels measured in the fallback face would keep their widths, and their backings would show it, unless
        // the chart hears the worker's own font set finish loading.
        const result = await comparison(page, `${await servedFont(page)}&late`);
        expect(result.workerRemeasured).toBe(true);
        // Chrome goes on drawing a font a worker has already drawn in its fallback face after the face has loaded,
        // on any canvas of that worker (measured: "11px" of the face measures the same before and after, "11.5px"
        // the face's own width), so there the second picture is still in the fallback face. A worker in Chrome
        // has to load its fonts before it first draws, as the test above does.
        if (browserName === 'chromium') return;
        expect(result.differing).toBe(0);
    });
});

/** Serves a monospaced font of this machine at `FONT_PATH` and returns the worker page's query naming it. */
async function servedFont(page: Page): Promise<string> {
    const file = FONT_FILES.find((path) => existsSync(path));
    if (!file) throw new Error(`None of these font files is on this machine: ${FONT_FILES.join(', ')}`);
    await page.route(`**${FONT_PATH}`, (route) => route.fulfill({ path: file, contentType: 'font/ttf' }));
    return `?font=${encodeURIComponent(FONT_PATH)}`;
}
