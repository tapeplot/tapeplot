import { expect, test, type Page } from './pixelTest';

// What the chart gives assistive technology, read in a real browser: its name and description in Chrome's own
// accessibility tree, the keyboard's announcements in the live region (one for a held key, none for the pointer, none
// when turned off), and, on the story player's replay, a description that holds nothing after the cursor.
// No screen reader runs here; these read what a screen reader would be given.

const ACCESS_PAGE = '/packages/playground/pixel/access.html';
const STORY_PAGE = '/packages/playground/pixel/story.html';

declare global {
    interface Window {
        /** Everything the chart's live region has said since the test began listening. */
        tapeplotSaid?: string[];
    }
}

async function open(page: Page, url: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(url);
    const root = page.locator('html');
    await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
    // A description is written once what the chart shows has been still for a moment.
    await expect(page.locator('[data-tapeplot-description="pending"]')).toHaveCount(0);
}

/** Starts recording what the live region says. */
async function listen(page: Page): Promise<void> {
    await page.evaluate(() => {
        const live = document.querySelector('[data-tapeplot-announcements]');
        if (!live) throw new Error('The chart has no live region');
        const said: string[] = [];
        window.tapeplotSaid = said;
        new MutationObserver(() => said.push(live.textContent ?? '')).observe(live, {
            childList: true,
            characterData: true,
            subtree: true
        });
    });
}

async function said(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        if (!window.tapeplotSaid) throw new Error('The test is not listening to the live region');
        return [...window.tapeplotSaid];
    });
}

/** Presses `key` `count` times, `gap` milliseconds apart, as a held key repeats. */
async function hold(page: Page, key: string, count: number, gap = 30): Promise<void> {
    for (let press = 0; press < count; press++) {
        await page.keyboard.press(key);
        await page.waitForTimeout(gap);
    }
}

/** Longer than the access layer's settle time (`ACCESS_TIMING.announceSettleMs`, 300 ms), with room for a busy machine. */
const SETTLE = 900;

