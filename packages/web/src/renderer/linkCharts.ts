import { carryIndex } from '@tapeplot/core/internal';
import type { BarRange, PanedViewport, Unsubscribe } from '@tapeplot/core';
import { SharedAxisWidth } from './sharedAxisWidth';

/** Options of `linkCharts`. */
export interface LinkChartsOptions {
    /**
     * Also keeps the visible time range the same on every chart, starting from the first chart's. Bars
     * are matched one to one by their open times, so this is for charts of one bar interval; charts of
     * different intervals share the crosshair only. Defaults to false.
     */
    visibleRange?: boolean;
    /**
     * Also gives every chart's price axis one width, the widest any of them needs, so that charts as wide as each
     * other that show the same range of time put each time at the same x (see `setMinPriceAxisWidth`). A chart
     * that comes to need more widens the others after its next frame, and they settle within a frame or two.
     * Undoing the link gives each chart back the width it needs itself. Defaults to false.
     */
    sharePriceAxisWidth?: boolean;
}

/**
 * Links charts so that the time under the pointer on one is marked on all the others, and leaving one
 * clears the mark on the others. Charts of different bar intervals link too: each marks the bar that
 * contains the time, so a five-minute chart marks its 09:35 bar while a one-minute chart points at 09:37.
 * The keyboard crosshair is reported as a pointer is, so it is followed as well.
 *
 * A mark set from outside never emits `pointerMove`, so the charts cannot echo each other.
 *
 * Returns a function that undoes the link and clears the marks it left. Undo the link before destroying
 * any of the charts; a destroyed chart throws when a linked one reaches it.
 */
export function linkCharts<TFrame>(viewports: readonly PanedViewport<TFrame>[], options: LinkChartsOptions = {}): () => void {
    if (viewports.length < 2) throw new Error(`Linking needs at least two charts, got ${viewports.length}`);
    if (new Set(viewports).size !== viewports.length) throw new Error('A chart was given more than once; each chart is linked once');
    const subscriptions: Unsubscribe[] = [];
    /** Set while one chart's range is being copied to the others, so their own range events are not copied back. */
    let copying = false;
    const copyRange = (source: PanedViewport<TFrame>, range: BarRange): void => {
        if (copying) return;
        copying = true;
        try {
            for (const other of viewports) {
                if (other === source) continue;
                const from = carryIndex(range.from, source, other);
                const to = carryIndex(range.to, source, other);
                // A chart without bars yet has no range to set; it takes one on the next change after it has some.
                // When the other chart lacks the bars in view, the range can fold into one of its slots, which
                // no view can show; it then keeps its range until the next change.
                if (from !== null && to !== null && to > from) other.setVisibleRange({ from, to });
            }
        } finally {
            copying = false;
        }
    };

    for (const source of viewports) {
        subscriptions.push(
            source.on('pointerMove', (event) => {
                for (const other of viewports) {
                    if (other === source) continue;
                    if (event === null) {
                        other.clearCrosshair();
                        continue;
                    }
                    const time = source.indexToTime(Math.round(event.index));
                    if (time === null) throw new Error(`A chart reported the pointer at bar ${event.index} but has no bars`);
                    other.showCrosshairAt(time);
                }
            })
        );
        if (options.visibleRange) subscriptions.push(source.on('visibleRangeChange', (range) => copyRange(source, range)));
    }
    const first = viewports[0]!;
    const range = first.visibleRange();
    if (options.visibleRange && range) copyRange(first, range);

    const axis = options.sharePriceAxisWidth ? shareAxisWidth(viewports, subscriptions) : null;

    let linked = true;
    return () => {
        if (!linked) return;
        linked = false;
        for (const unsubscribe of subscriptions) unsubscribe();
        for (const viewport of viewports) viewport.clearCrosshair();
        axis?.dissolve();
    };
}

/** Gives the charts one price axis width from now on, following each chart's need as it reports it. */
function shareAxisWidth<TFrame>(
    viewports: readonly PanedViewport<TFrame>[],
    subscriptions: Unsubscribe[]
): SharedAxisWidth<PanedViewport<TFrame>> {
    const axis = new SharedAxisWidth<PanedViewport<TFrame>>((viewport, width) => viewport.setMinPriceAxisWidth(width));
    for (const viewport of viewports) {
        axis.need(viewport, viewport.neededPriceAxisWidth());
        subscriptions.push(viewport.on('neededPriceAxisWidthChange', (width) => axis.need(viewport, width)));
    }
    return axis;
}
