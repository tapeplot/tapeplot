import type {
    AxisMode,
    BarRange,
    BarStyle,
    ChartEditor,
    ChartInteraction,
    ChartLayout,
    ChartPane,
    ChartPaneSize,
    ChartTimeView,
    ChartViewState,
    DrawingOwner,
    LayoutCommand,
    LevelHandle,
    PaneIndex,
    PaneResize,
    PriceScaleChange,
    PriceScaleOptions,
    RangeSeriesHandle,
    SeriesHandle,
    Study,
    StudyData,
    StudyLevel,
    StudyOutputs,
    StudySeries,
    StudyValues,
    TimedRange,
    TimedValue,
    UnixSeconds,
    Unsubscribe,
    ValueSeriesHandle
} from '@tapeplot/core';
import type { CanvasViewportHandle } from '../renderer/viewportOptions';
import type { ChartTheme } from '../theme/tokens';
import { drawnLevel, drawnSeries, type ChartColors, type ColorSource, type DrawnSeries } from './studyStyles';

/** How `bindChart` draws an editor's colors. */
export interface BindChartOptions {
    /** The chart's theme, which the named colors of the layout follow. */
    theme: ChartTheme;
    /** Colors for some of the names, as six-digit hex, in place of the theme's. */
    colors?: ChartColors;
}

/** A chart drawn from an editor, as `bindChart` returns it. */
export interface ChartBinding {
    /** Redraws the chart, the layout's colors included, in another theme. Use it in place of the viewport's `setTheme`. */
    setTheme(theme: ChartTheme, colors?: ChartColors): void;
    /** Where a pane of the layout is on the chart now, for the viewport's own methods; null for an id the layout does not have. */
    paneIndex(id: string): PaneIndex | null;
    /** Called after panes are added, removed or moved, once the chart has them. */
    onPanesChange(listener: () => void): Unsubscribe;
    /**
     * Lets go of the chart: takes the panes, series and levels off it, gives its drawings back a history of their own, and
     * stops following the editor. Call it before `destroy`, or after it, when there is nothing left to take off.
     */
    release(): void;
}

/** A series of a study on the chart. */
interface BoundSeries {
    readonly key: string;
    study: Study;
    series: StudySeries;
    /** The style it is drawn with, as text, to tell a change of it. */
    style: string;
    readonly handle: BoundHandle;
}

/** A handle, by whether it takes one value per bar or two. Its style is of the kind it was made with. */
type BoundHandle =
    | { readonly kind: 'value'; readonly handle: ValueSeriesHandle<unknown> }
    | { readonly kind: 'range'; readonly handle: RangeSeriesHandle };

interface BoundLevel {
    readonly key: string;
    level: StudyLevel;
    readonly handle: LevelHandle;
}

interface BoundPane {
    id: string;
    /** The pane as last drawn; null for one just added. */
    drawn: ChartPane | null;
    /** The price range the chart has been given, or was left with by a person. */
    range: PriceScaleOptions['range'];
    series: BoundSeries[];
    levels: BoundLevel[];
}

const NO_STUDY_VALUES: StudyOutputs = {};

/** Steps of one `follow` before it is sure the chart and the editor are being changed against each other; a few is usual. */
const MAX_STEPS = 1000;

/** The stretch of slots a chart shows, the width it shows them in, and which slots it has. */
interface Seen extends BarRange {
    readonly width: number;
    readonly slots: number;
    readonly first: UnixSeconds | null;
}

function seenOn(viewport: CanvasViewportHandle): Seen | null {
    const range = viewport.visibleRange();
    if (!range) return null;
    return { ...range, width: viewport.coordinates(0).size().width, slots: viewport.slotCount(), first: viewport.indexToTime(0) };
}

/**
 * Draws a `ChartEditor` on a chart and keeps the two in step: a command changes only what it has to on screen, and what a
 * person does on the chart (a pan, a dragged axis or separator, a drawing) goes to the editor. The editor then owns every
 * pane, series, bar style and drawing of the chart, so the viewport must have no panes of its own but the main one. The bars, the
 * scenes and any levels of its own are still the host's, through the viewport, by the `paneIndex` of a pane.
 */
export function bindChart(viewport: CanvasViewportHandle, editor: ChartEditor, options: BindChartOptions): ChartBinding {
    return new EditorBinding(viewport, editor, options);
}

