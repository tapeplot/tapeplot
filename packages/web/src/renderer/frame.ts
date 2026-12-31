import { scaleToYFunction, viewAxis, viewRange } from '@tapeplot/core/internal';
import type {
    BarRange,
    BarSeries,
    BarStyle,
    LevelStyle,
    PaneSeries,
    PriceScale,
    Scene,
    SceneLabels,
    TimeTick,
    TimeView
} from '@tapeplot/core';
import { drawDrawings, drawingsInPane, type FrameDrawings } from '../drawings/drawDrawings';
import { renderScene, type DrawContext, type RenderSceneStats, type SceneProjection } from '../scene/renderScene';
import { CHROME, withAlpha, type ChartTheme } from '../theme/tokens';
import { drawAxes } from './drawAxes';
import { drawBars } from './drawBars';
import { drawCrosshairDots, drawPriceLines, type PlacedLevelLabel } from './drawPriceLines';
import { drawHistograms, drawSeriesFills, drawSeriesLines } from './drawSeries';
import { paneGeometry, type PaneGeometry } from './paneGeometry';

/** A label on an axis of a frame: its text and where along the axis it stands. */
export interface AxisLabel {
    /** Position along the axis in CSS pixels, from the top of the pane for a price label. */
    at: number;
    text: string;
}

/** A level line as a frame draws it. */
export interface FrameLevel {
    price: number;
    color: string;
    style: LevelStyle;
    /** Thickness in CSS pixels, rounded to whole device pixels; null for one device pixel. */
    width: number | null;
    /** Where a bounded level starts and ends across the pane in CSS pixels; null at an end that reaches the pane's edge. */
    left: number | null;
    right: number | null;
    /** A short name set in small capitals inside the pane by the line, at one of its ends; null for none. */
    title: string | null;
    /** The end the title is set at, unless it would run past the pane's edge there and fits at the other. */
    titleEnd: 'left' | 'right';
    /** Which side of the line the title sits on. */
    titleSide: 'above' | 'below';
    /** The price written after the title inside the pane, for a key level read where it is drawn; null for none. */
    titlePrice: string | null;
    /** The text of its quiet tag on the price axis; null for none, as for a level whose price is written by its title. */
    label: string | null;
    /** The level's id, so a point on the line or its tag can name it; absent for a level without one. */
    id?: string;
}

/** What a series shows of its last value: a tag on the price axis in its color, a line across the pane, or both. */
export interface FrameSeriesTag {
    /** The value's y in CSS pixels from the pane's top. */
    y: number;
    color: string;
    /** The value as the axis writes it. */
    text: string;
    /** A short name shown in a box of the series' color just inside the pane beside the tag; null for none. */
    title: string | null;
    tag: boolean;
    line: boolean;
}

/** A dot a series puts on the crosshair's bar. */
export interface FrameDot {
    /** In CSS pixels from the pane's top. */
    y: number;
    color: string;
    /** In CSS pixels. */
    radius: number;
}

/** One pane of a frame: its rectangle and everything drawn in it. */
export interface FramePane {
    /** Top edge and height in CSS pixels. The top falls on a whole device pixel. Every pane spans the frame's `paneWidth`. */
    top: number;
    height: number;
    /** Null while the pane has had nothing to fit a scale to; it then shows only its grid. */
    scale: PriceScale | null;
    priceLabels: readonly AxisLabel[];
    /** The bars, for the main pane; null in every other pane. */
    bars: BarSeries | null;
    series: readonly PaneSeries[];
    levels: readonly FrameLevel[];
    /**
     * The last close, shown as a tag on the price axis and, when `line`, a line across the pane; `change` is the tag's
     * second, smaller line, or null for none.
     */
    lastPrice: { price: number; text: string; change: string | null; rising: boolean; line: boolean } | null;
    /** Series showing their last value, in drawing order. */
    seriesTags: readonly FrameSeriesTag[];
    /** Dots at the crosshair's x, drawn with the crosshair. */
    crosshairDots: readonly FrameDot[];
    scene: Scene | null;
    /**
     * Where the scene's labels are laid out as they are drawn. A viewport keeps one per pane and finds the
     * labels under the pointer in it, so a label answers exactly when it is on screen. A shared one is used
     * when absent; drawing is the same either way.
     */
    sceneLabels?: SceneLabels;
    /**
     * Where the level lines' labels were placed as the frame was drawn, filled by drawing it, so a point on a label can
     * name its level. Drawing is the same without it.
     */
    levelLabels?: PlacedLevelLabel[];
}

/**
 * The crosshair of a frame: its vertical line and time tag, and its horizontal line and price tag in the pane it is in.
 */
