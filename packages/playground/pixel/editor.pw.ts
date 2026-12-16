import type { ChartAction, ChartCommand } from '@tapeplot/core';
import { expect, test, type Page } from './pixelTest';

// A chart drawn from a saved layout against the same chart made by calling the viewport, pixel for pixel, and an editor's
// commands against the pictures they should come back to.

async function open(page: Page, query: string): Promise<void> {
    await page.goto(`/packages/playground/pixel/editor.html?${query}`);
    const root = page.locator('html');
    await expect(root, 'the page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed')).toBeNull();
}

/** A digest of what the chart draws, once a change it is to show has been drawn. */
function digest(page: Page): Promise<string> {
    return page.locator('#chart canvas').evaluate(async (element) => {
        if (!(element instanceof HTMLCanvasElement)) throw new Error('The chart is not a canvas');
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const ctx = element.getContext('2d');
        if (!ctx) throw new Error('The chart canvas has no 2D context');
        const pixels = ctx.getImageData(0, 0, element.width, element.height).data;
        const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
        return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    });
}

/** Sends an editor commands and actions as JSON text, as a remote control does. */
const dispatch = (page: Page, message: ChartCommand | ChartAction): Promise<void> =>
    page.evaluate((text) => window.tapeplotEditor!.dispatch(JSON.parse(text) as never), JSON.stringify(message));

for (const theme of ['dark', 'light'] as const) {
    test(`a saved layout draws the chart made by hand in the ${theme} theme`, async ({ page }) => {
        await open(page, `made=hand&theme=${theme}`);
        const byHand = await digest(page);
        await expect(page.locator('#chart')).toHaveScreenshot(`editor-${theme}.png`);
        await open(page, `made=editor&theme=${theme}`);
        expect(await digest(page)).toBe(byHand);
    });
}

test('changing the theme recolors the layout as if it had been made in it', async ({ page }) => {
    await open(page, 'theme=light');
    const light = await digest(page);
    await open(page, 'theme=dark');
    await page.evaluate(() => window.tapeplotBinding!.setTheme(window.tapeplotThemes!.light));
    expect(await digest(page)).toBe(light);
});

test('every command changes the picture, and undoing them all brings back each one', async ({ page }) => {
    await open(page, '');
    const commands: ChartCommand[] = [
        { type: 'movePane', id: 'macd', index: 1 },
        { type: 'updateStudy', id: 'bands', changes: { hidden: true } },
        { type: 'updateSeries', study: 'rsi', id: 'area', changes: { color: 'blue', belowBase: null } },
        { type: 'updatePane', id: 'rsi', changes: { size: { weight: 0.6 }, scale: { range: 'auto', decimals: null } } },
        { type: 'moveStudy', id: 'ema', pane: 'main', index: 0 },
        { type: 'moveStudy', id: 'rsi', pane: 'macd' },
        { type: 'removeStudy', id: 'volume' },
        { type: 'updatePane', id: 'main', changes: { scale: { mode: 'linear', padding: null } } },
        { type: 'drawings', command: { type: 'remove', id: 'trend' } }
    ];
    const seen = [await digest(page)];
    for (const command of commands) {
        await dispatch(page, command);
        seen.push(await digest(page));
    }
    expect(new Set(seen).size, 'each command should show').toBe(seen.length);
    for (const before of seen.slice(0, -1).reverse()) {
        await dispatch(page, { type: 'undo' });
        expect(await digest(page)).toBe(before);
    }
    for (const after of seen.slice(1)) {
        await dispatch(page, { type: 'redo' });
        expect(await digest(page)).toBe(after);
    }
});