for (const build of ['react', 'web'] as const) {
    test.describe(`the chart built with ${build === 'react' ? '@tapeplot/react' : '@tapeplot/web alone'}`, () => {
        const url = `${ACCESS_PAGE}?with=${build}`;

        test("is named and described in Chrome's accessibility tree, beside a polite live region", async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', "Chrome's accessibility tree is read through its DevTools protocol");
            await open(page, url);
            const session = await page.context().newCDPSession(page);
            await session.send('Accessibility.enable');
            const { nodes } = await session.send('Accessibility.getFullAXTree');
            const chart = nodes.find((node) => node.role?.value === 'application');
            expect(chart?.name?.value).toBe('DEMO, 1 minute price chart');
            const description = String(chart?.description?.value);
            const summary = 'DEMO, 1 minute: 390 bars from Tue 2 Jan 2024 09:30 to Tue 2 Jan 2024 15:59';
            expect(description.slice(0, summary.length)).toBe(summary);
            expect(description).toContain('Last values in view: SMA 20 ');
            expect(description).toContain('in pane 2, RSI 14 ');
            expect(description).toContain('Press Enter to inspect');
            const live = nodes.filter((node) => node.role?.value === 'status');
            expect(live).toHaveLength(1);
            const properties = Object.fromEntries((live[0]?.properties ?? []).map((property) => [property.name, property.value.value]));
            expect(properties).toMatchObject({ live: 'polite', atomic: true });
            // Playwright's own reading of the tree agrees.
            await expect(page.locator('#chart')).toMatchAriaSnapshot(`
                - application "DEMO, 1 minute price chart"
                - status
            `);
        });

        test('announces only the bar a held arrow key stops on, and that bar in full', async ({ page }) => {
            await open(page, url);
            await page.locator('#chart canvas').focus();
            await listen(page);
            await page.keyboard.press('Enter');
            // The keyboard's crosshair starts on the last bar, 15:59; sixty presses to the left leave it on 14:59.
            await hold(page, 'ArrowLeft', 60);
            await page.waitForTimeout(SETTLE);
            const heard = await said(page);
            expect(heard).toHaveLength(1);
            expect(heard[0]).toMatch(
                /^Tue 2 Jan 2024 14:59: open [\d.]+, high [\d.]+, low [\d.]+, close [\d.]+, change [+−][\d.]+%, volume [\d.]+K?\. SMA 20 [\d.]+, EMA 50 [\d.]+ and RSI 14 [\d.]+\.$/
            );
            await expect(page.locator('#live-mirror')).toHaveText(heard[0]!);
            // Escape says inspection is off; an arrow key then moves the view and says what is in view.
            await page.keyboard.press('Escape');
            await page.waitForTimeout(SETTLE);
            await page.keyboard.press('ArrowLeft');
            await page.waitForTimeout(SETTLE);
            expect((await said(page)).slice(1)).toEqual([
                expect.stringMatching(/^Inspection off\.$/),
                expect.stringMatching(/^Showing \d+ bars from /)
            ]);
        });

        test('says nothing for the pointer, which also stops what a key was about to say', async ({ page }) => {
            await open(page, url);
            const box = await page.locator('#chart canvas').boundingBox();
            if (!box) throw new Error('The chart has no box');
            await page.locator('#chart canvas').focus();
            await listen(page);
            await page.mouse.move(box.x + 100, box.y + 200);
            await page.mouse.move(box.x + 900, box.y + 300, { steps: 40 });
            await page.waitForTimeout(SETTLE);
            expect(await said(page)).toEqual([]);
            // Enter, then the pointer moving in before the keys settle, sent in one task so a busy machine cannot let the
            // announcement through between them.
            await page.locator('#chart canvas').evaluate(
                (canvas, point) => {
                    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
                    canvas.dispatchEvent(
                        new PointerEvent('pointermove', { pointerType: 'mouse', isPrimary: true, bubbles: true, ...point })
                    );
                },
                { clientX: box.x + 400, clientY: box.y + 200 }
            );
            await page.waitForTimeout(SETTLE);
            expect(await said(page)).toEqual([]);
        });

        test('announces nothing once turned off, and takes a new instrument name at once', async ({ page }) => {
            await open(page, url);
            await page.locator('#announce').uncheck();
            const canvas = page.locator('#chart canvas');
            await canvas.focus();
            await listen(page);
            await page.keyboard.press('Enter');
            await hold(page, 'ArrowLeft', 5);
            await page.waitForTimeout(SETTLE);
            expect(await said(page)).toEqual([]);
            await page.locator('#instrument').fill('DEMO March 2027');
            await expect(canvas).toHaveAttribute('aria-label', 'DEMO March 2027, 1 minute price chart');
            await page.locator('#instrument').fill('');
            await expect(canvas).toHaveAttribute('aria-label', '1 minute price chart');
        });
    });
}

test.describe('the replay', () => {
    /** The description of every chart in the story player, top to bottom. */
    async function descriptions(page: Page): Promise<string[]> {
        return page
            .locator('[data-tapeplot-story] canvas[aria-describedby]')
            .evaluateAll((canvases) =>
                canvases.map((canvas) => document.getElementById(canvas.getAttribute('aria-describedby') ?? '')?.textContent ?? '')
            );
    }

    test('describes nothing after the cursor', async ({ page }) => {
        // As the pixel test of the same name: each still beside a copy of the story with every bar, fill, evidence and
        // series value after the cursor changed. A description that read anything past the cursor would differ.
        for (const query of [
            'pos=31.5',
            'chapter=2',
            'pos=50.45',
            'story=finer&pos=50.45',
            'story=daily&pos=50.45',
            'story=panes&chapter=2',
            'story=index&pos=41.6'
        ]) {
            await open(page, `${STORY_PAGE}?${query}`);
            const original = await descriptions(page);
            expect(original.length, `the story at ${query} should have a described chart`).toBeGreaterThan(0);
            // The replay chart's description opens with its interval (its name says the instrument); a companion's
            // chart names neither.
            for (const text of original) expect(text).toMatch(/^(\w+: )?\d+ bars? /);
            await open(page, `${STORY_PAGE}?${query}&changed=1`);
            expect(await descriptions(page), `the description at ${query} should not change with what comes after it`).toEqual(original);
        }
    });

    test('ends at the cursor: its last bar is the one forming there', async ({ page }) => {
        // At 31.5 bars into the story's first chapter, the chart holds bars 0 to 31, the last forming: 32 in all.
        await open(page, `${STORY_PAGE}?pos=31.5`);
        const [main] = await descriptions(page);
        expect(main).toMatch(/^5m: 32 bars from /);
        expect(main).not.toContain('out of view');
        // The story's series, by the names the story gives them.
        expect(main).toContain('Last values in view: Average 20 ');
    });
});
