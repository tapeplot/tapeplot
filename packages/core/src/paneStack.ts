import { BarSeries } from './barSeries';
import { indicatorPane, type DrawingPane } from './drawingDocument';
import type { PriceExtent } from './minMaxPyramid';
import { assertFixedHeight, assertWeight } from './paneLayout';
import { assertPriceFormat } from './priceFormat';
import {
    assertDecimals,
    assertMode,
    autoScale,
    rebasedPercentScale,
    samePercentChange,
    type PriceScale,
    type PriceScaleMode,
    type ScalePadding
} from './priceScale';
import { sceneExtent, type Scene } from './scene';
import { assertAreaStyle, assertHistogramStyle, assertLevelLine, assertLineSeriesStyle, assertRangeStyle } from './seriesStyles';
import { SlotAxis } from './slotAxis';
import { lowerBound, upperBound } from './search';
import type { Bar, UnixSeconds } from './types';
import { assertPoints, assertValue, assertValueIndex, assertValues, placePoints, slotValue, ValueSeries } from './valueSeries';
import type {
    AreaStyle,
    BarRange,
    HistogramStyle,
    LevelHandle,
    LevelLine,
    LineSeriesStyle,
    PaneIndex,
    PriceScaleOptions,
    RangeSeriesHandle,
    RangeStyle,
    SeriesHandle,
    TimedRange,
    TimedValue,
    ValueSeriesHandle
} from './viewport';

/** Empty space left above the highest and below the lowest value in view, as a fraction of the pane. */
export const PRICE_MARGIN = 0.1;

/** What every series carries besides its values and style. */
export interface SeriesScale {
    /**
     * The scale of a series drawn on a scale of its own, from the latest `PaneStack.fit`: the hidden scale of a series in
     * a band of its pane, null while it has had nothing in view to fit to; or, for a series measured from its own base
     * while its pane is drawn in percent, the pane's percent scale rebased on the series' first value in view
     * (`rebasedPercentScale`), null while it has no such value. Null for every other series, which is drawn on the
     * pane's scale. `seriesBox` says which scale a renderer draws a series on.
     */
    readonly ownScale: PriceScale | null;
}

/** A series as a renderer reads it: what kind it is, its values and how to draw them. */
export type PaneSeries = SeriesScale &
    (
        | { readonly kind: 'line'; readonly values: ValueSeries; readonly style: LineSeriesStyle }
        | { readonly kind: 'area'; readonly values: ValueSeries; readonly style: AreaStyle }
        | { readonly kind: 'histogram'; readonly values: ValueSeries; readonly style: HistogramStyle }
        | { readonly kind: 'range'; readonly first: ValueSeries; readonly second: ValueSeries; readonly style: RangeStyle }
    );

/** A pane as a renderer reads it. */
export interface PaneContents {
    /** Stable address of drawings for this pane. An unnamed lower pane has none. */
    readonly drawingPane?: DrawingPane | null;
    /** Height relative to the other panes. */
    readonly weight: number;
    /** A fixed height in CSS pixels, which then takes the place of the weight; null for none. */
    readonly height: number | null;
    readonly options: Readonly<PriceScaleOptions>;
    readonly scene: Scene | null;
    /** In the order they were added, which is the order they are drawn in within each pass. */
    readonly series: readonly PaneSeries[];
    readonly levels: readonly LevelLine[];
    /** The scale from the latest `PaneStack.fit`, or null when there was nothing to fit to. */
    readonly scale: PriceScale | null;
}

interface Pane extends PaneContents {
    weight: number;
    height: number | null;
    options: PriceScaleOptions;
    scene: Scene | null;
    readonly series: Entry[];
    readonly levels: LevelLine[];
    scale: PriceScale | null;
    removed: boolean;
}

interface Owned {
    pane: Pane;
    removed: boolean;
}

interface Scaled extends Owned {
    ownScale: PriceScale | null;
    /** The time-stamped points the series was last set from, or null for one set from plain values. */
    points: PointSet | null;
}

/**
 * Time-stamped points kept by a series set from them, so they can be placed again whenever the time axis is
 * replaced: the points belong to times, not to whichever bars the chart had when they arrived.
 */
interface PointSet {
    times: Float64Array;
    /** One list of values per line of the series, in the order of `valueSets`. */
    values: Float64Array[];
    /** Values set by index since, by the open time of their slot, laid over the placed points each time they are placed. */
    edits: Map<UnixSeconds, number[]>;
    /** Values set by index beyond the last slot, by index, until their slot arrives and they can be given its time. */
    pending: Map<number, number[]>;
}