class EditorBinding implements ChartBinding {
    private readonly viewport: CanvasViewportHandle;
    private readonly editor: ChartEditor;
    private source: ColorSource;
    private readonly panes: BoundPane[];
    /** The main pane's scale as the host had it, which `release` puts back. */
    private readonly mainScale: PriceScaleOptions;
    private readonly mainBarStyle: BarStyle;
    /** The layout on the chart; null before the first, and while one is being drawn. */
    private layout: ChartLayout | null = null;
    /** The price ranges of the view on the chart; null when every pane's is to be looked at again. */
    private ranges: ChartViewState['priceRanges'] | null = null;
    /** Whether the series are drawn as on a chart of bars or of times (see `drawnOf`). */
    private mode: AxisMode;
    /** The time view the editor and the chart last agreed on. */
    private time: ChartTimeView | null = null;
    /**
     * The time view last asked for, until a person or the host moves the chart. It is shown again when only the chart
     * around it changed: its first bars or others came, or the panes got another width, as when a study's labels widen the
     * price axis. So a saved chart opens as it was, however late its values come.
     */
    private asked: ChartTimeView | null = null;
    /** What the chart showed, and of what, when its time view was last read. */
    private seen: Seen | null = null;
    /** Whether the chart's time view may have changed since it was last read. */
    private moved = false;
    /** Whether `follow` is at work, so that what changes meanwhile is left for it to find. */
    private busy = false;
    private settling = false;
    private readonly subscriptions: Unsubscribe[] = [];
    private readonly paneListeners = new Set<() => void>();
    private released = false;

    constructor(viewport: CanvasViewportHandle, editor: ChartEditor, { theme, colors = {} }: BindChartOptions) {
        if (viewport.paneCount() !== 1) {
            throw new Error(
                `An editor draws every pane of its chart, but this chart already has ${viewport.paneCount()}; bind one with the main pane alone`
            );
        }
        this.viewport = viewport;
        this.editor = editor;
        this.source = { theme, colors };
        this.mainScale = viewport.priceScaleOptions(0);
        this.mainBarStyle = viewport.behavior().barStyle ?? 'candles';
        this.mode = viewport.axisMode();
        this.panes = [{ id: editor.layout.panes[0]!.id, drawn: null, range: 'auto', series: [], levels: [] }];
        // The drawings refuse a second owner, so a chart bound already fails here, before anything is changed.
        viewport.drawings.setOwner(drawingOwner(editor));
        this.subscriptions.push(
            () => viewport.drawings.setOwner(null),
            editor.onChange(() => this.follow()),
            editor.onViewChange(() => this.follow()),
            editor.onStudyDataChange(({ id, index }) => this.followData(id, index)),
            editor.onInteraction((action) => this.carryOut(action)),
            viewport.on('visibleRangeChange', () => this.noteMove()),
            viewport.on('priceScaleChange', (change) => this.reportScale(change)),
            viewport.on('paneResize', (resize) => this.reportSizes(resize))
        );
        try {
            this.follow();
        } catch (error) {
            this.release();
            throw error;
        }
    }

    setTheme(theme: ChartTheme, colors: ChartColors = {}): void {
        this.source = { theme, colors };
        this.viewport.setTheme(theme);
        for (const pane of this.panes) {
            for (const bound of pane.series) this.restyle(bound);
            for (const { level, handle } of pane.levels) handle.update(drawnLevel(level, this.source));
        }
    }

    paneIndex(id: string): PaneIndex | null {
        const index = this.panes.findIndex((pane) => pane.id === id);
        return index < 0 ? null : index;
    }

    onPanesChange(listener: () => void): Unsubscribe {
        this.paneListeners.add(listener);
        return () => {
            this.paneListeners.delete(listener);
        };
    }

    release(): void {
        if (this.released) return;
        this.released = true;
        for (const unsubscribe of this.subscriptions) unsubscribe();
        this.paneListeners.clear();
        if (this.viewport.isDestroyed()) return;
        while (this.panes.length > 1) this.removeLastPane();
        const main = this.panes[0]!;
        for (const { handle } of main.series) handle.handle.remove();
        for (const { handle } of main.levels) handle.remove();
        // Named even when absent, so an option only the layout had goes.
        const { format, padding, floor } = this.mainScale;
        this.viewport.setPriceScale(0, { ...this.mainScale, format, padding, floor });
        this.syncBarStyle(this.mainBarStyle);
    }

