import type {
    BarRange,
    ChartAccessSettings,
    ChartDescription,
    PaneIndex,
    PanedViewport,
    SessionCalendar,
    SessionFills,
    ViewportBehavior
} from '@tapeplot/core';
import type { ChartDrawings } from '../drawings/chartDrawings';
import type { RenderSceneStats } from '../scene/renderScene';
import type { ChartTheme } from '../theme/tokens';

// What a host gives Tapeplot's own viewport when creating it, and what it gets back.

/**
 * What `createCanvasViewport` makes a chart from: the element it fills, its theme, its bar interval in seconds and time
 * zone, and optionally its fonts, limits, sessions, accessibility and behavior.
 */
export interface CanvasViewportOptions {
    /** The element the chart fills. The chart follows its size. */
    container: HTMLElement;
    theme: ChartTheme;
    /** Length of one bar in seconds. Used to place things before the first bar and beyond the last. */
    barIntervalSeconds: number;
    /** The IANA time zone the time axis is labeled in, such as `America/New_York`, or `UTC`. */
    timeZone: string;
    /** Font stack for axis labels. Defaults to the Tapeplot axis font. */
    fontFamily?: string;
    /** Above this many markers in view, markers are merged into one mark per pixel column. Defaults to 4,000. */
    maxMarkers?: number;
    /**
     * The narrowest one bar may get, in CSS pixels. Defaults to 0.0005, enough to show two million bars across a wide
     * screen. The wheel, a pinch and the zoom keys stop zooming out sooner, where every bar and the right margin fit
     * the pane (see `gestureSpacingLimits`); views set by a program keep to this limit alone.
     */
    minSlotWidth?: number;
    /** The widest one bar may get, in CSS pixels. Defaults to 64. */
    maxSlotWidth?: number;
    /** The fewest decimal places prices are shown with. Defaults to 2. */
    priceDecimals?: number;
    /**
     * The chart's accessible name, read out by screen readers. Defaults to the name `access.words` gives the subject:
     * "DEMO, 5 minute price chart", or "Price chart" without an instrument or interval.
     */
    label?: string;
    /**
     * What the chart tells assistive technology: the instrument and interval as the host names them, whether keyboard
     * inspection is announced, and the words. Omitted fields keep their defaults (`DEFAULT_CHART_ACCESS`); change them
     * later with `setAccess`.
     */
    access?: Partial<ChartAccessSettings>;
    /**
     * Shades parts of the trading day and marks where each day starts. Omit for neither, and the chart
     * looks exactly as it would without. Ignored when bars are a day or longer, since every bar is then
     * a trading day of its own.
     */
    sessions?: SessionShadingOptions;
    /** How the chart responds to the user and what it shows besides the data; see `ViewportBehavior`. Omitted switches keep their defaults. */
    behavior?: Partial<ViewportBehavior>;
}

/** Session shading and day lines, the same in every pane. */
export interface SessionShadingOptions {
    /** Which part of the trading day each bar falls in. Its time zone may differ from the time axis's. */
    calendar: SessionCalendar;
    /** The fill of each kind of session to shade, usually translucent; typically `pre` and `post`. Kinds left out are not shaded. */
    fills: SessionFills;
    /** The color of a line one device pixel wide where each trading day starts. Omit for none. */
    dayLine?: string;
}

/** The viewport `createCanvasViewport` returns, plus a read-out of what the scene renderer drew. */
export interface CanvasViewportHandle extends PanedViewport<HTMLCanvasElement> {
    /**
     * The drawings on price and named indicator panes, including the document, history, selection, armed tool, switches and
     * commands, and where the selection and a callout being edited are on screen. See `ChartDrawings`.
     */
    readonly drawings: ChartDrawings;
    /** What the scene renderer drew in a pane in the latest frame; null before then or without a scene. */
    sceneStats(pane: PaneIndex): RenderSceneStats | null;
    /**
     * Redraws the chart in other colors, keeping everything else: the view, the panes and the user's
     * changes to them. Colors a host gave its series and levels are theirs to change through their handles.
     */
    setTheme(theme: ChartTheme): void;
    /** Changes some behavior switches and keeps the rest; throws, changing nothing, on a value a switch cannot take. */
    setBehavior(changes: Partial<ViewportBehavior>): void;
    /** The behavior switches now. */
    behavior(): ViewportBehavior;
    /**
     * Changes some accessibility settings and keeps the rest; throws, changing nothing, on a value one cannot take. The
     * name changes at once, the description as soon as it may (see `ChartAccess`), and announcements stop at once.
     */
    setAccess(changes: Partial<ChartAccessSettings>): void;
    /** The accessibility settings now. */
    accessSettings(): ChartAccessSettings;
    /** The chart's text description as it stands now, written to the element the canvas points at too. */
    description(): ChartDescription;
    /** Whether `destroy` has been called; every other call then throws. */
    isDestroyed(): boolean;
    /**
     * Shows all bars, with the right margin after them, and goes on showing them all, fitted again once per change,
     * as the panes change width (the price axis measured for new series, levels and fonts, a linked chart's axis
     * width, the chart resized) or the right margin changes, until a view is set: a pan or zoom, End, a live bar
     * followed, a range from `setVisibleRange`, or bars replaced by `setBars` while the view is kept. The chart's
     * first view is such a fit.
     */
    fitAll(): void;
    /** Whether the chart is holding the view `fitAll` gives, so it goes on showing every bar; false before there are any. */
    showsAll(): boolean;
    /** How many slots the time axis has: one for each bar, or for each time of a chart set from times. */
    slotCount(): number;
    /**
     * Shows a range of bars, which then keeps its right edge as the panes change width. It ends a fit, unless it is
     * the fit's own range, as a linked chart's fit copied in is: that is taken as the fit (see `fitAll`).
     */
    setVisibleRange(range: BarRange): void;
    /**
     * Sizes the price axis again for the data as it is now, as replacing the bars does, so it may narrow as well as
     * widen. Between such measures the axis only grows, so labels do not make it jitter; a replay measures after every
     * step, so the width depends on the bars shown and never on the way the replay came to them.
     */
    measurePriceAxis(): void;
}
