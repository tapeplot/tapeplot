// The public entry of @tapeplot/react: everything here is covered by the stability promise in docs/api.md, and its
// declarations are checked against api/tapeplot-react.api.txt.

export { HTML_CHROME, ReadoutTape, ValueChip, readableColor, useChartTheme } from './chrome';
export type { ReadoutTapeProps, TapeSeries, ValueChipProps } from './chrome';
export {
    AreaSeries,
    Chart,
    EditorChart,
    EditorPane,
    HistogramSeries,
    Level,
    LineSeries,
    MainPane,
    Pane,
    PaneScene,
    RangeSeries
} from './components';
export type {
    AreaSeriesProps,
    ChartProps,
    EditorChartProps,
    EditorPaneProps,
    HistogramSeriesProps,
    LevelProps,
    LineSeriesProps,
    MainPaneProps,
    PaneProps,
    PaneSceneProps,
    RangeSeriesProps,
    RangeSource,
    ValueSource
} from './components';
export type { Crosshair, PanePoint, PaneSettings } from './controllers';
export { DRAWING_CHROME, DRAWING_CONTROLS_STYLE } from './drawingChrome';
export type { DrawingToolbarLayout } from './drawingDock';
export { DrawingGlyph } from './drawingGlyphs';
export type { DrawingGlyphName } from './drawingGlyphs';
export { DrawingManager } from './drawingManager';
export type { DrawingManagerProps } from './drawingManager';
export { DrawingPrompt } from './drawingPrompt';
export type { DrawingPromptProps } from './drawingPrompt';
export { DrawingRail } from './drawingRail';
export type { DrawingRailProps } from './drawingRail';
export { useChartDrawings, useDrawings, useSelectionBounds, useTextEditRequest } from './drawingState';
export type { DrawingsSnapshot } from './drawingState';
export { DrawingToolbar, placeDrawingToolbar } from './drawingToolbar';
export type { BoxSize, DrawingToolbarProps } from './drawingToolbar';
export { CalloutEditor, DrawingTools } from './drawingTools';
export type { CalloutEditorProps, DrawingToolsProps } from './drawingTools';
export { useChartEditor, useEditorState } from './editorState';
export type { EditorSnapshot } from './editorState';
export { BarFeed, RangeFeed, TimeFeed, ValueFeed } from './feeds';
export type {
    BarTarget,
    Feed,
    FeedRunner,
    RangeTarget,
    RangeValues,
    RangeWhole,
    SeriesFeed,
    TimeTarget,
    ValueTarget,
    ValueWhole
} from './feeds';
export {
    useChartEvent,
    useCrosshair,
    useCrosshairTime,
    useHoveredItem,
    usePaneIndex,
    usePanePoint,
    useViewport,
    useVisibleRange
} from './hooks';
export { LinkedCharts } from './link';
export type { LinkedChartsProps } from './link';
export { STORY_SPEEDS, StoryPlayer } from './storyPlayer';
export type { StoryLayout, StoryPlayerProps } from './storyPlayer';
