/*
 * @tapeplot/core/internal: what Tapeplot's own packages and playground need from @tapeplot/core and a user does not. It is
 * outside the stability promise (docs/api.md): any version may change or remove anything here, so nothing outside this
 * repository should import it. Its declarations are still checked against api/tapeplot-core-internal.api.txt, so
 * a change shows in review.
 */

export { AnchoredVwap } from './anchoredVwap';
export { changeBehavior } from './behavior';
export { SECONDS_PER_DAY } from './calendar';
export { DEFAULT_CHART_ACCESS, changeChartAccess, describeView } from './chartDescription';
export { deepFreeze } from './deepFreeze';
export { anchorSlot, slotOpenTime } from './drawingAnchors';
export { DRAWING_HUES, drawingHex, isDarkTheme } from './drawingColors';
export {
    DRAWING_COLOR_LABELS,
    DRAWING_DASH_NAMES,
    drawingChoices,
    drawingSwitches,
    hasLevels,
    levelToggled,
    placedPoints,
    promptText
} from './drawingControls';
export type { DrawingChoice, DrawingSwitch, LeveledDrawing } from './drawingControls';
export {
    DRAWING_ANCHOR_COUNTS,
    DRAWING_COLOR_NAMES,
    DRAWING_DASHES,
    DRAWING_TOOLS,
    DRAWING_TOOL_NAMES,
    DRAWING_WIDTHS,
    MAX_DRAWING_TEXT,
    TEXT_NOTE_SIZES,
    defaultDrawingOptions,
    isTextDrawing
} from './drawingDocument';
export type { TextDrawing } from './drawingDocument';
export { drawingGeometry, drawingTextBox, drawingTextLayout, layOutDrawingLabels, ratioText } from './drawingGeometry';
export type { DrawingLook, DrawingShowing, DrawingSources, DrawingText, DrawingTextLayout, GeometryInput } from './drawingGeometry';
export { HANDLE_RADIUS, LINE_TOLERANCE, hitTestDrawings } from './drawingHitTest';
export { isNumberedDrawingId } from './drawingIds';
export { MAGNET_DISTANCE, MEASURE_ID, NO_MODIFIERS, PREVIEW_ID, locatePoint } from './drawingInteraction';
export { formatDuration } from './duration';
export { hexChannels, relativeLuminance } from './hexColor';
export { JsonFields, describeJson } from './jsonFields';
export type { FieldFailure } from './jsonFields';
export { MarkerColumnMerger } from './markerColumns';
export type { MarkerColumnSink, MarkerFillSink } from './markerColumns';
export { RegressionFit } from './regressionFit';
export { BarReference, MARKER_GAP, MERGED_MARKER_PAD, isArrow, markerSizes, markerY } from './markerPlacement';
export { separatorSizes, stackPanes } from './paneLayout';
export type { PaneBox, PaneSizing } from './paneLayout';
export { PaneStack } from './paneStack';
export { columnBars, joinedColumnExtent, joinedFillExtent, lineColumnExtent } from './pixelColumns';
export type { BarSpan } from './pixelColumns';
export { MINUS, priceChangeText } from './priceChange';
export type { PriceChangeText } from './priceChange';
export { paneLabel, paneTicks } from './priceFormat';
export type { PaneTickOptions } from './priceFormat';
export { gesturePanScale, gestureZoomScale, scaleLabel, scaleToPrice, scaleToY, scaleToYFunction } from './priceScale';
export type { ScaleTick } from './priceScale';
export {
    labelOwnerIsText,
    labelOwnerPosition,
    laneCount,
    ribbonEnd,
    ribbonsInView,
    sameBox,
    sameBoxes,
    sceneExtent,
    sceneRange
} from './scene';
export type { SceneRange } from './scene';
export { hitScenePass, hitTestScene } from './sceneHitTest';
export type { SceneHit, SceneHitOptions, ScenePass } from './sceneHitTest';
export { labelTextLeft } from './sceneLabels';
export {
    LABEL_GAP,
    SCENE_LABEL_PAD_X,
    SCENE_LABEL_PAD_Y,
    TEXT_FONT_SIZES,
    labelHeight,
    labelLeft,
    labelTop,
    labelWidth
} from './sceneStyle';
export { lowerBound, upperBound } from './search';
export { closesUp, crosshairReading, lastReading, levelSpan, paneValueAt, seriesBox } from './seriesReadouts';
export type { LevelSpan, SeriesBox, SeriesReading } from './seriesReadouts';
export { dayLineColumns, sessionBands } from './sessionBands';
export type { ColumnBand } from './sessionBands';
export { SessionRuns } from './sessions';
export type { SessionRun } from './sessions';
export { ShapeColumns } from './shapeColumns';
export type { ExactShapeSink, ShapeColumnSink } from './shapeColumns';
export { SlotAxis, mergeTimes } from './slotAxis';
export { BLIND_WORDS, STORY_CALLS } from './storyBlind';
export { evidenceKnownFrom, evidenceTimes, storyResultInView } from './storyReplay';
export { decimalsText, signedPercent, storyValueText, textHoldsNumeral } from './storyText';
export {
    clampView,
    fitView,
    gestureSpacingLimits,
    indexToX,
    panView,
    rangeView,
    resizeView,
    viewAxis,
    viewRange,
    xToIndex,
    zoomView
} from './timeAxis';
export type { SlotWidthLimits } from './timeAxis';
export { carryIndex } from './timeIndex';
export type { TimeMapping } from './timeIndex';
export { TickRank } from './timeTicks';
export { tradeProfitPerUnit } from './tradeRibbons';
