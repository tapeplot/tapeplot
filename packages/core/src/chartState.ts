import { deepFreeze } from './deepFreeze';
import { DrawingDocumentError, parseDrawingDocument, type DrawingDocument } from './drawingDocument';
import { readLayout, readPriceRange, readVersion, stateFailure, StateFields, type ChartLayout } from './chartLayout';
import type { UnixSeconds } from './types';
import type { PriceRange } from './viewport';

/**
 * Where a chart is looking along its time axis. It is in times and counts of bars, never in bar numbers, which change when
 * more history loads.
 */
export type ChartTimeView =
    /** Every bar, and goes on showing them all as the chart changes size. */
    | { readonly kind: 'all' }
    /** The newest `bars` bars, and follows new ones. Absent, as many bars as are in view. */
    | { readonly kind: 'latest'; readonly bars?: number }
    /** From one time to another. Either may lie outside the data. */
    | { readonly kind: 'range'; readonly from: UnixSeconds; readonly to: UnixSeconds };

/** One viewing of a chart: its place on the time axis, and the price ranges a person set by dragging. */
export interface ChartViewState {
    readonly version: 1;
    readonly time: ChartTimeView;
    /** By pane id. A pane not named is drawn as its layout says. */
    readonly priceRanges: Readonly<Record<string, Readonly<PriceRange>>>;
}

/**
 * Everything a chart can be put back from. The three parts last for different times, so a host usually saves each in its
 * own place: the layout is a person's and works on any instrument, the view is one viewing, and the drawings belong to
 * one instrument.
 */
export interface ChartState {
    readonly version: 1;
    readonly layout: ChartLayout;
    readonly view?: ChartViewState;
    readonly drawings?: DrawingDocument;
}

/** Every bar, with every pane drawn as its layout says. */
export const DEFAULT_CHART_VIEW: ChartViewState = /* @__PURE__ */ deepFreeze({
    version: 1,
    time: { kind: 'all' },
    priceRanges: {}
} as const);

const VIEW = 'a chart view';

export function readTimeView(value: unknown, path: string): ChartTimeView {
    const fields = new StateFields(value, path, VIEW);
    const kind = fields.oneOf('kind', ['all', 'latest', 'range'] as const);
    const read = (): ChartTimeView => {
        switch (kind) {
            case 'all':
                return { kind };
            case 'latest':
                return { kind, ...fields.givenNumber('bars', (bars) => (bars > 0 ? null : `must be above 0, got ${bars}`)) };
            case 'range': {
                const range = { kind, from: fields.number('from'), to: fields.number('to') } as const;
                if (!(range.to > range.from)) throw stateFailure(fields.at('to'), `must be after from, ${range.from}, got ${range.to}`);
                return range;
            }
        }
    };
    const time = read();
    fields.done();
    return time;
}

export function readPriceRanges(value: unknown, path: string): Record<string, PriceRange> {
    // Reading it as an object refuses a list or a missing value; its names are pane ids, so none is unknown.
    new StateFields(value, path, VIEW);
    const ranges: Record<string, PriceRange> = {};
    for (const [pane, range] of Object.entries(value as object)) {
        if (pane === '__proto__') throw stateFailure(path, 'has a field named __proto__');
        ranges[pane] = readPriceRange(range, `${path}.${pane}`);
    }
    return ranges;
}

function readView(value: unknown, path: string): ChartViewState {
    const fields = new StateFields(value, path, VIEW);
    const view: ChartViewState = {
        version: readVersion(fields),
        time: readTimeView(fields.raw('time'), fields.at('time')),
        priceRanges: readPriceRanges(fields.raw('priceRanges'), fields.at('priceRanges'))
    };
    fields.done();
    return deepFreeze(view);
}

/** Runs a check of drawings, reporting its errors as this document's, with `from` at the start of the path written as `to`. */
export function readingDrawings<T>(from: string, to: string, read: () => T): T {
    try {
        return read();
    } catch (error) {
        if (!(error instanceof DrawingDocumentError)) throw error;
        throw stateFailure(error.path.replace(from, to), error.message.slice(error.path.length + 1));
    }
}

/** Checks a view read from JSON and returns a frozen copy, or throws a `ChartStateError`; see `parseChartLayout`. */
export function parseChartView(value: unknown): ChartViewState {
    return readView(value, 'view');
}

/** Checks a whole chart's state read from JSON and returns it, or throws a `ChartStateError`; see `parseChartLayout`. */
export function parseChartState(value: unknown): ChartState {
    const fields = new StateFields(value, 'state', 'a chart state');
    const state: ChartState = {
        version: readVersion(fields),
        layout: readLayout(fields.raw('layout'), 'state.layout'),
        ...fields.given('view', (key) => readView(fields.raw(key), fields.at(key))),
        ...fields.given('drawings', (key) => readingDrawings('document', 'state.drawings', () => parseDrawingDocument(fields.raw(key))))
    };
    fields.done();
    return Object.freeze(state);
}