    private syncBarStyle(barStyle: BarStyle = 'candles'): void {
        if (this.viewport.behavior().barStyle !== barStyle) this.viewport.setBehavior({ barStyle });
    }

    private removeLastPane(): void {
        this.viewport.removePane(this.panes.length - 1);
        this.panes.pop();
    }

    /**
     * Brings the chart to the editor and the editor to the chart, until neither has anything the other lacks. Each step may
     * set off others: a pane taken off narrows the axis, which moves the view, whose listeners may send another command. Those
     * come back here while a step is half done, so they only leave their mark, and the next step sees to it.
     */
    private follow(): void {
        if (this.busy || this.released || this.viewport.isDestroyed()) return;
        let arranged = false;
        this.busy = true;
        try {
            for (let steps = 0; ; steps++) {
                const step = this.step();
                if (step === null) break;
                if (step === 'arranged') arranged = true;
                if (steps === MAX_STEPS)
                    throw new Error('The chart and its editor never settle: a listener keeps changing back what the other changes');
            }
        } finally {
            this.busy = false;
        }
        if (arranged) for (const listener of [...this.paneListeners]) if (this.paneListeners.has(listener)) listener();
    }

    /** Takes the next difference between the chart and the editor away; null when there is none. Says when it added, removed or moved panes. */
    private step(): 'arranged' | 'done' | null {
        if (this.released) return null;
        const { layout, view } = this.editor;
        if (layout !== this.layout) {
            // Until it is all drawn the chart has no layout, so one that could not be drawn is tried again.
            this.layout = null;
            this.syncBarStyle(layout.barStyle);
            const arranged = this.syncPanes(layout);
            for (const [index, pane] of layout.panes.entries()) this.syncPane(index, pane);
            this.layout = layout;
            this.settleSoon();
            return arranged ? 'arranged' : 'done';
        }
        if (view.priceRanges !== this.ranges) {
            this.ranges = view.priceRanges;
            for (const [index, pane] of layout.panes.entries()) this.syncScale(index, pane);
            return 'done';
        }
        if (!sameTime(view.time, this.time)) {
            this.time = view.time;
            this.asked = view.time;
            this.showAsked();
            return 'done';
        }
        if (!this.moved) return null;
        const mode = this.viewport.axisMode();
        if (mode !== this.mode) {
            this.mode = mode;
            for (const pane of this.panes) for (const bound of pane.series) this.restyle(bound);
        }
        if (this.asked && this.isReframed()) this.showAsked();
        else this.readTime();
        return 'done';
    }

    /** Shows the time view asked for, and tells the editor where that came to: no nearer than the zoom allows, say. Waits for bars. */
    private showAsked(): void {
        const { viewport, asked } = this;
        this.moved = false;
        if (!asked || !viewport.visibleRange()) return;
        const range = asked.kind === 'all' ? null : rangeOf(viewport, asked);
        if (range) viewport.setVisibleRange(range);
        else viewport.fitAll();
        this.moved = false;
        this.seen = seenOn(viewport);
        const time = timeViewOf(viewport);
        if (!time) return;
        // What was asked for is kept to the digit where it is what is shown, so saving and opening it again never drifts.
        const exact = range !== null && time.kind === asked.kind && sameSlots(range, this.seen) && !isOpenEnded(asked);
        if (isOpenEnded(asked)) this.asked = time;
        this.agree(exact ? asked : time);
        this.settleSoon();
    }

    /** Takes where a person or the host moved the chart to. */
    private readTime(): void {
        const { viewport } = this;
        this.moved = false;
        this.seen = seenOn(viewport);
        const time = timeViewOf(viewport);
        if (!time || isNearly(time, this.time)) return;
        this.asked = null;
        this.agree(time);
    }

    private agree(time: ChartTimeView): void {
        this.time = time;
        this.editor.dispatch({ type: 'setView', time });
    }

    /**
     * Whether the chart moved because it has other bars or the panes another width, and not because anyone moved it. A bar
     * added at the end is not another set of bars: a view of the newest ones goes on with it.
     */
    private isReframed(): boolean {
        const { seen } = this;
        const now = seenOn(this.viewport);
        if (!seen || !now) return true;
        if (now.width !== seen.width || now.first !== seen.first || now.slots < seen.slots) return true;
        return now.slots > seen.slots && now.from === seen.from && now.to === seen.to;
    }

