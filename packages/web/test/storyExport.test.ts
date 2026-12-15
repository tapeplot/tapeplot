import { beforeAll, describe, expect, test } from 'bun:test';
import { prepareStory, shareStory, type PreparedStory, type StoryShare, type TradeStory } from '@tapeplot/core';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import {
    darkTheme,
    exportStoryClip,
    exportStoryStill,
    lightTheme,
    STORY_EXPORT_FACES,
    STORY_FORMATS,
    storyClipSupport,
    storyClipTimes,
    StoryExportError,
    storyFormatSize,
    StoryFrameRenderer,
    StoryChart,
    type ExportFontFace,
    type ExportFontSet,
    type StoryFormatName
} from '../src/index';
import { FrameViewport } from '../src/renderer/frameViewport';
import { h264Level, STORY_CLIP_FPS, STORY_CLIP_HOLD_MS } from '../src/export/storyClip';
import { loadStoryFonts } from '../src/export/exportFonts';
import { canvasPng } from '../src/export/storyStill';
import { STORY_FORMAT_NAMES } from '../src/export/storyFormats';
import { ELLIPSIS, fitLine, wrapItems, wrapText, type TypeStyle } from '../src/export/canvasText';
import type { DrawContext } from '../src/scene/renderScene';
import { installRecordingPath, RecordingContext } from './recordingContext';
import { strings, writtenPrices } from './storyFixture';

/*
 * The story export's own rules: its formats, its text cutting, its font wait and its clip timing; and, through a
 * recording context, that a shared story's exported frames write nothing the share hides, at every play time.
 */

beforeAll(installRecordingPath);

const ATTRIBUTION = 'Shared from a host';

/** A context that writes down every call, as a canvas of a picture would be drawn on. */
function recording(): { ctx: DrawContext; log: RecordingContext['log'] } {
    const context = new RecordingContext();
    return { ctx: context as unknown as DrawContext, log: context.log };
}

/** Every text a context was asked to draw. */
const drawnTexts = (log: RecordingContext['log']): string[] =>
    log.flatMap((call) => (call[0] === 'fillText' && typeof call[1] === 'string' ? [call[1]] : []));

/** Every text drawn, with where it is drawn on the picture: its y through the transform it was drawn under. */
function placedTexts(log: RecordingContext['log']): { text: string; y: number }[] {
    let transform = { scale: 1, y: 0 };
    const saved: (typeof transform)[] = [];
    const out: { text: string; y: number }[] = [];
    for (const call of log) {
        if (call[0] === 'save') saved.push(transform);
        else if (call[0] === 'restore') transform = saved.pop() ?? { scale: 1, y: 0 };
        else if (call[0] === 'setTransform') transform = { scale: Number(call[4]), y: Number(call[6]) };
        else if (call[0] === 'fillText') out.push({ text: String(call[1]), y: transform.scale * Number(call[3]) + transform.y });
    }
    return out;
}

/**
 * The calls that put paint on the picture, each with the state it is drawn in; settings that draw nothing are left out, as
 * the text settings are on a shape (measuring a text not measured before leaves its font set).
 */
function paint(log: RecordingContext['log']): unknown[] {
    const STATE = new Set(['fillStyle', 'font', 'globalAlpha', 'lineWidth', 'setLineDash', 'strokeStyle', 'textAlign', 'textBaseline']);
    const TEXT_STATE = new Set(['font', 'textAlign', 'textBaseline']);
    const state = new Map<string, unknown>();
    const out: unknown[] = [];
    for (const call of log) {
        if (STATE.has(call[0])) state.set(call[0], call.slice(1));
        else
            out.push([
                ...call,
                ...(call[0] === 'fillText' || call[0] === 'fill' || call[0] === 'stroke' || call[0] === 'fillRect'
                    ? [
                          [...state.entries()]
                              .filter(([name]) => call[0] === 'fillText' || !TEXT_STATE.has(name))
                              .sort(([a], [b]) => a.localeCompare(b))
                      ]
                    : [])
            ]);
    }
    return out;
}

/** `count` play times from the start to the end of a storyboard. */
const sweep = (duration: number, count: number): number[] => Array.from({ length: count }, (_, k) => (k * duration) / (count - 1));

