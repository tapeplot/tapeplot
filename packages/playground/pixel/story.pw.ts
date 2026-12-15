import { expect, test, type Page } from './pixelTest';

// The story player's pictures at fixed play times, its behavior under a mocked clock, and the proof, in pixels, that
// nothing after the replay's cursor reaches the picture.

const PAGE = '/packages/playground/pixel/story.html';

declare global {
    interface Window {
        /** The animation frames a page asked for, and those still to run, counted by the test's own wrapper. */
        frameCount?: () => { requested: number; pending: number };
    }
}

async function openStory(page: Page, query: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGE}?${query}`);
    const root = page.locator('html');
    await expect(root, 'the story page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the story page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

const player = (page: Page) => page.locator('[data-tapeplot-story]');

/**
 * The whole player, compared in Chrome alone, and its chart, compared in every engine. The player's own text is HTML, at up to 68 pixels, which each engine rasterizes its own way by
 * thousands of pixels; an allowance that large would let a missing line through, so other engines check the chart.
 * A story's companions are compared in every engine too, their title chips (HTML) masked.
 */
async function expectPictures(page: Page, browserName: string, name: string): Promise<void> {
    if (browserName === 'chromium') await expect(player(page)).toHaveScreenshot(`${name}.png`);
    // The decision card is HTML too, so it is masked here; the player's picture in Chrome shows it. A docked card's
    // unseen copy, kept over the chart to be measured, draws nothing and is not masked.
    await expect(page.locator('[data-tapeplot-story-chart]')).toHaveScreenshot(`${name}-chart.png`, {
        mask: [page.locator('[data-tapeplot-card]:not([data-tapeplot-card="measure"])')]
    });
    const companions = page.locator('[data-tapeplot-companions]');
    if ((await companions.count()) > 0) {
        await expect(companions).toHaveScreenshot(`${name}-companions.png`, { mask: [companions.locator('[data-tapeplot-chip]')] });
    }
}

test.describe('the story player', () => {
    for (const [name, query] of [
        // Each chapter of the breakout in the hold that ends it: the badge, the caption, and the chapter's spotlight
        // (entry and exit) and decision card (signal).
        ['story-1-setup', 'chapter=1'],
        ['story-2-signal-card', 'chapter=2'],
        ['story-3-entry-spotlight', 'chapter=3'],
        ['story-4-holding', 'chapter=4'],
        ['story-5-exit-spotlight', 'chapter=5'],
        ['story-6-after', 'chapter=6'],
        // A bar forming: along its path (illustrative), and from the minutes that have closed.
        ['story-forming-path', 'pos=50.45'],
        ['story-forming-finer', 'story=finer&pos=50.45'],
        ['story-final', 'at=end'],
        ['story-losing-exit', 'story=losing&chapter=5'],
        ['story-open-card', 'story=open&chapter=2'],
        ['story-open-end', 'story=open&at=end'],
        ['story-plain', 'story=plain&chapter=4'],
        // A recorded signal decided while its bar formed: the signal chapter stops at the decision, the bar still
        // forming; the entry chapter's card is a checklist as context, with its lines; a story with no signal recorded.
        ['story-signal-decided', 'story=decided&chapter=2'],
        ['story-entry-context-card', 'story=decided&chapter=4'],
        // A trade just taken, its bars short of the camera's span: the entry's context card goes beside the entry, where
        // the entry's flag reaches, and keeps off the flag, wide and embedded.
        ['story-entry-reading', 'story=reading&chapter=4'],
        ['story-entry-reading-embedded', 'story=reading&layout=embedded&chapter=4'],
        ['story-exit-host-caption', 'story=decided&chapter=6'],
        ['story-unsignaled', 'story=unsignaled&chapter=2'],
        ['story-embedded', 'layout=embedded&chapter=4'],
        ['story-preview', 'layout=preview'],
        ['story-light', 'theme=light&chapter=2'],
        ['story-light-preview', 'theme=light&layout=preview&story=losing'],
        ['story-blue-orange', 'palette=blueOrange&story=losing&chapter=5'],
        // Companions: the day forming from the story's closed bars while it holds, and closed at the end; the exchange's
        // day, which its bars do not form, absent until it closes; an index and the hour in a row at the entry, in a
        // column on a narrow page, and in an embedded player made tall enough for them.
        ['story-daily-holding', 'story=daily&chapter=4'],
        ['story-daily-end', 'story=daily&at=end'],
        ['story-unformed-holding', 'story=unformed&chapter=4'],
        ['story-index-entry', 'story=index&chapter=3'],
        ['story-index-narrow', 'story=index&chapter=5&width=520'],
        ['story-companions-embedded', 'story=index&layout=embedded&height=720&chapter=4'],
        // Embedded at a phone's width: play, slider, clock and speed stay on one line, the clock without the length.
        ['story-embedded-phone', 'layout=embedded&width=295&chapter=4'],
        // Readings on lines: the signal lighting the EMA it reads, its mark on the line and the card beside it; an RSI in
        // a pane below with its rule line at 60 lit and the card on its reading, in both themes and on a narrow page; two
        // panes below, at the signal and at rest, embedded and as a still preview.
        ['story-ema-signal', 'story=ema&chapter=2'],
        ['story-rsi-signal', 'story=rsi&chapter=2'],
        ['story-rsi-light', 'story=rsi&chapter=2&theme=light'],
        ['story-rsi-narrow', 'story=rsi&chapter=2&width=520'],
        ['story-panes-signal', 'story=panes&chapter=2'],
        ['story-panes-holding', 'story=panes&chapter=4'],
        ['story-panes-embedded', 'story=panes&layout=embedded&chapter=2'],
        ['story-panes-preview', 'story=panes&layout=preview'],
        // A host's setup checks, every one lit at the signal and the card the host's own item with a detail and four
        // long lines above the signal bar: the card keeps off the lit readings and labels, the labels off the card and
        // the RSI pane's chip (its level at 90 near the top); embedded at a phone's width, where the card does not fit
        // over the chart, docked under it, at the layout's height and in a taller panel.
        ['story-conditions-signal', 'story=conditions&chapter=2'],
        ['story-conditions-embedded', 'story=conditions&layout=embedded&chapter=2'],
        ['story-conditions-phone', 'story=conditions&layout=embedded&width=295&chapter=2'],
        ['story-conditions-phone-tall', 'story=conditions&layout=embedded&width=295&height=640&chapter=2'],
        // A lower pane's level near its top (90 of 0 to 100) just over a reading on the newest bar (82): both are named,
        // the level along its line where the reading's label takes the room by the bar; wide, embedded and at 375.
        ['story-level-signal', 'story=level&chapter=2'],
        ['story-level-embedded', 'story=level&layout=embedded&chapter=2'],
        ['story-level-narrow', 'story=level&chapter=2&width=375'],
        // Shared. With the rules and the strategy hidden: no evidence and no card, the RSI pane gone with the rule line
        // that was all it held, the volume pane kept as context, the header without the strategy. With prices indexed
        // to the entry, every price a percent from it (axis, last-price tag, flags, levels, captions, header, footer):
        // at the end, embedded at the exit's typed caption, at a phone's width, and as a preview; a lower pane of
        // amounts in price (a MACD), scaled with the bars and read in percent; and the entry chapter's card, its typed
        // numbers written, with the header's open result.
        ['story-shared-rules-hidden', 'story=panes&hide=rules,strategy&chapter=2'],
        ['story-indexed', 'story=typed&prices=indexed&at=end'],
        ['story-indexed-embedded', 'story=typed&prices=indexed&layout=embedded&chapter=6'],
        ['story-indexed-phone', 'story=typed&prices=indexed&layout=embedded&width=295&chapter=4'],
        ['story-indexed-preview', 'story=typed&prices=indexed&layout=preview'],
        ['story-indexed-pane', 'story=macd&prices=indexed&chapter=2'],
        ['story-indexed-card', 'story=typed&prices=indexed&chapter=4'],
        // Played blind: stopped at the decision with nothing of the trade, the question in the caption's place, wide,
        // embedded and at a phone's width, with companions (their bars without the trade's marks), and indexed (written
        // from the price at the decision); then after each call, the ordinary replay at its end with the call stated.
        ['story-blind', 'blind=1'],
        ['story-blind-embedded', 'layout=embedded&blind=1'],
        ['story-blind-phone', 'layout=embedded&width=295&blind=1'],
        ['story-blind-companions', 'story=index&blind=1'],
        ['story-blind-indexed', 'story=typed&prices=indexed&blind=1'],
        ['story-blind-long', 'blind=1&call=long'],
        ['story-blind-short', 'blind=1&call=short'],
        ['story-blind-pass', 'layout=embedded&blind=1&call=pass']
    ] as const) {
        test(name, async ({ page, browserName }) => {
            await openStory(page, query);
            await expectPictures(page, browserName, name);
        });
    }

    test.describe('on a high-density screen', () => {
        test.use({ deviceScaleFactor: 2 });
        test('story-embedded-2x', async ({ page, browserName }) => {
            await openStory(page, 'layout=embedded&chapter=3');
            await expectPictures(page, browserName, 'story-embedded-2x');
        });
    });

    test('nothing after the cursor reaches the picture', async ({ page }) => {
        // The same still from the story and from a copy with every bar, fill, evidence and series value after the
        // cursor changed: forming bars on the path and from minutes, a decision card, the exit's lock, and the end.
        for (const query of [
            'pos=31.5',
            'chapter=2',
            'pos=50.45',
            'story=finer&pos=50.45',
            'chapter=4',
            'chapter=5',
            'story=losing&pos=33.7',
            'story=open&pos=60.2',
            'story=decided&chapter=2',
            'story=decided&chapter=4',
            // Companions: a day forming from the story's bars, a day they do not form, an index forming from its own
            // minutes and the hour from the story's bars, and both after the exit.
            'story=daily&pos=50.45',
            'story=daily&chapter=4',
            'story=unformed&pos=50.45',
            'story=index&pos=41.6',
            'story=index&chapter=6',
            // Lit lines and lower panes: at the signal, a bar forming, and after the exit.
            'story=rsi&chapter=2',
            'story=panes&chapter=2',
            'story=panes&pos=50.45',
            'story=panes&chapter=6'
        ]) {
            await openStory(page, query);
            const original = await player(page).screenshot();
            await openStory(page, `${query}&changed=1`);
            const changed = await player(page).screenshot();
            expect(changed.equals(original), `the picture at ${query} should not change with what comes after it`).toBe(true);
        }
    });
});

/** The page's frame, as its data attributes report it. */
async function frameOf(page: Page): Promise<{ time: number; position: number; chapter: number; result: string }> {
    return page.evaluate(() => {
        const data = document.documentElement.dataset;
        return {
            time: Number(data.storyTime),
            position: Number(data.storyPosition),
            chapter: Number(data.storyChapter),
            result: data.storyResult ?? ''
        };
    });
}

async function controls(page: Page): Promise<{ starts: number[]; duration: number }> {
    return page.evaluate(() => {
        const story = window.tapeplotStory;
        if (!story) throw new Error('The page did not publish its controls');
        return { starts: story.chapterStarts, duration: story.duration };
    });
}

test.describe('playing a story', () => {
    test('play reaches the end on time, and pause holds', async ({ page }) => {
        await page.clock.install({ time: 0 });
        await openStory(page, '');
        const { duration } = await controls(page);
        // An installed clock still runs with the machine's. Held still, the only time that passes is what the test
        // runs, so the bounds below hold however busy the machine is.
        await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
        await page.getByRole('button', { name: 'Play' }).click();
        await page.clock.runFor(3000);
        const playing = await frameOf(page);
        // A frame comes every 16 milliseconds of the mocked clock.
        expect(playing.time).toBeGreaterThan(3000 - 40);
        expect(playing.time).toBeLessThanOrEqual(3000);
        await page.getByRole('button', { name: 'Pause' }).click();
        const paused = await frameOf(page);
        await page.clock.runFor(5000);
        expect(await frameOf(page)).toEqual(paused);
        await page.getByRole('button', { name: 'Play' }).click();
        await page.clock.runFor(duration);
        // The last frame is drawn when React next renders, which the mocked clock does not hold back.
        await expect.poll(async () => (await frameOf(page)).time).toBe(duration);
        expect((await frameOf(page)).result).toBe('closed');
        await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(false);
    });

    test('plays at the speed chosen, and says so', async ({ page }) => {
        await page.clock.install({ time: 0 });
        await openStory(page, '');
        await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
        await page.getByRole('button', { name: 'Speed 1×' }).click();
        // The player's own live region, which no live region of a chart inside it can be taken for.
        await expect(player(page).locator('[data-tapeplot-story-announcer]')).toHaveText('Speed 2×');
        await page.getByRole('button', { name: 'Play' }).click();
        await page.clock.runFor(3000);
        // Twice the play time the mocked clock ran, give or take a frame of it.
        const playing = await frameOf(page);
        expect(playing.time).toBeGreaterThan(6000 - 80);
        expect(playing.time).toBeLessThanOrEqual(6000);
    });

    test('scrubbing back draws what playing forward drew', async ({ page }) => {
        await page.clock.install({ time: 0 });
        await openStory(page, '');
        await page.getByRole('button', { name: 'Play' }).click();
        await page.clock.runFor(15_000);
        await page.getByRole('button', { name: 'Pause' }).click();
        // Wherever the pause caught it, in the holding chapter with a bar forming.
        const target = (await frameOf(page)).time;
        expect(target).toBeGreaterThanOrEqual(15_000);
        await page.mouse.move(0, 0);
        const forward = await player(page).screenshot();
        await page.evaluate((time) => {
            const story = window.tapeplotStory;
            if (!story) throw new Error('The page did not publish its controls');
            story.seek(story.duration);
            story.seek(time);
        }, target);
        await expect.poll(async () => (await frameOf(page)).time).toBe(target);
        const back = await player(page).screenshot();
        expect(back.equals(forward), 'the picture arrived at backwards should be the one played to').toBe(true);
    });

    test('answers its keyboard map', async ({ page, browserName }) => {
        await openStory(page, '');
        const { starts, duration } = await controls(page);
        await player(page).focus();
        const position = async () => (await frameOf(page)).position;
        await page.keyboard.press('3');
        expect((await frameOf(page)).time).toBe(starts[2]);
        const entry = await position();
        await page.keyboard.press('ArrowRight');
        expect(await position()).toBe(entry + 1);
        await page.keyboard.press('ArrowLeft');
        expect(await position()).toBe(entry);
        // An arrow goes to the moment a bar is first reached, which may be the end of the chapter before.
        const { chapter } = await frameOf(page);
        await page.keyboard.press('Shift+ArrowRight');
        expect((await frameOf(page)).time).toBe(starts[chapter + 1]);
        await page.keyboard.press('End');
        expect((await frameOf(page)).time).toBe(duration);
        await page.keyboard.press('Home');
        expect((await frameOf(page)).time).toBe(0);
        await page.keyboard.press('Space');
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(true);
        await page.keyboard.press('k');
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(false);
        // > and < step the speed, stopping at the ends.
        const speed = page.getByRole('button', { name: /^Speed/ });
        await page.keyboard.press('>');
        await expect(speed).toHaveAccessibleName('Speed 2×');
        await page.keyboard.press('>');
        await page.keyboard.press('>');
        await expect(speed).toHaveAccessibleName('Speed 4×');
        await page.keyboard.press('<');
        await expect(speed).toHaveAccessibleName('Speed 2×');
        // A focus ring shows on the control the keyboard reaches; WebKit on a Mac tabs to buttons with Option held.
        await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
        const ring = await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.style.outline : ''));
        expect(ring).toContain('solid');
    });

    test("the header wraps only between its items, with a long strategy name, at the full, embedded and a phone's width", async ({
        page
    }) => {
        const long = encodeURIComponent('Zephyr range breakout, long only, with a trailing average exit and a volume filter');
        for (const query of [
            `at=end&strategy=${long}`,
            `at=end&layout=embedded&strategy=${long}`,
            `at=end&layout=embedded&width=343&strategy=${long}`
        ]) {
            await openStory(page, query);
            const layout = await page.evaluate(() => {
                const section = document.querySelector<HTMLElement>('[data-tapeplot-story]')!;
                const header = section.querySelector('header')!.getBoundingClientRect();
                const items = [...section.querySelectorAll<HTMLElement>('[data-tapeplot-fact], [data-tapeplot-name-part]')];
                return {
                    text: items.map((item) => item.textContent),
                    // An item broken inside itself has more than one line box.
                    broken: items.filter((item) => item.getClientRects().length !== 1).map((item) => item.textContent),
                    outside: items
                        .filter((item) => {
                            const box = item.getBoundingClientRect();
                            return box.left < header.left - 0.5 || box.right > header.right + 0.5;
                        })
                        .map((item) => item.textContent),
                    overflow: section.scrollWidth - section.clientWidth,
                    chart: section.querySelector('[data-tapeplot-story-chart]')!.getBoundingClientRect().height
                };
            });
            expect(layout.text, query).toContain('Held 1h 41m');
            expect(layout.broken, query).toEqual([]);
            expect(layout.outside, query).toEqual([]);
            expect(layout.overflow, query).toBe(0);
            expect(layout.chart, query).toBeGreaterThan(150);
        }
    });

    test("the player's keys never scroll the page, and Space on a button presses it once", async ({ page }) => {
        await openStory(page, 'tall=1');
        await player(page).scrollIntoViewIfNeeded();
        const scroll = () => page.evaluate(() => [window.scrollX, window.scrollY]);
        expect((await scroll())[1]).toBeGreaterThan(0);
        // Every key the player answers; the up and down arrows are the page's own and still scroll it.
        const keys = [
            'ArrowRight',
            'ArrowRight',
            'End',
            'Home',
            'ArrowLeft',
            'Shift+ArrowRight',
            'Shift+ArrowLeft',
            '2',
            'End',
            'k',
            'k',
            '>',
            '<'
        ];
        const { starts } = await controls(page);
        for (const focused of ['player', 'chip', 'play', 'slider'] as const) {
            const target =
                focused === 'player'
                    ? player(page)
                    : focused === 'chip'
                      ? page.getByRole('button', { name: /^Chapter 2/ })
                      : focused === 'play'
                        ? page.getByRole('button', { name: /^(Play|Pause)$/ })
                        : page.getByRole('slider');
            await target.focus();
            const at = await scroll();
            for (const key of keys) {
                await page.keyboard.press(key);
                expect(await scroll(), `${key} with the ${focused} focused should not scroll the page`).toEqual(at);
            }
            // A browser scrolls smoothly, after the key: still where it was a moment later.
            await page.waitForTimeout(300);
            expect(await scroll(), `the keys with the ${focused} focused should not scroll the page`).toEqual(at);
        }
        // Space on a focused chip goes to its chapter once; on the play button it plays, once.
        await page.getByRole('button', { name: /^Chapter 3/ }).focus();
        const settled = await scroll();
        await page.keyboard.press('Space');
        expect((await frameOf(page)).time).toBe(starts[2]);
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(false);
        await page.getByRole('button', { name: 'Play' }).focus();
        await page.keyboard.press('Space');
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(true);
        await page.keyboard.press('Space');
        expect(await page.evaluate(() => window.tapeplotStory?.playing())).toBe(false);
        await page.waitForTimeout(300);
        expect(await scroll()).toEqual(settled);
    });

    test('with reduced motion, plays whole chapters', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.clock.install({ time: 0 });
        await openStory(page, '');
        const { starts } = await controls(page);
        await page.getByRole('button', { name: 'Play' }).click();
        await page.clock.runFor(1000);
        // Part way through the setup chapter, the chart already shows where the chapter ends, with no frame between.
        const into = await frameOf(page);
        expect(into.time).toBeLessThan(starts[1]!);
        expect(into.chapter).toBe(0);
        const end = await page.evaluate(() => {
            const story = window.tapeplotStory;
            if (!story) throw new Error('The page did not publish its controls');
            return story.frame()?.position ?? null;
        });
        expect(end).toBe(40);
        await page.clock.runFor(starts[1]! - 1000 + 100);
        expect(await frameOf(page)).toMatchObject({ chapter: 1, position: 41 });
    });

    test('leaves no frame scheduled once removed', async ({ page }) => {
        await page.addInitScript(() => {
            const native = window.requestAnimationFrame.bind(window);
            const cancel = window.cancelAnimationFrame.bind(window);
            const pending = new Set<number>();
            let requested = 0;
            window.requestAnimationFrame = (callback) => {
                requested++;
                const id = native((time) => {
                    pending.delete(id);
                    callback(time);
                });
                pending.add(id);
                return id;
            };
            window.cancelAnimationFrame = (id) => {
                pending.delete(id);
                cancel(id);
            };
            window.frameCount = () => ({ requested, pending: pending.size });
        });
        await openStory(page, '');
        await page.getByRole('button', { name: 'Play' }).click();
        await page.waitForFunction(() => Number(document.documentElement.dataset.storyTime) > 300);
        await page.evaluate(() => window.tapeplotStory?.unmount());
        const count = () =>
            page.evaluate(() => {
                if (!window.frameCount) throw new Error('The page did not count its frames');
                return window.frameCount();
            });
        // A frame already asked for may still run once; after it, nothing asks again.
        await page.waitForTimeout(100);
        const after = await count();
        expect(after.pending).toBe(0);
        await page.waitForTimeout(500);
        expect((await count()).requested).toBe(after.requested);
    });
});
