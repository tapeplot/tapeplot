import type { PlayMs, PreparedStory } from '@tapeplot/core';
import { loadStoryFonts, StoryExportError, type ExportFontSet } from './exportFonts';
import type { DrawContext } from '../scene/renderScene';
import { writeMp4, type Mp4Sample } from './mp4';
import { StoryFrameRenderer, type StoryFrameOptions } from './storyFrame';
import { storyFormatSize, type StoryFormatName } from './storyFormats';
import { exportCanvas } from './storyStill';
import { I420_COLOR_SPACE, I420_MP4_COLOR, i420Size, rgbaToI420 } from './i420';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * A story as a video clip: every frame is a function of the play time, so the clip is drawn offline, frame after frame
 * at a fixed rate over the whole storyboard, and encoded by the browser's own H.264 encoder (WebCodecs `VideoEncoder`)
 * into an MP4 file written here (`writeMp4`). Nothing plays in real time and nothing is dropped.
 */

/** The clip's frame rate. */
export const STORY_CLIP_FPS = 30;
/** How long the last frame is held, so the result can be read when a feed loops the clip. */
export const STORY_CLIP_HOLD_MS = 1500;
/** The longest gap between key frames, in seconds: a viewer seeking or a feed cutting in waits at most this. */
const STORY_CLIP_KEYFRAME_SECONDS = 2;
/** The track's timescale: 90 kHz, in which a frame at 30 per second is a whole 3,000 units. */
const TIMESCALE = 90_000;
/** Frames the encoder may hold before drawing waits for it (`encodeQueueSize`). */
const MAX_QUEUE = 4;
/** Bits per pixel per frame the encoder is asked for: a chart is flat color and thin lines, which code cheaply. */
const BITS_PER_PIXEL = 0.1;

/** H.264 profiles, tried in this order: `profile_idc` and the constraint flags of the codec string. */
const PROFILES = [
    { name: 'High', idc: 0x64, constraints: 0x00 },
    { name: 'Main', idc: 0x4d, constraints: 0x00 },
    { name: 'Constrained Baseline', idc: 0x42, constraints: 0xe0 }
] as const;

/** The H.264 profiles a clip may be encoded in, best first: `High`, `Main` and `Constrained Baseline`. */
export type StoryClipProfile = (typeof PROFILES)[number]['name'];

/**
 * H.264 levels (ITU-T H.264 Table A-1): the most macroblocks in a frame and in a second, and the largest bit rate in
 * kbit/s of the Baseline and Main profiles (High may use a quarter more).
 */
const LEVELS = [
    { level: 30, frame: 1620, second: 40_500, bitrate: 10_000 },
    { level: 31, frame: 3600, second: 108_000, bitrate: 14_000 },
    { level: 32, frame: 5120, second: 216_000, bitrate: 20_000 },
    { level: 40, frame: 8192, second: 245_760, bitrate: 20_000 },
    { level: 42, frame: 8704, second: 522_240, bitrate: 50_000 },
    { level: 50, frame: 22_080, second: 589_824, bitrate: 135_000 },
    { level: 51, frame: 36_864, second: 983_040, bitrate: 240_000 }
] as const;

/** The lowest level that holds frames of `width` by `height` at `fps` and `bitrate` bits a second; null for none. */
export function h264Level(width: number, height: number, fps: number, bitrate: number): number | null {
    const across = Math.ceil(width / 16);
    const down = Math.ceil(height / 16);
    const blocks = across * down;
    for (const entry of LEVELS) {
        // A frame's side may be at most the square root of eight times the frame's macroblocks (Annex A.3.1).
        const side = Math.sqrt(8 * entry.frame);
        if (blocks <= entry.frame && across <= side && down <= side && blocks * fps <= entry.second && bitrate <= entry.bitrate * 1000)
            return entry.level;
    }
    return null;
}

const hex = (value: number): string => value.toString(16).padStart(2, '0').toUpperCase();