interface ValueEntry<K extends 'line' | 'area' | 'histogram', TStyle> extends Scaled {
    readonly kind: K;
    readonly values: ValueSeries;
    style: TStyle;
}

interface RangeEntry extends Scaled {
    readonly kind: 'range';
    readonly first: ValueSeries;
    readonly second: ValueSeries;
    style: RangeStyle;
}

type Entry = ValueEntry<'line', LineSeriesStyle> | ValueEntry<'area', AreaStyle> | ValueEntry<'histogram', HistogramStyle> | RangeEntry;

interface LevelEntry extends Owned {
    level: LevelLine;
}

const NAMES: Readonly<Record<Entry['kind'], string>> = {
    line: 'Line series',
    area: 'Area series',
    histogram: 'Histogram series',
    range: 'Range series'
};

const BAR_DIRECTION_WITHOUT_BARS =
    'A histogram cannot color its columns by bar direction on a chart whose time axis was set from times, which has no bars; color them by single or sign';

/** A band series fills its band: its hidden scale leaves no margin. */
const BAND_MARGIN = 0;

/** A series as point placement sees it: its lines of values, one or two. */
type Lined = Scaled & ({ readonly values: ValueSeries } | { readonly first: ValueSeries; readonly second: ValueSeries });

/** A series' lines of values, in the order of `valueSets`. */
const linesOf = (series: Lined): readonly ValueSeries[] => ('values' in series ? [series.values] : [series.first, series.second]);

/** Sets one index of every line of a series, in the order of `valueSets`. */
function setAt(series: Lined, index: number, values: readonly number[]): void {
    const lines = linesOf(series);
    for (const [line, valueSeries] of lines.entries()) {
        const value = values[line];
        if (value === undefined) throw new Error(`A series with ${lines.length} lines was given ${values.length} values at ${index}`);
        valueSeries.set(index, value);
    }
}

/**
 * Places a series' points on the slots of `barTimes`, then lays its edits over them: an edit whose slot is gone
 * goes with it, and one kept by index takes its slot's time once there is a slot at that index.
 */
function placePointSet(series: Lined, barTimes: readonly UnixSeconds[]): void {
    const { points } = series;
    if (!points) throw new Error('Only a series set from points can be placed again');
    const lines = linesOf(series);
    for (const [line, valueSeries] of lines.entries()) {
        const values = points.values[line];
        if (!values) throw new Error(`A series with ${lines.length} lines keeps points for ${points.values.length}`);
        valueSeries.setValues(placePoints(points.times, values, barTimes));
    }
    for (const [time, values] of points.edits) {
        const index = lowerBound(barTimes, time);
        if (barTimes[index] === time) setAt(series, index, values);
        else points.edits.delete(time);
    }
    for (const [index, values] of points.pending) {
        const time = barTimes[index];
        if (time !== undefined) {
            points.pending.delete(index);
            points.edits.set(time, values);
        }
        setAt(series, index, values);
    }
}

/**
 * The panes of one chart and everything in them: series, level lines, scenes and price scale options.
 *
 * It holds the rules of the paned viewport contract that need no screen, so they are the same for any
 * renderer and can be tested without one: which pane an index means, what a handle may still do, which
 * mode each pane is drawn in, and how each pane's scale is fitted to what is in view. The renderer owns
 * the time axis, and asks `fit` for the scales once per frame.
 */
export class PaneStack {
    private readonly axis: SlotAxis;
    private readonly decimals: number;
    private readonly onChange: () => void;
    private readonly list: Pane[] = [];
    /** The series behind each handle this stack returned, so `setSeriesOrder` can be given handles. */
    private readonly entries = new WeakMap<object, Entry>();
    private destroyed = false;
    /** Scratch for extents, so fitting a frame allocates nothing. */
    private readonly extent: PriceExtent = { min: 0, max: 0 };

    /**
     * @param axis The chart's time axis, kept by reference: its bars are what pane 0 shows, and its times
     *   are what time-stamped points are placed on. Bars alone are read as an axis that stays in bars mode.
     * @param decimals The fewest decimals a pane's labels show unless its options say otherwise.
     * @param onChange Called after anything that changes what is drawn.
     */
    constructor(axis: SlotAxis | BarSeries, decimals: number, onChange: () => void) {
        assertDecimals(decimals);
        this.axis = axis instanceof BarSeries ? new SlotAxis(axis) : axis;
        this.decimals = decimals;
        this.onChange = onChange;
        this.list.push(newPane(1, decimals, 'price'));
    }

    get panes(): readonly PaneContents[] {
        return this.list;
    }

    get count(): number {
        return this.list.length;
    }

