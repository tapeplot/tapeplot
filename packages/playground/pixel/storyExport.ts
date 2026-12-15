import { prepareStory, ReplayTimeline, shareStory, type PreparedStory, type StoryShare, type TradeStory } from '@tapeplot/core';
import {
    darkTheme,
    exportStoryClip,
    exportStoryStill,
    lightTheme,
    STORY_FORMATS,
    storyClipSupport,
    storyClipTimes,
    storyFormatSize,
    StoryFrameRenderer,
    type ChartTheme,
    type StoryFormatName,
    type StoryFrameDrawn
} from '@tapeplot/web';
import { loadStoryFonts, STORY_CLIP_FORMATS, STORY_CLIP_FPS, STORY_FORMAT_NAMES } from '@tapeplot/web/internal';
import { encodeCanvasClip } from '../../web/src/export/storyClip';
import { changedAfter, STORY_NAMES, tradeStory, type StoryName } from '../fixtures/tradeStories';
import { chartElement, markFailed, markReady } from './ready';
import type { ExportWorkerReply, ExportWorkerRequest } from './storyExportWorker';
import { loadStandIns } from './storyStandIns';

// A trade story exported: its formats as stills, and a clip.
//   (no ?format)                        the playground: every format as a still at the end, and a clip made on request
//   ?format=preview|portrait|landscape  one still, for the pixel tests
//   ?story=breakout                     which fixture story (breakout by default)
//   ?theme=light                        the light theme
//   ?pos=50.4, ?chapter=2, ?at=end      the play time, as the story page takes it (the end by default)
//   ?ratio=2                            device pixels per design pixel (1 by default, so a still is its design size)
//   ?hide=strategy,rules, ?prices=indexed   the story shared, as the story page shares it
//   ?long=1                             a long strategy name, summary and last caption, to be cut
//   ?fonts=none                         no stand-in faces: the export must refuse, naming them
// The page names the story's faces after faces this machine has (Helvetica Neue for Space Grotesk, Menlo for
// JetBrains Mono), as no pixel page loads a web font: an export refuses to draw in faces that are not loaded.

/** What the browser tests call on the page. */
export interface StoryExportControls {
    /** What the still on the page shows; null on the playground. */
    drawn: Pick<StoryFrameDrawn, 'card' | 'cardCut' | 'captionCut' | 'texts' | 'chart'> | null;
    /**
     * For each of `count` times over the storyboard, the pixels that differ when everything after the cursor is changed;
     * with `barsEarlier`, everything after that many bars before the cursor, which the picture must show.
     */
    lookAhead(format: StoryFormatName, count: number, barsEarlier?: number): { time: number; differing: number }[];
    /** For each of `count` times, the pixels that differ between a frame drawn in a clip's order and one drawn alone. */
    purity(format: StoryFormatName, count: number): { time: number; differing: number }[];
    /** The pixels that differ between `exportStoryStill`'s PNG, decoded, and the frame drawn on a canvas. */
    stillDiffers(format: StoryFormatName): Promise<number>;
    /** `storyClipSupport`, as plain data. */
    clipSupport(
        format: StoryFormatName,
        ratio: number
    ): Promise<{ supported: boolean; reason: string | null; codec: string | null; profile: string | null }>;
    /** A clip of the story, its bytes in base64, how long it took, and how its frames play back in a video element. */
    clip(format: StoryFormatName, ratio: number, seeks: readonly number[]): Promise<ClipResult>;
    /**
     * A one-second portrait clip at twice the design size of flat patches, one for each color of both themes, its bytes
     * in base64, with each patch's color as drawn and as the browser's video element shows its first frame.
     */
    patches(): Promise<PatchClip>;
    /**
     * The story exported inside a worker, on an OffscreenCanvas, in faces loaded into the worker's font set: whether
     * the worker had a document, how many pixels of its preview still differ from the frame drawn on the page, and its
     * landscape clip at 1x played back at `seeks` as `clip` plays the page's.
     */
    inWorker(seeks: readonly number[]): Promise<WorkerExport>;
}

export interface WorkerExport extends Pick<ClipResult, 'video' | 'seeks'> {
    hasDocument: boolean;
    stillDiffering: number;
    frames: number;
    width: number;
    height: number;
    clipMs: number;
}