/** The size of a clip `storyClipSupport` asks about: its format and pixel ratio. */
export interface StoryClipSize {
    format: StoryFormatName;
    /** Defaults to the format's export ratio. */
    pixelRatio?: number;
}

/** What a browser can make a clip with, or why it cannot. */
export type StoryClipSupport =
    | {
          supported: true;
          width: number;
          height: number;
          profile: StoryClipProfile;
          /** The codec string the encoder was configured with, as "avc1.640028". */
          codec: string;
          config: VideoEncoderConfig;
      }
    | { supported: false; reason: string };

/**
 * Whether this browser can encode a clip of a format as H.264 in an MP4, and with what: the first of the High, Main and
 * Constrained Baseline profiles its encoder takes (`VideoEncoder.isConfigSupported`), at the lowest level that holds
 * the size. Where it cannot, the reason. It never falls back to another codec or container.
 */
export async function storyClipSupport(size: StoryClipSize): Promise<StoryClipSupport> {
    if (!STORY_CLIP_FORMATS.includes(size.format))
        return { supported: false, reason: 'A preview is a still of the end; clips are made in the portrait and landscape formats' };
    const { width, height } = storyFormatSize(size.format, size.pixelRatio);
    if (width % 2 !== 0 || height % 2 !== 0)
        return { supported: false, reason: `H.264 frames have even sides; ${width} by ${height} pixels at this pixel ratio does not` };
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined')
        return { supported: false, reason: 'This browser has no WebCodecs video encoder (VideoEncoder and VideoFrame)' };
    const bitrate = Math.round(width * height * STORY_CLIP_FPS * BITS_PER_PIXEL);
    const level = h264Level(width, height, STORY_CLIP_FPS, bitrate);
    if (level === null)
        return {
            supported: false,
            reason: `No H.264 level up to 5.1 holds ${width} by ${height} pixels at ${STORY_CLIP_FPS} frames a second`
        };
    for (const profile of PROFILES) {
        const codec = `avc1.${hex(profile.idc)}${hex(profile.constraints)}${hex(level)}`;
        const config: VideoEncoderConfig = {
            codec,
            width,
            height,
            bitrate,
            framerate: STORY_CLIP_FPS,
            latencyMode: 'quality',
            avc: { format: 'avc' }
        };
        const answer = await VideoEncoder.isConfigSupported(config);
        if (answer.supported === true) return { supported: true, width, height, profile: profile.name, codec, config };
    }
    return {
        supported: false,
        reason: `This browser cannot encode H.264 at ${width} by ${height} pixels (it refused the High, Main and Constrained Baseline profiles at level ${level / 10})`
    };
}

/** Where a clip's making has got to. */
export interface StoryClipProgress {
    /** Frames drawn and given to the encoder so far, of `frames`. */
    frame: number;
    frames: number;
}

/** Options of `exportStoryClip`: the format and theme of every frame, and how to stop it and hear its progress. */
export interface StoryClipOptions extends StoryFrameOptions {
    /** Stops the export: it then rejects with the signal's own `reason`, as the platform's APIs do, the encoder closed. */
    signal?: AbortSignal;
    /** Told after each frame is given to the encoder. */
    onProgress?: (progress: StoryClipProgress) => void;
    /** Where the faces are loaded from; the page's or the worker's font set by default. */
    fonts?: ExportFontSet;
}

/**
 * What `exportStoryClip` made: the MP4, its size in pixels, its frame count and length, and the codec and profile it used.
 */
export interface StoryClip {
    /** The MP4 file. */
    mp4: Blob;
    width: number;
    height: number;
    frames: number;
    /** The clip's length in milliseconds: the storyboard and the hold. */
    durationMs: number;
    codec: string;
    profile: StoryClipProfile;
}