    private noteMove(): void {
        this.moved = true;
        if (this.busy) return;
        // Not from inside the chart's own report, which its other listeners have yet to hear, and before its next frame.
        if (this.asked && this.isReframed()) queueMicrotask(() => this.follow());
        else this.follow();
    }

    /** Has the price axis sized for what it now labels before the next frame, so a view asked for is first drawn as it stays. */
    private settleSoon(): void {
        if (!this.asked || this.settling) return;
        this.settling = true;
        queueMicrotask(() => {
            this.settling = false;
            if (this.asked && !this.released && !this.viewport.isDestroyed()) this.viewport.neededPriceAxisWidth();
        });
    }

    /** Adds, removes and moves panes until they are the layout's, in its order. Returns whether any was. */
    private syncPanes(layout: ChartLayout): boolean {
        const { viewport, panes } = this;
        const [main, ...lower] = layout.panes;
        let changed = panes[0]!.id !== main!.id;
        panes[0]!.id = main!.id;
        const wanted = new Set(lower.map((pane) => pane.id));
        for (let index = panes.length - 1; index > 0; index--) {
            if (wanted.has(panes[index]!.id)) continue;
            viewport.removePane(index);
            panes.splice(index, 1);
            changed = true;
        }
        for (const [position, { id }] of lower.entries()) {
            const index = position + 1;
            let from = panes.findIndex((pane, at) => at > 0 && pane.id === id);
            if (from < 0) {
                from = viewport.addPane(1, id);
                panes.push({ id, drawn: null, range: 'auto', series: [], levels: [] });
                changed = true;
            }
            if (from === index) continue;
            viewport.movePane(from, index);
            panes.splice(index, 0, ...panes.splice(from, 1));
            changed = true;
        }
        return changed;
    }

    private syncPane(index: PaneIndex, pane: ChartPane): void {
        const bound = this.panes[index]!;
        this.syncScale(index, pane);
        if (bound.drawn === pane) return;
        if (bound.drawn?.size !== pane.size) this.resize(index, pane.size);
        if (bound.drawn?.studies !== pane.studies) {
            this.syncSeries(index, pane.studies);
            this.syncLevels(index, pane.studies);
        }
        bound.drawn = pane;
    }

    private resize(index: PaneIndex, size: ChartPaneSize): void {
        const { viewport } = this;
        const height = 'height' in size ? size.height : null;
        if (viewport.fixedPaneHeights()[index] !== height) viewport.setPaneHeight(index, height);
        if ('weight' in size && viewport.paneWeights()[index] !== size.weight) viewport.setPaneWeight(index, size.weight);
    }

    /** Draws a pane's scale as its layout says, in the range a person dragged it to when there is one. */
    private syncScale(index: PaneIndex, { id, scale }: ChartPane): void {
        const bound = this.panes[index]!;
        const range = ownValue(this.editor.view.priceRanges, id) ?? scale.range;
        if (bound.drawn?.scale === scale && sameRange(bound.range, range)) return;
        bound.range = range;
        const options: PriceScaleOptions = {
            mode: scale.mode,
            range,
            fitScene: scale.fitScene ?? true,
            decimals: scale.decimals ?? this.mainScale.decimals
        };
        const { format, padding, floor } = scale;
        // Named even when absent, so an option the layout no longer has goes back to its default.
        this.viewport.setPriceScale(index, { ...options, format, padding, floor });
    }

    private syncSeries(index: PaneIndex, studies: readonly Study[]): void {
        const pane = this.panes[index]!;
        const before = new Map(pane.series.map((bound) => [bound.key, bound]));
        const next: BoundSeries[] = [];
        // `pane.series` names every series on the pane throughout, so one that cannot be drawn leaves none forgotten there.
        for (const study of studies) {
            if (study.hidden) continue;
            for (const series of study.series) {
                // The kind is in the key: a series that changes it is another series on the chart.
                const key = keyOf(study, series.kind, series.id);
                const bound = before.get(key);
                before.delete(key);
                if (bound) this.changeSeries(bound, study, series);
                next.push(bound ?? this.addSeries(index, key, study, series));
            }
        }
        for (const { handle } of before.values()) handle.handle.remove();
        pane.series = next;
        // A pane with nothing to fit keeps its last scale. That of a series just taken off is not one to keep, so it is fitted anew.
        if (before.size > 0) this.viewport.setPriceScale(index, { range: pane.range });
        this.viewport.setSeriesOrder(
            index,
            next.map(({ handle }) => handle.handle)
        );
    }