describe('the export formats', () => {
    test('are their stated design sizes, and even at every export ratio', () => {
        expect(storyFormatSize('preview')).toEqual({ width: 1200, height: 630 });
        expect(storyFormatSize('portrait')).toEqual({ width: 1080, height: 1920 });
        expect(storyFormatSize('landscape')).toEqual({ width: 1920, height: 1080 });
        for (const name of STORY_FORMAT_NAMES) {
            const { width, height } = storyFormatSize(name, 3);
            expect((width % 2) + (height % 2)).toBe(0);
        }
        expect(() => storyFormatSize('portrait', 0)).toThrow();
    });

    test('keep the portrait margins clear of every text', () => {
        const format = STORY_FORMATS.portrait;
        for (const name of STORY_NAMES) {
            const { ctx, log } = recording();
            const renderer = new StoryFrameRenderer(ctx, prepareStory(tradeStory(name)), {
                format: 'portrait',
                theme: darkTheme,
                pixelRatio: 1,
                attribution: ATTRIBUTION
            });
            for (const time of sweep(renderer.prepared.timeline.duration, 9)) {
                log.length = 0;
                renderer.draw(time);
                for (const { text, y } of placedTexts(log)) {
                    if (y < format.margin.top || y > format.height - format.margin.bottom)
                        throw new Error(`${name}: "${text}" is drawn at ${y}, in the margin kept for an app's buttons`);
                }
            }
            renderer.dispose();
        }
    });
});

describe('text cut to fit', () => {
    const style: TypeStyle = { family: 'sans-serif', size: 10, line: 12, weight: 400, tracking: '0' };
    const { ctx } = recording();

    test('a line is cut at a word end with an ellipsis, and a text that fits is kept whole', () => {
        expect(fitLine(ctx, 'short', style, 60)).toEqual({ text: 'short', cut: false });
        const cut = fitLine(ctx, 'the bars that came after the exit', style, 120);
        expect(cut.cut).toBe(true);
        expect(cut.text).toBe(`the bars that came${ELLIPSIS}`);
        expect(cut.text.length * 6).toBeLessThanOrEqual(120);
    });

    test('a text wraps to at most its lines, the last cut with an ellipsis, none wider than the width', () => {
        const text = 'one two three four five six seven eight nine ten eleven twelve';
        const whole = wrapText(ctx, text, style, 60, 10);
        expect(whole.cut).toBe(false);
        expect(whole.lines.join(' ')).toBe(text);
        const cut = wrapText(ctx, text, style, 60, 2);
        expect(cut.cut).toBe(true);
        expect(cut.lines).toHaveLength(2);
        expect(cut.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
        for (const line of [...whole.lines, ...cut.lines]) expect(line.length * 6).toBeLessThanOrEqual(60);
        expect(wrapText(ctx, 'abcdefghijklmnopqrstuvwxyz', style, 60, 3).lines).toEqual(['abcdefghij', 'klmnopqrst', 'uvwxyz']);
    });

    test('items wrap between items, and those that do not fit are left out from the end with an ellipsis item', () => {
        const items = ['R +2.31', 'MAE −0.23%', 'MFE +1.03%', 'Held 1h 41m'];
        expect(wrapItems(ctx, items, style, 150, 2)).toEqual({ lines: ['R +2.31 · MAE −0.23%', 'MFE +1.03% · Held 1h 41m'], cut: false });
        expect(wrapItems(ctx, items, style, 144, 1)).toEqual({ lines: [`R +2.31 · MAE −0.23% · ${ELLIPSIS}`], cut: true });
        expect(wrapItems(ctx, items, style, 140, 1)).toEqual({ lines: [`R +2.31 · MAE −0.23%${ELLIPSIS}`], cut: true });
    });
});

describe('the font wait', () => {
    /** A font set holding faces of the given family at the given weight descriptors, all loaded. */
    function fontSet(faces: Record<string, readonly string[]>): ExportFontSet & { loads: string[] } {
        const loads: string[] = [];
        return {
            loads,
            load(font: string): Promise<readonly ExportFontFace[]> {
                loads.push(font);
                const family = /"([^"]+)"/.exec(font)?.[1] ?? '';
                return Promise.resolve((faces[family] ?? []).map((weight) => ({ status: 'loaded', weight })));
            }
        };
    }

    test('loads every face the export draws with, and passes when each weight is covered', async () => {
        const fonts = fontSet({ 'Space Grotesk': ['300 700'], 'JetBrains Mono': ['400 600', 'bold'] });
        await loadStoryFonts(fonts);
        expect(fonts.loads).toHaveLength(STORY_EXPORT_FACES.length);
        expect(fonts.loads).toContain('700 16px "JetBrains Mono"');
    });

    test('throws, naming each face missing, rather than draw in a fallback', async () => {
        const fonts = fontSet({ 'Space Grotesk': ['normal'], 'JetBrains Mono': ['400 700'] });
        const refused = await loadStoryFonts(fonts).then(
            () => null,
            (error: unknown) => error
        );
        expect(refused).toBeInstanceOf(StoryExportError);
        expect((refused as StoryExportError).reason).toBe('fonts');
        expect((refused as StoryExportError).message).toContain('Space Grotesk 500, Space Grotesk 700');
        expect((refused as StoryExportError).message).not.toContain('JetBrains');
    });
});

