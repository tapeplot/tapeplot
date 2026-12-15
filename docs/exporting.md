# Exporting a story

`@tapeplot/web` draws a whole story frame (header, chart, card, caption, chapter strip, attribution) on a 2D canvas.
It needs no React and no page layout. From a frame it makes a PNG still or an MP4 clip, on the page or in a worker on
an `OffscreenCanvas`. In a worker, load the fonts into the worker's own font set (`self.fonts`).

A still, with the fonts it needs loaded first:

<!-- example: examples/getting-started/export.ts -->

```ts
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
```

A clip, and a single frame on a canvas of your own:

<!-- example: examples/guides/export-clip.ts -->

```ts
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
```

`@tapeplot/react` adds nothing for exports. In a React app, call these functions from an event handler.

**Formats** (`STORY_FORMATS`). Each format has a design size in CSS pixels, uses the player's tokens (`STORY_CHROME`,
`STORY_CARD`, the type styles), and is drawn at a pixel ratio (`storyFormatSize`):

| Format      | Design   | Exported at          | Layout                                                                                                        |
| ----------- | -------- | -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `preview`   | 1200x630 | 1x, 1200x630         | The player's preview: name, result, facts beside it, chart, fills, summary, attribution. No card, no caption. |
| `portrait`  | 540x960  | 2x, 1080x1920 (9:16) | Name on up to 2 lines, result, facts under it on 2 lines, chart, card slot, caption, chapter strip.           |
| `landscape` | 960x540  | 2x, 1920x1080 (16:9) | The embedded player's scale: name, result with facts beside it, chart, caption, chapter strip.                |

- **Portrait margins**. The top 112 design pixels (224 exported, 11.7%) and the bottom 192 (384, 20%) are left
  empty, because a vertical video app puts its own controls there. The right margin (64) is wider than the left (24),
  so the price axis and the attribution stay clear of the app's column of buttons.
- **The decision card**. Each format follows one rule (`StoryCardRule`), and a card never covers the chart's lit
  evidence:
    - `preview`: no card, as in the player.
    - `landscape`: the player's rule. The card floats beside its evidence when `decisionCardFits` allows it and its
      place covers no lit evidence, label or chip. Otherwise it is docked under the chart and the chart gives up the
      height. The kind and label always show. The detail, then the lines, are cut while the dock would take more than
      `dockMaxShare` of the room.
    - `portrait`: the card is never drawn over the chart. It goes in a slot under the chart, kept in every frame, so the
      chart has one size for the whole clip. The slot shows the kind and label on one line and one line of detail. The
      lines are cut.
    - `StoryFrameDrawn.card` and `cardCut` say what was shown and what was cut.
- **Captions**. The chapter's title is one line. Its text is at most 2 lines, wrapped between words, and the last line
  is cut with an ellipsis. The preview's summary is one line. The name line is wrapped between items, and the strategy
  is the part cut first. Facts that do not fit their lines are dropped from the end, after a "…" item. No text is drawn
  past its width.
- **The chapter strip** shows one segment per chapter. Past chapters are full, the current one fills over its span,
  and later ones are an empty track. It shows how many chapters there are, not what they hold.

**A still** (`exportStoryStill`) is one frame at `time`, which defaults to the end of the storyboard. It is drawn at
the format's ratio, or at `pixelRatio`, and encoded as a PNG.

**A clip** (`exportStoryClip`) is drawn offline, not in real time:

- It has a frame every 1/30 s over the whole storyboard, then holds the last frame for 1.5 s (`storyClipTimes`).
- It is encoded by the browser's WebCodecs `VideoEncoder` as H.264 (`avc` format), with a key frame every 2 s, and
  drawing waits while the encoder holds 4 frames.
- Each frame is read back from the canvas and converted to BT.709 Y'CbCr at limited range, 4:2:0 (I420), before it
  is encoded. The file's `colr` box says so: BT.709 primaries and matrix, the sRGB transfer of the canvas, and limited
  range. (Given the canvas itself, Chrome and WebKit encode at full range and Firefox at limited range. A video app that
  ignores the range flag would show a full-range clip with crushed blacks and clipped whites.) On flat patches of
  every theme color, the clip plays back within 3 levels of 255 in Chrome, 4 in WebKit and 7 in Firefox's player
  (ffmpeg reads Firefox's file within 1). The transfer is the canvas's own, because a clip tagged with the BT.709
  transfer played up to 13 levels too light in WebKit's player.
- The MP4 is written by Tapeplot itself: `ftyp`, then `moov`, then one `mdat` chunk, with one video track and no audio.
- The profile is the first of High, Main and Constrained Baseline that `isConfigSupported` accepts. The level is the
  lowest that holds the size at 30 fps (4.0 for 1080x1920).
- The requested bit rate is 0.1 bit per pixel per frame. At 0.1.0, a 24 s clip at 1080x1920 is 7.6 to 8.6 MB. It
  takes 4 to 5 s to make in Chrome, Firefox or WebKit on an Apple-silicon Mac, of which reading back and converting
  the frames is about 4 ms a frame.
- It stops with the `AbortSignal`'s reason and reports progress after each frame.
- Where the browser cannot encode H.264, `storyClipSupport` gives the reason and `exportStoryClip` throws it as a
  `StoryExportError`. It never falls back to another codec or container.
- Chrome and Playwright's Firefox and WebKit builds all make clips. A browser without `VideoEncoder` cannot. Safari
  itself and browsers on phones have not been tested.

**Fonts**. Tapeplot loads no fonts. An export waits for every font it draws with (`STORY_EXPORT_FACES`: Space Grotesk
400, 500 and 700, and JetBrains Mono 400 to 700) through the page's or worker's font set. If any of them has no loaded
`@font-face` or `FontFace` whose weight range covers it, the export throws a `StoryExportError` that names each
missing one. It never draws in a fallback font, so a clip can't be shared in the wrong font. A font that is installed
on the machine but not declared also counts as missing.
[Getting started](getting-started.md#7-exporting-a-still) says where to get both fonts and how to load them.

**A shared story exported** shows what the shared player shows. The tests check the drawn text in all 8 share
settings, every format, and times across the storyboard:

- Indexed prices: the header says "Prices: % from entry". Every price, fill, stop and flag is a percent from the entry.
  There is no P&L and no size ("Trim +0.63%", not "Trim 150").
- Rules hidden: no evidence, no rule lines, and no card.
- Strategy hidden: the name line has no strategy.
- Your summary is shown in every share, as [Sharing a story](sharing.md#sharing-a-story) says. It must not name a rule
  or the strategy if those may be hidden.

**What an export cannot do**:

- It cannot play blind. The export draws the ordinary replay and would show what a blind replay hides.
- It does not draw companions.
- It has no crosshair and no audio.
- The canvas has no tabular figures, so digits keep the font's own widths.
- A clip's frames are lossy H.264 (4:2:0). Fine colored text loses some edge color, measured at a mean difference
  of 1 to 2 out of 255.
- The `preview` format is a still only.
- Text the canvas draws is not in the page. Use `drawn.texts` to describe the picture.
