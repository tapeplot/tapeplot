import { expect, test, type Page } from './pixelTest';

// A second instrument compared with the bars on a percent scale (`percentBase: 'own'`): how it looks fitted and with a
// later view, and that both read 0% at the first slot in view, which moves with the view.

const PAGES = '/packages/playground/pixel';
/** The second instrument's line on the dark page, as `compare.ts` colors it. */
const COMPARED_RGB = [0xf5, 0x9e, 0x0b] as const;

async function openPage(page: Page, query = ''): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGES}/compare.html${query}`);
    const root = page.locator('html');
    await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

/** Where the first slot in view is, and the y of 0% and of the second instrument's last value as its own change. */
interface FirstInView {
    slot: number;
    x: number;
    zeroY: number;
    lastY: number;
    lastSlot: number;
    lastX: number;
}

function firstInView(page: Page): Promise<FirstInView> {
    return page.evaluate(() => {
        const viewport = window.tapeplotViewport;
        const compared = window.tapeplotCompared;
        if (!viewport || !compared) throw new Error('The page did not publish its viewport');
        const range = viewport.visibleRange();
        const scale = viewport.priceScale(0);
        if (!range || !scale) throw new Error('The chart has no view');
        // A slot counts while any of it is in view.
        const slot = Math.max(0, Math.ceil(range.from - 0.5));
        const coordinates = viewport.coordinates(0);
        const zeroY = coordinates.priceToY(scale.base);
        const lastSlot = compared.length - 1;
        const lastY = coordinates.priceToY(scale.base * (compared[lastSlot]! / compared[slot]!));
        const x = coordinates.indexToX(slot);
        const lastX = coordinates.indexToX(lastSlot);
        if (zeroY === null || lastY === null || x === null || lastX === null) throw new Error('The chart has no layout');
        return { slot, x, zeroY, lastY, lastSlot, lastX };
    });
}

/** Whether the second instrument's color is drawn within two pixels of a point of the chart's canvas. */
function comparedDrawnAt(page: Page, x: number, y: number): Promise<boolean> {
    return page.locator('#chart canvas').evaluate(
        (element, [px, py, rgb]) => {
            if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
            const ctx = element.getContext('2d');
            if (!ctx) throw new Error('The chart canvas has no 2D context');
            const ratio = element.width / element.getBoundingClientRect().width;
            const reach = Math.ceil(2 * ratio);
            const left = Math.round(px * ratio) - reach;
            const top = Math.round(py * ratio) - reach;
            const { data } = ctx.getImageData(left, top, 2 * reach + 1, 2 * reach + 1);
            for (let at = 0; at < data.length; at += 4) {
                const distance = Math.abs(data[at]! - rgb[0]) + Math.abs(data[at + 1]! - rgb[1]) + Math.abs(data[at + 2]! - rgb[2]);
                if (distance <= 24) return true;
            }
            return false;
        },
        [x, y, COMPARED_RGB] as const
    );
}

test.describe('a second instrument compared on a percent scale', () => {
    for (const [name, query] of [
        ['compare-percent', ''],
        ['compare-percent-later', '?from=230']
    ] as const) {
        test(name, async ({ page }) => {
            await openPage(page, query);
            await expect(page.locator('#chart')).toHaveScreenshot(`${name}.png`);
        });
    }

    test('both read 0% at the first slot in view, which moves with the view', async ({ page }) => {
        await openPage(page);
        // Each view starts 0.4 of a slot before a slot's center, so that slot is the first in view and its point is on the
        // canvas: a line's point just off the canvas would reach it only on its way to the next.
        for (const from of [null, 39.6, 229.6]) {
            if (from !== null) {
                await page.evaluate((start) => window.tapeplotViewport?.setVisibleRange({ from: start, to: 389.5 }), from);
                await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            }
            const view = await firstInView(page);
            expect(view.slot, 'the first slot in view').toBe(from === null ? 0 : Math.ceil(from - 0.5));
            expect(await page.evaluate(() => window.tapeplotViewport?.priceScale(0)?.mode)).toBe('percent');
            // The bars' first close in view is 0% by definition; the second instrument's first value is drawn there too,
            // and its last value at its own change since then.
            expect(await comparedDrawnAt(page, view.x, view.zeroY), `the second instrument at 0% at slot ${view.slot}`).toBe(true);
            expect(await comparedDrawnAt(page, view.lastX, view.lastY), 'its last value at its own change').toBe(true);
        }
    });
});
