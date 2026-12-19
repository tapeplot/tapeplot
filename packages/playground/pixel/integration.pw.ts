import { expect, test, type Page } from './pixelTest';
import type { BarRange, SceneItem } from '@tapeplot/core';
import { existsSync } from 'node:fs';

// Behavior of the canvas viewport in a real browser, on charts each test builds through the
// integration page's kit: items under the pointer, the crosshair a chart shows, flat bars,
// time-stamped points across a change of bars, and a fit held while the panes change width.

const PAGE = '/packages/playground/pixel/integration.html';

async function openKit(page: Page): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(PAGE);
    const root = page.locator('html');
    await expect(root, 'the integration page should load').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the integration page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

/** Waits until what changed has been drawn and reported. */
async function settle(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const kit = window.tapeplotKit;
        if (!kit) throw new Error('The integration page has no kit');
        await kit.frames();
    });
}

/** Expects a range that shows each of `bars` bars whole, and `margin` empty slots after the last. */
function expectEveryBar(range: BarRange | null, bars: number, margin = 0): void {
    if (!range) throw new Error('The chart has no visible range');
    expect(range.from, 'the first bar should be wholly in view').toBeCloseTo(-0.5, 6);
    expect(range.to).toBeCloseTo(bars - 0.5 + margin, 6);
}

/** The item a recording last reported under the pointer of chart `chart` (null for none), and that chart's cursor. */
async function hovered(page: Page, recording: string, chart = 0): Promise<{ item: string | null; pane: number | null; cursor: string }> {
    await settle(page);
    return page.evaluate(
        ({ recording, chart }) => {
            const kit = window.tapeplotKit;
            const viewport = kit?.charts[chart];
            if (!kit || !viewport) throw new Error(`The integration page has no chart ${chart}`);
            const last = kit.recordings[recording]?.itemHover.at(-1) ?? null;
            return { item: last?.item ?? null, pane: last?.pane ?? null, cursor: kit.canvasOf(viewport).style.cursor };
        },
        { recording, chart }
    );
}

/** A chart of 80 bars with a main pane of scene items and levels, and a second pane with a level of its own. */
async function itemChart(page: Page) {
    return page.evaluate(async () => {
        const kit = window.tapeplotKit;
        if (!kit) throw new Error('The integration page has no kit');
        const bars = kit.bars(80);
        const viewport = kit.chart('Items');
        viewport.setBars(bars);
        const low = Math.min(...bars.map((bar) => bar.low));
        const high = Math.max(...bars.map((bar) => bar.high));
        const at = (fraction: number): number => low + (high - low) * fraction;
        const level = at(0.5);
        const pivot = at(0.15);
        const mark = at(0.9);
        viewport.setScene(
            0,
            kit.core.buildScene([
                { kind: 'marker', id: 'entry', at: { index: 20, price: mark }, shape: 'circle', radius: 6, fill: '#22C7A0' },
                { kind: 'marker', at: { index: 70, price: mark }, shape: 'square', radius: 6, fill: '#888888' },
                {
                    kind: 'rect',
                    id: 'zoneAbove',
                    from: { index: 42, price: at(0.45) },
                    to: { index: 48, price: at(0.55) },
                    fill: '#ff000040',
                    layer: 'above'
                },
                {
                    kind: 'rect',
                    id: 'zoneBelow',
                    from: { index: 55, price: at(0.3) },
                    to: { index: 65, price: at(0.7) },
                    fill: '#0000ff40',
                    layer: 'below'
                }
            ])
        );
        viewport.addLevel(0, { id: 'stop', price: level, color: '#ff5555', style: 'dashed', title: 'Stop', axisLabel: true });
        viewport.addLevel(0, { id: 'pivot', price: pivot, color: '#ffaa00', style: 'solid', from: bars[30]!.time, to: bars[35]!.time });
        const lower = viewport.addPane(0.4);
        viewport.addLine(lower, { color: '#4488ff', width: 1 }).setValues(bars.map((_, i) => 40 + (i % 20)));
        viewport.addLevel(lower, { id: 'osc', price: 50, color: '#cccccc', style: 'dotted' });
        await kit.frames();
        const point = (index: number, price: number, pane = 0) => kit.pagePoint(viewport, pane, index, price);
        const stop = point(10, level);
        const box = kit.canvasOf(viewport).getBoundingClientRect();
        return {
            entry: point(20, mark),
            unnamed: point(70, mark),
            stop,
            stopNear: { x: stop.x, y: stop.y + 2 },
            stopOff: { x: stop.x, y: stop.y + 12 },
            zoneAboveOnLevel: point(45, level),
            zoneBelowOnLevel: point(60, level),
            zoneBelowOffLevel: point(60, at(0.62)),
            pivotIn: point(32, pivot),
            pivotOut: point(39, pivot),
            tag: { x: box.left + viewport.coordinates(0).size().width + 12, y: stop.y },
            axisElsewhere: { x: box.left + viewport.coordinates(0).size().width + 12, y: point(10, at(0.8)).y },
            osc: point(10, 50, lower),
            empty: point(30, at(0.95))
        };
    });
}

