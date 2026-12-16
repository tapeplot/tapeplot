import { applyChartCommand, isAction, parseChartCommand, type ChartAction, type ChartCommand, type ChartContents } from './chartCommands';
import { EMPTY_CHART_LAYOUT, parseChartLayout, stateFailure, type ChartLayout, type Study, type StudySeries } from './chartLayout';
import { DEFAULT_CHART_VIEW, parseChartView, type ChartState, type ChartViewState } from './chartState';
import { deepFreeze } from './deepFreeze';
import { EMPTY_DRAWING_DOCUMENT, parseDrawingDocument, type DrawingDocument } from './drawingDocument';
import type { Unsubscribe } from './types';
import { UNDO_DEPTH, UndoHistory } from './undoHistory';
import { assertPoints, assertValue, assertValues } from './valueSeries';
import type { TimedValue } from './viewport';

/** Options of a `ChartEditor`: what it starts with, which studies it takes, and the undo depth. */
export interface ChartEditorOptions {
    /** One pane with nothing but the bars when absent. */
    layout?: ChartLayout;
    /** Every bar when absent. */
    view?: ChartViewState;
    /** None when absent. */
    drawings?: DrawingDocument;
    /**
     * Says what is wrong with a study, or null for one the host can supply. It is asked about every study that is new or
     * changed, loaded ones included, so a source or a setting the host does not know is refused with its words rather than
     * shown as a study that never draws.
     */
    checkStudy?: (study: Study) => string | null;
    /** How many steps can be undone; 100 when absent. */
    historyDepth?: number;
}

/**
 * The values of one output: one per bar, value i on bar i and NaN for none, or points in time order, each placed on the bar
 * it falls in. An array is kept, not copied, so do not change it afterwards.
 */
export type StudyValues = ArrayLike<number> | { readonly points: readonly TimedValue[] };

/** A study's values, by the names its series give their outputs. */
export type StudyOutputs = Readonly<Record<string, StudyValues>>;

/** What a study is drawn from: its values as last given whole, and each bar's values changed since, by bar index. */
export interface StudyData {
    readonly outputs: StudyOutputs;
    readonly live: ReadonlyMap<number, Readonly<Record<string, number>>>;
}

/** A study whose values changed: all of them, or those at one bar. */
export interface StudyDataChange {
    readonly id: string;
    readonly index: number | null;
}

/** An action that only a chart on screen can carry out. */
export type ChartInteraction = Extract<ChartAction, { type: 'selectDrawing' | 'armTool' | 'showCrosshair' }>;

/** One step of undo: each part it changed, as it was and as it became. */
interface Step {
    readonly layout: readonly [before: ChartLayout, after: ChartLayout] | null;
    readonly drawings: readonly [before: DrawingDocument, after: DrawingDocument] | null;
}

interface StoredData {
    readonly outputs: StudyOutputs;
    readonly live: Map<number, Readonly<Record<string, number>>>;
    /** What the values were worked out from (see `recipeOf`). */
    readonly recipe: string;
}

/** Those to be told of each of something that happens, such as a change of one study's values. */
class Listeners<T> {
    protected readonly set = new Set<(value: T) => void>();

    add(listener: (value: T) => void): Unsubscribe {
        this.set.add(listener);
        return () => {
            this.set.delete(listener);
        };
    }

    get size(): number {
        return this.set.size;
    }

    /** Tells all there are now, but for one that an earlier one has taken off. */
    emit(value: T): void {
        for (const listener of [...this.set]) if (this.set.has(listener)) listener(value);
    }
}

/**
 * Those to be told the latest of something that has one value at a time. When a listener changes it again, all are told of
 * that at once, and the rest are not then told the older value, so the last one any of them hears is the one there is.
 */
class LatestListeners<T> extends Listeners<T> {
    private told = 0;

    override emit(value: T): void {
        const telling = ++this.told;
        for (const listener of [...this.set]) {
            if (telling !== this.told) return;
            if (this.set.has(listener)) listener(value);
        }
    }
}

