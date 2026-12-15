import type { PlayMs, PreparedStory } from '@tapeplot/core';
import { darkTheme, exportStoryClip, storyClipSupport, StoryFrameRenderer, type DrawContext } from '@tapeplot/web';

/**
 * A 1080 by 1920 MP4 of the whole story, or the reason this browser cannot make one. The fonts must be loaded first,
 * as for a still. `signal` stops it; `onProgress` hears each frame drawn.
 */
export async function portraitClip(
    prepared: PreparedStory,
    signal: AbortSignal,
    onProgress: (done: number) => void
): Promise<Blob | string> {
    const support = await storyClipSupport({ format: 'portrait' });
    if (!support.supported) return support.reason;
    const clip = await exportStoryClip(prepared, {
        format: 'portrait',
        theme: darkTheme,
        signal,
        onProgress: ({ frame, frames }) => onProgress(frame / frames)
    });
    // clip.codec, clip.profile, clip.frames and clip.durationMs say what was made.
    return clip.mp4;
}

/** One frame at a play time on a canvas of your own, already the format's size, for pictures you make yourself. */
export function drawFrame(ctx: DrawContext, prepared: PreparedStory, playMs: PlayMs): readonly string[] {
    const renderer = new StoryFrameRenderer(ctx, prepared, { format: 'landscape', theme: darkTheme });
    try {
        return renderer.draw(playMs).texts;
    } finally {
        renderer.dispose();
    }
}