test.describe('Tapeplot items under the pointer', () => {
    test('hover names scene items and levels by the drawn order, and the cursor follows', async ({ page }) => {
        await openKit(page);
        const at = await itemChart(page);
        // Nothing listens yet, so nothing is looked for and the cursor stays as gestures set it.
        await page.mouse.move(at.entry.x, at.entry.y);
        expect(await hovered(page, 'items')).toEqual({ item: null, pane: null, cursor: 'crosshair' });
        await page.evaluate(() => {
            const kit = window.tapeplotKit;
            const viewport = kit?.charts[0];
            if (!kit || !viewport) throw new Error('The integration page has no chart');
            kit.record('items', viewport, ['itemHover', 'itemClick']);
        });
        // The first listener is told at once about the item under a pointer that has not moved.
        expect(await hovered(page, 'items')).toEqual({ item: 'entry', pane: 0, cursor: 'pointer' });

        const expectations: [keyof typeof at, string | null, number | null][] = [
            ['stop', 'stop', 0],
            ['stopNear', 'stop', 0],
            ['stopOff', null, null],
            // A rect drawn above the bars covers the level; a rect drawn below them is covered by it.
            ['zoneAboveOnLevel', 'zoneAbove', 0],
            ['zoneBelowOnLevel', 'stop', 0],
            ['zoneBelowOffLevel', 'zoneBelow', 0],
            // A bounded level is there only along its span.
            ['pivotIn', 'pivot', 0],
            ['pivotOut', null, null],
            // A level's tag on the price axis counts as the level.
            ['tag', 'stop', 0],
            ['axisElsewhere', null, null],
            ['osc', 'osc', 1],
            // A scene item with no id is not reported.
            ['unnamed', null, null],
            ['empty', null, null]
        ];
        for (const [name, item, pane] of expectations) {
            const point = at[name];
            await page.mouse.move(point.x, point.y);
            const now = await hovered(page, 'items');
            expect({ name, item: now.item, pane: now.pane }).toEqual({ name, item, pane });
            expect(now.cursor === 'pointer', `the cursor over ${name}`).toBe(item !== null);
        }
        // Each change was reported once: no repeats for moves that stayed on one item.
        const reported = await page.evaluate(() => window.tapeplotKit?.recordings.items?.itemHover.map((hover) => hover?.item ?? null));
        expect(reported).toEqual(['entry', 'stop', null, 'zoneAbove', 'stop', 'zoneBelow', 'pivot', null, 'stop', null, 'osc', null]);
    });

    test('clicks carry the item under them, and a click on the price axis counts only on a level’s tag', async ({ page }) => {
        await openKit(page);
        const at = await itemChart(page);
        await page.evaluate(() => {
            const kit = window.tapeplotKit;
            const viewport = kit?.charts[0];
            if (!kit || !viewport) throw new Error('The integration page has no chart');
            kit.record('clicks', viewport, ['itemClick']);
        });
        for (const point of [at.entry, at.empty, at.tag, at.axisElsewhere, at.osc]) {
            await page.mouse.click(point.x, point.y);
            await settle(page);
        }
        const clicks = await page.evaluate(() =>
            window.tapeplotKit?.recordings.clicks?.itemClick.map((click) => ({
                item: click.item,
                pane: click.pane,
                index: Math.round(click.index)
            }))
        );
        expect(clicks).toEqual([
            { item: 'entry', pane: 0, index: 20 },
            { item: null, pane: 0, index: 30 },
            { item: 'stop', pane: 0, index: expect.any(Number) },
            { item: 'osc', pane: 1, index: 10 }
        ]);
    });

    test('nothing is reported while a drag moves the chart, and the item under the pointer is found again after', async ({ page }) => {
        await openKit(page);
        const at = await itemChart(page);
        await page.evaluate(() => {
            const kit = window.tapeplotKit;
            const viewport = kit?.charts[0];
            if (!kit || !viewport) throw new Error('The integration page has no chart');
            kit.record('drag', viewport, ['itemHover']);
        });
        await page.mouse.move(at.entry.x, at.entry.y);
        expect((await hovered(page, 'drag')).item).toBe('entry');
        await page.mouse.down();
        // The chart pans with the pointer, so the marker stays under it all the way.
        for (let step = 1; step <= 8; step++) {
            await page.mouse.move(at.entry.x + step * 5, at.entry.y);
            const during = await hovered(page, 'drag');
            expect(during.item).toBeNull();
            expect(during.cursor).not.toBe('pointer');
        }
        // Held still before release, so no glide carries the chart on.
        await page.waitForTimeout(150);
        await page.mouse.up();
        expect(await hovered(page, 'drag')).toEqual({ item: 'entry', pane: 0, cursor: 'pointer' });
        const reported = await page.evaluate(() => window.tapeplotKit?.recordings.drag?.itemHover.map((hover) => hover?.item ?? null));
        expect(reported).toEqual(['entry', null, 'entry']);
    });

    test('markers merged into columns, as drawn when too many are in view, are not named; a label is named as its marker', async ({
        page
    }) => {
        await openKit(page);
        const points = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(600);
            const top = Math.max(...bars.map((bar) => bar.high));
            const low = Math.min(...bars.map((bar) => bar.low));
            const chart = (count: number) => {
                const viewport = kit.chart(`${count} markers`);
                viewport.setBars(bars);
                const items: SceneItem[] = [];
                for (let i = 0; i < count; i++) {
                    items.push({
                        kind: 'marker',
                        id: `m${i}`,
                        at: { index: i % 600, price: top },
                        shape: 'circle',
                        radius: 3,
                        fill: '#22C7A0'
                    });
                }
                // Clear of the other markers, with its label to its right.
                items.push({
                    kind: 'marker',
                    id: 'named',
                    at: { index: 300, price: low },
                    shape: 'circle',
                    radius: 4,
                    fill: '#ffaa00',
                    label: { text: 'Named marker', color: '#ffffff', placement: 'right' }
                });
                viewport.setScene(0, kit.core.buildScene(items));
                kit.record(`${count}`, viewport, ['itemHover']);
                return viewport;
            };
            const few = chart(300);
            const many = chart(4200);
            await kit.frames();
            return {
                few: kit.pagePoint(few, 0, 100, top),
                many: kit.pagePoint(many, 0, 100, top),
                // Well past the marker's radius and the tolerance, on the label's text.
                label: { x: kit.pagePoint(few, 0, 300, low).x + 30, y: kit.pagePoint(few, 0, 300, low).y }
            };
        });
        await page.mouse.move(points.few.x, points.few.y);
        // Neighboring markers overlap at this spacing; the one drawn last on top is named.
        expect((await hovered(page, '300', 0)).item).toMatch(/^m\d+$/);
        await page.mouse.move(points.label.x, points.label.y);
        expect((await hovered(page, '300', 0)).item).toBe('named');
        // 4,201 markers in view are more than the 4,000 drawn one by one, so they are drawn merged into columns.
        await page.mouse.move(points.many.x, points.many.y);
        expect(await hovered(page, '4200', 1)).toEqual({ item: null, pane: null, cursor: 'crosshair' });
    });

    test('a chart with no ids reports nothing even while listened to', async ({ page }) => {
        await openKit(page);
        const point = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(60);
            const viewport = kit.chart('No ids');
            viewport.setBars(bars);
            const price = Math.max(...bars.map((bar) => bar.high));
            viewport.setScene(
                0,
                kit.core.buildScene([{ kind: 'marker', at: { index: 30, price }, shape: 'circle', radius: 8, fill: '#fff' }])
            );
            viewport.addLevel(0, { price, color: '#ff0000', style: 'solid' });
            kit.record('plain', viewport, ['itemHover', 'itemClick']);
            await kit.frames();
            return kit.pagePoint(viewport, 0, 30, price);
        });
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
        expect((await hovered(page, 'plain')).cursor).not.toBe('pointer');
        const recording = await page.evaluate(() => window.tapeplotKit?.recordings.plain);
        expect(recording?.itemHover).toEqual([]);
        // A click is still reported, with no item.
        expect(recording?.itemClick.map((click) => click.item)).toEqual([null]);
    });
});