const recipes = new WeakMap<Study, string>();

/**
 * What a study's values depend on, as text: while it is the same, values worked out before still hold. A study never
 * changes once it is in a layout, so each is written out once, and a live value costs no more than a lookup.
 */
function recipeOf(study: Study): string {
    const known = recipes.get(study);
    if (known !== undefined) return known;
    const recipe = JSON.stringify([study.source, study.params]);
    if (Object.isFrozen(study)) recipes.set(study, recipe);
    return recipe;
}

/** The outputs a series draws. */
const outputsOf = (series: StudySeries): readonly string[] => (series.kind === 'range' ? series.outputs : [series.output]);

/**
 * What one chart shows, and the one way to change it. It holds the layout, the view and the drawings, applies commands to
 * them, and keeps one undo history for the layout and the drawings together. It has no pixels and no DOM: `bindChart` of
 * `@tapeplot/web` draws it, and an agent, a server or a test can use it alone.
 *
 * The values of the studies are the host's. It gives them with `setStudyData`, and finds the studies still without any in
 * `pendingStudies`, which it reads again whenever `onChange` calls.
 */
export class ChartEditor {
    private contents: ChartContents;
    private currentView: ChartViewState;
    private readonly checkStudy: (study: Study) => string | null;
    private readonly history: UndoHistory<Step>;
    private readonly data = new Map<string, StoredData>();
    /** The studies with values that are not on the chart, but that undo or redo can bring back. */
    private away: readonly string[] = [];
    /** The answers of the getters that build one, until something they are built from changes. */
    private cachedState: ChartState | null = null;
    private cachedPending: readonly Study[] | null = null;
    private changes = 0;
    private readonly changeListeners = new LatestListeners<ChartState>();
    private readonly viewListeners = new LatestListeners<ChartViewState>();
    private readonly dataListeners = new Listeners<StudyDataChange>();
    private readonly interactionListeners = new Listeners<ChartInteraction>();

    constructor(options: ChartEditorOptions = {}) {
        this.checkStudy = options.checkStudy ?? (() => null);
        this.history = new UndoHistory(options.historyDepth ?? UNDO_DEPTH);
        this.contents = {
            layout: options.layout === undefined ? EMPTY_CHART_LAYOUT : parseChartLayout(options.layout),
            drawings: options.drawings === undefined ? EMPTY_DRAWING_DOCUMENT : parseDrawingDocument(options.drawings)
        };
        this.checkStudies(null, this.contents.layout);
        this.currentView = this.withKnownPanes(options.view === undefined ? DEFAULT_CHART_VIEW : parseChartView(options.view));
    }

    /** The layout now: a frozen object, and a new one whenever it changes. */
    get layout(): ChartLayout {
        return this.contents.layout;
    }

    /** The drawings now, a new object whenever they change. */
    get drawings(): DrawingDocument {
        return this.contents.drawings;
    }

    /** The view now. While a chart draws this editor it is the chart's, kept up to date as a person pans and zooms. */
    get view(): ChartViewState {
        return this.currentView;
    }

    /** Everything, to save as one; save the parts on their own to reuse a layout elsewhere. */
    get state(): ChartState {
        return (this.cachedState ??= Object.freeze({ version: 1, ...this.contents, view: this.currentView }));
    }

    /** A number that changes with the layout, the drawings, the history and `pendingStudies`, and not with the view. */
    get revision(): number {
        return this.changes;
    }

    /**
     * Applies a command as one step of undo, or carries out an action. It checks either as `parseChartCommand` does, and
     * throws a `ChartStateError` for one that is not valid or cannot be applied, changing nothing. A command that leaves
     * everything as it was is no step. An action for a chart on
     * screen (a selection, a tool, a crosshair) throws while no chart draws this editor, as does undoing with nothing to undo.
     */
    dispatch(message: ChartCommand | ChartAction): void {
        const checked = parseChartCommand(message);
        if (isAction(checked)) this.act(checked);
        else this.applyCommand(checked);
    }