describe('a clip', () => {
    test('has a frame every thirtieth of a second over the storyboard, then holds the last for 1.5 s', () => {
        const times = storyClipTimes(1000);
        const hold = (STORY_CLIP_HOLD_MS * STORY_CLIP_FPS) / 1000;
        expect(times).toHaveLength(30 + hold + 1);
        expect(times[1]).toBeCloseTo(1000 / 30);
        expect(times.slice(30)).toEqual(Array.from({ length: hold + 1 }, () => 1000));
        expect(() => storyClipTimes(Number.NaN)).toThrow();
    });

    test('is encoded at the lowest H.264 level that holds its size, rate and bit rate', () => {
        expect(h264Level(1080, 1920, 30, 6_220_800)).toBe(40);
        expect(h264Level(540, 960, 30, 1_555_200)).toBe(31);
        expect(h264Level(1920, 1080, 30, 6_220_800)).toBe(40);
        expect(h264Level(16_000, 16, 30, 1000)).toBeNull();
    });

    test('says why it cannot be made where it cannot, and never falls back', async () => {
        expect(await storyClipSupport({ format: 'preview' })).toMatchObject({ supported: false });
        expect(await storyClipSupport({ format: 'portrait', pixelRatio: 1.001 })).toMatchObject({ supported: false });
        // Bun has no WebCodecs.
        const none = await storyClipSupport({ format: 'portrait' });
        expect(none).toEqual({ supported: false, reason: 'This browser has no WebCodecs video encoder (VideoEncoder and VideoFrame)' });
    });
});

describe('an export the environment cannot make', () => {
    /** A font set with every face loaded, so that an export gets past its font wait. */
    const allFaces: ExportFontSet = { load: () => Promise.resolve([{ status: 'loaded', weight: '100 900' }]) };
    const prepared = (): PreparedStory => prepareStory(tradeStory('rsi'));
    const rejection = (promise: Promise<unknown>): Promise<unknown> =>
        promise.then(
            () => null,
            (error: unknown) => error
        );

    test('rejects with a StoryExportError saying why, for each reason', async () => {
        // Bun has no OffscreenCanvas and no canvas context, and no WebCodecs.
        const still = await rejection(exportStoryStill(prepared(), { format: 'portrait', theme: darkTheme, fonts: allFaces }));
        expect(still).toBeInstanceOf(StoryExportError);
        expect((still as StoryExportError).reason).toBe('canvas');
        const clip = await rejection(exportStoryClip(prepared(), { format: 'portrait', theme: darkTheme, fonts: allFaces }));
        expect(clip).toBeInstanceOf(StoryExportError);
        expect((clip as StoryExportError).reason).toBe('codec');
        const preview = await rejection(exportStoryClip(prepared(), { format: 'preview', theme: darkTheme, fonts: allFaces }));
        expect((preview as StoryExportError).reason).toBe('format');
        const unencoded = await rejection(canvasPng({ toBlob: (done: BlobCallback) => done(null) } as unknown as HTMLCanvasElement));
        expect(unencoded).toBeInstanceOf(StoryExportError);
        expect((unencoded as StoryExportError).reason).toBe('image');
    });

    test("a stopped clip rejects with its signal's own reason", async () => {
        const controller = new AbortController();
        const reason = new Error('stopped by the host');
        controller.abort(reason);
        const stopped = await rejection(
            exportStoryClip(prepared(), { format: 'portrait', theme: darkTheme, fonts: allFaces, signal: controller.signal })
        );
        expect(stopped).toBe(reason);
    });
});

