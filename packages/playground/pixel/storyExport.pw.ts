import { expect, test, type Page } from './pixelTest';
import type { ClipResult } from './storyExport';

// A story exported: each format as a still, compared in every engine (the whole picture is canvas); that nothing after
// the cursor reaches an exported frame; that a still's PNG is the frame drawn; that an export refuses to draw in
// faces that are not loaded; and a clip made, walked box by box, played in a video element and its frames compared
// with the frames drawn.

const PAGE = '/packages/playground/pixel/storyExport.html';

async function openExport(page: Page, query: string): Promise<void> {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${PAGE}?${query}`);
    const root = page.locator('html');
    await expect(root, 'the export page should finish drawing').toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    expect(await root.getAttribute('data-failed'), 'the export page should not report a failure').toBeNull();
    expect(pageErrors).toEqual([]);
}

test.describe('a story exported as a still', () => {
    for (const [name, query, card] of [
        // The preview: the end of the trade, as the player's preview shows it; light; shared with prices indexed (the
        // header's basis, no P&L, the fills in percent) and with rules and strategy hidden; a long strategy name and
        // summary cut to the line; a lower pane with its chip.
        ['export-preview', 'format=preview', 'none'],
        ['export-preview-light', 'format=preview&theme=light&story=losing', 'none'],
        ['export-preview-indexed', 'format=preview&story=typed&prices=indexed', 'none'],
        ['export-preview-hidden', 'format=preview&story=panes&hide=strategy,rules', 'none'],
        ['export-preview-long', 'format=preview&long=1', 'none'],
        ['export-preview-pane', 'format=preview&story=panes', 'none'],
        // Portrait: the end; the signal's card in the slot under the chart, in both themes, with a lower pane, and with
        // its detail and lines cut to the slot; shared indexed and hidden; a long caption cut to two lines; a short held;
        // a story with no signal.
        ['export-portrait', 'format=portrait', 'none'],
        ['export-portrait-card', 'format=portrait&chapter=2', 'dock'],
        ['export-portrait-card-light', 'format=portrait&chapter=2&theme=light', 'dock'],
        ['export-portrait-pane', 'format=portrait&story=rsi&chapter=2', 'dock'],
        ['export-portrait-card-cut', 'format=portrait&story=conditions&chapter=2', 'dock'],
        ['export-portrait-indexed', 'format=portrait&story=typed&prices=indexed&chapter=4', 'dock'],
        ['export-portrait-hidden', 'format=portrait&story=panes&hide=strategy,rules&chapter=2', 'none'],
        ['export-portrait-long', 'format=portrait&long=1&chapter=6', 'none'],
        ['export-portrait-short', 'format=portrait&story=losing&chapter=4', 'none'],
        ['export-portrait-unsignaled', 'format=portrait&story=unsignaled&chapter=2', 'none'],
        // Landscape: the end; the signal's card floating beside its evidence, in both themes; docked where it does not
        // fit over the chart, its lines cut; shared indexed and hidden; a long caption; a lower pane at the end; a short;
        // no signal.
        ['export-landscape', 'format=landscape', 'none'],
        ['export-landscape-card', 'format=landscape&chapter=2', 'float'],
        ['export-landscape-card-light', 'format=landscape&chapter=2&theme=light', 'float'],
        ['export-landscape-docked', 'format=landscape&story=conditions&chapter=2', 'dock'],
        ['export-landscape-indexed', 'format=landscape&story=typed&prices=indexed&chapter=4', 'float'],
        ['export-landscape-hidden', 'format=landscape&story=panes&hide=strategy,rules&chapter=2', 'none'],
        ['export-landscape-long', 'format=landscape&long=1&chapter=6', 'none'],
        ['export-landscape-pane', 'format=landscape&story=panes&at=end', 'none'],
        ['export-landscape-short', 'format=landscape&story=losing&chapter=4', 'none'],
        ['export-landscape-unsignaled', 'format=landscape&story=unsignaled&chapter=2', 'none']
    ] as const) {
        test(name, async ({ page }) => {
            await openExport(page, query);
            await expect(page.locator('html')).toHaveAttribute('data-export-card', card);
            const canvas = page.locator('canvas[data-tapeplot-export]');
            await expect(canvas).toHaveScreenshot(`${name}.png`);
            // The chart alone too: the text around it, larger and set in faces each engine rasterizes its own way,
            // takes most of another engine's allowance for the whole picture, so the chart is held to a tighter one.
            const chart = await page.evaluate(() => window.tapeplotExport?.drawn?.chart ?? null);
            const place = await canvas.boundingBox();
            if (!chart || !place) throw new Error('The still has no chart, or the page no canvas');
            await expect(page).toHaveScreenshot(`${name}-chart.png`, {
                clip: { x: place.x + chart.x, y: place.y + chart.y, width: chart.width, height: chart.height }
            });
        });
    }

    test('cuts a long caption and a long summary to their lines, and says so', async ({ page }) => {
        await openExport(page, 'format=portrait&long=1&chapter=6');
        const drawn = await page.evaluate(() => window.tapeplotExport?.drawn ?? null);
        expect(drawn?.captionCut).toBe(true);
        await openExport(page, 'format=portrait&story=conditions&chapter=2');
        const cut = await page.evaluate(() => window.tapeplotExport?.drawn ?? null);
        expect(cut?.cardCut.length).toBeGreaterThan(0);
    });
});

test.describe('an exported frame', () => {
    for (const format of ['preview', 'portrait', 'landscape'] as const) {
        test(`${format}: is the same, pixel for pixel, whatever comes after its cursor`, async ({ page }) => {
            for (const story of ['breakout', 'rsi', 'losing']) {
                await openExport(page, `story=${story}`);
                const sweep = await page.evaluate((name) => {
                    if (!window.tapeplotExport) throw new Error('The export page has no controls');
                    return window.tapeplotExport.lookAhead(name, 31);
                }, format);
                expect(sweep).toHaveLength(31);
                expect(
                    sweep.filter((entry) => entry.differing !== 0),
                    story
                ).toEqual([]);
            }
        });
    }

    test('changes when a bar before its cursor changes, so the sweep above would see a leak', async ({ page }) => {
        await openExport(page, 'story=breakout');
        const sweep = await page.evaluate(() => {
            if (!window.tapeplotExport) throw new Error('The export page has no controls');
            return window.tapeplotExport.lookAhead('landscape', 31, 2);
        });
        // At the very start no bar has closed for the change to reach; every later frame shows it.
        expect(sweep.slice(1).filter((entry) => entry.differing === 0)).toEqual([]);
    });

    test('is the same drawn in a clip, after the frames before it, as drawn alone', async ({ page }) => {
        await openExport(page, 'story=rsi');
        for (const format of ['portrait', 'landscape'] as const) {
            const purity = await page.evaluate((name) => {
                if (!window.tapeplotExport) throw new Error('The export page has no controls');
                return window.tapeplotExport.purity(name, 9);
            }, format);
            expect(purity).toHaveLength(9);
            expect(purity.filter((entry) => entry.differing !== 0)).toEqual([]);
        }
    });

    test("as a PNG still, is the frame drawn, at the format's export ratio", async ({ page }) => {
        await openExport(page, 'ratio=2&story=rsi');
        for (const format of ['preview', 'portrait', 'landscape'] as const) {
            const differing = await page.evaluate((name) => {
                if (!window.tapeplotExport) throw new Error('The export page has no controls');
                return window.tapeplotExport.stillDiffers(name);
            }, format);
            expect(differing, format).toBe(0);
        }
    });
});

test('an export refuses to draw in faces that are not loaded, naming them', async ({ page }) => {
    await openExport(page, 'fonts=none');
    const refused = await page.locator('html').getAttribute('data-export-refused');
    expect(refused).toContain('Space Grotesk 400');
    // JetBrains Mono 500, which no page names (WebKit's pixel pages name its 400 and 700 after Menlo's; see `pixelTest.ts`).
    expect(refused).toContain('JetBrains Mono 500');
});

interface WalkedBox {
    type: string;
    size: number;
    children: WalkedBox[];
}

/** The boxes of an MP4 file, walked from their headers alone; the containers' children walked too. */
function walk(bytes: Uint8Array, from = 0, to = bytes.length): WalkedBox[] {
    const CONTAINERS: Record<string, number> = { moov: 0, trak: 0, mdia: 0, minf: 0, dinf: 0, stbl: 0, stsd: 8, avc1: 78 };
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: WalkedBox[] = [];
    let at = from;
    while (at < to) {
        const size = view.getUint32(at);
        const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        if (size < 8 || at + size > to) throw new Error(`The ${type} box at ${at}, of ${size} bytes, runs past its parent's end at ${to}`);
        const skip = CONTAINERS[type];
        out.push({ type, size, children: skip === undefined ? [] : walk(bytes, at + 8 + skip, at + size) });
        at += size;
    }
    return out;
}