test.describe('Tapeplot crosshair marks', () => {
    test('each chart reports the crosshair it draws, from the pointer, the keyboard or the link, with no echo', async ({ page }) => {
        await openKit(page);
        const points = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(60);
            const a = kit.chart('A');
            const b = kit.chart('B');
            a.setBars(bars);
            b.setBars(bars);
            kit.web.linkCharts([a, b]);
            kit.record('a', a, ['crosshairChange']);
            kit.record('b', b, ['crosshairChange']);
            await kit.frames();
            const price = bars[30]!.close;
            return { on: kit.pagePoint(a, 0, 30, price), off: { x: 5, y: 900 - 5 }, time: bars[30]!.time };
        });
        await page.mouse.move(points.on.x, points.on.y);
        await settle(page);
        const marks = async () =>
            page.evaluate(() => {
                const kit = window.tapeplotKit;
                if (!kit) throw new Error('The integration page has no kit');
                const [a, b] = kit.charts;
                return {
                    a: kit.recordings.a?.crosshairChange,
                    b: kit.recordings.b?.crosshairChange,
                    now: [a?.crosshairMark() ?? null, b?.crosshairMark() ?? null]
                };
            });
        let seen = await marks();
        expect(seen.a).toEqual([{ source: 'pointer', index: 30, time: points.time }]);
        expect(seen.b).toEqual([{ source: 'link', index: 30, time: points.time }]);
        expect(seen.now).toEqual([seen.a?.at(-1), seen.b?.at(-1)]);

        await page.mouse.move(points.off.x, points.off.y);
        await settle(page);
        seen = await marks();
        expect(seen.a?.at(-1)).toBeNull();
        expect(seen.b?.at(-1)).toBeNull();

        // The keyboard's crosshair is marked as such, and reaches the other chart as a link.
        await page.evaluate(() => {
            const kit = window.tapeplotKit;
            const viewport = kit?.charts[0];
            if (!kit || !viewport) throw new Error('The integration page has no chart');
            kit.canvasOf(viewport).focus();
        });
        await page.keyboard.press('Enter');
        await settle(page);
        seen = await marks();
        const keyboard = seen.a?.at(-1);
        expect(keyboard?.source).toBe('keyboard');
        expect(seen.b?.at(-1)).toEqual({ ...keyboard, source: 'link' });
        // Chart A never showed a linked crosshair: what B marked did not come back.
        expect(seen.a?.some((mark) => mark?.source === 'link')).toBe(false);
    });
});