    /**
     * Replaces the parts given with others, as opening another instrument replaces the drawings. It is not a step of undo,
     * and what could be undone of a part replaced is forgotten; steps of the other parts stay.
     */
    load(parts: { readonly layout?: ChartLayout; readonly view?: ChartViewState; readonly drawings?: DrawingDocument }): void {
        const { layout, view, drawings } = parts;
        const next: ChartContents = {
            layout: layout === undefined ? this.layout : parseChartLayout(layout),
            drawings: drawings === undefined ? this.drawings : parseDrawingDocument(drawings)
        };
        const nextView = view === undefined ? null : parseChartView(view);
        if (layout !== undefined) this.checkStudies(this.layout, next.layout);
        if (layout !== undefined || drawings !== undefined) {
            this.history.revise((step) => {
                const kept: Step = {
                    layout: layout === undefined ? step.layout : null,
                    drawings: drawings === undefined ? step.drawings : null
                };
                return kept.layout || kept.drawings ? kept : null;
            });
            this.setContents(next);
        }
        if (nextView) this.setView(nextView);
    }

    get canUndo(): boolean {
        return this.history.canUndo;
    }

    get canRedo(): boolean {
        return this.history.canRedo;
    }

    /** Takes back the latest step, of the layout or the drawings. Throws when there is none. */
    undo(): void {
        const { layout, drawings } = this.history.undone();
        this.setContents({ layout: layout?.[0] ?? this.layout, drawings: drawings?.[0] ?? this.drawings });
    }

    /** Makes the latest undone step again. Throws when there is none. */
    redo(): void {
        const { layout, drawings } = this.history.redone();
        this.setContents({ layout: layout?.[1] ?? this.layout, drawings: drawings?.[1] ?? this.drawings });
    }

    /** The study with an id, or null. */
    study(id: string): Study | null {
        for (const pane of this.layout.panes) {
            for (const study of pane.studies) if (study.id === id) return study;
        }
        return null;
    }

    /**
     * The studies shown that have no values for what they are now: new ones, and those whose `source`, `params` or outputs
     * changed since their values were given. Until they get new values, the old ones stay on the chart. The same array is
     * returned until it changes.
     */
    get pendingStudies(): readonly Study[] {
        return (this.cachedPending ??= Object.freeze(
            this.layout.panes.flatMap((pane) => pane.studies).filter((study) => !study.hidden && this.isPending(study))
        ));
    }

    /**
     * Gives a study its values, replacing any it has. Pass the study the values were worked out for, as `pendingStudies` gave
     * it: values that arrive after its `source` or `params` changed, or after it left the chart, are then out of date and are
     * not used, and this returns false. An id stands for the study as it is now. Throws, changing nothing, when an output its
     * series draw is missing or cannot be drawn: an infinite value, points out of time order, or a range between one output
     * of values and one of points.
     */
    setStudyData(study: Study | string, outputs: StudyOutputs): boolean {
        const id = typeof study === 'string' ? study : study.id;
        const current = this.study(id);
        if (!current) return false;
        const recipe = recipeOf(current);
        if (typeof study !== 'string' && recipeOf(study) !== recipe) return false;
        assertNames(current, outputs);
        for (const [name, values] of Object.entries(outputs)) assertStudyValues(id, name, values);
        const mixed = mixedRange(current, outputs);
        if (mixed)
            throw new Error(
                `Study "${id}" draws a range between "${mixed.join('" and "')}", so give both as values by bar or both as points`
            );
        this.data.set(id, { outputs: { ...outputs }, live: new Map(), recipe });
        this.cachedPending = null;
        this.changes++;
        this.dataListeners.emit({ id, index: null });
        return true;
    }

