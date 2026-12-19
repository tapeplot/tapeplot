import type { PriceFormat } from './priceFormat';
import type { PriceScale, PriceScaleMode, ScalePadding } from './priceScale';
import type { Scene } from './scene';
import type { AxisMode } from './slotAxis';
import type { Bar, UnixSeconds, Unsubscribe } from './types';

/**
 * The viewport contract: everything Tapeplot needs from a chart.
 *
 * Tapeplot's own canvas renderer in the web package implements it. Nothing above an
 * implementation may reach past this contract.
 */

/** A pane is one stacked plotting area with its own price scale. The main pane is 0. */
export type PaneIndex = number;

/** A range of bar indexes. Both ends may be fractional and may lie outside the data. */
export interface BarRange {
    from: number;
    to: number;
}

/** The size of a pane's plot area, in CSS pixels. */
export interface PaneSize {
    width: number;
    height: number;
}

/**
 * Converts between data space and CSS pixels inside one pane.
 * Every method returns null while the pane has no layout or no price scale yet
 * (before the first bars are set), so callers never draw with a made-up position.
 */
export interface PaneCoordinates {
    /** Works for any index, including fractional ones and ones beyond the last bar. */
    indexToX(index: number): number | null;
    xToIndex(x: number): number | null;
    priceToY(price: number): number | null;
    yToPrice(y: number): number | null;
    /** Width of one bar slot in CSS pixels. */
    slotWidth(): number | null;
    size(): PaneSize;
}

/**
 * Where the pointer is on the chart, in a pane's CSS pixels, in bars and in price, as viewport events give it.
 */
export interface PointerEvent {
    pane: PaneIndex;
    /** Position inside the pane in CSS pixels. */
    x: number;
    y: number;
    /** Bar index under the pointer; fractional, and defined beyond the last bar. */
    index: number;
    /** Price under the pointer on the pane's price scale; null when the pane has no scale yet. */
    price: number | null;
}

/** The events a viewport sends, by name, with what each listener receives. */
export interface ViewportEvents {
    /** The visible bar range changed (pan, zoom, resize, new data). */
    visibleRangeChange: BarRange;
    /** The pointer moved over a pane. Null when it left the chart. */
    pointerMove: PointerEvent | null;
    click: PointerEvent;
}

/**
 * @typeParam TFrame What a captured frame is on this platform. The web adapter uses
 * a canvas element; the core never names a DOM type.
 */
export interface Viewport<TFrame> {
    /** Replaces the price bars of the main pane. Bars must be in ascending time order. */
    setBars(bars: readonly Bar[]): void;
    /** Appends a bar, or replaces the last one when its time matches. */
    updateBar(bar: Bar): void;

    /** The bar index of a time, or null before any bars are set. See `TimeIndex.indexOf`. */
    timeToIndex(time: UnixSeconds): number | null;
    indexToTime(index: number): UnixSeconds | null;

    paneCount(): number;
    coordinates(pane: PaneIndex): PaneCoordinates;

    /** Null before any bars are set. */
    visibleRange(): BarRange | null;
    setVisibleRange(range: BarRange): void;
    /** Shows all bars. */
    fitAll(): void;

    /** Replaces what Tapeplot draws in a pane. Pass null to clear it. */
    setScene(pane: PaneIndex, scene: Scene | null): void;

    on<K extends keyof ViewportEvents>(event: K, handler: (payload: ViewportEvents[K]) => void): Unsubscribe;

    /** The chart as currently drawn, including the scene. */
    captureFrame(): TFrame;

    /** Releases the renderer, its subscriptions and its DOM. The viewport is unusable afterwards. */
    destroy(): void;
}

/** A price range a pane can be fixed to: `min` at its bottom edge, `max` at its top. */
export interface PriceRange {
    min: number;
    max: number;
}