test.describe('Tapeplot flat bars and time-stamped points', () => {
    test('a flat bar takes the falling color when told to, in the sparse and the dense form alike', async ({ page }) => {
        await openKit(page);
        const differences = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const results: Record<string, number> = {};
            for (const count of [40, 4000]) {
                // Every bar opens and closes at one price, so every column is flat in the dense form as well.
                const bars = kit.bars(count).map((bar, i) => ({ ...bar, open: 100, close: 100, high: 101 + (i % 7), low: 99 - (i % 5) }));
                const chart = (up: string, down: string, flat?: 'up' | 'down') => {
                    const viewport = kit.chart(`Flat ${count}`);
                    viewport.setBars(bars);
                    const pane = viewport.addPane(0.5);
                    viewport
                        .addHistogram(pane, { colors: { by: 'barDirection', up, down, ...(flat ? { flat } : {}) } })
                        .setValues(bars.map((bar) => bar.volume));
                    return viewport;
                };
                const asFalling = chart('#00ff00', '#ff0000', 'down');
                const asRising = chart('#ff0000', '#00ff00');
                const byDefault = chart('#00ff00', '#ff0000');
                await kit.frames();
                results[`falling against rising, ${count}`] = kit.frameDifference(asFalling, asRising);
                results[`falling against the default, ${count}`] = kit.frameDifference(asFalling, byDefault);
            }
            return results;
        });
        expect(differences['falling against rising, 40']).toBe(0);
        expect(differences['falling against rising, 4000']).toBe(0);
        expect(differences['falling against the default, 40']).toBeGreaterThan(0);
        expect(differences['falling against the default, 4000']).toBeGreaterThan(0);
    });

    test('opaque squares filled as rects show the same pixels as squares in a shared path', async ({ page }) => {
        await openKit(page);
        const differences = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const results: number[] = [];
            // Up to 3,999 squares, so that with the circle they stay within the 4,000 markers drawn one by one.
            for (const count of [300, 2500, 3999]) {
                const bars = kit.bars(count);
                const squares = bars.map((bar, i) => ({
                    kind: 'marker' as const,
                    at: { index: i, price: bar.high + (i % 3) * 0.02 },
                    shape: 'square' as const,
                    radius: 3 + (i % 2) * 0.5,
                    fill: '#F5A623'
                }));
                const chart = (extra: boolean) => {
                    const viewport = kit.chart(`${count} squares`);
                    viewport.setBars(bars);
                    // A small circle of the same fill inside a square adds no pixels, but makes the fill's squares share its path.
                    const circle = { ...squares[1]!, shape: 'circle' as const, radius: 1 };
                    viewport.setScene(0, kit.core.buildScene(extra ? [circle, ...squares] : squares));
                    return viewport;
                };
                const asRects = chart(false);
                const inPath = chart(true);
                await kit.frames();
                results.push(kit.frameDifference(asRects, inPath));
            }
            return results;
        });
        expect(differences).toEqual([0, 0, 0]);
    });

    test('points stay on their times when earlier bars arrive and when a live bar is appended', async ({ page }) => {
        await openKit(page);
        const differences = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(200);
            // Points between bars, on two bars of every three, and one after the last bar.
            const points = bars.filter((_, i) => i % 3 !== 0).map((bar, i) => ({ time: bar.time + 20, value: bar.close + (i % 5) }));
            points.push({ time: bars[199]!.time + 45, value: bars[199]!.close });
            const style = { color: '#22C7A0', width: 2 };
            const chart = (label: string) => {
                const viewport = kit.chart(label);
                viewport.setBehavior({ lastPrice: 'none' });
                return viewport;
            };
            const whole = chart('Whole');
            whole.setBars(bars);
            whole.addLine(0, style).setPoints(points);

            const history = chart('History later');
            history.setBars(bars.slice(120));
            history.addLine(0, style).setPoints(points);
            history.setBars(bars);

            const live = chart('Live');
            live.setBars(bars.slice(0, 199));
            live.addLine(0, style).setPoints(points);
            live.updateBar(bars[199]!);

            const plain = chart('Plain values');
            plain.setBars(bars.slice(120));
            plain.addLine(0, style).setValues(bars.slice(120).map((bar) => bar.close));
            plain.setBars(bars);

            for (const viewport of [whole, history, live, plain]) viewport.setVisibleRange({ from: 60, to: 199 });
            await kit.frames();
            return {
                history: kit.frameDifference(whole, history),
                live: kit.frameDifference(whole, live),
                plain: kit.frameDifference(whole, plain)
            };
        });
        expect(differences.history).toBe(0);
        expect(differences.live).toBe(0);
        // Plain values keep their indexes, so the same bars show a different line: the check can tell them apart.
        expect(differences.plain).toBeGreaterThan(0);
    });
});