export interface PatchClip {
    base64: string;
    elapsedMs: number;
    patches: { name: string; hex: string; x: number; y: number; width: number; height: number; drawn: number[]; shown: number[] }[];
}

export interface ClipResult {
    base64: string;
    bytes: number;
    frames: number;
    width: number;
    height: number;
    durationMs: number;
    codec: string;
    profile: string;
    /** Milliseconds from the call to the file. */
    elapsedMs: number;
    /** What the video element reports once the file is loaded. */
    video: { width: number; height: number; duration: number };
    /**
     * For each seek, the frame shown against the frame drawn: the mean and the largest difference of a channel, the
     * share of pixels within 16, and which of the frame and the two each side of it the picture shown is nearest.
     */
    seeks: { seconds: number; frame: number; nearest: number; mean: number; max: number; within16: number }[];
}

declare global {
    interface Window {
        tapeplotExport?: StoryExportControls;
    }
}

const query = new URLSearchParams(location.search);

function storyName(): StoryName {
    const name = query.get('story') ?? 'breakout';
    const known = STORY_NAMES.find((entry) => entry === name);
    if (!known) throw new Error(`No story named ${name}; the stories are ${STORY_NAMES.join(', ')}`);
    return known;
}

function formatOf(): StoryFormatName | null {
    const format = query.get('format');
    if (format === null) return null;
    const known = STORY_FORMAT_NAMES.find((entry) => entry === format);
    if (!known) throw new Error(`No format named ${format}; the formats are ${STORY_FORMAT_NAMES.join(', ')}`);
    return known;
}

const theme: ChartTheme = query.get('theme') === 'light' ? lightTheme : darkTheme;
const ratio = Number(query.get('ratio') ?? '1');
const ATTRIBUTION = 'Shared from a host';
const LONG_NAME = 'Zephyr range breakout, long only, with a two-bar trailing exit and a volume filter';
const LONG_TEXT =
    'The bars after the exit kept drifting higher on thin volume, which the plan had no rule for; a looser trail would have held some of it, at the cost of the two pullbacks earlier in the session that it would also have sat through.';

/** The story shared as `?hide` and `?prices` say, or as it is when they say nothing. */
function sharedAsAsked(story: TradeStory): TradeStory {
    const hide = query.get('hide');
    const prices = query.get('prices');
    if (hide === null && prices === null) return story;
    const hidden = new Set(hide === null ? [] : hide.split(','));
    for (const name of hidden) if (name !== 'strategy' && name !== 'rules') throw new Error(`?hide takes strategy and rules, not ${name}`);
    if (prices !== null && prices !== 'real' && prices !== 'indexed') throw new Error(`?prices is real or indexed, not ${prices}`);
    const share: StoryShare = {
        strategy: hidden.has('strategy') ? 'hidden' : 'shown',
        rules: hidden.has('rules') ? 'hidden' : 'shown',
        prices: prices === 'indexed' ? 'indexed' : 'real'
    };
    return shareStory(story, share);
}

/** The story with `?long` making its strategy's name, its summary and its last chapter's caption long. */
function lengthenedAsAsked(story: TradeStory): TradeStory {
    if (query.get('long') !== '1') return story;
    if (story.storyboard) throw new Error('?long=1 lengthens the default storyboard, which this story does not play');
    return {
        ...story,
        strategy: { ...story.strategy, name: LONG_NAME },
        summary: LONG_TEXT,
        defaultChapters: { ...story.defaultChapters, after: { ...story.defaultChapters?.after, caption: LONG_TEXT } }
    };
}

/** The play time the query asks for; the end by default. */
function stillTime(prepared: PreparedStory): number {
    const { timeline } = prepared;
    const pos = query.get('pos');
    if (pos !== null) return timeline.timeOf(Number(pos));
    const chapter = query.get('chapter');
    if (chapter !== null) {
        const index = Number(chapter) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= timeline.chapters.length)
            throw new Error(`The story has chapters 1 to ${timeline.chapters.length}, not ${chapter}`);
        return timeline.starts[index]! + timeline.playMs[index]! + timeline.holdMs[index]! / 2;
    }
    return timeline.duration;
}