/** How a pane's price scale is set up. Every field can be changed on its own with `setPriceScale`. */
export interface PriceScaleOptions {
    /**
     * The mode asked for. Defaults to `linear`. In `percent`, 0% is the first value in view. A pane is drawn in
     * this mode whenever it can be, and as linear while it cannot: in `percent` while there is no value to read as
     * 0%, in `log` while the pane holds a value at or below zero (see `PanedViewport.setPriceScale`). The mode it is
     * drawn in is `priceScale(pane).mode`, and `drawnMode` on `priceScaleChange`, so a host can show a remembered
     * log choice as, say, "Log (shown linear)".
     */
    mode: PriceScaleMode;
    /** `auto` fits the scale to what is in view on every frame; a range holds it still. Defaults to `auto`. */
    range: 'auto' | PriceRange;
    /**
     * Whether auto-fit also takes in the pane's scene, so a stop or a target drawn there is never cut
     * off. Defaults to true. Has no effect on a fixed range.
     */
    fitScene: boolean;
    /** The fewest decimal places the pane's labels show. Defaults to the viewport's own setting. */
    decimals: number;
    /**
     * How prices are written on the pane's axis, its tags and the crosshair, when plain `decimals` are not
     * enough: compact (abbreviated, as 1.2K), a value with a percent sign, or a function. Omit for plain decimals.
     */
    format?: PriceFormat;
    /**
     * Empty space auto-fit leaves above the highest and below the lowest value in view, each a fraction of
     * the pane, together below 1. Omit for 0.1 at each.
     */
    padding?: ScalePadding;
    /**
     * The lowest value this pane's quantity can take, usually 0 for a price or a volume: ticks and grid lines
     * below it are not drawn, so padding that reaches under it is left blank rather than labeled with values
     * that cannot occur. A tick exactly at the floor is kept. Nothing else changes: the scale, its padding and
     * auto-fit, level lines, tags and series are drawn as without it, and the crosshair still reads the
     * coordinate under the pointer, below the floor too. It is a value in the pane's own units on every scale,
     * so on a percent scale it is a price and not a percentage. Omit for no floor.
     */
    floor?: number;
}

/** How a line is drawn. Colors are CSS color strings. */
export interface LineStyle {
    color: string;
    /** Width in CSS pixels. It is drawn a whole number of device pixels wide, and never thinner than one. */
    width: number;
    /** Lengths in CSS pixels, alternately drawn and skipped. Omit for a solid line. */
    dash?: readonly number[];
}

/**
 * A band across a pane, as fractions of its height from the top: `top` 0 is the pane's top edge and
 * `bottom` 1 its bottom edge, so `{ top: 0.8, bottom: 1 }` is the bottom fifth.
 */
export interface PaneBand {
    top: number;
    bottom: number;
}

/** What every kind of series may say about where it is drawn, and what it is called. */
export interface SeriesPlacement {
    /**
     * What the host calls the series ("SMA 20"). Nothing is drawn with it: the chart's text description reads its last
     * value in view, and the keyboard's inspection its value at the bar, in its pane's price format, in pane order and
     * then drawing order. A series without a name is left out of both, as the chart never makes a name up.
     */
    name?: string;
    /**
     * Draws the series on a hidden linear scale of its own, fitted to its values in view, inside this band of
     * its pane: volume as a strip along the bottom of the price pane. Such a series is left out of the
     * pane's auto-fit, its percent base or its log checks, and has no axis labels; the crosshair's price
     * still reads the pane's own scale. Omit to draw on the pane's scale.
     */
    band?: PaneBand;
    /**
     * What reads as 0% for this series while its pane is drawn in percent mode. `pane` (the default) is the pane's own
     * base, as every series has it. `own` is the series' own first value in view, so the series reads as its own change
     * since then: two instruments at different prices drawn in one pane each start at 0% at the first slot in view and
     * share the pane's percent axis, the way a "compare" line works, and each is rebased again as the view pans and zooms.
     * Its values, last-value tag and crosshair dot are placed and labeled that way, and the pane's auto-fit takes it in
     * as drawn. While it has no value in view, or that value is zero, it has no base and is not drawn. In any other mode
     * the series is drawn at its values on the pane's scale, as any series is. Not with `band`.
     */
    percentBase?: PercentBase;
    /**
     * Draws the series after the bands of the pane's scene that lie over the bars (`layer: 'above'`, such as a veil that
     * dims the pane), so it shows through them at full strength; the scene's shapes, markers and text still go over it.
     * Without a scene it is drawn last of the series. Defaults to false: under everything the scene draws over the bars.
     */
    overSceneBands?: boolean;
}

/** Whose first value in view reads as 0% for a series on a percent scale: the pane's base, or the series' own. */
export type PercentBase = 'pane' | 'own';