export interface FrameCrosshair {
    /** Where the vertical line runs through every pane, in CSS pixels. */
    x: number;
    /** The time tag at the bottom. */
    timeText: string;
    /**
     * The horizontal line and price tag, in the pane the crosshair points into; null for a crosshair set
     * from outside the chart, such as a linked chart's, which marks a time only.
     */
    level: FrameCrosshairLevel | null;
}

/** The horizontal line of a frame's crosshair and its price tag, in the pane the pointer is over. */
export interface FrameCrosshairLevel {
    /** The pane's index in `Frame.panes`, and the line's y from the pane's top. */
    pane: number;
    y: number;
    /** The price tag for that pane, or null when it has no scale. */
    priceText: string | null;
}

/** A shaded stretch of time, from `left` to `right` in CSS pixels, both on whole device pixels. */
export interface FrameBand {
    left: number;
    right: number;
    fill: string;
}

/**
 * Session shading and day lines. They depend only on time, so they are the same in every pane: drawn
 * full height, bands under the grid and lines over it, at most one band and one line to a device pixel column.
 */
export interface FrameSessions {
    /** Left to right. */
    bands: readonly FrameBand[];
    /** The left edge of each line, in CSS pixels on a whole device pixel; each line is one device pixel wide. */
    dayLines: readonly number[];
    /** Null when day lines are not drawn. */
    dayLineColor: string | null;
}

/**
 * The major periods of the time axis in view (months on daily bars; see `TimeTicks.periods`): a grid line at each
 * boundary, and a barely visible band on every other period. They depend only on time, so they are the same in every
 * pane, and are drawn under the grid, separate from session shading.
 */
export interface FramePeriods {
    /** The left edge of each boundary's line, in CSS pixels on a whole device pixel; each line is one device pixel wide. */
    lines: readonly number[];
    /** The stretches of the banded periods, left to right, on whole device pixels; none when bands are turned off. */
    bands: readonly { left: number; right: number }[];
}

/** Everything one frame shows. A frame is drawn from this alone, with no other state. */
export interface Frame {
    /** Size of the whole chart in CSS pixels. */
    width: number;
    height: number;
    /** Device pixels per CSS pixel. */
    pixelRatio: number;
    /** Width of the panes, which all start at the left edge. The price axis fills the rest of the width. */
    paneWidth: number;
    /** Top of the time axis, which fills the height below the last pane. */
    timeAxisTop: number;
    theme: ChartTheme;
    fontFamily: string;
    view: TimeView;
    /** The index of the time axis's last slot, through which an open trade ribbon runs; -1 while it has none. */
    lastIndex: number;
    timeTicks: readonly TimeTick[];
    /** Top to bottom; the first is the main pane, which holds the bars. */
    panes: readonly FramePane[];
    /** How to draw the main pane's price bars. Defaults to `candles`. */
    barStyle?: BarStyle;
    maxMarkers: number;
    /** Null when the chart shades no sessions. */
    sessions: FrameSessions | null;
    /** Null for a frame that marks no periods. */
    periods: FramePeriods | null;
    crosshair: FrameCrosshair | null;
    /**
     * The drawings a person made on each pane, drawn over its bars and scene and under the crosshair, with their
     * chips on the axes; absent or null for none.
     */
    drawings?: FrameDrawings | null;
}

/**
 * Draws one frame. It is a function of the frame alone, so the same call serves the screen,
 * a screenshot and a video export. Returns what the scene renderer drew in each pane.
 *
 * Positions are worked out in device pixels and snapped to whole ones, so bars and lines are sharp
 * at any pixel density. All shapes of one color go into one path and are filled once.
 *
 * The frame is drawn with its top-left corner at `origin`, in whole device pixels of the context: 0, 0 for a chart
 * that fills its canvas, elsewhere for a chart that is one part of a larger picture, as an exported story frame is.
 */
export function renderFrame(ctx: DrawContext, frame: Frame, origin: FrameOrigin = NO_OFFSET): (RenderSceneStats | null)[] {
    const { width, height, pixelRatio: ratio, paneWidth, theme } = frame;
    if (!Number.isInteger(origin.x) || !Number.isInteger(origin.y))
        throw new Error(`A frame is drawn at whole device pixels, not at ${origin.x}, ${origin.y}`);
    ctx.setTransform(ratio, 0, 0, ratio, origin.x, origin.y);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, width, height);
    if (paneWidth <= 0) return frame.panes.map(() => null);
    const range = viewRange(frame.view, paneWidth);
    const converters = frame.panes.map(paneToY);
    const sessions = frame.sessions ? sessionPaths(frame.sessions, frame) : null;
    const stats = frame.panes.map((_pane, index) => drawPane(ctx, frame, index, converters[index] ?? null, range, sessions, origin));
    drawAxes(ctx, frame, converters);
    return stats;
}

