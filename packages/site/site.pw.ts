import { expect, test, type Page } from '@playwright/test';

/*
 * The built page in Chrome, at a desktop size and a phone's: it loads with no console error (a breach of the Content
 * -Security-Policy is one), asks nothing of any other origin, draws its three charts as they come into view, and the
 * story plays and pauses.
 */

const VIEWPORTS = [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'phone', width: 375, height: 812 }
] as const;
const CHARTS = ['hero-chart', 'story-player', 'drawings-chart'] as const;

/** Everything the page says in its console at the error level, its uncaught errors, and every address it asks for. */
function watch(page: Page): { errors: string[]; requests: string[] } {
    const seen = { errors: [] as string[], requests: [] as string[] };
    page.on('console', (message) => {
        if (message.type() === 'error') seen.errors.push(message.text());
    });
    page.on('pageerror', (error) => seen.errors.push(error.message));
    page.on('request', (request) => seen.requests.push(request.url()));
    return seen;
}

/** The value of the story player's slider, the play time it shows. */
const sliderValue = (page: Page): Promise<number> => page.locator('#story-player input[type="range"]').inputValue().then(Number);

for (const viewport of VIEWPORTS) {
    test.describe(`at ${viewport.width} by ${viewport.height}`, () => {
        test.use({ viewport: { width: viewport.width, height: viewport.height } });

        test('the page loads cleanly, draws its charts and plays the story', async ({ page, baseURL }) => {
            const seen = watch(page);
            const response = await page.goto('/');
            expect(response?.status()).toBe(200);
            expect(response?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");

            for (const id of CHARTS) {
                const host = page.locator(`#${id}`);
                await host.scrollIntoViewIfNeeded();
                await expect(host, `${id} should be drawn`).toHaveAttribute('data-chart', 'drawn', { timeout: 15_000 });
            }

            const player = page.locator('#story-player');
            await player.scrollIntoViewIfNeeded();
            expect(await sliderValue(page), 'the story should wait for play').toBe(0);
            await player.getByRole('button', { name: 'Play', exact: true }).click();
            await expect.poll(() => sliderValue(page), { message: 'the story should play' }).toBeGreaterThan(0);
            await player.getByRole('button', { name: 'Pause', exact: true }).click();
            const paused = await sliderValue(page);
            await page.waitForTimeout(600);
            expect(await sliderValue(page), 'the story should stay where it was paused').toBe(paused);

            expect(seen.errors, 'the console should have no errors').toEqual([]);
            const origin = new URL(baseURL ?? '').origin;
            expect(
                seen.requests.filter((url) => new URL(url).origin !== origin),
                'no request should leave the origin'
            ).toEqual([]);
        });
    });
}

test("an address with no page answers 404 with the site's own page", async ({ page }) => {
    const seen = watch(page);
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no page at this address.');
    // Chrome reports the page's own status, and nothing else.
    expect(seen.errors).toEqual(['Failed to load resource: the server responded with a status of 404 (Not Found)']);
});

test('a copy button copies its command', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/#install');
    const command = 'npm install @tapeplot/core @tapeplot/web';
    await page.getByRole('button', { name: `Copy ${command}`, exact: true }).click();
    await expect(page.locator('#copy-status')).toHaveText(`Copied: ${command}`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
});