    private addSeries(index: PaneIndex, key: string, study: Study, series: StudySeries): BoundSeries {
        const drawn = this.drawnOf(study, series);
        const bound: BoundSeries = { key, study, series, style: JSON.stringify(drawn), handle: this.handleOf(index, drawn) };
        this.panes[index]!.series.push(bound);
        this.fill(bound);
        return bound;
    }

    private handleOf(index: PaneIndex, drawn: DrawnSeries): BoundHandle {
        const { viewport } = this;
        switch (drawn.kind) {
            case 'line':
                return { kind: 'value', handle: viewport.addLine(index, drawn.style) };
            case 'area':
                return { kind: 'value', handle: viewport.addArea(index, drawn.style) };
            case 'histogram':
                return { kind: 'value', handle: viewport.addHistogram(index, drawn.style) };
            case 'range':
                return { kind: 'range', handle: viewport.addRange(index, drawn.style) };
        }
    }

    /** How a series is drawn now. A chart of times has no bars to color columns by, so each is colored as a bar that closes where it opened. */
    private drawnOf(study: Study, series: StudySeries): DrawnSeries {
        if (series.kind !== 'histogram' || series.colors.by !== 'barDirection' || this.viewport.axisMode() === 'bars')
            return drawnSeries(study, series, this.source);
        const { up, down, flat = 'up' } = series.colors;
        return drawnSeries(study, { ...series, colors: { by: 'single', color: flat === 'up' ? up : down } }, this.source);
    }

    private changeSeries(bound: BoundSeries, study: Study, series: StudySeries): void {
        const outputs = outputNames(bound.series);
        bound.study = study;
        bound.series = series;
        this.restyle(bound);
        if (outputNames(series) !== outputs) this.fill(bound);
    }

    private restyle(bound: BoundSeries): void {
        const drawn = this.drawnOf(bound.study, bound.series);
        const style = JSON.stringify(drawn);
        if (style === bound.style) return;
        // A style of the handle's own kind: the kind is in the series' key (see `syncSeries`).
        const handle: SeriesHandle<unknown> = bound.handle.handle;
        handle.setStyle(drawn.style);
        bound.style = style;
    }

    private syncLevels(index: PaneIndex, studies: readonly Study[]): void {
        const pane = this.panes[index]!;
        const wanted = studies
            .filter((study) => !study.hidden)
            .flatMap((study) => study.levels.map((level) => ({ key: keyOf(study, 'level', level.id), level })));
        if (wanted.length === pane.levels.length && wanted.every(({ key }, at) => key === pane.levels[at]!.key)) {
            for (const [at, bound] of pane.levels.entries()) {
                const { level } = wanted[at]!;
                if (level === bound.level) continue;
                bound.level = level;
                bound.handle.update(drawnLevel(level, this.source));
            }
            return;
        }
        // Titles are placed in the order levels were added, so they are added again in the layout's order.
        for (const { handle } of pane.levels) handle.remove();
        pane.levels = wanted.map(({ key, level }) => ({
            key,
            level,
            handle: this.viewport.addLevel(index, drawnLevel(level, this.source))
        }));
    }

    /** Gives a series every value the editor has for it, or none. */
    private fill(bound: BoundSeries): void {
        const data = this.editor.studyData(bound.study.id);
        const outputs = data?.outputs ?? NO_STUDY_VALUES;
        const { series, handle } = bound;
        if (handle.kind === 'range') fillRange(handle.handle, pairOf(series), outputs);
        else fillValues(handle.handle, ownValue(outputs, valueOutput(series)));
        if (data) for (const index of data.live.keys()) this.fillBar(bound, data, index);
    }

    private fillBar({ series, handle }: BoundSeries, data: StudyData, index: number): void {
        const values = data.live.get(index);
        if (!values) throw new Error(`There is no live value at bar ${index}`);
        if (handle.kind === 'range') {
            const [first, second] = pairOf(series).map((name) => ownValue(values, name));
            if (first !== undefined && second !== undefined) handle.handle.setValue(index, first, second);
            return;
        }
        const value = ownValue(values, valueOutput(series));
        if (value !== undefined) handle.handle.setValue(index, value);
    }

