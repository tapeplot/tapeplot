import type {
    AreaStyle,
    HistogramStyle,
    LevelLine,
    LineSeriesStyle,
    PaneIndex,
    RangeSeriesHandle,
    RangeStyle,
    Scene,
    SeriesHandle,
    TimedRange,
    TimedValue,
    Unsubscribe,
    ValueSeriesHandle
} from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';
import { SourceBinding, type ItemKind } from './controllers';
import { RangeFeed, ValueFeed, type FeedRunner, type RangeValues } from './feeds';
import { atomically, sameContent } from './util';

/** Where a line, area or histogram series' values come from: exactly one of the two. */
interface ValueData {
    /** One value per bar, value i on bar i, or a feed of them. An array is compared by identity, so keep it in state or a memo. */
    values?: ArrayLike<number> | ValueFeed;
    /** Time-stamped values, each on the bar it falls in, placed again whenever the bars are replaced. Compared by identity. */
    points?: readonly TimedValue[];
}

/** Where a range series' values come from: exactly one of the two. */
interface RangeData {
    /** Both lines of values, or a feed of them. The pair is compared by the identity of its two arrays, so it may be written inline. */
    values?: RangeValues | RangeFeed;
    /** Time-stamped pairs, placed as `points` are. Compared by identity. */
    points?: readonly TimedRange[];
}

/** A series as its component passes it on: the style, and where its values come from. */
export interface SeriesItemProps<TStyle, TData> {
    style: TStyle;
    data: TData;
}

/** How one shape of series data reaches a series handle. */
interface DataBinding<THandle, TData> {
    readonly same: (a: TData, b: TData) => boolean;
    readonly connect: (handle: THandle, data: TData, run: FeedRunner) => Unsubscribe | null;
}

/**
 * The one way every series kind is added, updated and removed. Only the method that adds it and the shape
 * of its data differ between a line, an area, a histogram and a range.
 */
function seriesKind<TStyle, THandle extends SeriesHandle<TStyle>, TData>(
    add: (viewport: CanvasViewportHandle, pane: PaneIndex, style: TStyle) => THandle,
    data: DataBinding<THandle, TData>
): ItemKind<SeriesItemProps<TStyle, TData>> {
    return (place, props) => {
        const handle = add(place.viewport, place.pane(), props.style);
        const binding = new SourceBinding(handle, data.connect, data.same, place.run);
        atomically(
            () => binding.set(props.data),
            () => handle.remove()
        );
        let style = props.style;
        return {
            series: handle,
            update(next) {
                if (!sameContent(style, next.style)) {
                    handle.setStyle(next.style);
                    style = next.style;
                }
                binding.set(next.data);
            },
            release: () => binding.dispose(),
            remove: () => handle.remove()
        };
    };
}

const MISSING_DATA = 'A series takes its data from either `values` or `points`; give exactly one';

const valueData: DataBinding<ValueSeriesHandle<unknown>, ValueData> = {
    same: (a, b) => a.values === b.values && a.points === b.points,
    connect: (handle, { values, points }, run) => {
        if (points !== undefined) {
            if (values !== undefined) throw new Error(MISSING_DATA);
            handle.setPoints(points);
            return null;
        }
        if (values === undefined) throw new Error(MISSING_DATA);
        if (values instanceof ValueFeed) return values.connect(handle, run);
        handle.setValues(values);
        return null;
    }
};

const rangeData: DataBinding<RangeSeriesHandle, RangeData> = {
    same: (a, b) => a.points === b.points && sameRangeValues(a.values, b.values),
    connect: (handle, { values, points }, run) => {
        if (points !== undefined) {
            if (values !== undefined) throw new Error(MISSING_DATA);
            handle.setPoints(points);
            return null;
        }
        if (values === undefined) throw new Error(MISSING_DATA);
        if (values instanceof RangeFeed) return values.connect(handle, run);
        handle.setValues(values.first, values.second);
        return null;
    }
};

/** A pair written inline is the same pair while both of its arrays are. */
function sameRangeValues(a: RangeData['values'], b: RangeData['values']): boolean {
    if (a === b) return true;
    if (a === undefined || b === undefined || a instanceof RangeFeed || b instanceof RangeFeed) return false;
    return a.first === b.first && a.second === b.second;
}

export const lineKind = seriesKind((viewport, pane, style: LineSeriesStyle) => viewport.addLine(pane, style), valueData);
export const areaKind = seriesKind((viewport, pane, style: AreaStyle) => viewport.addArea(pane, style), valueData);
export const histogramKind = seriesKind((viewport, pane, style: HistogramStyle) => viewport.addHistogram(pane, style), valueData);
export const rangeKind = seriesKind((viewport, pane, style: RangeStyle) => viewport.addRange(pane, style), rangeData);

export const levelKind: ItemKind<LevelLine> = (place, level) => {
    const handle = place.viewport.addLevel(place.pane(), level);
    let current = level;
    return {
        series: null,
        update(next) {
            if (sameContent(current, next)) return;
            handle.update(next);
            current = next;
        },
        release() {},
        remove: () => handle.remove()
    };
};

/** A scene is compared by identity: build it with `buildScene` in a memo, as it can hold many items. */
export const sceneKind: ItemKind<Scene | null> = (place, scene) => {
    place.viewport.setScene(place.pane(), scene);
    let current = scene;
    return {
        series: null,
        update(next) {
            if (next === current) return;
            place.viewport.setScene(place.pane(), next);
            current = next;
        },
        release() {},
        remove: () => place.viewport.setScene(place.pane(), null)
    };
};