/** The eight ways a story is shared: strategy, rules and prices each two ways. */
const SHARES: StoryShare[] = (['shown', 'hidden'] as const).flatMap((strategy) =>
    (['shown', 'hidden'] as const).flatMap((rules) => (['real', 'indexed'] as const).map((prices) => ({ strategy, rules, prices })))
);

/** The words a share must not write: the strategy's when hidden, the rules' when hidden. */
function hiddenWords(story: TradeStory, shared: TradeStory, share: StoryShare): string[] {
    const kept = new Set([...(shared.series ?? []).map((entry) => entry.label), ...(shared.panes ?? []).map((pane) => pane.title)]);
    const rules =
        share.rules === 'hidden'
            ? [
                  ...(story.evidence ?? []).flatMap((item) => [
                      item.label,
                      ...(item.detail === undefined ? [] : [item.detail]),
                      ...(item.lines ?? [])
                  ]),
                  ...(story.series ?? []).filter((entry) => entry.role === 'rule').map((entry) => entry.label)
              ]
            : [];
    const strategy =
        share.strategy === 'hidden' && story.strategy
            ? [story.strategy.name, ...(story.strategy.exitRule === undefined ? [] : [story.strategy.exitRule])]
            : [];
    return [...rules, ...strategy].filter((text): text is string => typeof text === 'string' && !kept.has(text));
}

/** The private story's fill sizes, written as the chart writes a size ("Add 100", "Trim 150"). */
function sizeWords(story: TradeStory): RegExp | null {
    const sizes = story.executions.flatMap((execution) => (execution.quantity === undefined ? [] : [String(execution.quantity)]));
    return sizes.length === 0 ? null : new RegExp(`\\b(${sizes.join('|')})\\b(?! ?%)`);
}

describe('a shared story exported', () => {
    for (const name of STORY_NAMES) {
        test(`${name}: writes no money, no size, and nothing its share hides, in any format at any time`, () => {
            const story = tradeStory(name);
            const prices = writtenPrices(story);
            const sizes = sizeWords(story);
            for (const share of SHARES) {
                const shared = shareStory(story, share);
                const prepared = prepareStory(shared);
                const words = hiddenWords(story, shared, share).map((word) => word.toLowerCase());
                for (const format of STORY_FORMAT_NAMES) {
                    const { ctx, log } = recording();
                    const renderer = new StoryFrameRenderer(ctx, prepared, {
                        format,
                        theme: lightTheme,
                        pixelRatio: 1,
                        attribution: ATTRIBUTION
                    });
                    const where = `${JSON.stringify(share)} ${format}`;
                    for (const time of sweep(prepared.timeline.duration, 13)) {
                        log.length = 0;
                        const drawn = renderer.draw(time);
                        const texts = [...drawnTexts(log), ...drawn.texts, ...strings(drawn.frame.caption)];
                        for (const text of texts) {
                            const lower = text.toLowerCase();
                            if (lower.includes('p&l')) throw new Error(`${where}: "${text}" tells money`);
                            if (
                                sizes &&
                                /^(add|trim|long|short|buy|sell|exit|entry)\b/i.test(text) &&
                                sizes.test(text) &&
                                !text.includes('%')
                            )
                                throw new Error(`${where}: "${text}" tells a fill's size`);
                            for (const word of words)
                                if (lower.includes(word)) throw new Error(`${where}: "${text}" writes "${word}", which the share hides`);
                            if (share.prices === 'indexed')
                                for (const token of text.match(/\d+\.\d+/g) ?? [])
                                    if (prices.has(token))
                                        throw new Error(`${where}: "${text}" writes ${token}, a price of the private story`);
                        }
                    }
                    renderer.dispose();
                }
            }
        });
    }

    test('the private story does write its money and sizes, so the test above can see them', () => {
        const story = tradeStory('breakout');
        expect(story.privacy).toBe('private');
        const { ctx, log } = recording();
        const renderer = new StoryFrameRenderer(ctx, prepareStory(story), { format: 'preview', theme: darkTheme, pixelRatio: 1 });
        const drawn = renderer.draw(renderer.prepared.timeline.duration);
        const texts = [...drawnTexts(log), ...drawn.texts];
        expect(texts.some((text) => text.includes('P&L'))).toBe(true);
        const sizes = sizeWords(story);
        expect(sizes).not.toBeNull();
        expect(texts.some((text) => /^(Add|Trim)\b/.test(text) && sizes!.test(text))).toBe(true);
        expect(texts.some((text) => (text.match(/\d+\.\d+/g) ?? []).some((token) => writtenPrices(story).has(token)))).toBe(true);
        renderer.dispose();
    });
});

