/**
 * @tapeplot/react-native: Tapeplot's charts and trade-story replays in a React Native app. The chart is drawn by
 * `@tapeplot/web` in a WebView whose page comes with the package; everything around it is native, and the two talk in a
 * versioned protocol of their own.
 */

export { ChartPageError, ChartPageLostError } from './bridge';
export { DrawingSheet, DrawingStyleSheet, DrawingToolbar } from './drawingControls';
export type { DrawingSheetProps, DrawingStyleSheetProps, DrawingToolbarProps } from './drawingControls';
export { useChartTheme } from './look';
export type { ThemeChoice } from './look';
export type {
    BlindReport,
    ChartFont,
    ChartInsets,
    ChartPicture,
    ChartReport,
    CompanionsReport,
    PageLook,
    PictureOf,
    ReplayReport,
    StoryDecisionReport,
    StoryMark,
    StoryReading,
    StoryReport
} from './protocol';
export { ProtocolError } from './protocolError';
export { StoryScrubber } from './scrubber';
export type { StoryScrubberProps } from './scrubber';
export { ChartClosedError, TapeplotSession } from './session';
export type { ChartOptions, StoryOptions, TapeplotSnapshot } from './session';
export { pictureUri, sharePicture } from './sharePicture';
export type { SharePictureOptions } from './sharePicture';
export { REPLAY_SPEEDS, StoryControls } from './storyControls';
export type { StoryControlsProps } from './storyControls';
export { StoryCaption, StoryPlayer, StoryResult } from './storyPlayer';
export type { StoryCaptionProps, StoryPlayerProps, StoryWordsProps } from './storyPlayer';
export { TapeplotCanvas } from './tapeplotCanvas';
export type { TapeplotCanvasProps } from './tapeplotCanvas';
export { TapeplotChart } from './tapeplotChart';
export type { TapeplotChartProps } from './tapeplotChart';
export { useTapeplotSession, useTapeplotSnapshot } from './useSession';
