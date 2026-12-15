import type { PlayMs, PreparedStory } from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import { loadStoryFonts, StoryExportError, type ExportFontSet } from './exportFonts';
import { StoryFrameRenderer, type StoryFrameDrawn, type StoryFrameOptions } from './storyFrame';
import { storyFormatSize } from './storyFormats';

/** A canvas an export draws on: an OffscreenCanvas where the browser has one, else a canvas element. */
interface ExportCanvas {
    canvas: OffscreenCanvas | HTMLCanvasElement;
    ctx: DrawContext;
}

/**
 * A canvas of `width` by `height` device pixels with an opaque 2D context. Throws a `StoryExportError` (`canvas`) where
 * there is no OffscreenCanvas and no page to make a canvas in, or the browser gives no 2D context.
 */
export function exportCanvas(width: number, height: number, readBack = false): ExportCanvas {
    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: readBack });
        if (!ctx) throw new StoryExportError('canvas', 'This browser did not provide a 2D context for an OffscreenCanvas');
        return { canvas, ctx };
    }
    if (typeof document === 'undefined') {
        throw new StoryExportError('canvas', 'An export needs an OffscreenCanvas or a page to make a canvas in');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: readBack });
    if (!ctx) throw new StoryExportError('canvas', 'This browser did not provide a 2D canvas context');
    return { canvas, ctx };
}

/** A canvas's picture as a PNG. Throws a `StoryExportError` (`image`) when the browser cannot encode it. */
export async function canvasPng(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
    const message = 'The browser could not encode the canvas as a PNG';
    // Firefox's OffscreenCanvas still has an old `toBlob` that returns a promise, so the kind of canvas decides.
    if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
        try {
            return await canvas.convertToBlob({ type: 'image/png' });
        } catch (error) {
            throw new StoryExportError('image', message, { cause: error });
        }
    }
    if (!('toBlob' in canvas)) throw new Error('A canvas to encode is an OffscreenCanvas or a canvas element');
    return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new StoryExportError('image', message))), 'image/png');
    });
}

/** Options of `exportStoryStill`: the format and theme of the frame, and the play time it shows. */
export interface StoryStillOptions extends StoryFrameOptions {
    /** The play time drawn; defaults to the storyboard's end, the result final. */
    time?: PlayMs;
    /** Where the faces are loaded from; the page's or the worker's font set by default. */
    fonts?: ExportFontSet;
}

/** What `exportStoryStill` made: the PNG, its size in pixels and what its frame shows. */
export interface StoryStill {
    /** The picture, as a PNG. */
    png: Blob;
    width: number;
    height: number;
    /** What the frame shows (`StoryFrameRenderer.draw`); its `texts` make the picture's alternative text. */
    drawn: StoryFrameDrawn;
}

/**
 * A still picture of a story in a format, at a play time (the end by default): its faces loaded first, then the frame
 * drawn and encoded as a PNG. Rejects with a `StoryExportError` when the environment cannot make it: a face missing
 * (`fonts`, see `loadStoryFonts`), no canvas or 2D context (`canvas`), or the PNG not encoded (`image`).
 */
export async function exportStoryStill(prepared: PreparedStory, options: StoryStillOptions): Promise<StoryStill> {
    await loadStoryFonts(options.fonts);
    const { width, height } = storyFormatSize(options.format, options.pixelRatio);
    const { canvas, ctx } = exportCanvas(width, height);
    const renderer = new StoryFrameRenderer(ctx, prepared, options);
    try {
        const drawn = renderer.draw(options.time ?? prepared.timeline.duration);
        return { png: await canvasPng(canvas), width, height, drawn };
    } finally {
        renderer.dispose();
    }
}