/** How many times `word` is in `text`. */
const occurrences = (text: string, word: string): number => text.split(word).length - 1;

describe("a shared story's chart, described", () => {
    /** The description of the story's chart at `count` times over its storyboard, as a picture's or a screen's reads it. */
    function descriptions(prepared: PreparedStory, count: number): string[] {
        const measure = new RecordingContext() as unknown as DrawContext;
        const viewport = new FrameViewport({
            measure,
            width: 912,
            height: 380,
            pixelRatio: 1,
            theme: darkTheme,
            barIntervalSeconds: prepared.story.interval.seconds,
            timeZone: prepared.story.timeZone
        });
        const chart = new StoryChart(viewport, prepared, darkTheme);
        const subject = { instrument: prepared.story.instrument.label, interval: prepared.story.interval.label };
        const out = sweep(prepared.timeline.duration, count).map((time) => {
            chart.show(time);
            return viewport.describe(subject).text;
        });
        chart.dispose();
        viewport.destroy();
        return out;
    }

    test("names the story's series, so the description reads them", () => {
        const texts = descriptions(prepareStory(tradeStory('rsi')), 5);
        expect(texts.at(-1)).toContain('RSI 14');
        expect(texts.at(-1)).toContain('EMA 21');
    });

    for (const name of STORY_NAMES) {
        test(`${name}: says nothing a share hides, and no numeral of a name when prices are indexed`, () => {
            const story = tradeStory(name);
            const prices = writtenPrices(story);
            for (const share of SHARES) {
                const shared = shareStory(story, share);
                const prepared = prepareStory(shared);
                const words = hiddenWords(story, shared, share).map((word) => word.toLowerCase());
                const where = JSON.stringify(share);
                // A plain name holding a numeral is replaced when prices are indexed; a typed one (a period, a count) is
                // written by its type and stays (`shareStory`).
                const typed = new Set((story.series ?? []).filter((entry) => typeof entry.label !== 'string').map((entry) => entry.id));
                if (share.prices === 'indexed')
                    for (const entry of prepared.story.series ?? [])
                        if (!typed.has(entry.id) && /\d/.test(entry.label))
                            throw new Error(`${where}: the series name "${entry.label}" holds a numeral`);
                // The chart's own words ("volume" of a bar) are said of a chart of the bars alone too; a hidden word is said
                // by the share when the description says it more often than that.
                const bare = descriptions(prepareStory({ ...shared, series: [], panes: [], evidence: [] }), 9);
                for (const [k, text] of descriptions(prepared, 9).entries()) {
                    const lower = text.toLowerCase();
                    const own = bare[k]!.toLowerCase();
                    for (const word of words)
                        if (occurrences(lower, word) > occurrences(own, word))
                            throw new Error(`${where}: the description says "${word}", which the share hides: ${text}`);
                    if (share.prices === 'indexed')
                        for (const token of text.match(/\d+\.\d+/g) ?? [])
                            if (prices.has(token))
                                throw new Error(`${where}: the description writes ${token}, a price of the private story`);
                }
            }
        });
    }
});

describe('an exported frame', () => {
    test('is the same drawn alone or after any other frame', () => {
        for (const format of ['portrait', 'landscape'] as const satisfies readonly StoryFormatName[]) {
            const prepared = prepareStory(tradeStory('rsi'));
            const times = sweep(prepared.timeline.duration, 17);
            const forward = recording();
            const sequence = new StoryFrameRenderer(forward.ctx, prepared, { format, theme: darkTheme, pixelRatio: 1 });
            // Backwards, so each frame follows a later one.
            for (const time of [...times].reverse()) {
                forward.log.length = 0;
                sequence.draw(time);
                const alone = recording();
                const single = new StoryFrameRenderer(alone.ctx, prepared, { format, theme: darkTheme, pixelRatio: 1 });
                single.draw(time);
                single.dispose();
                expect(paint(forward.log)).toEqual(paint(alone.log));
            }
            sequence.dispose();
        }
    });
});