/** What a series may show at its last value: the last one that is not a gap, wherever the view is. */
export interface LastValueMarks {
    /** A tag on the price axis at the last value, in the series' color. Defaults to false. */
    tag?: boolean;
    /** A thin dotted line across the pane at the last value, in the series' color. Defaults to false. */
    line?: boolean;
    /** A short name, such as "DEMO", in a box of the series' color just inside the pane beside the tag. Needs `tag`. */
    title?: string;
}

/**
 * How a line series treats a gap (NaN) among its values: `break` leaves a hole, `join` draws straight
 * across to the next value, so a series with no point at some slots still reads as one line.
 */
export type GapMode = 'break' | 'join';

/** A line drawn as a series of its own, or as the line of an area. */
export interface LineSeriesStyle extends LineStyle, SeriesPlacement {
    /** Defaults to `break`. */
    gaps?: GapMode;
    lastValue?: LastValueMarks;
    /**
     * A dot on the line at the crosshair's bar, `radius` CSS pixels across from its center, in the line's
     * color: where a joined line crosses a gap, on the line as drawn. Omit for none.
     */
    crosshairDot?: { radius: number };
}

/** A fill that runs from one color at the top of the fill to another at its base. */
export interface AreaGradient {
    top: string;
    bottom: string;
}

/** A line with the space under it filled. */
export interface AreaStyle extends LineSeriesStyle {
    /**
     * The fill between the line and the base, usually translucent: one color, or a vertical gradient from
     * `top` at the top of the fill in view to `bottom` at its bottom: from the highest value to the base for
     * an area above its base, from the base to the lowest value for one hanging below it (a drawdown).
     */
    fill: string | AreaGradient;
    /** The value the fill reaches to. Omit to fill down to the bottom of the pane (or of the series' band). */
    base?: number;
    /**
     * The line and fill where the values are below `base`, which must then be set; `color` and `fill` are
     * used above it. Either gradient spans the whole fill in view, so the two meet at the base in step.
     */
    belowBase?: { color: string; fill: string | AreaGradient };
}

/** How the columns of a histogram are colored. */
export type HistogramColors =
    /** Every column in one color. */
    | { by: 'single'; color: string }
    /** Columns at or above the base in one color, those below it in another (a MACD histogram). */
    | { by: 'sign'; above: string; below: string }
    /**
     * Each column in the color of the main pane's bar at the same index: `up` when it closed above its
     * open, `down` when below, and as `flat` says when it closed exactly at its open (a volume pane). A
     * value at an index with no bar yet is kept but not drawn until its bar arrives, so a live value may
     * come before or after its bar. Refused on a chart whose axis was set from times, which has no bars.
     */
    | { by: 'barDirection'; up: string; down: string; flat?: FlatBar };

/** How a bar that closed exactly at its open counts: as rising (`up`) or as falling (`down`). */
export type FlatBar = 'up' | 'down';

/** Columns drawn from a base value to each value. */
export interface HistogramStyle extends SeriesPlacement {
    colors: HistogramColors;
    /** The value the columns start from. Defaults to 0. */
    base?: number;
    /** The tag and line take the color the last column is drawn in. */
    lastValue?: LastValueMarks;
}

/**
 * The space between two lines of values, `first` and `second`: a Bollinger band, or an Ichimoku cloud
 * whose color shows which of its two spans is on top.
 */
export interface RangeStyle extends SeriesPlacement {
    /** The fill where `first` is at or above `second`. */
    fill: string;
    /** The fill where `first` is below `second`. Omit to use `fill` everywhere. */
    fillBelow?: string;
    /** Draws the `first` values as a line as well. */
    firstLine?: LineStyle;
    /** Draws the `second` values as a line as well. */
    secondLine?: LineStyle;
}

/** One time-stamped value, placed on a bar by `alignToBars`. */
export interface TimedValue {
    time: UnixSeconds;
    value: number;
}

/** One time-stamped pair of values for a range series. */
export interface TimedRange {
    time: UnixSeconds;
    first: number;
    second: number;
}

/**
 * What every series handle can do. A handle throws once its series, its pane or its viewport is gone,
 * so a host holding on to one by mistake hears about it instead of drawing into nothing.
 */
export interface SeriesHandle<TStyle> {
    /** The pane the series is in now. Indexes move up when a pane above is removed. */
    pane(): PaneIndex;
    /** Replaces the whole style. */
    setStyle(style: TStyle): void;
    /** Takes the series off the chart. The handle is unusable afterwards. */
    remove(): void;
}