const shape = (boxes: WalkedBox[]): unknown =>
    boxes.map((box) => (box.children.length === 0 ? box.type : { [box.type]: shape(box.children) }));

test('a clip is an MP4 that plays at its size and length, its frames the frames drawn', async ({ page, browserName }) => {
    test.setTimeout(180_000);
    await openExport(page, 'story=breakout');
    const support = await page.evaluate(() => {
        if (!window.tapeplotExport) throw new Error('The export page has no controls');
        return window.tapeplotExport.clipSupport('landscape', 1);
    });
    test.info().annotations.push({ type: 'clip support', description: JSON.stringify(support) });
    if (browserName === 'chromium') expect(support.supported).toBe(true);
    if (!support.supported) {
        // Where it cannot encode, the export throws the reason the support check gives.
        const thrown = await page.evaluate(() =>
            window.tapeplotExport!.clip('landscape', 1, []).then(
                () => null,
                (error: unknown) => (error instanceof Error ? error.message : String(error))
            )
        );
        expect(thrown).toBe(support.reason);
        return;
    }
    // Seeks to the middle of frames: at the start, in the chapters, and in the hold at the end.
    const seeks = [0.5 / 30, 40.5 / 30, 200.5 / 30, 400.5 / 30, 600.5 / 30, 690.5 / 30];
    const clip: ClipResult = await page.evaluate((at) => window.tapeplotExport!.clip('landscape', 1, at), seeks);
    test.info().annotations.push({
        type: 'clip',
        description: JSON.stringify({ ...clip, base64: `${clip.base64.length} characters` })
    });
    const bytes = Uint8Array.from(Buffer.from(clip.base64, 'base64'));
    expect(bytes.length).toBe(clip.bytes);
    expect(shape(walk(bytes))).toEqual([
        'ftyp',
        {
            moov: [
                'mvhd',
                {
                    trak: [
                        'tkhd',
                        {
                            mdia: [
                                'mdhd',
                                'hdlr',
                                {
                                    minf: [
                                        'vmhd',
                                        { dinf: ['dref'] },
                                        {
                                            stbl: [
                                                { stsd: [{ avc1: expect.arrayContaining(['avcC', 'colr']) }] },
                                                'stts',
                                                'stss',
                                                'stsc',
                                                'stsz',
                                                'stco'
                                            ]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ]
        },
        'mdat'
    ]);
    // The frames' color, whatever the browser's encoder writes in the stream: BT.709 primaries and matrix, the sRGB
    // transfer, limited range (ISO/IEC 23091-2 code points 1, 13, 1 and no full-range flag).
    const colr = Buffer.from(bytes).indexOf('colrnclx');
    expect(colr, 'the clip should hold an nclx colr box').toBeGreaterThan(0);
    const at = (offset: number): number => (bytes[colr + offset]! << 8) | bytes[colr + offset + 1]!;
    expect([at(8), at(10), at(12), bytes[colr + 14]]).toEqual([1, 13, 1, 0]);
    expect([clip.width, clip.height]).toEqual([960, 540]);
    expect(clip.video).toMatchObject({ width: 960, height: 540 });
    expect(clip.video.duration).toBeCloseTo(clip.durationMs / 1000, 2);
    for (const seek of clip.seeks) {
        const at = `the frame at ${seek.seconds.toFixed(3)} s`;
        // The picture shown is nearer the frame meant than either of the two frames each side of it.
        expect(seek.nearest, at).toBe(seek.frame);
        // H.264 at 4:2:0 and 0.1 bits a pixel blurs color at the edges of thin text and lines, and only there: measured
        // in Chrome, a mean difference of 0.8 to 1.9 of 255 a channel and 95 to 99% of pixels within 16. The bounds
        // leave room for another encoder's choices; a wrong frame, a shifted or scaled picture, or the wrong colors
        // are far outside them.
        expect(seek.mean, at).toBeLessThan(3);
        expect(seek.within16, at).toBeGreaterThan(0.93);
    }
});

test('a clip plays each theme color back within a few levels of the color drawn', async ({ page }) => {
    // Flat patches of every color of both themes, encoded as a clip is and shown by the browser's own video element. A
    // clip read at the wrong range or matrix, or tagged with a transfer a player converts, is 10 to 20 levels out
    // (measured: limited range read as full, 20; the BT.709 transfer in WebKit's player, 13). Measured within 3 in
    // Chrome and 4 in WebKit; Firefox's player shows the two accents up to 7 out, from the canvas as from these planes,
    // while ffmpeg reads Firefox's file within 1.
    await openExport(page, 'story=breakout');
    const support = await page.evaluate(() => window.tapeplotExport!.clipSupport('portrait', 2));
    test.skip(!support.supported, `This browser cannot encode a clip: ${support.reason ?? ''}`);
    const { patches } = await page.evaluate(() => window.tapeplotExport!.patches());
    expect(patches).toHaveLength(28);
    for (const patch of patches) {
        const worst = Math.max(...patch.drawn.map((value, k) => Math.abs(value - patch.shown[k]!)));
        expect(worst, `${patch.name} (${patch.hex}) drawn ${patch.drawn.join(',')}, shown ${patch.shown.join(',')}`).toBeLessThanOrEqual(8);
    }
});

test('exports in a worker, on an OffscreenCanvas with no document, as it does on the page', async ({ page }) => {
    test.setTimeout(180_000);
    await openExport(page, 'story=breakout');
    const support = await page.evaluate(() => window.tapeplotExport!.clipSupport('landscape', 1));
    test.skip(!support.supported, `This browser cannot encode a clip: ${support.reason ?? ''}`);
    const seeks = [0.5 / 30, 200.5 / 30, 690.5 / 30];
    const result = await page.evaluate((at) => window.tapeplotExport!.inWorker(at), seeks);
    test.info().annotations.push({ type: 'worker export', description: JSON.stringify(result) });
    expect(result.hasDocument).toBe(false);
    // The still is the page's own frame, pixel for pixel; the clip's frames are the page's frames, as in the clip test.
    expect(result.stillDiffering).toBe(0);
    expect([result.width, result.height]).toEqual([960, 540]);
    expect(result.video).toMatchObject({ width: 960, height: 540 });
    for (const seek of result.seeks) {
        const at = `the frame at ${seek.seconds.toFixed(3)} s`;
        expect(seek.nearest, at).toBe(seek.frame);
        expect(seek.mean, at).toBeLessThan(3);
        expect(seek.within16, at).toBeGreaterThan(0.93);
    }
});