    private followData(id: string, index: number | null): void {
        for (const pane of this.panes) {
            for (const bound of pane.series) {
                if (bound.study.id !== id) continue;
                if (index === null) this.fill(bound);
                else this.fillBar(bound, this.editor.studyData(id)!, index);
            }
        }
        if (index === null) this.settleSoon();
    }

    private reportScale({ pane, options }: PriceScaleChange): void {
        const bound = this.panes[pane]!;
        const { [bound.id]: _, ...others } = this.editor.view.priceRanges;
        const { range } = options;
        bound.range = range;
        // A scale sent back to `auto` goes on to the range its layout names, if it names one.
        this.ranges = null;
        this.editor.dispatch({ type: 'setView', priceRanges: range === 'auto' ? others : { ...others, [bound.id]: range } });
        this.follow();
    }

    /** Takes the sizes a separator's drag ended with as one step, for the panes whose size it changed. */
    private reportSizes({ weights, heights, done }: PaneResize): void {
        if (!done) return;
        const commands: LayoutCommand[] = [];
        for (const [index, { id, size }] of this.editor.layout.panes.entries()) {
            const height = heights[index] ?? null;
            const next: ChartPaneSize = height === null ? { weight: weights[index]! } : { height };
            if (JSON.stringify(next) !== JSON.stringify(size)) commands.push({ type: 'updatePane', id, changes: { size: next } });
        }
        if (commands.length > 0) this.editor.dispatch({ type: 'batch', commands });
    }

    private carryOut(action: ChartInteraction): void {
        const { viewport } = this;
        switch (action.type) {
            case 'selectDrawing':
                viewport.drawings.select(action.id);
                return;
            case 'armTool':
                viewport.drawings.arm(action.tool);
                return;
            case 'showCrosshair':
                if (action.time === null) viewport.clearCrosshair();
                else viewport.showCrosshairAt(action.time);
        }
    }
}

const keyOf = (study: Study, kind: string, id: string): string => JSON.stringify([study.id, kind, id]);

const sameRange = (a: PriceScaleOptions['range'], b: PriceScaleOptions['range']): boolean =>
    a === b || (a !== 'auto' && b !== 'auto' && a.min === b.min && a.max === b.max);

const sameTime = (a: ChartTimeView, b: ChartTimeView | null): boolean => JSON.stringify(a) === JSON.stringify(b);

function pairOf(series: StudySeries): readonly [string, string] {
    if (series.kind !== 'range') throw new Error(`Series "${series.id}" has one output, not two`);
    return series.outputs;
}

function valueOutput(series: StudySeries): string {
    if (series.kind === 'range') throw new Error(`Series "${series.id}" has two outputs, not one`);
    return series.output;
}

const outputNames = (series: StudySeries): string => JSON.stringify(series.kind === 'range' ? series.outputs : series.output);

/** A value an object has itself, and not one every object inherits, such as `constructor`: pane ids and outputs may have any name. */
const ownValue = <T>(values: Readonly<Record<string, T>>, name: string): T | undefined =>
    Object.hasOwn(values, name) ? values[name] : undefined;

const isPoints = (values: StudyValues): values is { readonly points: readonly TimedValue[] } => 'points' in values;

function fillValues(handle: ValueSeriesHandle<unknown>, values: StudyValues | undefined): void {
    if (values === undefined) handle.setValues([]);
    else if (isPoints(values)) handle.setPoints(values.points);
    else handle.setValues(values);
}

function fillRange(handle: RangeSeriesHandle, [firstName, secondName]: readonly [string, string], outputs: StudyOutputs): void {
    const first = ownValue(outputs, firstName);
    const second = ownValue(outputs, secondName);
    if (first && second && isPoints(first) && isPoints(second)) handle.setPoints(pairedPoints(first.points, second.points));
    else if (first && second && !isPoints(first) && !isPoints(second)) handle.setValues(first, second);
    // Missing, or one by bar and the other as points: the editor counts the study as pending until it has both alike.
    else handle.setValues([], []);
}