/** A series with one value per bar: a line, an area or a histogram. */
export interface ValueSeriesHandle<TStyle> extends SeriesHandle<TStyle> {
    /**
     * Replaces every value. Value i belongs to bar i; NaN is a gap, which breaks a line and is never
     * drawn as zero. Values may run past the last bar (an Ichimoku span is drawn ahead of the bars).
     */
    setValues(values: ArrayLike<number>): void;
    /**
     * Replaces every value with time-stamped points, each placed on the latest bar that opened at or
     * before it (see `alignToBars`). Bars without a point are gaps. A point after the last bar lands
     * on the last bar, so values meant to be drawn ahead of the bars go through `setValues` instead.
     *
     * The points are kept, and placed again whenever the time axis is replaced (`setBars`, `setTimes`), so
     * they stay on their times whichever bars come first. A new slot from `updateBar` or `appendTime` places
     * only the points on that slot and the one before it. `setValues` forgets the points.
     */
    setPoints(points: readonly TimedValue[]): void;
    /**
     * Sets the value at one bar index, a live update. An index past the end grows the series with gaps. On a
     * series set from points the value stays with its bar's time when the points are placed again, and is
     * dropped if that bar is gone; one set past the last bar takes the time of the bar that arrives there.
     */
    setValue(index: number, value: number): void;
}

/** A series with two values per bar and the space between them filled. */
export interface RangeSeriesHandle extends SeriesHandle<RangeStyle> {
    /** Replaces both lines of values. They need not be the same length; a bar missing either value is a gap. */
    setValues(first: ArrayLike<number>, second: ArrayLike<number>): void;
    /** As `ValueSeriesHandle.setPoints`, for pairs of values. */
    setPoints(points: readonly TimedRange[]): void;
    /** Sets both values at one bar index, a live update. */
    setValue(index: number, first: number, second: number): void;
}

/** How a level line is drawn: unbroken, or in dashes, dots or long dashes. */
export type LevelStyle = 'solid' | 'dashed' | 'dotted' | 'longDashed';

/**
 * Where a level line's title is shown, inside the pane by the line: at its `left` end or its `right` end alone, or,
 * with `tag`, at its right end followed by the price its tag would show, in place of that tag: a key level, read in
 * the pane where it is drawn, with no box on the price axis.
 */
export type LevelTitlePlacement = 'left' | 'right' | 'tag';

/** Which side of its line a level's title sits on. */
export type LevelTitleSide = 'above' | 'below';

/**
 * A horizontal line across a pane at one price, such as the 30 and 70 lines of an RSI; or, given `from`
 * or `to`, a line between two times, such as an entry price that starts at the entry.
 */
export interface LevelLine {
    price: number;
    color: string;
    style: LevelStyle;
    /**
     * Shows the price: in a quiet outline tag of the line's color on the price axis, or, for a title placed with `tag`,
     * after the title inside the pane. Defaults to false.
     */
    axisLabel?: boolean;
    /** A short name, such as "PDH", set in small capitals inside the pane by the line, as `titlePlacement` says. */
    title?: string;
    /**
     * Where `title` goes. Defaults to `left`. The ends are the line's own for a bounded line, and a title that would
     * run past the pane's edge at the end asked for goes to the other end, when it fits there. With `tag` (which
     * needs `axisLabel`) the title and the price are set together at the right end, just before the axis, and the
     * line has no tag on the axis. Labels are placed in the order the levels were added, each on the side of its line
     * that `titleSide` asks for, or on the other side when that one would cover a label already placed, run out of the
     * pane, or be crossed by another level's line while the other side is not; a label that would cover a placed label
     * or leave the pane on both sides is left out (see `LevelTitleSide`).
     */
    titlePlacement?: LevelTitlePlacement;
    /**
     * Which side of the line its title sits on: `above` (the default) or `below`, as a low's title usually is, so two
     * levels close together, a high and a low, keep their titles apart. The title moves to the other side where this one
     * is taken, out of the pane, or crossed by another level's line (see `titlePlacement`).
     */
    titleSide?: LevelTitleSide;
    /**
     * Whether the pane's auto-fit takes in the line's price while any of the line is in view by time, so an
     * entry price or a target is never cut off. Defaults to false. Has no effect on a pane with a fixed range.
     */
    autoFit?: boolean;
    /** Width in CSS pixels, drawn a whole number of device pixels wide. Omit for one device pixel. */
    width?: number;
    /**
     * Where the line starts, as a time: at the slot that contains it. Omit to start at the pane's left
     * edge. A time before the first slot starts the line at the first slot, and one after the last at the last.
     */
    from?: UnixSeconds;
    /** Where the line ends, as `from`; omit to run to the pane's right edge. A line whose span is wholly out of view draws nothing and shows no tag. */
    to?: UnixSeconds;
    /**
     * Names the line for `itemHover` and `itemClick`, which report it when the pointer is within a few pixels
     * of the line, within its span for a bounded one, or on its tag. Omit for a line the pointer passes over.
     */
    id?: string;
}

