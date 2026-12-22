/*
 * @tapeplot/web/internal: what Tapeplot's own packages and playground need from @tapeplot/web and a user does not. It is
 * outside the stability promise (docs/api.md): any version may change or remove anything here, so nothing outside this
 * repository should import it. Its declarations are still checked against api/tapeplot-web-internal.api.txt, so
 * a change shows in review.
 */

export { loadStoryFonts } from './export/exportFonts';
export { STORY_CLIP_FORMATS, STORY_CLIP_FPS } from './export/storyClip';
export { STORY_FORMAT_NAMES } from './export/storyFormats';
export { STORY_TITLE_CHIP } from './export/storyFrame';
export { ACCESS_TIMING, VISUALLY_HIDDEN } from './renderer/chartAccess';
export { STORY_COMPANIONS, companionArrangement, companionRegionHeight, companionTitle } from './replay/companionLayout';
export type { CompanionArrangement } from './replay/companionLayout';
export { storyCardAvoid, storyKeepClearBoxes } from './replay/storyCard';
export type { CardViewport } from './replay/storyCard';
export { replayBehavior } from './replay/storyChart';
export { STORY_LAYOUT_SIZES, resultHeadline, storyHeaderText, storyPreviewText } from './replay/storyChrome';
export type { StoryHeaderText } from './replay/storyChrome';
export { renderScene } from './scene/renderScene';
export type { RenderSceneOptions, SceneProjection } from './scene/renderScene';
export { measuredTextCount, sceneTextMeasure } from './scene/textMeasure';
export { contrastRatio, inkOn } from './theme/tokens';
export type { MeasureContext } from './scene/textMeasure';