/** The play time of each frame of a clip of a storyboard `duration` long: 30 a second from 0 to the end, then the hold. */
export function storyClipTimes(duration: PlayMs): PlayMs[] {
    if (!(Number.isFinite(duration) && duration >= 0)) throw new Error(`A storyboard lasts a finite time, not ${duration}`);
    const step = 1000 / STORY_CLIP_FPS;
    const times: PlayMs[] = [];
    for (let k = 0; k * step < duration; k++) times.push(k * step);
    const hold = Math.round((STORY_CLIP_HOLD_MS * STORY_CLIP_FPS) / 1000);
    for (let k = 0; k <= hold; k++) times.push(duration);
    return times;
}

/** A copy of the bytes of a buffer or a view of one. */
function copyBytes(source: AllowSharedBufferSource): Uint8Array {
    const view = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
    return view.slice();
}

/** Waits until the encoder holds fewer than `MAX_QUEUE` frames, by its `dequeue` event where it has one. */
/** What an error thrown by the browser says. */
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function drained(encoder: VideoEncoder): Promise<void> {
    while (encoder.encodeQueueSize >= MAX_QUEUE) {
        await new Promise<void>((resolve) => {
            const done = (): void => {
                clearTimeout(timer);
                encoder.removeEventListener('dequeue', done);
                resolve();
            };
            // A browser without the event is polled; one with it answers at once.
            const timer = setTimeout(done, 4);
            encoder.addEventListener('dequeue', done);
        });
    }
}

/** What `encodeCanvasClip` encodes: a canvas of the clip's size, drawn frame after frame. */
interface CanvasClipInput {
    /** A context made to be read back (`willReadFrequently`). */
    ctx: DrawContext;
    width: number;
    height: number;
    /** The encoder's configuration (`storyClipSupport`). */
    config: VideoEncoderConfig;
    frames: number;
    /** Draws frame `k` on the canvas; returns false, drawing nothing, when it is the frame before it again. */
    draw: (k: number) => boolean;
    signal?: AbortSignal;
    onProgress?: (progress: StoryClipProgress) => void;
}

/**
 * The MP4 file of `frames` frames drawn on a canvas at 30 a second, encoded with `config`: the encoding loop of
 * `exportStoryClip`, for any frames drawn on a canvas. Each frame is read back and converted to BT.709 limited-range
 * I420 (`rgbaToI420`), so every browser encodes the same values and the file says what they are in its `colr` box.
 */
export async function encodeCanvasClip(input: CanvasClipInput): Promise<Uint8Array<ArrayBuffer>> {
    const { ctx, width, height, frames, draw, signal, onProgress } = input;
    const planes = new Uint8Array(i420Size(width, height));
    const frameTicks = TIMESCALE / STORY_CLIP_FPS;
    const keyEvery = STORY_CLIP_KEYFRAME_SECONDS * STORY_CLIP_FPS;
    const chunks: { data: Uint8Array; timestamp: number; key: boolean }[] = [];
    let description: Uint8Array | null = null;
    // The encoder's error, written from its callback.
    const failed: { error: Error | null } = { error: null };
    const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            chunks.push({ data, timestamp: chunk.timestamp, key: chunk.type === 'key' });
            const config = metadata?.decoderConfig;
            if (config?.description && description === null) description = copyBytes(config.description);
        },
        error: (error) => {
            failed.error = error;
        }
    });
    // What the browser's encoder throws or reports is the environment's failure, and so a StoryExportError (`codec`).
    const encoding = async <T>(step: () => T | Promise<T>): Promise<T> => {
        try {
            return await step();
        } catch (error) {
            throw new StoryExportError('codec', `The browser's H.264 encoder failed: ${errorText(error)}`, { cause: error });
        }
    };
    const throwIfFailed = (): void => {
        if (failed.error) {
            throw new StoryExportError('codec', `The browser's H.264 encoder failed: ${errorText(failed.error)}`, { cause: failed.error });
        }
    };
    try {
        await encoding(() => encoder.configure(input.config));
        const microseconds = 1_000_000 / STORY_CLIP_FPS;
        for (let k = 0; k < frames; k++) {
            signal?.throwIfAborted();
            throwIfFailed();
            // A frame the same as the one before (the hold) is neither drawn nor converted again.
            if (draw(k)) rgbaToI420(ctx.getImageData(0, 0, width, height).data, width, height, planes);
            await drained(encoder);
            await encoding(() => {
                const frame = new VideoFrame(planes, {
                    format: 'I420',
                    codedWidth: width,
                    codedHeight: height,
                    colorSpace: I420_COLOR_SPACE,
                    timestamp: Math.round(k * microseconds),
                    duration: Math.round(microseconds)
                });
                try {
                    encoder.encode(frame, { keyFrame: k % keyEvery === 0 });
                } finally {
                    frame.close();
                }
            });
            onProgress?.({ frame: k + 1, frames });
        }
        await encoding(() => encoder.flush());
        throwIfFailed();
    } finally {
        if (encoder.state !== 'closed') encoder.close();
    }
    if (description === null) throw new StoryExportError('codec', 'The encoder gave no AVC decoder configuration with its first frame');
    if (chunks.length !== frames) throw new StoryExportError('codec', `The encoder gave ${chunks.length} frames for the ${frames} drawn`);
    const samples: Mp4Sample[] = chunks.map((chunk, k) => {
        const next = chunks[k + 1];
        if (next && next.timestamp <= chunk.timestamp)
            throw new StoryExportError('codec', 'The encoder reordered frames; a clip stores its frames in the order they show');
        return { data: chunk.data, duration: frameTicks, keyFrame: chunk.key };
    });
    return writeMp4({ width, height, timescale: TIMESCALE, avcConfig: description, samples, color: I420_MP4_COLOR });
}