/** Where a frame's top-left corner is drawn, in device pixels of the context. */
export interface FrameOrigin {
    readonly x: number;
    readonly y: number;
}

const NO_OFFSET: FrameOrigin = { x: 0, y: 0 };

/** Where a pane puts a price, from the top of the pane; null for a pane with no scale or no height, which draws no prices. */
export function paneToY(pane: FramePane): ((price: number) => number) | null {
    return pane.scale && pane.height > 0 ? scaleToYFunction(pane.scale, pane.height) : null;
}

/** How a pane's scene is placed and limited in a frame, the same for drawing it as for finding what is under a point. */
interface ScenePlacement {
    projection: SceneProjection;
    fromIndex: number;
    toIndex: number;
    maxMarkers: number;
}

/** The scene placement of a pane whose prices are placed by `toY`, over the frame's visible bar range `range`. */
export function scenePlacement(frame: Frame, pane: FramePane, toY: (price: number) => number, range: BarRange): ScenePlacement {
    const { bars } = pane;
    // Markers anchored to a bar take its high and low from the bars of the pane that has them.
    const projection = {
        ...viewAxis(frame.view),
        priceToY: toY,
        height: pane.height,
        width: frame.paneWidth,
        ...(frame.lastIndex >= 0 ? { lastIndex: frame.lastIndex } : {}),
        ...(bars ? { barExtent: bars.extent.bind(bars) } : {})
    };
    return { projection, fromIndex: range.from, toIndex: range.to, maxMarkers: frame.maxMarkers };
}

/** Session bands by fill, and the day lines, as paths filled in every pane. */
interface SessionPaths {
    bands: ReadonlyMap<string, Path2D>;
    dayLines: { path: Path2D; color: string } | null;
}

/**
 * Builds the session paths once a frame. They run the height of the tallest pane, and each pane's clip
 * cuts them to its own.
 */
function sessionPaths(sessions: FrameSessions, frame: Frame): SessionPaths {
    const height = frame.panes.reduce((tallest, pane) => Math.max(tallest, pane.height), 0);
    const bands = new Map<string, Path2D>();
    for (const band of sessions.bands) {
        let path = bands.get(band.fill);
        if (!path) {
            path = new Path2D();
            bands.set(band.fill, path);
        }
        path.rect(band.left, 0, band.right - band.left, height);
    }
    const color = sessions.dayLineColor;
    if (color === null || sessions.dayLines.length === 0) return { bands, dayLines: null };
    const path = new Path2D();
    for (const x of sessions.dayLines) path.rect(x, 0, 1 / frame.pixelRatio, height);
    return { bands, dayLines: { path, color } };
}

/**
 * Draws one pane inside its own rectangle, in this order: session bands, period bands, grid, period lines, day lines,
 * scene below, area and range fills, histograms, bars, lines, level lines, last-value and last-price lines, scene
 * above, drawings, crosshair. A pane with no scale yet still draws its series in bands, which have scales of their own. The
 * grid is dotted horizontal lines at the price labels; the only vertical lines are at the boundaries of the time
 * axis's major periods. Day lines go over the grid because a day's first bar is often where a period line falls.
 */
function drawPaneBackdrop(
    ctx: DrawContext,
    frame: Frame,
    pane: FramePane,
    sessions: SessionPaths | null,
    dot: number,
    snap: (value: number) => number
): void {
    const { paneWidth, theme, periods } = frame;
    const { height } = pane;
    if (sessions) {
        for (const [color, path] of sessions.bands) {
            ctx.fillStyle = color;
            ctx.fill(path);
        }
    }
    if (periods && periods.bands.length > 0) {
        const bands = new Path2D();
        for (const band of periods.bands) bands.rect(band.left, 0, band.right - band.left, height);
        ctx.fillStyle = withAlpha(theme.text, CHROME.periodBandOpacity);
        ctx.fill(bands);
    }
    if (pane.priceLabels.length > 0) {
        const grid = new Path2D();
        for (const label of pane.priceLabels) {
            const y = snap(label.at) + dot / 2;
            grid.moveTo(0, y);
            grid.lineTo(paneWidth, y);
        }
        ctx.strokeStyle = theme.line;
        ctx.lineWidth = dot;
        ctx.setLineDash([CHROME.gridDot, CHROME.gridPeriod - CHROME.gridDot]);
        ctx.stroke(grid);
        ctx.setLineDash([]);
    }
    if (periods && periods.lines.length > 0) {
        const lines = new Path2D();
        for (const x of periods.lines) lines.rect(x, 0, dot, height);
        ctx.fillStyle = theme.grid;
        ctx.fill(lines);
    }
    if (sessions?.dayLines) {
        ctx.fillStyle = sessions.dayLines.color;
        ctx.fill(sessions.dayLines.path);
    }
}

