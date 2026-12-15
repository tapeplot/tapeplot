import { prepareStory, type TradeStory } from '@tapeplot/core';
import { darkTheme, exportStoryStill } from '@tapeplot/web';

/**
 * The fonts an export draws with. Tapeplot ships no fonts, so serve these files yourself (both are free to use under
 * the SIL Open Font License) and load them before exporting. An export refuses to draw while any of them is missing,
 * rather than draw in a fallback font.
 */
const FACES = [
    { family: 'Space Grotesk', url: '/fonts/SpaceGrotesk-Variable.woff2', weight: '300 700' },
    { family: 'JetBrains Mono', url: '/fonts/JetBrainsMono-Variable.woff2', weight: '100 800' }
];

export async function loadExportFaces(): Promise<void> {
    for (const { family, url, weight } of FACES) {
        const face = new FontFace(family, `url(${url})`, { weight });
        document.fonts.add(await face.load());
    }
}

/**
 * A 1200 by 630 PNG of the story's end, the size link previews use, and a text alternative listing what it shows.
 * Throws a StoryExportError naming each font that is not loaded.
 */
export async function exportPreview(story: TradeStory): Promise<{ png: Blob; alt: string }> {
    await loadExportFaces();
    const still = await exportStoryStill(prepareStory(story), {
        format: 'preview',
        theme: darkTheme,
        attribution: 'Made with Example'
    });
    return { png: still.png, alt: still.drawn.texts.join('. ') };
}