/** Where a late font comes from: faces installed on the machine, named by `local()`, or a file the page fetches. */
type LateFontSource = 'local' | 'url';

/** The path the page fetches the late font file from; the test answers it. */
const LATE_FONT_PATH = '/tapeplot-late-font.ttf';

/**
 * Monospaced fonts of the machines the suite runs on (macOS, then Linux), one of which the test serves as the late
 * font file. Each has digits wider than the default serif face's.
 */
const MONOSPACED_FONT_FILES = ['/System/Library/Fonts/Monaco.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'];

/**
 * Two charts drawn in a family the page has not loaded, one of them destroyed; then the family arrives from
 * `source`. Returns the axis width the other needed before and after, how often it drew after, and the font set
 * listeners the destroyed one removed.
 */
async function lateFont(
    page: Page,
    source: LateFontSource
): Promise<{ before: number; after: number; draws: number; removed: string[]; range: BarRange | null }> {
    if (source === 'url') {
        const file = MONOSPACED_FONT_FILES.find((path) => existsSync(path));
        if (!file) throw new Error(`None of these font files is on this machine: ${MONOSPACED_FONT_FILES.join(', ')}`);
        await page.route(`**${LATE_FONT_PATH}`, (route) => route.fulfill({ path: file, contentType: 'font/ttf' }));
    }
    await openKit(page);
    return page.evaluate(
        async ({ source, url }) => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            // A family the page has not loaded yet, so the chart first draws in the browser's default font.
            const family = 'Tapeplot Late Font';
            const make = (label: string) => {
                const container = document.createElement('div');
                container.className = 'chart';
                document.body.append(container);
                const viewport = kit.web.createCanvasViewport({
                    container,
                    theme: kit.web.darkTheme,
                    barIntervalSeconds: 60,
                    timeZone: 'America/New_York',
                    fontFamily: `'${family}'`,
                    label
                });
                // Six-figure prices, so the axis is sized by its text rather than by its smallest width.
                viewport.setBars(
                    kit.bars(120).map((bar) => ({
                        ...bar,
                        open: bar.open * 1000,
                        high: bar.high * 1000,
                        low: bar.low * 1000,
                        close: bar.close * 1000
                    }))
                );
                return viewport;
            };
            const viewport = make('Late font');
            const destroyed = make('Destroyed before the font arrived');
            await kit.frames();
            const before = viewport.neededPriceAxisWidth();

            const fonts = document.fonts;
            const removeListener = fonts.removeEventListener.bind(fonts);
            const removed: string[] = [];
            fonts.removeEventListener = (
                type: string,
                listener: EventListenerOrEventListenerObject,
                options?: boolean | EventListenerOptions
            ) => {
                removed.push(type);
                removeListener(type, listener, options);
            };
            destroyed.destroy();
            fonts.removeEventListener = removeListener;

            // A monospaced face, wider than the default serif face at every digit.
            const face = new FontFace(
                family,
                source === 'url'
                    ? `url(${url})`
                    : 'local("Courier New"), local("Courier"), local("Liberation Mono"), local("DejaVu Sans Mono")'
            );
            // Firefox can deliver the font set's completion late enough that two animation frames have
            // already passed after face.load(). Wait for the actual chart redraw with the loaded face.
            let draws = 0;
            const redrawn = new Promise<void>((resolve) => {
                viewport.on('draw', () => {
                    draws++;
                    if (face.status === 'loaded') resolve();
                });
            });
            fonts.add(face);
            await face.load();
            await redrawn;
            return { before, after: viewport.neededPriceAxisWidth(), draws, removed, range: viewport.visibleRange() };
        },
        { source, url: LATE_FONT_PATH }
    );
}