/** A level line on the chart, as `Viewport.addLevel` returns it: move it, change it or remove it. */
export interface LevelHandle {
    /** The pane the line is in now. Indexes move up when a pane above is removed. */
    pane(): PaneIndex;
    /** Replaces the whole line. */
    update(level: LevelLine): void;
    /** Takes the line off the chart. The handle is unusable afterwards. */
    remove(): void;
}

/** A pane's price scale after the user changed it: dragged or wheeled its axis, dragged a fixed pane, or double clicked the axis. */
export interface PriceScaleChange {
    pane: PaneIndex;
    /** The pane's options now, as `priceScaleOptions` reports them. */
    options: PriceScaleOptions;
    /**
     * The mode the pane is drawn in after the change: `options.mode`, or `linear` while the pane cannot be drawn
     * in that mode (see `PriceScaleOptions.mode`).
     */
    drawnMode: PriceScaleMode;
}

/**
 * The panes as the user drags a separator, top to bottom, as `paneWeights` and `fixedPaneHeights` report them: once for
 * each frame of the drag that moves it, and once more, with `done` true, when a drag that moved it ends.
 */
export interface PaneResize {
    weights: number[];
    /** Each pane's fixed height in CSS pixels, or null for a pane laid out by weight. */
    heights: (number | null)[];
    /** Whether the drag has ended, so these are the sizes to keep. */
    done: boolean;
}

/** The item the pointer is over: a scene item or a level line with an id, in the pane it is drawn in. */
export interface ItemHover {
    pane: PaneIndex;
    /** The id the host gave the scene item or level line. */
    item: string;
}

/**
 * A click in a pane, or on a level line's tag on the price axis, with the item under it. On a tag, `x` lies
 * past the pane's right edge, and `index` is the bar index that x would have, as it does for any x.
 */
export interface ItemClick extends PointerEvent {
    /** The id of the item clicked, or null when the click hit nothing with an id. */
    item: string | null;
}

/** Where the crosshair came from: the chart's own pointer or keyboard, or a linked chart through `showCrosshairAt`. */
export type CrosshairSource = 'pointer' | 'keyboard' | 'link';

/** The crosshair a frame drew: its bar on this chart, and that bar's time. */
export interface CrosshairMark {
    source: CrosshairSource;
    /** A whole slot index; it may lie beyond the last bar, where the axis carries on at the bar interval. */
    index: number;
    /** The time the slot opens, on this chart's axis: for a linked mark, the slot containing the time it was given. */
    time: UnixSeconds;
}

/**
 * What a frame drew, as `draw` reports it. A frame drawn before the time axis has slots shows the
 * background alone, so `slots` tells it from one that drew the chart; `panesWithData` tells how much of the
 * chart had something to show.
 */
export interface FrameSummary {
    /** The slots on the time axis when the frame was drawn: 0 before any bars or times, when only the background is drawn. */
    slots: number;
    /** The panes the chart has. */
    panes: number;
    /**
     * How many panes drew data: each had a height and a price scale, which a pane gets once something of its own
     * is in view to fit to, or from a fixed range. A pane without one shows only its grid.
     */
    panesWithData: number;
}

/**
 * What a paned viewport reports: everything a `Viewport` does, changes the user makes to the panes, and
 * each frame it draws. Neither `priceScaleChange` nor `paneResize` fires for a change the host makes
 * itself through a method.
 */