/** Sends `request` to a new export worker and gives its files back; throws the worker's error. */
async function inWorker(request: ExportWorkerRequest): Promise<Extract<ExportWorkerReply, { ok: true }>> {
    const worker = new Worker(new URL('./storyExportWorker.ts', import.meta.url), { type: 'module' });
    try {
        const reply = await new Promise<ExportWorkerReply>((resolve, reject) => {
            worker.addEventListener('message', (event: MessageEvent<ExportWorkerReply>) => resolve(event.data), { once: true });
            worker.addEventListener('error', (event) => reject(new Error(`The export worker failed: ${event.message}`)), { once: true });
            worker.postMessage(request);
        });
        if (!reply.ok) throw new Error(`The export worker threw ${reply.error}`);
        return reply;
    } finally {
        worker.terminate();
    }
}

/** A canvas of a format at the page's ratio, shown at its design size. */
function formatCanvas(format: StoryFormatName, pixelRatio = ratio): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const { width, height } = storyFormatSize(format, pixelRatio);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${STORY_FORMATS[format].width}px`;
    canvas.style.height = `${STORY_FORMATS[format].height}px`;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No 2D context');
    return { canvas, ctx };
}

function draw(
    prepared: PreparedStory,
    format: StoryFormatName,
    time: number,
    pixelRatio = ratio
): { canvas: HTMLCanvasElement; drawn: StoryFrameDrawn } {
    const { canvas, ctx } = formatCanvas(format, pixelRatio);
    const renderer = new StoryFrameRenderer(ctx, prepared, { format, theme, attribution: ATTRIBUTION, pixelRatio });
    try {
        return { canvas, drawn: renderer.draw(time) };
    } finally {
        renderer.dispose();
    }
}

function pixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D context');
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** The pixels at which two pictures of one size differ in any channel. */
function differing(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
    if (a.length !== b.length) throw new Error(`Pictures of ${a.length / 4} and ${b.length / 4} pixels cannot be compared`);
    let count = 0;
    for (let k = 0; k < a.length; k += 4) if (a[k] !== b[k] || a[k + 1] !== b[k + 1] || a[k + 2] !== b[k + 2]) count++;
    return count;
}

/**
 * The story with everything after the cursor at `time` changed: the fixtures' rewrite (`changedAfter`: later bars,
 * fills, evidence, series values and the outcome), and the storyboard's text not yet told: the titles, leads and
 * captions of the chapters to come, and the playing chapter's caption until its bars have closed.
 */
function changedAt(story: TradeStory, original: PreparedStory, time: number, barsEarlier: number): PreparedStory {
    const position = original.timeline.positionAt(time, false);
    const cursorTime = original.source.cursor(position).view.cursorTime;
    const changed = prepareStory(changedAfter(story, cursorTime - barsEarlier * story.interval.seconds));
    const { timeline } = changed;
    const playing = timeline.chapterAt(time);
    const chapters = timeline.chapters.map((chapter, i) => {
        if (i < playing) return chapter;
        const caption = `${chapter.caption} (changed)`;
        if (i === playing) return position >= chapter.to ? chapter : { ...chapter, caption };
        return {
            ...chapter,
            title: `${chapter.title} (changed)`,
            caption,
            ...(chapter.lead === undefined ? {} : { lead: `${chapter.lead} (changed)` })
        };
    });
    return { ...changed, timeline: new ReplayTimeline(chapters, { transitionMs: timeline.transitionMs }) };
}

const times = (duration: number, count: number): number[] =>
    Array.from({ length: count }, (_, k) => (count === 1 ? duration : Math.round((k * duration) / (count - 1))));

/** Plays a clip's file in a video element and compares the frames it shows at `seeks` seconds with the frames drawn. */
async function playBack(
    mp4: Blob,
    prepared: PreparedStory,
    format: StoryFormatName,
    pixelRatio: number,
    seeks: readonly number[]
): Promise<Pick<ClipResult, 'video' | 'seeks'>> {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    const url = URL.createObjectURL(mp4);
    try {
        video.src = url;
        await new Promise<void>((resolve, reject) => {
            video.addEventListener('loadeddata', () => resolve(), { once: true });
            video.addEventListener(
                'error',
                () => reject(new Error(`The video element could not load the clip: ${video.error?.message ?? 'no reason given'}`)),
                {
                    once: true
                }
            );
        });
        const clipTimes = storyClipTimes(prepared.timeline.duration);
        const { canvas: shown, ctx } = formatCanvas(format, pixelRatio);
        const results: ClipResult['seeks'] = [];
        for (const seconds of seeks) {
            await new Promise<void>((resolve) => {
                video.addEventListener('seeked', () => resolve(), { once: true });
                video.currentTime = seconds;
            });
            ctx.drawImage(video, 0, 0, shown.width, shown.height);
            const frame = Math.min(clipTimes.length - 1, Math.floor(seconds * STORY_CLIP_FPS));
            const seen = pixels(shown);
            const own = compare(seen, pixels(draw(prepared, format, clipTimes[frame]!, pixelRatio).canvas));
            // The frames around it, to tell whether the one shown is the one meant or a neighbor.
            let nearest = frame;
            let least = own.mean;
            for (const other of [frame - 2, frame - 1, frame + 1, frame + 2]) {
                if (other < 0 || other >= clipTimes.length) continue;
                const { mean } = compare(seen, pixels(draw(prepared, format, clipTimes[other]!, pixelRatio).canvas));
                if (mean < least) [nearest, least] = [other, mean];
            }
            results.push({ seconds, frame, nearest, ...own });
        }
        return { video: { width: video.videoWidth, height: video.videoHeight, duration: video.duration }, seeks: results };
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** How a frame shown differs from one drawn: the mean and largest difference of a channel, and the share of pixels within 16. */
function compare(a: Uint8ClampedArray, b: Uint8ClampedArray): { mean: number; max: number; within16: number } {
    if (a.length !== b.length) throw new Error(`Pictures of ${a.length / 4} and ${b.length / 4} pixels cannot be compared`);
    let sum = 0;
    let max = 0;
    let within = 0;
    for (let k = 0; k < a.length; k += 4) {
        let worst = 0;
        for (let c = 0; c < 3; c++) {
            const difference = Math.abs(a[k + c]! - b[k + c]!);
            sum += difference;
            worst = Math.max(worst, difference);
        }
        max = Math.max(max, worst);
        if (worst <= 16) within++;
    }
    const count = a.length / 4;
    return { mean: sum / (count * 3), max, within16: within / count };
}

async function base64(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let k = 0; k < bytes.length; k += 0x8000) text += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(text);
}

/** The playground: each format as a still at the end, and a clip of the chosen format on request. */
function playground(prepared: PreparedStory): void {
    const root = chartElement();
    for (const format of STORY_FORMAT_NAMES) {
        const figure = document.createElement('figure');
        const { canvas, drawn } = draw(prepared, format, prepared.timeline.duration);
        const caption = document.createElement('figcaption');
        caption.textContent = `${format}, ${STORY_FORMATS[format].width} by ${STORY_FORMATS[format].height}; card ${drawn.card}`;
        figure.append(canvas, caption);
        root.append(figure);
    }
    const panel = document.createElement('div');
    panel.id = 'clip';
    const select = document.createElement('select');
    for (const format of STORY_CLIP_FORMATS) select.append(new Option(`${format} clip at 2x`, format));
    const button = document.createElement('button');
    button.textContent = 'Make the clip';
    const status = document.createElement('output');
    const video = document.createElement('video');
    video.controls = true;
    video.muted = true;
    video.style.maxWidth = '540px';
    video.style.maxHeight = '540px';
    const link = document.createElement('a');
    link.download = 'story.mp4';
    panel.append(select, button, status, video, link);
    root.append(panel);
    button.addEventListener('click', () => {
        const format = STORY_CLIP_FORMATS.find((entry) => entry === select.value);
        if (!format) throw new Error(`No clip format ${select.value}`);
        button.disabled = true;
        const started = performance.now();
        exportStoryClip(prepared, {
            format,
            theme,
            attribution: ATTRIBUTION,
            onProgress: ({ frame, frames }) => {
                status.textContent = `Frame ${frame} of ${frames}`;
            }
        })
            .then((clip) => {
                const url = URL.createObjectURL(clip.mp4);
                video.src = url;
                link.href = url;
                link.textContent = `Download (${(clip.mp4.size / 1e6).toFixed(1)} MB)`;
                status.textContent = `${clip.width} by ${clip.height}, ${clip.frames} frames, ${clip.profile} (${clip.codec}), made in ${((performance.now() - started) / 1000).toFixed(1)} s`;
            })
            .catch((error: unknown) => {
                status.textContent = error instanceof Error ? error.message : String(error);
            })
            .finally(() => {
                button.disabled = false;
            });
    });
}

try {
    const format = formatOf();
    const story = lengthenedAsAsked(sharedAsAsked(tradeStory(storyName())));
    const prepared = prepareStory(story);
    const fonts = query.get('fonts');
    if (fonts !== null && fonts !== 'none') throw new Error(`?fonts is none or left out, not ${fonts}`);
    if (fonts === 'none') {
        const refused = await loadStoryFonts().then(
            () => null,
            (error: unknown) => (error instanceof Error ? error.message : String(error))
        );
        document.documentElement.dataset.exportRefused = refused ?? 'no';
    } else {
        await loadStandIns(document.fonts);
        await loadStoryFonts();
        let drawn: StoryFrameDrawn | null = null;
        if (format === null) playground(prepared);
        else {
            const still = draw(prepared, format, stillTime(prepared));
            still.canvas.dataset.tapeplotExport = format;
            chartElement().append(still.canvas);
            drawn = still.drawn;
            document.documentElement.dataset.exportCard = drawn.card;
        }
        window.tapeplotExport = {
            drawn: drawn && {
                card: drawn.card,
                cardCut: drawn.cardCut,
                captionCut: drawn.captionCut,
                texts: drawn.texts,
                chart: drawn.chart
            },
            lookAhead: (name, count, barsEarlier = 0) =>
                times(prepared.timeline.duration, count).map((time) => {
                    const original = pixels(draw(prepared, name, time).canvas);
                    const changed = pixels(draw(changedAt(story, prepared, time, barsEarlier), name, time).canvas);
                    return { time, differing: differing(original, changed) };
                }),
            purity: (name, count) => {
                const { canvas, ctx } = formatCanvas(name);
                const renderer = new StoryFrameRenderer(ctx, prepared, {
                    format: name,
                    theme,
                    attribution: ATTRIBUTION,
                    pixelRatio: ratio
                });
                try {
                    // Forward through the storyboard as a clip draws it, with the frames sampled compared to ones drawn alone.
                    const sampled = new Set(times(prepared.timeline.duration, count));
                    const out: { time: number; differing: number }[] = [];
                    for (const time of [...storyClipTimes(prepared.timeline.duration), ...sampled].sort((a, b) => a - b)) {
                        renderer.draw(time);
                        if (!sampled.has(time)) continue;
                        sampled.delete(time);
                        out.push({ time, differing: differing(pixels(canvas), pixels(draw(prepared, name, time).canvas)) });
                    }
                    return out;
                } finally {
                    renderer.dispose();
                }
            },
            stillDiffers: async (name) => {
                const still = await exportStoryStill(prepared, { format: name, theme, attribution: ATTRIBUTION, pixelRatio: ratio });
                const image = await createImageBitmap(still.png);
                const { canvas, ctx } = formatCanvas(name);
                ctx.drawImage(image, 0, 0);
                return differing(pixels(canvas), pixels(draw(prepared, name, prepared.timeline.duration).canvas));
            },
            clipSupport: async (name, pixelRatio) => {
                const support = await storyClipSupport({ format: name, pixelRatio });
                return support.supported
                    ? { supported: true, reason: null, codec: support.codec, profile: support.profile }
                    : { supported: false, reason: support.reason, codec: null, profile: null };
            },
            inWorker: async (seeks) => {
                const request: ExportWorkerRequest = {
                    story,
                    theme: theme === lightTheme ? 'light' : 'dark',
                    attribution: ATTRIBUTION,
                    still: { format: 'preview', pixelRatio: 1 },
                    clip: { format: 'landscape', pixelRatio: 1 }
                };
                const reply = await inWorker(request);
                const { canvas, ctx } = formatCanvas('preview', 1);
                ctx.drawImage(await createImageBitmap(new Blob([reply.png], { type: 'image/png' })), 0, 0);
                const stillDiffering = differing(pixels(canvas), pixels(draw(prepared, 'preview', prepared.timeline.duration, 1).canvas));
                const playback = await playBack(new Blob([reply.mp4], { type: 'video/mp4' }), prepared, 'landscape', 1, seeks);
                return {
                    hasDocument: reply.hasDocument,
                    stillDiffering,
                    frames: reply.frames,
                    width: reply.width,
                    height: reply.height,
                    clipMs: reply.clipMs,
                    ...playback
                };
            },
            patches: async () => {
                const support = await storyClipSupport({ format: 'portrait', pixelRatio: 2 });
                if (!support.supported) throw new Error(support.reason);
                const { width, height } = support;
                const colors = (['dark', 'light'] as const).flatMap((themeName) =>
                    Object.entries(themeName === 'dark' ? darkTheme : lightTheme).map(([role, hex]) => ({
                        name: `${themeName}.${role}`,
                        hex
                    }))
                );
                const columns = 4;
                const rows = Math.ceil(colors.length / columns);
                const cell = { width: width / columns, height: Math.floor(height / rows) };
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
                if (!ctx) throw new Error('No 2D context');
                const patches = colors.map(({ name, hex }, k) => {
                    const x = (k % columns) * cell.width;
                    const y = Math.floor(k / columns) * cell.height;
                    ctx.fillStyle = hex;
                    ctx.fillRect(x, y, cell.width, cell.height);
                    return { name, hex, x, y, width: cell.width, height: cell.height };
                });
                const center = (data: CanvasRenderingContext2D, patch: (typeof patches)[number]): number[] => [
                    ...data.getImageData(patch.x + patch.width / 2, patch.y + patch.height / 2, 1, 1).data.slice(0, 3)
                ];
                const drawn = patches.map((patch) => center(ctx, patch));
                const started = performance.now();
                const file = await encodeCanvasClip({
                    ctx,
                    width,
                    height,
                    config: support.config,
                    frames: STORY_CLIP_FPS,
                    draw: (k) => k === 0
                });
                const elapsedMs = performance.now() - started;
                const mp4 = new Blob([file], { type: 'video/mp4' });
                const video = document.createElement('video');
                video.muted = true;
                const url = URL.createObjectURL(mp4);
                try {
                    video.src = url;
                    await new Promise<void>((resolve, reject) => {
                        video.addEventListener('loadeddata', () => resolve(), { once: true });
                        video.addEventListener('error', () => reject(new Error(video.error?.message ?? 'The clip did not load')), {
                            once: true
                        });
                    });
                    // A frame is shown once it is sought; the one loaded first may not be drawn yet.
                    await new Promise<void>((resolve) => {
                        video.addEventListener('seeked', () => resolve(), { once: true });
                        video.currentTime = 0.5 / STORY_CLIP_FPS;
                    });
                    const shownCanvas = document.createElement('canvas');
                    shownCanvas.width = width;
                    shownCanvas.height = height;
                    const shownCtx = shownCanvas.getContext('2d', { willReadFrequently: true });
                    if (!shownCtx) throw new Error('No 2D context');
                    shownCtx.drawImage(video, 0, 0, width, height);
                    return {
                        base64: await base64(mp4),
                        elapsedMs,
                        patches: patches.map((patch, k) => ({ ...patch, drawn: drawn[k]!, shown: center(shownCtx, patch) }))
                    };
                } finally {
                    URL.revokeObjectURL(url);
                }
            },
            clip: async (name, pixelRatio, seeks) => {
                const started = performance.now();
                const clip = await exportStoryClip(prepared, { format: name, theme, attribution: ATTRIBUTION, pixelRatio });
                const elapsedMs = performance.now() - started;
                const playback = await playBack(clip.mp4, prepared, name, pixelRatio, seeks);
                return {
                    base64: await base64(clip.mp4),
                    bytes: clip.mp4.size,
                    frames: clip.frames,
                    width: clip.width,
                    height: clip.height,
                    durationMs: clip.durationMs,
                    codec: clip.codec,
                    profile: clip.profile,
                    elapsedMs,
                    ...playback
                };
            }
        };
    }
    await markReady();
} catch (error) {
    markFailed(error);
}