    /** Throws for a pane that does not exist, so a caller can check an index before doing anything else. */
    pane(index: PaneIndex): PaneContents {
        return this.at(index);
    }

    /** Adds a pane below the others, with default scale options, and returns its index. */
    addPane(weight: number, id?: string): PaneIndex {
        this.assertAlive();
        assertWeight(this.list.length, weight);
        const address = id === undefined ? null : indicatorPane(id);
        if (address !== null && this.list.some((pane) => pane.drawingPane === address)) {
            throw new Error(`A pane with id "${id}" already exists`);
        }
        this.list.push(newPane(weight, this.decimals, address));
        this.onChange();
        return this.list.length - 1;
    }

    /** Removes a pane and everything in it; the panes below move up. Pane 0 stays. */
    removePane(index: PaneIndex): void {
        const pane = this.at(index);
        if (index === 0) throw new Error('Pane 0 is the main pane and cannot be removed');
        pane.removed = true;
        this.list.splice(index, 1);
        this.onChange();
    }

    /** Moves a pane to index `to`, shifting the panes in between. Pane 0 neither moves nor is replaced. */
    movePane(from: PaneIndex, to: PaneIndex): void {
        const pane = this.at(from);
        this.at(to);
        if (from === 0 || to === 0) throw new Error(`Pane 0 is the main pane and stays first; cannot move pane ${from} to ${to}`);
        if (from === to) return;
        this.list.splice(from, 1);
        this.list.splice(to, 0, pane);
        this.onChange();
    }

    /** Draws a pane's series in this order, first at the bottom; the list must hold each of the pane's series once. */
    setSeriesOrder(index: PaneIndex, handles: readonly SeriesHandle<unknown>[]): void {
        const pane = this.at(index);
        const order = handles.map((handle, position) => {
            const entry = this.entries.get(handle);
            if (!entry) throw new Error(`Series ${position} in the order for pane ${index} is not a series of this chart`);
            this.assertUsable(entry, NAMES[entry.kind]);
            if (entry.pane !== pane) {
                throw new Error(`Series ${position} in the order for pane ${index} is in pane ${this.list.indexOf(entry.pane)}`);
            }
            return entry;
        });
        if (new Set(order).size !== order.length) throw new Error(`The order for pane ${index} names a series more than once`);
        if (order.length !== pane.series.length) {
            throw new Error(`Pane ${index} has ${pane.series.length} series, but the order names ${order.length}`);
        }
        if (order.every((entry, position) => pane.series[position] === entry)) return;
        pane.series.splice(0, pane.series.length, ...order);
        this.onChange();
    }

    setWeight(index: PaneIndex, weight: number): void {
        const pane = this.at(index);
        assertWeight(index, weight);
        pane.weight = weight;
        this.onChange();
    }

    /** Every pane's weight, top to bottom. */
    weights(): number[] {
        this.assertAlive();
        return this.list.map((pane) => pane.weight);
    }

    /** Replaces every pane's weight at once, top to bottom, as a separator drag does; throws, changing nothing, on a bad list. */
    setWeights(weights: readonly number[]): void {
        this.assertAlive();
        if (weights.length !== this.list.length) {
            throw new Error(`The chart has ${this.list.length} panes, but ${weights.length} weights were given`);
        }
        for (const [index, weight] of weights.entries()) assertWeight(index, weight);
        for (const [index, pane] of this.list.entries()) pane.weight = weights[index]!;
        this.onChange();
    }

    /** Gives a pane a fixed height in CSS pixels, or with null lays it out by weight again. */
    setFixedHeight(index: PaneIndex, height: number | null): void {
        const pane = this.at(index);
        assertFixedHeight(index, height);
        if (pane.height === height) return;
        pane.height = height;
        this.onChange();
    }

    /** Every pane's fixed height, top to bottom, or null for a pane laid out by weight. */
    fixedHeights(): (number | null)[] {
        this.assertAlive();
        return this.list.map((pane) => pane.height);
    }

    /** Replaces every pane's weight and fixed height at once, as a separator drag does; throws, changing nothing, on a bad list. */
    setSizes(weights: readonly number[], heights: readonly (number | null)[]): void {
        this.assertAlive();
        if (heights.length !== this.list.length) {
            throw new Error(`The chart has ${this.list.length} panes, but ${heights.length} fixed heights were given`);
        }
        for (const [index, height] of heights.entries()) assertFixedHeight(index, height);
        this.setWeights(weights);
        for (const [index, pane] of this.list.entries()) pane.height = heights[index]!;
    }