export interface PanedViewportEvents extends ViewportEvents {
    priceScaleChange: PriceScaleChange;
    paneResize: PaneResize;
    /**
     * A frame was drawn. Whatever `coordinates`, `paneTop` and `priceScale` report may have changed with
     * it, for any reason: a pan, a zoom, a resize, new data or new options. Something the host draws over
     * the chart reads its positions again here, so it moves in the same frame as the chart does. The payload
     * says what the frame drew, so a host can tell a frame of the chart from one of the background alone.
     */
    draw: FrameSummary;
    /**
     * The width the chart's own price axis needs changed, as `neededPriceAxisWidth` reports it. It is reported
     * after the frame that found it, never for a width given with `setMinPriceAxisWidth`.
     */
    neededPriceAxisWidthChange: number;
    /**
     * The item under the pointer changed: the pointer moved onto an item with an id, off it, or from one to
     * another; null once it is over none. It answers from the frame on screen (the same placement, merging
     * and label layout drawn), and is checked again after each frame, so an item that moves under a still
     * pointer is reported too. Scene items over the bars are on top of level lines, and level lines on top
     * of scene items under the bars; a level's tag on the price axis counts as the level. While a drag or a
     * pinch is under way nothing is under the pointer. The cursor is a pointer while an item is.
     *
     * Items are looked for only while something listens to this or to `itemClick`, and only in panes whose
     * scene or level lines have an id, so a chart that names nothing does no hit testing.
     */
    itemHover: ItemHover | null;
    /** A click in a pane or on a level line's tag, after `click`, with the item under it as `itemHover` finds it. */
    itemClick: ItemClick;
    /**
     * The crosshair a frame drew changed: it moved to another bar, came from another source, or went (null).
     * It reports a linked chart's mark as well as the chart's own, so a host can follow the time the chart
     * shows, whoever put it there. A mark whose bar is out of view is not drawn, and reads as null. Linking
     * charts listens to `pointerMove`, never to this, so it cannot echo between them.
     */
    crosshairChange: CrosshairMark | null;
}

/**
 * The viewport of a renderer that stacks several panes over one time axis, each with its own price
 * scale and its own series. `createCanvasViewport` in `@tapeplot/web` implements it.
 *
 * Pane 0 is the main pane: it always exists and holds the bars, when the axis was set from bars. Every method that takes a pane index
 * throws for a pane that does not exist, and every method throws on input it cannot draw rather than
 * drawing something else.
 *
 * A log scale cannot show zero or a negative value, so a log pane holding one is drawn linear instead
 * until it holds none (see `setPriceScale`); no value is refused for it.
 */
export interface PanedViewport<TFrame> extends Viewport<TFrame> {
    /**
     * Adds a pane below the others and returns its index.
     * @param weight Its height relative to the other panes' weights; the main pane starts at 1.
     * @param id A unique, stable id to enable drawings here. Reusing it restores drawings after removal.
     */
    addPane(weight: number, id?: string): PaneIndex;
    /** Removes a pane with its series, levels and scene. The panes below move up one index. Pane 0 cannot be removed. */
    removePane(pane: PaneIndex): void;
    /**
     * Moves a pane, with everything in it, to index `to`; the panes in between shift by one. A pane added
     * later is still added at the bottom, so a host that keeps panes in an order of its own adds a pane
     * and then moves it into place. Pane 0 stays where it is, and no pane can take its place.
     */
    movePane(from: PaneIndex, to: PaneIndex): void;
    /** Changes a pane's height relative to the others. */
    setPaneWeight(pane: PaneIndex, weight: number): void;
    /** Every pane's weight, top to bottom, including any change the user made by dragging a separator. */
    paneWeights(): number[];
    /**
     * Gives a pane a fixed height in CSS pixels instead of a share by weight, or with null lays it out by
     * its weight again. A fixed pane keeps its height as the chart resizes, and the weighted panes share the
     * rest; when the chart is too short for that, fixed panes give up height first. Dragging a separator
     * beside a fixed pane changes its fixed height.
     */
    setPaneHeight(pane: PaneIndex, height: number | null): void;
    /** Every pane's fixed height, top to bottom, or null for a pane laid out by weight; with the user's drags. */
    fixedPaneHeights(): (number | null)[];
    /** The size of every pane in CSS pixels, top to bottom. Every pane shares the chart's width. */
    paneSizes(): PaneSize[];
    /** How far below the top of the chart a pane starts, in CSS pixels. Every pane starts at the chart's left edge. */
    paneTop(pane: PaneIndex): number;