function drawScaledPaneContent(
    ctx: DrawContext,
    frame: Frame,
    pane: FramePane,
    index: number,
    toY: (price: number) => number,
    range: BarRange
): RenderSceneStats | null {
    const { pixelRatio: ratio, paneWidth, theme, view } = frame;
    const geometry = paneGeometry(view, paneWidth, pane.height, ratio, toY);
    const { projection, ...placed } = scenePlacement(frame, pane, toY, range);
    const sceneOptions = { ...placed, fontFamily: frame.fontFamily, ...(pane.sceneLabels ? { labels: pane.sceneLabels } : {}) };
    if (pane.scene) renderScene(ctx, pane.scene, projection, { ...sceneOptions, layer: 'below' });

    const front = pane.series.some((series) => series.style.overSceneBands === true);
    const under = front ? pane.series.filter((series) => series.style.overSceneBands !== true) : pane.series;
    const drawFront = (): void => {
        const over = pane.series.filter((series) => series.style.overSceneBands === true);
        drawAllSeries(ctx, frame, geometry, over, pane.scale);
        drawSeriesLines(ctx, over, geometry, pane.scale);
    };
    drawAllSeries(ctx, frame, geometry, under, pane.scale);
    if (pane.bars) drawBars(ctx, pane.bars, geometry, theme, frame.barStyle);
    drawSeriesLines(ctx, under, geometry, pane.scale);
    drawPriceLines(ctx, frame, pane, toY);

    let stats: RenderSceneStats | null = null;
    if (pane.scene) {
        stats = renderScene(ctx, pane.scene, projection, {
            ...sceneOptions,
            layer: 'above',
            ...(front ? { afterBands: drawFront } : {})
        });
    } else if (front) {
        drawFront();
    }
    const drawings = drawingsInPane(frame.drawings, index);
    if (drawings) drawDrawings(ctx, drawings, theme, frame.fontFamily, ratio);
    return stats;
}

function drawPane(
    ctx: DrawContext,
    frame: Frame,
    index: number,
    toY: ((price: number) => number) | null,
    range: BarRange,
    sessions: SessionPaths | null,
    origin: FrameOrigin
): RenderSceneStats | null {
    const { pixelRatio: ratio, paneWidth, theme, view } = frame;
    const pane = frame.panes[index]!;
    const { height } = pane;
    if (height <= 0) return null;
    const dot = 1 / ratio;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    let stats: RenderSceneStats | null = null;

    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, origin.x, origin.y + Math.round(pane.top * ratio));
    ctx.beginPath();
    ctx.rect(0, 0, paneWidth, height);
    ctx.clip();

    drawPaneBackdrop(ctx, frame, pane, sessions, dot, snap);
    if (toY) {
        stats = drawScaledPaneContent(ctx, frame, pane, index, toY, range);
    } else {
        const banded = pane.series.filter((series) => series.style.band !== undefined);
        if (banded.length > 0) {
            const geometry = paneGeometry(view, paneWidth, height, ratio, unscaled);
            drawAllSeries(ctx, frame, geometry, banded, null);
            drawSeriesLines(ctx, banded, geometry, null);
        }
    }

    const { crosshair } = frame;
    if (crosshair) {
        // Solid hairlines, a little transparent so the bars under them still read.
        ctx.fillStyle = theme.crosshairLine ?? theme.muted;
        ctx.globalAlpha = CHROME.crosshairOpacity;
        const x = snap(crosshair.x);
        ctx.fillRect(x, 0, dot, height);
        if (crosshair.level?.pane === index) ctx.fillRect(0, snap(crosshair.level.y), paneWidth, dot);
        ctx.globalAlpha = 1;
        drawCrosshairDots(ctx, frame, pane, x);
    }
    ctx.restore();
    return stats;
}

/**
 * Fills and histograms, the passes under the bars, on a pane drawn with `paneScale`. Histograms colored by bar
 * direction read the bars of pane 0.
 */
function drawAllSeries(
    ctx: DrawContext,
    frame: Frame,
    geometry: PaneGeometry,
    series: readonly PaneSeries[],
    paneScale: PriceScale | null
): void {
    drawSeriesFills(ctx, series, geometry, paneScale);
    drawHistograms(ctx, series, geometry, paneScale, frame.panes[0]?.bars ?? null);
}

/** The price-to-y of a pane with no scale, which only series in bands draw on; they never call it. */
function unscaled(price: number): number {
    throw new Error(`A pane without a scale cannot place the price ${price}; only series in bands draw there`);
}
