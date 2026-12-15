import { STORY_CHROME, STORY_LAYOUT_SIZES } from '../replay/storyChrome';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * The fixed pictures a story is exported as. Each is designed at a size in CSS pixels, from the player's own tokens
 * (`STORY_CHROME`, the type styles), and drawn at a pixel ratio: the design's pixels times the ratio are the picture's.
 */

export type StoryFormatName = 'preview' | 'portrait' | 'landscape';

export const STORY_FORMAT_NAMES: readonly StoryFormatName[] = /* @__PURE__ */ deepFreeze(['preview', 'portrait', 'landscape']);

/**
 * What an exported story does with a decision card:
 * - `none`: no card, as in the player's preview;
 * - `floatOrDock`: the player's rule: the card floats over the chart where it fits there (`decisionCardFits`) and its
 *   place covers none of the chart's lit evidence; otherwise it is docked under the chart, the chart giving up the
 *   height, with its kind and label always, then its detail, then its lines, each only while the dock stays within
 *   `STORY_CHROME.dockMaxShare` of the height the chart and the dock share;
 * - `dockSlot`: the card is never drawn over the chart: it stands in a slot under the chart that the format always keeps,
 *   so the chart keeps one size from the first frame to the last, with its kind and label on one line and the first
 *   `dockDetailLines` lines of its detail; its lines are left out.
 */
export type StoryCardRule = 'none' | 'floatOrDock' | 'dockSlot';

/**
 * One of the fixed pictures a story is exported as (`STORY_FORMATS`): its design size in CSS pixels, its pixel ratio
 * and how its card, captions and panes are laid out.
 */
export interface StoryFormat {
    readonly name: StoryFormatName;
    /** The design size, in CSS pixels. */
    readonly width: number;
    readonly height: number;
    /** The pixel ratio it is exported at unless another is asked for. */
    readonly pixelRatio: number;
    /** Room kept clear at each edge, in CSS pixels. */
    readonly margin: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
    /** Between the header, the chart, the card's dock, the caption and the strip. */
    readonly gap: number;
    /** The result's type style. */
    readonly result: typeof STORY_CHROME.result | typeof STORY_CHROME.resultEmbedded;
    /**
     * The most lines of the name line: instrument, interval, side, the strategy's name and the price basis, wrapped
     * between items. The strategy's name is cut first where they need more.
     */
    readonly nameLines: number;
    /**
     * Where the facts go: `beside` the result, at its right, or on lines of their own `under` it; and the most lines
     * they take. A format that plays keeps that many lines whatever the facts say, so the chart does not move.
     */
    readonly facts: { readonly place: 'beside' | 'under'; readonly lines: number };
    /** The caption under the chart: the chapter's title on one line and its text on at most `textLines`; null for none. */
    readonly caption: { readonly textLines: number } | null;
    /** Whether the chapter progress strip is drawn, with the attribution beside it. */
    readonly strip: boolean;
    /** Whether the preview's footer is drawn: the fills, the summary and the attribution. */
    readonly footer: boolean;
    readonly card: StoryCardRule;
    /** For `dockSlot`, the most lines of the card's detail. */
    readonly dockDetailLines: number;
}

/**
 * `preview`: the player's preview layout, 1200 by 630, drawn at the end of the story: the result, the chart and a
 * footer of the fills, the summary and the attribution.
 */
const PREVIEW: StoryFormat = {
    name: 'preview',
    width: STORY_LAYOUT_SIZES.preview.width,
    height: STORY_LAYOUT_SIZES.preview.height,
    pixelRatio: 1,
    margin: {
        top: STORY_CHROME.padding.preview,
        right: STORY_CHROME.padding.preview,
        bottom: STORY_CHROME.padding.preview,
        left: STORY_CHROME.padding.preview
    },
    gap: 20,
    result: STORY_CHROME.result,
    nameLines: 1,
    facts: { place: 'beside', lines: 3 },
    caption: null,
    strip: false,
    footer: true,
    card: 'none',
    dockDetailLines: 0
};

/**
 * `portrait`, 9:16: designed at 540 by 960 and exported at 1080 by 1920, for a vertical video feed. The result on top,
 * the chart in the middle, the card's slot, the caption and the chapter strip below.
 *
 * Its top 112 CSS pixels (224 exported, 11.7%) and bottom 192 (384 exported, 20%) hold nothing: a vertical video app
 * lays its own controls there (the account and tabs above; the caption, the sound and the share row below), and the
 * larger of the common apps' bands fits in those. The app's column of buttons down the right edge, from about the
 * middle of the height down, is why the right margin (64) is wider than the left (24): the price axis, the caption's
 * ends and the attribution stay out from under it.
 */
const PORTRAIT: StoryFormat = {
    name: 'portrait',
    width: 540,
    height: 960,
    pixelRatio: 2,
    margin: { top: 112, right: 64, bottom: 192, left: 24 },
    gap: 12,
    result: STORY_CHROME.result,
    nameLines: 2,
    facts: { place: 'under', lines: 2 },
    caption: { textLines: 2 },
    strip: true,
    footer: false,
    card: 'dockSlot',
    dockDetailLines: 1
};

/**
 * `landscape`, 16:9: designed at 960 by 540 and exported at 1920 by 1080, the player's look at the embedded layout's
 * scale: the name and the result above the chart, the facts beside the result, the caption and the chapter strip below.
 */
const LANDSCAPE: StoryFormat = {
    name: 'landscape',
    width: 960,
    height: 540,
    pixelRatio: 2,
    margin: { top: 24, right: 24, bottom: 24, left: 24 },
    gap: 12,
    result: STORY_CHROME.resultEmbedded,
    nameLines: 1,
    facts: { place: 'beside', lines: 2 },
    caption: { textLines: 2 },
    strip: true,
    footer: false,
    card: 'floatOrDock',
    dockDetailLines: 0
};

/** The fixed pictures a story is exported as, by name: `preview`, `portrait` and `landscape`. Frozen. */
export const STORY_FORMATS: Readonly<Record<StoryFormatName, StoryFormat>> = /* @__PURE__ */ deepFreeze({
    preview: PREVIEW,
    portrait: PORTRAIT,
    landscape: LANDSCAPE
});

/** A format's picture in device pixels at a pixel ratio: its design size times the ratio, rounded. */
export function storyFormatSize(format: StoryFormatName, pixelRatio = STORY_FORMATS[format].pixelRatio): { width: number; height: number } {
    if (!(Number.isFinite(pixelRatio) && pixelRatio > 0)) throw new Error(`A pixel ratio is a positive number, not ${pixelRatio}`);
    const { width, height } = STORY_FORMATS[format];
    return { width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio) };
}