    /**
     * Sets the time axis from a list of times instead of bars, for a chart of lines without candles: one
     * slot per time, exactly as bars occupy slots. Times must be finite and strictly ascending. Pane 0 then
     * has no candles and no last price; everything else that hangs off the axis works as it does with bars.
     * A chart may switch between bars and times either way; the view is fitted again on a switch.
     *
     * Throws, changing nothing, while any histogram is colored by bar direction, which needs bars.
     */
    setTimes(times: readonly UnixSeconds[]): void;
    /**
     * Adds a slot after the last one on a chart set from times, a live update; a time equal to the last
     * slot's changes nothing. The view follows the new slot as it follows a new bar. Throws on a chart set
     * from bars, where `updateBar` does this, and for a time before the last slot.
     */
    appendTime(time: UnixSeconds): void;
    /** Whether the time axis was last set from bars or from times. A new viewport is in bars mode, with no bars. */
    axisMode(): AxisMode;

    /** Adds a series on top of the others in its pane; see `setSeriesOrder` to place it elsewhere. */
    addLine(pane: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle>;
    addArea(pane: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle>;
    addHistogram(pane: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle>;
    addRange(pane: PaneIndex, style: RangeStyle): RangeSeriesHandle;
    addLevel(pane: PaneIndex, level: LevelLine): LevelHandle;
    /**
     * Sets the order a pane's series are drawn in, first at the bottom. Series are otherwise drawn in the
     * order they were added, so a series added back after it was removed would land on top. `series`
     * must hold every series of the pane exactly once, as handles this viewport returned.
     */
    setSeriesOrder(pane: PaneIndex, series: readonly SeriesHandle<unknown>[]): void;

    /**
     * Changes some of a pane's price scale options and keeps the rest.
     *
     * Auto-fit shows, with a margin, everything of the pane's in view: the bars (pane 0), every series not drawn in a
     * band with the base of any area or histogram, the scene unless `fitScene` is off, and level lines with `autoFit`.
     *
     * Percent mode measures from the close of the first bar in view on a main pane with bars, else from the first value
     * in view of the pane's first series not drawn in a band; a series with `percentBase: 'own'` from its own. Log mode
     * needs every value the pane holds, in view or not, above zero (gaps aside). While a pane cannot be drawn in the
     * mode asked for it is drawn as linear: `priceScale` reports the mode drawn, `priceScaleOptions` the mode asked for.
     */
    setPriceScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void;
    priceScaleOptions(pane: PaneIndex): PriceScaleOptions;
    /**
     * The scale the pane is drawn with now, brought up to date with the latest data and view. Null
     * before any bars are set, and while an auto-fitted pane has had nothing in view to fit to. Its `mode`
     * is the mode the pane is drawn in, which is `linear` where the requested one cannot be drawn (see
     * `setPriceScale`); read it again on `draw` to follow it as the data changes.
     */
    priceScale(pane: PaneIndex): PriceScale | null;

    /**
     * Marks a time chosen elsewhere, such as under the pointer on a linked chart: a vertical line through
     * every pane at the bar that contains the time, with its time tag, but no horizontal line and no price
     * tag. It stays until it is cleared or replaced, and keeps to its bar while the view pans or resizes;
     * it is hidden while that bar is out of view and while the chart's own crosshair is showing.
     *
     * It never emits `pointerMove`, so two charts that show each other's pointer cannot echo.
     */
    showCrosshairAt(time: UnixSeconds): void;
    /** Removes the mark set by `showCrosshairAt`. The chart's own crosshair is not affected. */
    clearCrosshair(): void;
    /** The crosshair the latest frame drew, as `crosshairChange` last reported it; null when it drew none. */
    crosshairMark(): CrosshairMark | null;

    /**
     * The width in CSS pixels the price axis needs for the chart's own labels and tags, brought up to date with
     * the latest data and view, whatever `setMinPriceAxisWidth` asks for. Like the axis itself it only grows
     * while the bars, the panes and their formats stay the same, so it does not change as the view scrolls.
     */
    neededPriceAxisWidth(): number;
    /**
     * Draws the price axis at least `width` CSS pixels wide, or with null as wide as the chart needs. Charts
     * that share one width put a time at the same x when they show the same range of it, as `linkCharts`
     * arranges with `sharePriceAxisWidth`. When the panes change width the visible range is kept, so charts
     * that showed the same range still do. Throws for a width that is not a finite number at least 0.
     */
    setMinPriceAxisWidth(width: number | null): void;

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe;
}
