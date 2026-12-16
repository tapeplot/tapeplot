import type {
    BarRange,
    ChartEditor,
    ChartInteraction,
    ChartLayout,
    ChartPane,
    ChartPaneSize,
    ChartTimeView,
    DrawingOwner,
    LayoutCommand,
    LevelHandle,
    PaneIndex,
    PaneResize,
    PriceRange,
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

/**
 * Draws a `ChartEditor` on a chart and keeps the two in step: a command changes only what it has to on screen, and what a
 * person does on the chart (a pan, a dragged axis or separator, a drawing) goes to the editor. The editor then owns every
 * pane, series and drawing of the chart, so the viewport must have no panes of its own but the main one; the bars, the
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
    private layout: ChartLayout | null = null;
    /** The decimals the viewport gives a pane whose layout names none. */
    private readonly decimals: number;
    /** A time view asked for that the chart does not show yet, as it has no bars; null once it does. */
    private wanted: ChartTimeView | null;
    /** The time view the editor and the chart last agreed on. */
    private time: ChartTimeView | null = null;
    /** Whether a change under way started on this side, so what comes back of it is not acted on again. */
    private moving = false;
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
        this.decimals = viewport.priceScaleOptions(0).decimals;
        this.wanted = editor.view.time;
        this.panes = [{ id: editor.layout.panes[0]!.id, drawn: null, range: 'auto', series: [], levels: [] }];
        // The drawings refuse a second owner, so a chart bound already fails here, before anything is changed.
        viewport.drawings.setOwner(drawingOwner(editor));
        this.subscriptions.push(
            () => viewport.drawings.setOwner(null),
            editor.onChange(() => this.sync()),
            editor.onViewChange(() => this.followView()),
            editor.onStudyDataChange(({ id, index }) => this.followData(id, index)),
            editor.onInteraction((action) => this.carryOut(action)),
            viewport.on('visibleRangeChange', () => this.reportTime()),
            viewport.on('priceScaleChange', (change) => this.reportScale(change)),
            viewport.on('paneResize', (resize) => this.reportSizes(resize))
        );
        this.sync();
        this.showWanted();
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
    }

    private removeLastPane(): void {
        this.viewport.removePane(this.panes.length - 1);
        this.panes.pop();
    }

    /** Brings the chart to the editor's layout, touching only what differs. */
    private sync(): void {
        const { layout } = this.editor;
        if (this.released || layout === this.layout) return;
        this.layout = layout;
        const moved = this.syncPanes(layout);
        for (const [index, pane] of layout.panes.entries()) this.syncPane(index, pane);
        if (moved) for (const listener of [...this.paneListeners]) listener();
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
                from = viewport.addPane(1);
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
        const range = this.editor.view.priceRanges[id] ?? scale.range;
        if (bound.drawn?.scale === scale && sameRange(bound.range, range)) return;
        bound.range = range;
        const options: PriceScaleOptions = {
            mode: scale.mode,
            range,
            fitScene: scale.fitScene ?? true,
            decimals: scale.decimals ?? this.decimals
        };
        const { format, padding, floor } = scale;
        // Named even when absent, so an option the layout no longer has goes back to its default.
        this.viewport.setPriceScale(index, { ...options, format, padding, floor });
    }

    private syncSeries(index: PaneIndex, studies: readonly Study[]): void {
        const pane = this.panes[index]!;
        const before = new Map(pane.series.map((bound) => [bound.key, bound]));
        const next: BoundSeries[] = [];
        for (const study of studies) {
            if (study.hidden) continue;
            for (const series of study.series) {
                // The kind is in the key: a series that changes it is another series on the chart.
                const key = keyOf(study, series.kind, series.id);
                const bound = before.get(key);
                before.delete(key);
                next.push(bound ? this.changeSeries(bound, study, series) : this.addSeries(index, key, study, series));
            }
        }
        for (const { handle } of before.values()) handle.handle.remove();
        pane.series = next;
        this.viewport.setSeriesOrder(
            index,
            next.map(({ handle }) => handle.handle)
        );
    }

    private addSeries(index: PaneIndex, key: string, study: Study, series: StudySeries): BoundSeries {
        const drawn = drawnSeries(study, series, this.source);
        const bound: BoundSeries = { key, study, series, style: JSON.stringify(drawn), handle: this.handleOf(index, drawn) };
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

    private changeSeries(bound: BoundSeries, study: Study, series: StudySeries): BoundSeries {
        const outputs = outputNames(bound.series);
        bound.study = study;
        bound.series = series;
        this.restyle(bound);
        if (outputNames(series) !== outputs) this.fill(bound);
        return bound;
    }

    private restyle(bound: BoundSeries): void {
        const drawn = drawnSeries(bound.study, bound.series, this.source);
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
        else fillValues(handle.handle, outputs[valueOutput(series)]);
        if (data) for (const index of data.live.keys()) this.fillBar(bound, data, index);
    }

    private fillBar({ series, handle }: BoundSeries, data: StudyData, index: number): void {
        const values = data.live.get(index);
        if (!values) throw new Error(`There is no live value at bar ${index}`);
        if (handle.kind === 'range') {
            const [first, second] = pairOf(series);
            if (first in values && second in values) handle.handle.setValue(index, values[first]!, values[second]!);
            return;
        }
        const value = values[valueOutput(series)];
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
    }

    private followView(): void {
        // A view may change with the layout it belongs to, before the layout's own change is announced.
        this.sync();
        for (const [index, pane] of this.editor.layout.panes.entries()) this.syncScale(index, pane);
        const { time } = this.editor.view;
        if (this.moving || sameTime(time, this.time)) return;
        this.wanted = time;
        this.showWanted();
    }

    /** Shows the time view asked for, once the chart has bars, and tells the editor where that came to. */
    private showWanted(): void {
        const { viewport, wanted } = this;
        if (!wanted || !viewport.visibleRange()) return;
        this.wanted = null;
        this.moving = true;
        try {
            if (wanted.kind === 'all') viewport.fitAll();
            else viewport.setVisibleRange(rangeOf(viewport, wanted));
        } finally {
            this.moving = false;
        }
        this.reportTime();
    }

    private reportTime(): void {
        if (this.moving) return;
        if (this.wanted) {
            // The chart's first bars came: what was asked for before them is shown before its next frame, and not from
            // inside its own report, which its other listeners have yet to hear.
            queueMicrotask(() => {
                if (!this.released && !this.viewport.isDestroyed()) this.showWanted();
            });
            return;
        }
        const time = timeViewOf(this.viewport);
        if (!time) return;
        this.time = time;
        this.setView({ time });
    }

    private reportScale({ pane, options }: PriceScaleChange): void {
        const bound = this.panes[pane]!;
        const { [bound.id]: _, ...others } = this.editor.view.priceRanges;
        const { range } = options;
        bound.range = range;
        this.setView({ priceRanges: range === 'auto' ? others : { ...others, [bound.id]: range } });
        // A scale sent back to `auto` goes on to the range its layout names, if it names one.
        this.syncScale(pane, this.editor.layout.panes[pane]!);
    }

    private setView(changes: { time?: ChartTimeView; priceRanges?: Record<string, Readonly<PriceRange>> }): void {
        this.moving = true;
        try {
            this.editor.dispatch({ type: 'setView', ...changes });
        } finally {
            this.moving = false;
        }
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

const isPoints = (values: StudyValues): values is { readonly points: readonly TimedValue[] } => 'points' in values;

function fillValues(handle: ValueSeriesHandle<unknown>, values: StudyValues | undefined): void {
    if (values === undefined) handle.setValues([]);
    else if (isPoints(values)) handle.setPoints(values.points);
    else handle.setValues(values);
}

function fillRange(handle: RangeSeriesHandle, [firstName, secondName]: readonly [string, string], outputs: StudyOutputs): void {
    const first = outputs[firstName];
    const second = outputs[secondName];
    if (first === undefined || second === undefined) {
        handle.setValues([], []);
        return;
    }
    if (isPoints(first) && isPoints(second)) handle.setPoints(pairedPoints(first.points, second.points));
    else if (!isPoints(first) && !isPoints(second)) handle.setValues(first, second);
    else throw new Error(`Outputs "${firstName}" and "${secondName}" are drawn as one range, so both are values or both are points`);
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

/** How near the right edge of a view may come to the newest bar and its margin and still be showing them, in slots: rounding. */
const LATEST_ROUNDING = 1e-6;

/** The right edge of a view of the newest bars: the last slot and the margin after it. */
const latestEdge = (viewport: CanvasViewportHandle): number => viewport.slotCount() - 1 + viewport.behavior().rightMargin;

/** Where the chart looks now, as times and counts of bars; null before it has any. */
function timeViewOf(viewport: CanvasViewportHandle): ChartTimeView | null {
    const range = viewport.visibleRange();
    if (!range) return null;
    if (viewport.showsAll()) return { kind: 'all' };
    const edge = latestEdge(viewport);
    const bars = edge - range.from;
    if (range.to >= edge - LATEST_ROUNDING && bars > 0) return { kind: 'latest', bars };
    return { kind: 'range', from: timeAt(viewport, range.from), to: timeAt(viewport, range.to) };
}

function rangeOf(viewport: CanvasViewportHandle, view: Exclude<ChartTimeView, { kind: 'all' }>): BarRange {
    if (view.kind === 'range') return { from: slotAt(viewport, view.from), to: slotAt(viewport, view.to) };
    const to = latestEdge(viewport);
    const now = viewport.visibleRange();
    if (!now) throw new Error('The chart has no bars to show the newest of');
    return { from: to - (view.bars ?? now.to - now.from), to };
}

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