    setScene(index: PaneIndex, scene: Scene | null): void {
        const pane = this.at(index);
        pane.scene = scene;
        this.onChange();
    }

    scaleOptions(index: PaneIndex): PriceScaleOptions {
        const { options } = this.at(index);
        const copy: PriceScaleOptions = { ...options, range: options.range === 'auto' ? 'auto' : { ...options.range } };
        if (options.padding) copy.padding = { ...options.padding };
        return copy;
    }

    /** Changes some options and keeps the rest; throws, changing nothing, when the result cannot be drawn. */
    setScaleOptions(index: PaneIndex, changes: Partial<PriceScaleOptions>): void {
        const pane = this.at(index);
        const next: PriceScaleOptions = { ...pane.options, ...changes };
        assertMode(next.mode);
        if (next.range !== 'auto') {
            const { min, max } = next.range;
            if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) {
                throw new Error(
                    `Pane ${index} cannot be fixed to the range ${min} to ${max}; it needs two finite prices, the second above the first`
                );
            }
            next.range = { min, max };
        }
        if (typeof next.fitScene !== 'boolean')
            throw new Error(`Pane ${index}: fitScene must be true or false, got ${String(next.fitScene)}`);
        assertDecimals(next.decimals);
        assertPriceFormat(`Pane ${index}`, next.format);
        if (next.floor !== undefined && !Number.isFinite(next.floor))
            throw new Error(`Pane ${index}: floor must be a finite number, got ${String(next.floor)}`);
        if (next.padding !== undefined) {
            assertPadding(index, next.padding);
            next.padding = { above: next.padding.above, below: next.padding.below };
        }
        // A new mode or range makes the last fit meaningless, so nothing is carried over from it.
        if (next.mode !== pane.options.mode || changes.range !== undefined) pane.scale = null;
        pane.options = next;
        this.onChange();
    }

    /** Throws if the axis cannot switch to times: a histogram colored by bar direction needs bars. Call before switching. */
    assertTimesFit(): void {
        this.assertAlive();
        for (const pane of this.list) {
            for (const series of pane.series) {
                if (series.kind === 'histogram' && series.style.colors.by === 'barDirection') throw new Error(BAR_DIRECTION_WITHOUT_BARS);
            }
        }
    }

    /**
     * Forgets every fitted scale, so nothing fitted to the old axis is kept when the axis changes mode: a
     * pane with nothing in view keeps its last scale, and that scale belongs to data that is gone.
     */
    resetScales(): void {
        for (const pane of this.list) {
            pane.scale = null;
            for (const series of pane.series) series.ownScale = null;
        }
        this.onChange();
    }

    /** Replaces the time axis with bars, and places every series set from time-stamped points on them. O(points + bars) per such series. */
    setBars(bars: readonly Bar[]): void {
        this.assertAlive();
        this.axis.setBars(bars);
        this.placeEveryPoint();
    }

    /** Replaces the time axis with bare times, as `setBars` does with bars. Throws, changing nothing, when the axis cannot switch to times. */
    setTimes(times: readonly UnixSeconds[]): void {
        this.assertAlive();
        if (this.axis.mode !== 'times') this.assertTimesFit();
        this.axis.setTimes(times);
        this.placeEveryPoint();
    }

    /**
     * Updates the last bar or appends one, a live update. A new slot changes only where points fall on it and
     * on the slot before it, so only those two are placed again, in O(log points) per series set from points.
     */
    updateBar(bar: Bar): 'appended' | 'replaced' {
        this.assertAlive();
        const change = this.axis.updateBar(bar);
        if (change === 'appended') this.placeNewSlot();
        return change;
    }

    /** Appends a slot to an axis set from times, a live update, placing points as `updateBar` does. */
    appendTime(time: UnixSeconds): 'appended' | 'unchanged' {
        this.assertAlive();
        const change = this.axis.appendTime(time);
        if (change === 'appended') this.placeNewSlot();
        return change;
    }

    addLine(index: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        const pane = this.at(index);
        const check = (next: LineSeriesStyle): void => assertLineSeriesStyle(NAMES.line, next);
        check(style);
        const entry = this.attach(pane, {
            kind: 'line',
            values: new ValueSeries(),
            style,
            pane,
            removed: false,
            ownScale: null,
            points: null
        });
        return this.register(entry, this.valueHandle(entry, NAMES.line, check));
    }

    addArea(index: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        const check = (next: AreaStyle): void => assertAreaStyle(NAMES.area, next);
        const pane = this.at(index);
        check(style);
        const entry = this.attach(pane, {
            kind: 'area',
            values: new ValueSeries(),
            style,
            pane,
            removed: false,
            ownScale: null,
            points: null
        });
        return this.register(entry, this.valueHandle(entry, NAMES.area, check));
    }

    addHistogram(index: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        const check = (next: HistogramStyle): void => {
            assertHistogramStyle(NAMES.histogram, next);
            if (next.colors.by === 'barDirection' && this.axis.mode === 'times') throw new Error(BAR_DIRECTION_WITHOUT_BARS);
        };
        const pane = this.at(index);
        check(style);
        const entry = this.attach(pane, {
            kind: 'histogram',
            values: new ValueSeries(),
            style,
            pane,
            removed: false,
            ownScale: null,
            points: null
        });
        return this.register(entry, this.valueHandle(entry, NAMES.histogram, check));
    }

    addRange(index: PaneIndex, style: RangeStyle): RangeSeriesHandle {
        const what = NAMES.range;
        const pane = this.at(index);
        assertRangeStyle(what, style);
        const entry: RangeEntry = this.attach(pane, {
            kind: 'range',
            first: new ValueSeries(),
            second: new ValueSeries(),
            style,
            pane,
            removed: false,
            ownScale: null,
            points: null
        });
        const set = (first: ArrayLike<number>, second: ArrayLike<number>): void => {
            this.assertUsable(entry, what);
            // Both are checked before either changes, so a refused call leaves the series as it was.
            assertValues(first);
            assertValues(second);
            entry.points = null;
            entry.first.setValues(first);
            entry.second.setValues(second);
            this.onChange();
        };
        return this.register(entry, {
            ...this.commonHandle(entry, what, (next: RangeStyle) => assertRangeStyle(what, next)),
            setValues: set,
            setPoints: (points: readonly TimedRange[]) => {
                this.assertUsable(entry, what);
                // Each line is checked whole, with the messages of a single line's points, before anything changes.
                assertPoints(points.map((point) => ({ time: point.time, value: point.first })));
                assertPoints(points.map((point) => ({ time: point.time, value: point.second })));
                this.keepPoints(
                    entry,
                    Float64Array.from(points, (point) => point.time),
                    [Float64Array.from(points, (point) => point.first), Float64Array.from(points, (point) => point.second)]
                );
            },
            setValue: (barIndex: number, first: number, second: number) => {
                this.assertUsable(entry, what);
                assertValueIndex(barIndex);
                assertValue(barIndex, first);
                assertValue(barIndex, second);
                this.edit(entry, barIndex, [first, second]);
            }
        });
    }

    addLevel(index: PaneIndex, level: LevelLine): LevelHandle {
        const pane = this.at(index);
        const what = 'Level line';
        assertLevelLine(what, level);
        const entry: LevelEntry = { level: { ...level }, pane, removed: false };
        pane.levels.push(entry.level);
        this.onChange();
        return {
            pane: () => {
                this.assertUsable(entry, what);
                return this.list.indexOf(entry.pane);
            },
            update: (next: LevelLine) => {
                this.assertUsable(entry, what);
                assertLevelLine(what, next);
                const at = entry.pane.levels.indexOf(entry.level);
                entry.level = { ...next };
                entry.pane.levels[at] = entry.level;
                this.onChange();
            },
            remove: () => {
                this.assertUsable(entry, what);
                entry.removed = true;
                entry.pane.levels.splice(entry.pane.levels.indexOf(entry.level), 1);
                this.onChange();
            }
        };
    }

    /**
     * Fits every pane's scale to the bars in `range`, the bar indexes across the pane, and every series
     * drawn in a band to its own values there. A bar counts when any part of its slot is in view. See
     * `PanedViewport.setPriceScale` for what a fit takes in.
     */
    fit(range: BarRange): void {
        const from = range.from - 0.5;
        const to = range.to + 0.5;
        for (const [index, pane] of this.list.entries()) {
            const scale = this.fitPane(pane, index === 0, range);
            pane.scale = scale;
            for (const series of pane.series) {
                if (series.style.band) series.ownScale = this.fitBand(series, from, to);
                else if (series.style.percentBase === 'own') series.ownScale = ownPercentScale(series, scale, from, to);
            }
        }
    }

    /** Makes every handle throw from now on. */
    destroy(): void {
        this.destroyed = true;
    }

    /**
     * The mode pane `index` is drawn in with bar indexes `range` across the pane, or with no view (null): the
     * mode its options ask for, or linear while that cannot be drawn (see `PanedViewport.setPriceScale`).
     */
    drawnMode(index: PaneIndex, range: BarRange | null): PriceScaleMode {
        const pane = this.at(index);
        const main = index === 0;
        const base = range && pane.options.mode === 'percent' ? this.percentBase(pane, main, range.from - 0.5, range.to + 0.5) : null;
        return this.modeDrawn(pane, main, base);
    }

    private foldSeriesExtents(
        pane: Pane,
        mode: PriceScaleMode,
        scaleBase: number,
        from: number,
        to: number,
        take: (low: number, high: number) => void
    ): void {
        const extent = this.extent;
        for (const series of pane.series) {
            if (series.style.band || !this.seriesExtent(series, from, to)) continue;
            if (mode !== 'percent' || series.style.percentBase !== 'own') {
                take(extent.min, extent.max);
                continue;
            }
            const own = ownBase(series, from, to);
            if (own !== null) take(samePercentChange(extent.min, own, scaleBase), samePercentChange(extent.max, own, scaleBase));
        }
    }

    private fitPane(pane: Pane, main: boolean, range: BarRange): PriceScale | null {
        const from = range.from - 0.5;
        const to = range.to + 0.5;
        const { options } = pane;
        const base = options.mode === 'percent' ? this.percentBase(pane, main, from, to) : null;
        const mode = this.modeDrawn(pane, main, base);
        const scaleBase = base ?? 0;
        if (options.range !== 'auto') return { mode, min: options.range.min, max: options.range.max, base: scaleBase };

        const extent = this.extent;
        let min = Infinity;
        let max = -Infinity;
        const take = (low: number, high: number): void => {
            if (low < min) min = low;
            if (high > max) max = high;
        };
        const candles = main ? this.axis.candles : null;
        if (candles && candles.extent(from, to, extent)) take(extent.min, extent.max);
        this.foldSeriesExtents(pane, mode, scaleBase, from, to, take);
        if (options.fitScene && pane.scene && sceneExtent(pane.scene, from, to, extent)) take(extent.min, extent.max);
        for (const level of pane.levels) if (level.autoFit && this.levelInView(level, range)) take(level.price, level.price);
        if (min > max) return pane.scale?.mode === mode ? pane.scale : null;
        return autoScale(mode, { min, max }, options.padding ?? PRICE_MARGIN, scaleBase);
    }

    /**
     * Whether any of a level line is in view in `range`, the bar indexes across the pane, as the renderer draws it
     * (see `levelSpan`): a line without ends always is; a bounded one runs between the slots that contain its
     * times, clamped to the slots there are, and is in view while that run reaches into the range. O(log slots).
     */
    private levelInView(level: LevelLine, range: BarRange): boolean {
        if (level.from === undefined && level.to === undefined) return true;
        const times = this.axis.time;
        if (times.length === 0) return false;
        const first = level.from === undefined ? -Infinity : slotOf(times, level.from);
        const last = level.to === undefined ? Infinity : slotOf(times, level.to);
        return last >= range.from && first <= range.to;
    }

    /** A band series' hidden scale: linear, fitted to its own values in view with the band filled. */
    private fitBand(series: Entry, from: number, to: number): PriceScale | null {
        if (!this.seriesExtent(series, from, to)) return series.ownScale;
        return autoScale('linear', this.extent, BAND_MARGIN, 0);
    }

    /**
     * Writes into the scratch extent what a series needs in view between bar indexes `from` and `to`: its
     * values, and the base of an area or histogram drawn from one. Returns false when it has no value there.
     */
    private seriesExtent(series: Entry, from: number, to: number): boolean {
        const extent = this.extent;
        switch (series.kind) {
            case 'range': {
                let min = Infinity;
                let max = -Infinity;
                for (const values of [series.first, series.second]) {
                    if (!values.extent(from, to, extent)) continue;
                    min = Math.min(min, extent.min);
                    max = Math.max(max, extent.max);
                }
                if (min > max) return false;
                extent.min = min;
                extent.max = max;
                return true;
            }
            case 'histogram': {
                if (!series.values.extent(from, to, extent)) return false;
                const columnBase = series.style.base ?? 0;
                extent.min = Math.min(extent.min, columnBase);
                extent.max = Math.max(extent.max, columnBase);
                return true;
            }
            case 'area': {
                if (!series.values.extent(from, to, extent)) return false;
                const areaBase = series.style.base;
                if (areaBase !== undefined) {
                    extent.min = Math.min(extent.min, areaBase);
                    extent.max = Math.max(extent.max, areaBase);
                }
                return true;
            }
            case 'line':
                return series.values.extent(from, to, extent);
        }
    }

    /** What reads as 0%: a usable first value in view, or null when there is none or it is zero. */
    private percentBase(pane: Pane, main: boolean, from: number, to: number): number | null {
        let base: number | null = null;
        const candles = main ? this.axis.candles : null;
        if (candles) {
            const first = Math.max(0, Math.ceil(from));
            if (first < candles.length && first <= to) base = candles.close[first]!;
        } else {
            const series = pane.series.find((item) => !item.style.band);
            if (series) base = firstValueOf(series, from, to);
        }
        return base !== null && base !== 0 ? base : null;
    }

    /**
     * The mode a pane is drawn in, given the base a percent scale found in view (null for none). Without a usable
     * base, percentages mean nothing, and a log scale cannot place a value at or below zero, so in either case the
     * pane shows its values on a linear scale until it can be drawn in its own mode again.
     */
    private modeDrawn(pane: Pane, main: boolean, base: number | null): PriceScaleMode {
        const { mode } = pane.options;
        if (mode === 'percent' && base === null) return 'linear';
        if (mode === 'log' && this.holdsNonPositive(pane, main)) return 'linear';
        return mode;
    }

    /**
     * Whether a pane holds anything a log scale could not place, in view or not: a value at or below zero in a
     * series on the pane's scale (with the base of a histogram or area that has values), in the main pane's
     * bars, in a level line or in the scene, or the bottom of a fixed range. Gaps do not count, nor do series in
     * a band, which have a linear scale of their own. O(log n) for each series, the bars and the scene.
     */
    private holdsNonPositive(pane: Pane, main: boolean): boolean {
        const extent = this.extent;
        const { range } = pane.options;
        if (range !== 'auto' && !(range.min > 0)) return true;
        const candles = main ? this.axis.candles : null;
        if (candles && candles.extent(0, candles.length - 1, extent) && !(extent.min > 0)) return true;
        for (const series of pane.series) {
            if (!series.style.band && this.seriesExtent(series, -Infinity, Infinity) && !(extent.min > 0)) return true;
        }
        for (const level of pane.levels) if (!(level.price > 0)) return true;
        return pane.scene !== null && sceneExtent(pane.scene, -Infinity, Infinity, extent) && !(extent.min > 0);
    }

    /** Sets a series from checked points: keeps them, with no edits, and places them on the axis there is now. */
    private keepPoints(entry: Lined, times: Float64Array, values: Float64Array[]): void {
        entry.points = { times, values, edits: new Map(), pending: new Map() };
        placePointSet(entry, this.axis.time);
        this.onChange();
    }

    /**
     * Sets the values at one index, already checked. On a series set from points the edit is kept with the
     * time of its slot, so it stays on that slot when the points are placed again; one beyond the last slot is
     * kept by index until its slot arrives.
     */
    private edit(entry: Lined, index: number, values: readonly number[]): void {
        const { points } = entry;
        if (points) {
            const time = this.axis.time[index];
            if (time === undefined) points.pending.set(index, [...values]);
            else points.edits.set(time, [...values]);
        }
        setAt(entry, index, values);
        this.onChange();
    }

    /** Places every series set from points on an axis that was replaced. */
    private placeEveryPoint(): void {
        const barTimes = this.axis.time;
        for (const pane of this.list) for (const series of pane.series) if (series.points) placePointSet(series, barTimes);
        this.onChange();
    }

    /** Places the points of every series set from them on the slot just appended and on the one before it. */
    private placeNewSlot(): void {
        const barTimes = this.axis.time;
        const last = barTimes.length - 1;
        for (const pane of this.list) {
            for (const series of pane.series) {
                const { points } = series;
                if (!points) continue;
                // Points from the new slot's time on move from the slot before it to the new one, so both are placed again.
                for (let index = Math.max(0, last - 1); index <= last; index++) {
                    const open = barTimes[index]!;
                    const next = index < last ? barTimes[index + 1]! : Infinity;
                    setAt(
                        series,
                        index,
                        points.values.map((values) => slotValue(points.times, values, open, next))
                    );
                    const edited = points.edits.get(open);
                    if (edited) setAt(series, index, edited);
                }
                const pending = points.pending.get(last);
                if (pending) {
                    points.pending.delete(last);
                    points.edits.set(barTimes[last]!, pending);
                    setAt(series, last, pending);
                }
            }
        }
        this.onChange();
    }

    /** Remembers which series a handle stands for, and returns the handle. */
    private register<THandle extends object>(entry: Entry, handle: THandle): THandle {
        this.entries.set(handle, entry);
        return handle;
    }

    /** Puts a new series at the top of its pane's drawing order. */
    private attach<E extends Entry>(pane: Pane, entry: E): E {
        pane.series.push(entry);
        this.onChange();
        return entry;
    }

    private valueHandle<TStyle>(
        entry: Scaled & { readonly values: ValueSeries; style: TStyle },
        what: string,
        check: (style: TStyle) => void
    ): ValueSeriesHandle<TStyle> {
        const set = (values: ArrayLike<number>): void => {
            this.assertUsable(entry, what);
            assertValues(values);
            entry.points = null;
            entry.values.setValues(values);
            this.onChange();
        };
        return {
            ...this.commonHandle(entry, what, check),
            setValues: set,
            setPoints: (points: readonly TimedValue[]) => {
                this.assertUsable(entry, what);
                assertPoints(points);
                this.keepPoints(
                    entry,
                    Float64Array.from(points, (point) => point.time),
                    [Float64Array.from(points, (point) => point.value)]
                );
            },
            setValue: (barIndex: number, value: number) => {
                this.assertUsable(entry, what);
                assertValueIndex(barIndex);
                assertValue(barIndex, value);
                this.edit(entry, barIndex, [value]);
            }
        };
    }

    /** What every handle does alike. `check` throws for a style that cannot be drawn on the series' pane. */
    private commonHandle<TStyle>(entry: Scaled & { style: TStyle }, what: string, check: (style: TStyle) => void): SeriesHandle<TStyle> {
        return {
            pane: () => {
                this.assertUsable(entry, what);
                return this.list.indexOf(entry.pane);
            },
            setStyle: (style: TStyle) => {
                this.assertUsable(entry, what);
                check(style);
                entry.style = style;
                // A series moved into or out of a band, or onto or off its own base, is fitted again.
                entry.ownScale = null;
                this.onChange();
            },
            remove: () => {
                this.assertUsable(entry, what);
                entry.removed = true;
                const series: Owned[] = entry.pane.series;
                series.splice(series.indexOf(entry), 1);
                this.onChange();
            }
        };
    }

    private assertUsable(entry: Owned, what: string): void {
        this.assertAlive();
        if (entry.removed) throw new Error(`This ${what.toLowerCase()} has been removed`);
        if (entry.pane.removed) throw new Error(`The pane of this ${what.toLowerCase()} has been removed`);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('This viewport has been destroyed');
    }

    private at(index: PaneIndex): Pane {
        this.assertAlive();
        const pane = Number.isInteger(index) ? this.list[index] : undefined;
        if (!pane) {
            throw new Error(
                `Pane ${index} does not exist; the chart has ${this.list.length} pane${this.list.length === 1 ? '' : 's'}, from 0 up`
            );
        }
        return pane;
    }
}