test('dragging a separator and a price axis go to the editor, and a view it saved comes back', async ({ page }) => {
    await open(page, '');
    const before = await digest(page);
    const saved = await page.evaluate(() => JSON.stringify(window.tapeplotEditor!.state));
    const separator = await page.evaluate(() => window.tapeplotViewport!.paneTop(2) - 1);
    await page.mouse.move(600, separator);
    await page.mouse.down();
    await page.mouse.move(600, separator + 30, { steps: 6 });
    await page.mouse.up();
    const sizes = await page.evaluate(() => ({
        layout: window.tapeplotEditor!.layout.panes.map((pane) => pane.size),
        heights: window.tapeplotViewport!.fixedPaneHeights(),
        canUndo: window.tapeplotEditor!.canUndo
    }));
    expect(sizes.canUndo).toBe(true);
    expect(sizes.layout[1]).toEqual({ height: sizes.heights[1] });
    expect(sizes.layout[1]).not.toEqual({ height: 80 });
    await dispatch(page, { type: 'undo' });
    expect(await digest(page)).toBe(before);
    expect(await page.evaluate(() => window.tapeplotEditor!.canUndo), 'one drag is one step').toBe(false);

    await page.mouse.move(1180, 120);
    await page.mouse.down();
    await page.mouse.move(1180, 180, { steps: 4 });
    await page.mouse.up();
    await page.mouse.move(600, 200);
    await page.mouse.down();
    await page.mouse.move(760, 200, { steps: 4 });
    await page.mouse.up();
    const moved = await page.evaluate(() => window.tapeplotEditor!.view);
    expect(Object.keys(moved.priceRanges)).toEqual(['main']);
    expect(moved.time.kind).toBe('range');
    await page.mouse.move(1500, 800);
    await page.evaluate(async (text) => {
        const { view } = JSON.parse(text) as { view: never };
        window.tapeplotEditor!.load({ view });
    }, saved);
    expect(await digest(page)).toBe(before);
    await page.evaluate((view) => window.tapeplotEditor!.load({ view }), moved);
    expect(await page.evaluate(() => window.tapeplotEditor!.view)).toEqual(moved);
});

/** The volume as a running total far below zero, whose labels are wider than any other on the chart. */
const wide = {
    id: 'total',
    name: 'Total',
    source: 'total',
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1 }],
    levels: []
} as const;
const plainScale = { mode: 'linear', range: 'auto' } as const;

/** Gives that study values rising from `first`, and returns the view once they are drawn. */
async function feed(page: Page, first: number): Promise<unknown> {
    await page.evaluate((start) => {
        const bars = window.tapeplotViewport!.slotCount();
        window.tapeplotEditor!.setStudyData('total', { value: Array.from({ length: bars }, (_, i) => start + i * 0.5) });
    }, first);
    await digest(page);
    return page.evaluate(() => window.tapeplotEditor!.view.time);
}

test('a view asked for stays to the digit when the price axis grows or narrows under it', async ({ page }) => {
    await open(page, '');
    const time = { kind: 'latest', bars: 60 } as const;
    await dispatch(page, { type: 'setView', time });
    const axis = (): Promise<number> => page.evaluate(() => window.tapeplotViewport!.neededPriceAxisWidth());
    const narrow = await axis();
    await dispatch(page, { type: 'addStudy', study: wide, newPane: { id: 'total', size: { weight: 0.3 }, scale: plainScale } });
    expect(await feed(page, -123_456_789_012)).toEqual(time);
    expect(await axis()).toBeGreaterThan(narrow);
    const shown = await page.evaluate(() => {
        const range = window.tapeplotViewport!.visibleRange()!;
        return range.to - range.from;
    });
    expect(shown).toBeCloseTo(60, 6);

    // The pane with the widest labels goes as another comes, and the chart has every pane of the layout throughout.
    await dispatch(page, { type: 'moveStudy', id: 'total', newPane: { id: 'other', size: { weight: 0.3 }, scale: plainScale } });
    await dispatch(page, { type: 'removePane', id: 'other' });
    await digest(page);
    expect(await axis()).toBe(narrow);
    const after = await page.evaluate(() => ({
        panes: [window.tapeplotViewport!.paneCount(), window.tapeplotEditor!.layout.panes.length],
        time: window.tapeplotEditor!.view.time
    }));
    expect(after).toEqual({ panes: [4, 4], time });
});

test('undoing a study added to an empty pane leaves the empty pane as it was', async ({ page }) => {
    await open(page, '');
    await dispatch(page, { type: 'addPane', pane: { id: 'empty', size: { weight: 0.3 }, scale: plainScale, studies: [] } });
    const before = await digest(page);
    await dispatch(page, { type: 'addStudy', study: wide, pane: 'empty' });
    // Labels no wider than the others: an axis that has grown stays that wide until the bars or the panes change.
    await feed(page, 1);
    expect(await digest(page)).not.toBe(before);
    await dispatch(page, { type: 'undo' });
    expect(await digest(page)).toBe(before);
});
