import { prepareStory } from '@tapeplot/core';
import { darkTheme, exportStoryStill } from '@tapeplot/web';
import { loadStandIns } from '../../playground/pixel/storyStandIns';
import { siteStory } from './siteStory';

/*
 * The link preview (og.png): the site's story at its end, in the still export's `preview` format, 1200 by 630. The
 * repository carries no font files, so the story's faces are named after faces macOS has, as the playground's export
 * page names them; the export refuses to draw without them. scripts/linkPreview.ts runs this page and saves the PNG.
 */

declare global {
    interface Window {
        /** The PNG as base64 once made, or the reason it could not be. */
        linkPreview?: { png: string } | { error: string };
    }
}

/** A blob's bytes as base64. */
async function base64(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

async function makePreview(): Promise<string> {
    await loadStandIns(document.fonts);
    const still = await exportStoryStill(prepareStory(siteStory()), { format: 'preview', theme: darkTheme, attribution: 'tapeplot.dev' });
    return base64(still.png);
}

makePreview().then(
    (png) => (window.linkPreview = { png }),
    (error: unknown) => {
        window.linkPreview = { error: error instanceof Error ? error.message : String(error) };
        throw error;
    }
);