    /**
     * Sets a study's values at one bar, a live update, without giving the rest again. `values` names every output its series
     * draw. Returns false, and does nothing, for a study that is not on the chart or is pending: the values it is waiting for
     * will hold this bar's. A study that undo can bring back has missed this bar by then, so it will be pending again.
     */
    setStudyValue(id: string, index: number, values: Readonly<Record<string, number>>): boolean {
        for (const missed of this.away) this.data.delete(missed);
        this.away = [];
        const study = this.study(id);
        const stored = this.data.get(id);
        if (!study || !stored || this.isPending(study)) return false;
        if (!Number.isInteger(index) || index < 0) throw new Error(`A value is set at a whole bar index of 0 or more, got ${index}`);
        assertNames(study, values);
        for (const value of Object.values(values)) assertValue(index, value);
        stored.live.set(index, { ...values });
        this.dataListeners.emit({ id, index });
        return true;
    }

    /**
     * Forgets the values of every study, as when the chart's bars are replaced: they no longer fit, those of a study that undo
     * can bring back included. Every study shown is then pending, and is not drawn until it is given values again.
     */
    clearStudyData(): void {
        if (this.data.size === 0) return;
        const shown = [...this.data.keys()].filter((id) => this.study(id));
        this.data.clear();
        this.away = [];
        this.cachedPending = null;
        this.changes++;
        for (const id of shown) this.dataListeners.emit({ id, index: null });
    }

    /** What a study is drawn from, or null for none. A study that was removed and can come back by undo keeps its values. */
    studyData(id: string): StudyData | null {
        return this.data.get(id) ?? null;
    }

    /** Called with the state after each change of the layout, the drawings or what can be undone; not for the view. */
    onChange(listener: (state: ChartState) => void): Unsubscribe {
        return this.changeListeners.add(listener);
    }

    /** Called with each new view, on every frame of a pan or zoom. */
    onViewChange(listener: (view: ChartViewState) => void): Unsubscribe {
        return this.viewListeners.add(listener);
    }

    /** Called after a study's values change, for whatever draws them. */
    onStudyDataChange(listener: (change: StudyDataChange) => void): Unsubscribe {
        return this.dataListeners.add(listener);
    }

    /** Hands whatever draws this editor the actions it has to carry out on screen. */
    onInteraction(listener: (action: ChartInteraction) => void): Unsubscribe {
        return this.interactionListeners.add(listener);
    }

    private act(action: ChartAction): void {
        switch (action.type) {
            case 'undo':
                this.undo();
                return;
            case 'redo':
                this.redo();
                return;
            case 'setView':
                this.setView({
                    version: 1,
                    time: action.time ?? this.currentView.time,
                    priceRanges: action.priceRanges ?? this.currentView.priceRanges
                });
                return;
            default:
                if (this.interactionListeners.size === 0)
                    throw new Error(`No chart draws this editor, so nothing can carry out ${action.type}`);
                this.interactionListeners.emit(action);
        }
    }

    private applyCommand(command: ChartCommand): void {
        const before = this.contents;
        const after = applyChartCommand(before, command);
        if (after.layout === before.layout && after.drawings === before.drawings) return;
        this.checkStudies(before.layout, after.layout);
        this.history.record({
            layout: after.layout === before.layout ? null : [before.layout, after.layout],
            drawings: after.drawings === before.drawings ? null : [before.drawings, after.drawings]
        });
        this.setContents(after);
    }

    /** Asks the host about each study of `after` that `before` does not hold as it is. */
    private checkStudies(before: ChartLayout | null, after: ChartLayout): void {
        if (before === after) return;
        const known = new Set(before?.panes.flatMap((pane) => pane.studies));
        for (const [pane, { studies }] of after.panes.entries()) {
            for (const [index, study] of studies.entries()) {
                const problem = known.has(study) ? null : this.checkStudy(study);
                if (problem !== null) throw stateFailure(`layout.panes[${pane}].studies[${index}]`, `("${study.id}") ${problem}`);
            }
        }
    }

    private setContents(next: ChartContents): void {
        const before = this.layout;
        this.contents = next;
        this.cachedState = null;
        this.cachedPending = null;
        this.changes++;
        if (next.layout !== before) {
            this.forgetUnreachableData();
            this.followLayout(before, next.layout);
        }
        this.changeListeners.emit(this.state);
    }