/**
 * A clip of a story in the portrait or landscape format: the storyboard from start to end at 30 frames a second, the
 * last frame held for 1.5 seconds, as an H.264 MP4 with a key frame at least every 2 seconds. Its faces are loaded
 * first (`loadStoryFonts`). Rejects with a `StoryExportError` when the environment cannot make it: the preview format
 * (`format`), no H.264 encoder for the size or an encoder failure (`codec`, see `storyClipSupport`), a face missing
 * (`fonts`), or no canvas or 2D context (`canvas`). When `signal` aborts, it rejects with the signal's own `reason`
 * (an `AbortError` `DOMException` unless the caller gave another), as the platform's APIs do, and the encoder is closed.
 */
export async function exportStoryClip(prepared: PreparedStory, options: StoryClipOptions): Promise<StoryClip> {
    options.signal?.throwIfAborted();
    const support = await storyClipSupport({
        format: options.format,
        ...(options.pixelRatio === undefined ? {} : { pixelRatio: options.pixelRatio })
    });
    if (!support.supported) throw new StoryExportError(options.format === 'preview' ? 'format' : 'codec', support.reason);
    await loadStoryFonts(options.fonts);
    options.signal?.throwIfAborted();
    const { width, height } = support;
    const { ctx } = exportCanvas(width, height, true);
    const renderer = new StoryFrameRenderer(ctx, prepared, options);
    const times = storyClipTimes(prepared.timeline.duration);
    let file: Uint8Array<ArrayBuffer>;
    try {
        file = await encodeCanvasClip({
            ctx,
            width,
            height,
            config: support.config,
            frames: times.length,
            draw: (k) => {
                if (k > 0 && times[k] === times[k - 1]) return false;
                renderer.draw(times[k]!);
                return true;
            },
            ...(options.signal ? { signal: options.signal } : {}),
            ...(options.onProgress ? { onProgress: options.onProgress } : {})
        });
    } finally {
        renderer.dispose();
    }
    return {
        mp4: new Blob([file], { type: 'video/mp4' }),
        width,
        height,
        frames: times.length,
        durationMs: (times.length * 1000) / STORY_CLIP_FPS,
        codec: support.codec,
        profile: support.profile
    };
}

/** The formats a clip is made in: the preview is a still of the end. */
export const STORY_CLIP_FORMATS: readonly StoryFormatName[] = /* @__PURE__ */ deepFreeze(['portrait', 'landscape']);
