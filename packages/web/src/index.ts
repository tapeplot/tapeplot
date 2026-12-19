// The public entry of @tapeplot/web: everything here is covered by the stability promise in docs/api.md, and its
// declarations are checked against api/tapeplot-web.api.txt.

export { ChartDrawings } from './drawings/chartDrawings';
export type { DrawingBox, DrawingTextEditRequest, DrawingView } from './drawings/chartDrawings';
export type { FrameDrawings, PaneDrawings } from './drawings/drawDrawings';
export { drawingColor } from './drawings/drawingLook';
export { bindChart } from './editor/bindChart';
export type { BindChartOptions, ChartBinding } from './editor/bindChart';
export type { ChartColors } from './editor/studyStyles';
export { STORY_EXPORT_FACES, StoryExportError } from './export/exportFonts';
export type { ExportFontFace, ExportFontSet, StoryFontFace } from './export/exportFonts';
export { exportStoryClip, storyClipSupport, storyClipTimes } from './export/storyClip';
export type { StoryClip, StoryClipOptions, StoryClipProfile, StoryClipProgress, StoryClipSize, StoryClipSupport } from './export/storyClip';
export { STORY_FORMATS, storyFormatSize } from './export/storyFormats';
export type { StoryCardRule, StoryFormat, StoryFormatName } from './export/storyFormats';
export { StoryFrameRenderer } from './export/storyFrame';
export type { StoryCardShown, StoryFrameDrawn, StoryFrameOptions } from './export/storyFrame';
export { exportStoryStill } from './export/storyStill';
export type { StoryStill, StoryStillOptions } from './export/storyStill';
export { createCanvasViewport } from './renderer/canvasViewport';
export type { PlacedLevelLabel } from './renderer/drawPriceLines';
export { renderFrame } from './renderer/frame';
export type {
    AxisLabel,
    Frame,
    FrameBand,
    FrameCrosshair,
    FrameCrosshairLevel,
    FrameDot,
    FrameLevel,
    FrameOrigin,
    FramePane,
    FramePeriods,
    FrameSeriesTag,
    FrameSessions
} from './renderer/frame';
export { linkCharts } from './renderer/linkCharts';
export type { LinkChartsOptions } from './renderer/linkCharts';
export type { CanvasViewportHandle, CanvasViewportOptions, SessionShadingOptions } from './renderer/viewportOptions';
export { BlindStoryChart } from './replay/blindChart';
export type { BlindFrame } from './replay/blindChart';
export { COMPANION_BARS, CompanionChart } from './replay/companionChart';
export type { CompanionChartOptions, CompanionFrame, CompanionViewport } from './replay/companionChart';
export { decisionCardFits, decisionCardPlacement } from './replay/decisionCard';
export type { CardBox, CardFitInput, CardPlacement, CardPlacementInput } from './replay/decisionCard';
export { ReplayDriver } from './replay/replayDriver';
export type { MotionQuery, ReplayDriverHost, ReplayDriverOptions, ReplayFrameTime, VisibilitySource } from './replay/replayDriver';
export { CARD_CLEAR_BARS, REPLAY_BEHAVIOR, STORY_PANES, StoryChart, storyPaneWeight } from './replay/storyChart';
export type { FrameBar, ReplayViewport, StoryFrame, StoryKeepClear, StoryPaneFrame, StoryViewport } from './replay/storyChart';
export { STORY_CARD, STORY_CHROME } from './replay/storyChrome';
export type { StoryClearance } from './replay/storyScene';
export type { DrawContext, RenderSceneStats } from './scene/renderScene';
export {
    AXIS_FONT_FAMILY,
    CHROME,
    MIN_TEXT_CONTRAST,
    STORY_FONT_FAMILY,
    blueOrangeDark,
    blueOrangeLight,
    darkTheme,
    lightTheme,
    tradeRibbonStyle,
    withAlpha
} from './theme/tokens';
export type { ChartTheme, DirectionPreset } from './theme/tokens';