/** A series' first value that is not a gap between bar indexes `from` and `to`, of its first line for a range; null for none. */
const firstValueOf = (series: PaneSeries, from: number, to: number): number | null =>
    (series.kind === 'range' ? series.first : series.values).firstValue(from, to);

/** What reads as 0% for a series measured from its own base: its first value in view, or null when there is none or it is zero. */
function ownBase(series: PaneSeries, from: number, to: number): number | null {
    const base = firstValueOf(series, from, to);
    return base !== null && base !== 0 ? base : null;
}

/**
 * The scale of a series measured from its own base, for a pane fitted to `scale`: the pane's percent scale rebased on the
 * series' first value in view, so each percentage is at the height the pane's axis puts it. Null while the pane is not
 * drawn in percent (the series is then drawn on the pane's scale) and while the series has no base in view.
 */
function ownPercentScale(series: PaneSeries, scale: PriceScale | null, from: number, to: number): PriceScale | null {
    if (scale?.mode !== 'percent') return null;
    const base = ownBase(series, from, to);
    return base === null ? null : rebasedPercentScale(scale, base);
}

/** The slot that contains a time, clamped to the slots there are: the first for a time before them all, the last for one after. */
function slotOf(times: readonly UnixSeconds[], time: UnixSeconds): number {
    return Math.min(times.length - 1, Math.max(0, upperBound(times, time) - 1));
}

function newPane(weight: number, decimals: number, drawingPane: DrawingPane | null): Pane {
    return {
        drawingPane,
        weight,
        height: null,
        options: { mode: 'linear', range: 'auto', fitScene: true, decimals },
        scene: null,
        series: [],
        levels: [],
        scale: null,
        removed: false
    };
}

function assertPadding(pane: PaneIndex, padding: ScalePadding): void {
    const { above, below } = padding;
    if (!(above >= 0 && below >= 0 && above + below < 1)) {
        throw new Error(`Pane ${pane} has padding of ${above} above and ${below} below; each must be at least 0, and together below 1`);
    }
}