    /** Drops the values of studies that are neither on the chart nor in a step of history that could bring them back. */
    private forgetUnreachableData(): void {
        this.away = [...this.data.keys()].filter((id) => !this.study(id));
        if (this.away.length === 0) return;
        const reachable = new Set<string>();
        const reach = (layout: ChartLayout): void => {
            for (const pane of layout.panes) for (const study of pane.studies) reachable.add(study.id);
        };
        reach(this.layout);
        for (const { layout } of this.history.steps()) layout?.forEach(reach);
        for (const id of this.away) if (!reachable.has(id)) this.data.delete(id);
        this.away = this.away.filter((id) => reachable.has(id));
    }

    /** Takes a dragged price range off a pane whose layout was given another range, and off panes that are gone. */
    private followLayout(before: ChartLayout, after: ChartLayout): void {
        const rangeOf = new Map(before.panes.map((pane) => [pane.id, JSON.stringify(pane.scale.range)]));
        const kept = Object.entries(this.currentView.priceRanges).filter(([id]) => {
            const pane = after.panes.find((other) => other.id === id);
            return pane !== undefined && (rangeOf.get(id) ?? '') === JSON.stringify(pane.scale.range);
        });
        if (kept.length < Object.keys(this.currentView.priceRanges).length)
            this.setView({ ...this.currentView, priceRanges: Object.fromEntries(kept) });
    }

    private withKnownPanes(view: ChartViewState): ChartViewState {
        const ids = new Set(this.layout.panes.map((pane) => pane.id));
        const known = Object.entries(view.priceRanges).filter(([id]) => ids.has(id));
        return known.length === Object.keys(view.priceRanges).length ? view : { ...view, priceRanges: Object.fromEntries(known) };
    }

    private setView(view: ChartViewState): void {
        const next = this.withKnownPanes(view);
        if (JSON.stringify(next) === JSON.stringify(this.currentView)) return;
        this.currentView = deepFreeze(next);
        this.cachedState = null;
        this.viewListeners.emit(this.currentView);
    }

    private isPending(study: Study): boolean {
        if (study.series.length === 0) return false;
        const stored = this.data.get(study.id);
        return (
            !stored ||
            stored.recipe !== recipeOf(study) ||
            mixedRange(study, stored.outputs) !== null ||
            study.series.some((series) => outputsOf(series).some((name) => !Object.hasOwn(stored.outputs, name)))
        );
    }
}

/** Throws unless `given` names every output the study's series draw. */
function assertNames(study: Study, given: object): void {
    for (const series of study.series) {
        for (const name of outputsOf(series)) {
            if (!Object.hasOwn(given, name))
                throw new Error(
                    `Study "${study.id}" draws its output "${name}", which is not among those given: ${Object.keys(given).join(', ') || 'none'}`
                );
        }
    }
}

/** Throws unless a chart can draw these values: none infinite, and points in time order. */
function assertStudyValues(id: string, name: string, values: StudyValues): void {
    try {
        if ('points' in values) assertPoints(values.points);
        else assertValues(values);
    } catch (error) {
        throw new Error(`Output "${name}" of study "${id}" cannot be drawn: ${(error as Error).message}`, { cause: error });
    }
}

/** The outputs of the first range of the study that has one by bar and the other as points, which cannot be drawn together; null for none. */
function mixedRange(study: Study, outputs: StudyOutputs): readonly [string, string] | null {
    const isPoints = (name: string): boolean | null => {
        const values = Object.hasOwn(outputs, name) ? outputs[name] : undefined;
        return values === undefined ? null : 'points' in values;
    };
    for (const series of study.series) {
        if (series.kind !== 'range') continue;
        const [first, second] = series.outputs.map(isPoints);
        if (first !== null && second !== null && first !== second) return series.outputs;
    }
    return null;
}