test.describe('Tapeplot fits held while the panes change width', () => {
    test('the first fit shows the first bar whole once a series of long values has widened the price axis', async ({ page }) => {
        await openKit(page);
        const result = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(200);
            const plain = kit.chart('Bars alone');
            plain.setBars(bars);
            // As a host builds a chart: the bars, then a pane whose values need a far wider axis than the prices, all
            // before the first frame measures it.
            const wide = kit.chart('Bars and a wide series');
            wide.setBars(bars);
            const pane = wide.addPane(0.3);
            wide.addLine(pane, { color: '#FF00FF', width: 2 }).setValues(bars.map((_, i) => 1e12 + i * 1e7));
            await kit.frames();
            return {
                plainWidth: plain.paneSizes()[0]!.width,
                wideWidth: wide.paneSizes()[0]!.width,
                range: wide.visibleRange()
            };
        });
        expect(result.wideWidth, 'the series should have widened the axis').toBeLessThan(result.plainWidth);
        expectEveryBar(result.range, 200);
    });

    test('a fit stays a fit as the axis widens and narrows again; a view set since keeps its right edge', async ({ page }) => {
        await openKit(page);
        const result = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const viewport = kit.chart('Axis');
            viewport.setBars(kit.bars(200));
            await kit.frames();
            const narrowPane = viewport.paneSizes()[0]!.width;
            const widen = async (): Promise<number> => {
                const pane = viewport.addPane(0.3);
                viewport.addLine(pane, { color: '#FF00FF', width: 2 }).setValues(Array.from({ length: 200 }, (_, i) => 1e12 + i));
                await kit.frames();
                return pane;
            };
            const widePane = await widen();
            const widened = { range: viewport.visibleRange(), width: viewport.paneSizes()[0]!.width };
            viewport.removePane(widePane);
            await kit.frames();
            const narrowed = { range: viewport.visibleRange(), width: viewport.paneSizes()[0]!.width };
            viewport.setVisibleRange({ from: 100, to: 180 });
            await widen();
            return { narrowPane, widened, narrowed, kept: viewport.visibleRange() };
        });
        expect(result.widened.width).toBeLessThan(result.narrowPane);
        expectEveryBar(result.widened.range, 200);
        expect(result.narrowed.width).toBe(result.narrowPane);
        expectEveryBar(result.narrowed.range, 200);
        expect(result.kept!.to).toBeCloseTo(180, 6);
        expect(result.kept!.from).toBeGreaterThan(100);
    });

    test('a fit stays a fit as the container narrows and widens; a view set since keeps its right edge and spacing', async ({ page }) => {
        await openKit(page);
        const result = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const viewport = kit.chart('Container');
            viewport.setBars(kit.bars(200));
            await kit.frames();
            const container = kit.canvasOf(viewport).parentElement;
            if (!container) throw new Error('The chart has no container');
            const resize = async (width: number): Promise<{ from: number; to: number; spacing: number }> => {
                container.style.width = `${width}px`;
                await kit.frames();
                const range = viewport.visibleRange();
                if (!range) throw new Error('The chart has no visible range');
                return { ...range, spacing: viewport.paneSizes()[0]!.width / (range.to - range.from) };
            };
            const narrow = await resize(402);
            const wide = await resize(1200);
            viewport.setVisibleRange({ from: 50, to: 150 });
            const set = await resize(1200);
            const after = await resize(800);
            return { narrow, wide, set, after };
        });
        expectEveryBar(result.narrow, 200);
        expectEveryBar(result.wide, 200);
        expect(result.after.to).toBeCloseTo(result.set.to, 6);
        expect(result.after.spacing).toBeCloseTo(result.set.spacing, 6);
        expect(result.after.from).toBeGreaterThan(result.set.from);
    });

    test('a held fit keeps the right margin through a wider axis and takes a new margin; a live bar is followed at the same spacing', async ({
        page
    }) => {
        await openKit(page);
        const result = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(201);
            const viewport = kit.chart('Margin and live bars');
            viewport.setBars(bars.slice(0, 200));
            viewport.setBehavior({ rightMargin: 6 });
            const pane = viewport.addPane(0.3);
            const wide = viewport.addLine(pane, { color: '#FF00FF', width: 2 });
            wide.setValues(Array.from({ length: 200 }, (_, i) => 1e12 + i));
            await kit.frames();
            const margin = viewport.visibleRange();
            viewport.setBehavior({ rightMargin: 2 });
            await kit.frames();
            const newMargin = viewport.visibleRange();
            const spacing = (): number => {
                const range = viewport.visibleRange();
                if (!range) throw new Error('The chart has no visible range');
                return viewport.paneSizes()[0]!.width / (range.to - range.from);
            };
            const fittedSpacing = spacing();
            viewport.updateBar(bars[200]!);
            await kit.frames();
            const live = { range: viewport.visibleRange(), spacing: spacing() };
            // Following the tape, a still wider axis keeps the newest bar and the margin at the right edge.
            wide.setValues(Array.from({ length: 201 }, (_, i) => 1e15 + i));
            await kit.frames();
            const widened = viewport.visibleRange();
            viewport.fitAll();
            await kit.frames();
            return { margin, newMargin, fittedSpacing, live, widened, refitted: viewport.visibleRange() };
        });
        expectEveryBar(result.margin, 200, 6);
        expectEveryBar(result.newMargin, 200, 2);
        expect(result.live.spacing).toBeCloseTo(result.fittedSpacing, 6);
        expect(result.live.range!.from).toBeCloseTo(0.5, 6);
        expect(result.live.range!.to).toBeCloseTo(200.5 + 2, 6);
        expect(result.widened!.to).toBeCloseTo(200.5 + 2, 6);
        expect(result.widened!.from).toBeGreaterThan(0.5);
        expectEveryBar(result.refitted, 201, 2);
    });

    for (const visibleRange of [false, true]) {
        test(`linked charts sharing an axis width keep their fits whole and come to rest (${visibleRange ? 'with' : 'without'} linked ranges)`, async ({
            page
        }) => {
            await openKit(page);
            const result = await page.evaluate(async (visibleRange) => {
                const kit = window.tapeplotKit;
                if (!kit) throw new Error('The integration page has no kit');
                const bars = kit.bars(200);
                const first = kit.chart('Prices');
                first.setBars(bars);
                const second = kit.chart('Prices and a wide series');
                second.setBars(bars);
                const unlink = kit.web.linkCharts([first, second], { sharePriceAxisWidth: true, visibleRange });
                await kit.frames();
                const pane = second.addPane(0.3);
                second.addLine(pane, { color: '#FF00FF', width: 2 }).setValues(bars.map((_, i) => 1e12 + i));
                // A few frames for the floor to reach the first chart, then none may be drawn: nothing goes back and forth.
                for (let i = 0; i < 3; i++) await kit.frames();
                let draws = 0;
                const stops = [first, second].map((viewport) => viewport.on('draw', () => draws++));
                for (let i = 0; i < 3; i++) await kit.frames();
                for (const stop of stops) stop();
                const widths = [first, second].map((viewport) => viewport.paneSizes()[0]!.width);
                const ranges = [first.visibleRange(), second.visibleRange()];
                unlink();
                return { widths, ranges, draws };
            }, visibleRange);
            expect(result.widths[0]).toBe(result.widths[1]);
            for (const range of result.ranges) expectEveryBar(range, 200);
            expect(result.draws).toBe(0);
        });
    }

    test('a range a linked chart copies in ends the fit, which then neither fights the link nor fits itself again', async ({ page }) => {
        await openKit(page);
        const result = await page.evaluate(async () => {
            const kit = window.tapeplotKit;
            if (!kit) throw new Error('The integration page has no kit');
            const bars = kit.bars(200);
            const first = kit.chart('Linked range, first');
            first.setBars(bars);
            const second = kit.chart('Linked range, second');
            second.setBars(bars);
            const unlink = kit.web.linkCharts([first, second], { visibleRange: true });
            await kit.frames();
            second.setVisibleRange({ from: 60, to: 140 });
            await kit.frames();
            const copied = first.visibleRange();
            // The first chart's axis widens: its view keeps its right edge, and the link carries that to the second.
            const pane = first.addPane(0.3);
            first.addLine(pane, { color: '#FF00FF', width: 2 }).setValues(bars.map((_, i) => 1e12 + i));
            for (let i = 0; i < 2; i++) await kit.frames();
            let draws = 0;
            const stops = [first, second].map((viewport) => viewport.on('draw', () => draws++));
            for (let i = 0; i < 3; i++) await kit.frames();
            for (const stop of stops) stop();
            const ranges = [first.visibleRange(), second.visibleRange()];
            unlink();
            return { copied, ranges, draws };
        });
        expect(result.copied!.from).toBeCloseTo(60, 6);
        expect(result.copied!.to).toBeCloseTo(140, 6);
        for (const range of result.ranges) {
            expect(range!.to).toBeCloseTo(140, 6);
            expect(range!.from).toBeGreaterThan(60);
        }
        expect(result.draws).toBe(0);
    });
});

test.describe('Tapeplot web fonts', () => {
    test('a chart drawn before its font arrived measures its axis again and redraws when it does, and stops listening when destroyed', async ({
        page,
        browserName
    }) => {
        // WebKit makes a face from local() usable the moment it is added and reports nothing at all, neither
        // `loading` nor `loadingdone` (measured), so a chart has nothing to hear; the test below, with a font
        // fetched from a URL, is the one WebKit runs.
        test.skip(browserName === 'webkit', 'WebKit reports no load for a font from local(); the URL font test covers WebKit');
        const result = await lateFont(page, 'local');
        expect(result.removed).toEqual(['loading', 'loadingdone']);
        expect(result.draws).toBeGreaterThan(0);
        expect(result.after).toBeGreaterThan(result.before);
        // The axis widened under the first fit, which still shows every bar.
        expectEveryBar(result.range, 120);
    });

    test('a chart drawn before a font from a URL arrived measures its axis again and redraws when it does', async ({ page }) => {
        const result = await lateFont(page, 'url');
        expect(result.removed).toEqual(['loading', 'loadingdone']);
        expect(result.draws).toBeGreaterThan(0);
        expect(result.after).toBeGreaterThan(result.before);
        expectEveryBar(result.range, 120);
    });
});
