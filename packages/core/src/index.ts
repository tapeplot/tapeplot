// The public entry of @tapeplot/core: everything here is covered by the stability promise in docs/api.md, and its
// declarations are checked against api/tapeplot-core.api.txt.

export { BarSeries } from './barSeries';
export { DEFAULT_BEHAVIOR } from './behavior';
export type { BarStyle, LastPriceChange, LastPriceDisplay, ViewportBehavior } from './behavior';
export { ZoneClock } from './calendar';
export type { LocalTime } from './calendar';
export { chartCommandSchema, chartCommandToolSchema } from './chartCommandSchema';
export type { ChartCommandToolSchema } from './chartCommandSchema';
export { parseChartCommand } from './chartCommands';
export type {
    BatchCommand,
    ChartAction,
    ChartChanges,
    ChartCommand,
    ChartCommandType,
    DrawingsCommand,
    LayoutCommand,
    StudyPlace
} from './chartCommands';
export { describeBar, describeChart } from './chartDescription';
export type { ChartAccessSettings, ChartDescription, DescribedChart } from './chartDescription';
export { ChartEditor } from './chartEditor';
export type { ChartEditorOptions, ChartInteraction, StudyData, StudyDataChange, StudyOutputs, StudyValues } from './chartEditor';
export { CHART_COLOR_NAMES, CHART_LAYOUT_LIMITS, ChartStateError, EMPTY_CHART_LAYOUT, parseChartLayout } from './chartLayout';
export type {
    ChartColor,
    ChartColorName,
    ChartFill,
    ChartLayout,
    ChartPaint,
    ChartPane,
    ChartPaneFormat,
    ChartPaneScale,
    ChartPaneSize,
    ChartStroke,
    JsonValue,
    Study,
    StudyArea,
    StudyColumnColors,
    StudyHistogram,
    StudyLevel,
    StudyLine,
    StudyLineBase,
    StudyRange,
    StudySeries,
    StudySeriesBase
} from './chartLayout';
export { DEFAULT_CHART_VIEW, parseChartState, parseChartView } from './chartState';
export type { ChartState, ChartTimeView, ChartViewState } from './chartState';
export { CHART_WORD_KEYS, ENGLISH_CHART_WORDS } from './chartWords';
export type { BarWords, ChangeWords, ChartSubject, ChartWords, PaneValueWords, ScaleWords, SeriesValueWords } from './chartWords';
export type { DrawingChanges, DrawingCommand } from './drawingCommands';
export {
    DrawingDocumentError,
    EMPTY_DRAWING_DOCUMENT,
    createDrawing,
    drawingToolAllowed,
    indicatorPane,
    parseDrawingDocument,
    readDrawing
} from './drawingDocument';
export type {
    AnchoredVwapOptions,
    ArrowOptions,
    CalloutOptions,
    Drawing,
    DrawingAnchor,
    DrawingColor,
    DrawingColorName,
    DrawingDash,
    DrawingDocument,
    DrawingOf,
    DrawingOptionsByTool,
    DrawingPane,
    DrawingStyle,
    DrawingTool,
    EllipseOptions,
    ExtendedLineOptions,
    FibonacciLevel,
    FibonacciOptions,
    HorizontalLineOptions,
    HorizontalRayOptions,
    ParallelChannelOptions,
    PitchforkOptions,
    PolylineOptions,
    PositionOptions,
    RayOptions,
    RegressionChannelOptions,
    RulerOptions,
    TextNoteOptions,
    TrendLineOptions,
    VerticalLineOptions,
    ZoneOptions
} from './drawingDocument';
export { DrawingEditor } from './drawingEditor';
export type { DrawingEditorOptions, DrawingEventResult, DrawingOwner, DrawingSwitches } from './drawingEditor';
export type {
    DrawingPriceChip,
    DrawingPrimitive,
    DrawingProjection,
    DrawingTimeChip,
    DrawnDrawing,
    FillPrimitive,
    HandlePrimitive,
    LinePrimitive,
    PathPrimitive,
    TextPrimitive
} from './drawingGeometry';
export type { DrawingHit, PointerKind } from './drawingHitTest';
export { DRAWING_ID_PREFIX, newDrawingId } from './drawingIds';
export type {
    BarPrices,
    DrawingSpace,
    FingerPlacement,
    Gesture,
    InteractionEvent,
    InteractionState,
    LocatedPoint,
    Modifiers
} from './drawingInteraction';
export type { LinearTimeAxis } from './markerColumns';
export type { JsonSchema } from './jsonSchema';
export type { BarExtent, MarkerSizes, SceneGeometry } from './markerPlacement';
export type { PriceExtent } from './minMaxPyramid';
export type { PaneContents, PaneSeries, SeriesScale } from './paneStack';
export { positionOutcome } from './positionOutcome';
export type { HighLowColumns, PositionOutcome, PositionOutcomeKind, PositionPlan, PositionSide } from './positionOutcome';
export { formatPrice } from './priceFormat';
export type { PriceFormat, PriceTextOptions } from './priceFormat';
export type { PriceScale, PriceScaleMode, ScalePadding } from './priceScale';
export { FINER_BAR_TOLERANCE, ReplayCursor, ReplaySource, ReplayView, barCloses, fitFinerBars } from './replay';
export type {
    FinerAgreement,
    FinerBarFit,
    FinerBarSummary,
    FinerBars,
    FormingSource,
    HigherTimeframeInput,
    ReplayBars,
    ReplayItem,
    ReplaySeriesInput,
    ReplaySourceInput
} from './replay';
export { ReplayClock } from './replayClock';
export type { ReplayClockChange } from './replayClock';
export { REPLAY_SESSION_SPEED, ReplaySessionError, parseReplaySession, replaySession, restoreReplaySession } from './replaySession';
export type { ReplaySession, SessionRestore } from './replaySession';
export { ReplayTimeline, cameraRange, chapterCaption } from './replayTimeline';
export type { ReplayBadge, ReplayCamera, ReplayChapter, ReplayPace, ReplayTimelineOptions } from './replayTimeline';
export { MAX_FLAGGED_RIBBONS, RibbonFlags } from './ribbonFlags';
export type { RibbonFlagSizes } from './ribbonFlags';
export { buildScene } from './scene';
export type {
    BandItem,
    BarAnchor,
    ExtentLevel,
    MarkerAnchor,
    MarkerItem,
    MarkerLane,
    MarkerShape,
    MarkerSide,
    PolygonItem,
    PolygonLane,
    PriceAnchor,
    PricedLane,
    RectItem,
    RibbonFlag,
    RibbonItem,
    RibbonLane,
    Scene,
    SceneBox,
    SceneItem,
    SceneLane,
    SceneLayer,
    SceneOptions,
    ScenePoint,
    SegmentItem,
    ShapeItem,
    ShapeLane,
    ShapeStyle,
    SortedSceneItems,
    TextItem,
    TextLane,
    TextPlace
} from './scene';
export { SceneLabels } from './sceneLabels';
export { resolveDash } from './sceneStyle';
export type { DashStyle, MeasureText, SceneLabel, TextPlacement, TextSize, TextWeight } from './sceneStyle';
export type { SessionFills } from './sessionBands';
export { alwaysOpen, cmeGlobex, usEquities, weeklySessions } from './sessions';
export type { SessionCalendar, SessionKind, SessionRule, WeeklySessionsOptions } from './sessions';
export type { AxisMode } from './slotAxis';
export { storyCallText, storyDecision, storyDecisionPosition } from './storyBlind';
export type { StoryCall, StoryDecision } from './storyBlind';
export { COMPANION_MIN_SPACING, EVIDENCE_CARD_LINES, STORY_PANES_MAX, TradeStoryError, parseTradeStory } from './storyDocument';
export type {
    ConfluenceEvidence,
    CustomEvidence,
    EvidenceCommon,
    EvidenceMetaValue,
    EvidenceRole,
    ExecutionKind,
    IndicatorEvidence,
    LevelEvidence,
    PatternEvidence,
    RangeEvidence,
    RegimeEvidence,
    ScoreEvidence,
    StoryBar,
    StoryChapter,
    StoryChapterPace,
    StoryChapterText,
    StoryCompanion,
    StoryCompanionRelation,
    StoryEvidence,
    StoryExecution,
    StoryFinerBars,
    StoryOutcome,
    StoryPane,
    StoryPrivacy,
    StorySeries,
    StorySeriesKind,
    StoryShare,
    StorySignal,
    StoryUnit,
    TradeStory
} from './storyDocument';
export { STORY_PRICE_BASIS, prepareStory, spotlitSeries, storyOutcome, storyResultAt } from './storyReplay';
export type {
    CompanionMark,
    LiveResult,
    PrepareStoryOptions,
    PreparedCompanion,
    PreparedStory,
    ResolvedOutcome,
    StoryItem,
    StoryPrices
} from './storyReplay';
export { shareStory, storyShareableFrom } from './storyShare';
export { INDEXED_PRICE_TOLERANCE, INDEX_BASE } from './storyShareRules';
export {
    STORY_DECIMALS_MAX,
    STORY_TEXT_PART_KINDS,
    mapStoryTexts,
    storyPaneValueText,
    storyReadingText,
    writeStoryText
} from './storyText';
export type {
    StoryNumberStyle,
    StoryText,
    StoryTextField,
    StoryTextPart,
    StoryTextPartKind,
    StoryTextWriter,
    StoryTimeStyle
} from './storyText';
export { STORYBOARD, defaultStoryboard } from './storyboard';
export type { StoryboardChapterKind, StoryboardSignal, StoryboardTrade } from './storyboard';
export type { TimeView } from './timeAxis';
export { TimeIndex } from './timeIndex';
export { TimeTicks, basePeriodRank } from './timeTicks';
export type { TimePeriods, TimeTick } from './timeTicks';
export { tradeRibbonItems } from './tradeRibbons';
export type { TradeFlagStyle, TradeRibbonStyle, TradeSpan } from './tradeRibbons';
export type { Bar, PlayMs, UnixSeconds, Unsubscribe } from './types';
export { ValueSeries } from './valueSeries';
export type {
    AreaGradient,
    AreaStyle,
    BarRange,
    CrosshairMark,
    CrosshairSource,
    FlatBar,
    FrameSummary,
    GapMode,
    HistogramColors,
    HistogramStyle,
    ItemClick,
    ItemHover,
    LastValueMarks,
    LevelHandle,
    LevelLine,
    LevelStyle,
    LevelTitlePlacement,
    LevelTitleSide,
    LineSeriesStyle,
    LineStyle,
    PaneBand,
    PaneCoordinates,
    PaneIndex,
    PaneResize,
    PaneSize,
    PanedViewport,
    PanedViewportEvents,
    PercentBase,
    PointerEvent,
    PriceRange,
    PriceScaleChange,
    PriceScaleOptions,
    RangeSeriesHandle,
    RangeStyle,
    SeriesHandle,
    SeriesPlacement,
    TimedRange,
    TimedValue,
    ValueSeriesHandle,
    Viewport,
    ViewportEvents
} from './viewport';