/** The times both lines have a point at, with both values: a range is drawn only where it has both. Each is in time order. */
function pairedPoints(first: readonly TimedValue[], second: readonly TimedValue[]): TimedRange[] {
    const pairs: TimedRange[] = [];
    let at = 0;
    for (const { time, value } of first) {
        while (at < second.length && second[at]!.time < time) at++;
        const other = second[at];
        if (other?.time === time) pairs.push({ time, first: value, second: other.value });
    }
    return pairs;
}

const drawingOwner = (editor: ChartEditor): DrawingOwner => ({
    get document() {
        return editor.drawings;
    },
    get canUndo() {
        return editor.canUndo;
    },
    get canRedo() {
        return editor.canRedo;
    },
    apply: (command) => editor.dispatch({ type: 'drawings', command }),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    onChange: (listener) => editor.onChange(listener)
});

/** How far apart two edges of a view may be, in slots, and still be the same: rounding. */
const SLOT_ROUNDING = 1e-6;

/** The furthest from the bars a view is placed, in slots: the chart keeps its view near its bars, and needs numbers that add up. */
const FAR = 1e12;

const sameSlots = (a: BarRange, b: BarRange | null): boolean =>
    b !== null && Math.abs(a.from - b.from) <= SLOT_ROUNDING && Math.abs(a.to - b.to) <= SLOT_ROUNDING;

/** Whether a view leaves its length to what is in view when it is shown. */
const isOpenEnded = (view: ChartTimeView): boolean => view.kind === 'latest' && view.bars === undefined;

/** Whether two views are the same but for rounding: following a bar added at the end adds some to a view of the newest bars. */
const isNearly = (a: ChartTimeView, b: ChartTimeView | null): boolean =>
    a.kind === 'latest' && b?.kind === 'latest' && a.bars !== undefined && b.bars !== undefined
        ? Math.abs(a.bars - b.bars) <= SLOT_ROUNDING
        : sameTime(a, b);

/** The right edge of a view of the newest bars: the last slot and the margin after it. */
const latestEdge = (viewport: CanvasViewportHandle): number => viewport.slotCount() - 1 + viewport.behavior().rightMargin;

/** Where the chart looks now, as times and counts of bars; null before it has any. */
function timeViewOf(viewport: CanvasViewportHandle): ChartTimeView | null {
    const range = viewport.visibleRange();
    if (!range) return null;
    if (viewport.showsAll()) return { kind: 'all' };
    const edge = latestEdge(viewport);
    const bars = edge - range.from;
    if (range.to >= edge - SLOT_ROUNDING && bars > 0) return { kind: 'latest', bars };
    return { kind: 'range', from: timeAt(viewport, range.from), to: timeAt(viewport, range.to) };
}

/**
 * The slots a view covers: at least one, so a stretch with no bars in it, such as a night, shows the bars beside it at the
 * nearest the chart zooms.
 */
function rangeOf(viewport: CanvasViewportHandle, view: Exclude<ChartTimeView, { kind: 'all' }>): BarRange {
    if (view.kind === 'range') {
        const from = nearBars(slotAt(viewport, view.from));
        const to = nearBars(slotAt(viewport, view.to));
        return to > from ? { from, to } : { from: to - 1, to };
    }
    const to = latestEdge(viewport);
    const now = viewport.visibleRange();
    if (!now) throw new Error('The chart has no bars to show the newest of');
    const from = nearBars(to - (view.bars ?? now.to - now.from));
    return { from: from < to ? from : to - 1, to };
}

const nearBars = (slot: number): number => Math.max(-FAR, Math.min(FAR, slot));

function timeAt(viewport: CanvasViewportHandle, slot: number): UnixSeconds {
    const time = viewport.indexToTime(slot);
    if (time === null) throw new Error('The chart has no bars to tell times by');
    return time;
}

/**
 * The slot of a time, with the part of the bar it is into: the opposite of `timeAt`. Between two bars `timeToIndex` gives
 * the whole bar, and outside them the part as well, which leaves nothing to add.
 */
function slotAt(viewport: CanvasViewportHandle, time: UnixSeconds): number {
    const slot = viewport.timeToIndex(time);
    if (slot === null) throw new Error('The chart has no bars to place a time by');
    const interval = timeAt(viewport, 0) - timeAt(viewport, -1);
    return slot + Math.min((time - timeAt(viewport, slot)) / interval, 1);
}
