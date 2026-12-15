import { expect, test, type Page } from './pixelTest';

// Screenshots of every kind of scene item drawn by the canvas renderer, and hit tests through the page's helper.

const PAGES = '/packages/playground/pixel';

async function openScene(page: Page, query: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGES}/scene.html${query}`);
    const root = page.locator('html');
    await expect(root, 'the scene page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the scene page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

test.describe('Tapeplot scene items', () => {
    for (const [name, query] of [
        ['scene-day-dark', ''],
        ['scene-day-light', '?theme=light'],
        // Sixty days: labels thin out by priority and bar, and none overlap.
        ['scene-quarter-dark', '?bars=23400'],
        ['scene-quarter-light', '?bars=23400&theme=light']
    ] as const) {
        test(name, async ({ page }) => {
            await openScene(page, query);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test.describe('on a high-density screen', () => {
        test.use({ deviceScaleFactor: 2 });
        test('scene-day-light-2x', async ({ page }) => {
            await openScene(page, '?theme=light');
            // Kept at device scale, so the baseline shows whether edges fall on device pixels.
            await expect(page.locator('#chart')).toHaveScreenshot('scene-day-light-2x.png', { scale: 'device' });
        });
    });

    test('hit tests name what was drawn under the point', async ({ page }) => {
        await openScene(page, '');
        const result = await page.evaluate(() => {
            const hit = window.tapeplotSceneHit;
            const viewport = window.tapeplotViewport;
            if (!hit || !viewport) throw new Error('The scene page has no hit test helper');
            const coordinates = viewport.coordinates(0);
            const { width, height } = coordinates.size();
            const xOf = (index: number): number => {
                const x = coordinates.indexToX(index);
                if (x === null) throw new Error('The chart has no view');
                return x;
            };
            /** Every id met going down the column of a bar, in order, each once. */
            const column = (index: number, offset = 0): string[] => {
                const met: string[] = [];
                for (let y = 0; y < height; y++) {
                    const id = hit(xOf(index) + offset, y, 0);
                    if (id !== null && met[met.length - 1] !== id) met.push(id);
                }
                return met;
            };
            const stack = column(165);
            const stackY = (id: string): number => {
                for (let y = 0; y < height; y++) if (hit(xOf(165), y, 0) === id) return y;
                throw new Error(`Nothing named ${id} in the column of bar 165`);
            };
            return {
                stack,
                // The label of the middle marker in the stack, to its right.
                fundingLabel: hit(xOf(165) + 20, stackY('stack-2-0') + 1, 0),
                longEntry: column(40),
                levels: column(220),
                zone: column(75),
                zoneName: column(87),
                wedge: column(340),
                empty: hit(xOf(200), height - 4, 0),
                overAxis: hit(width + 10, height / 2, 3)
            };
        });
        const order = (ids: string[], wanted: string[]) => ids.filter((id) => wanted.includes(id));
        // Stacked above the bar in the order given, so the last is topmost.
        expect(order(result.stack, ['stack-1-0', 'stack-2-0', 'stack-3-0'])).toEqual(['stack-3-0', 'stack-2-0', 'stack-1-0']);
        expect(result.fundingLabel).toBe('stack-2-0');
        expect(result.longEntry).toContain('long-entry-0');
        expect(order(result.levels, ['target-0', 'fib-0', 'stop-0'])).toEqual(['target-0', 'fib-0', 'stop-0']);
        expect(result.zone).toContain('zone-0');
        expect(result.zoneName).toContain('zone-name-0');
        expect(result.wedge).toContain('wedge-0');
        expect(result.empty).toBeNull();
        expect(result.overAxis).toBeNull();
    });
});
