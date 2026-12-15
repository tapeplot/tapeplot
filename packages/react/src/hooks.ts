import type { BarRange, CrosshairMark, ItemHover, PaneIndex, PanedViewportEvents, UnixSeconds, Unsubscribe } from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';
import { useCallback, useEffectEvent, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useChartController, usePaneController } from './context';
import type { ChartController, Crosshair, PaneBox, PaneController, PanePoint } from './controllers';
import { sameContent } from './util';

/**
 * A value read from the chart that changes as it draws, such as where a pane is. The component re-renders
 * only when the value's content changes, not on every frame. On the server, and before the chart has a
 * viewport, it is null.
 */
function useChartValue<T>(subscribe: (listener: () => void) => Unsubscribe, read: () => T | null): T | null {
    // The last value handed to React, so an equal value read again is the same object and causes no render.
    const cache = useRef<{ value: T | null } | null>(null);
    const getSnapshot = (): T | null => {
        const next = read();
        const previous = cache.current;
        if (previous && sameContent(previous.value, next)) return previous.value;
        cache.current = { value: next };
        return next;
    };
    return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}

const serverSnapshot = (): null => null;

/** Subscribes to every change of what the hooks read about a chart. */
function useLayoutSubscription(chart: ChartController): (listener: () => void) => Unsubscribe {
    return useCallback((listener: () => void) => chart.onLayout(listener), [chart]);
}

/**
 * The chart's viewport, for anything the components do not cover; null before it is made and on the
 * server. A viewport made again (a creation-time prop changed) is a new object, and this returns it.
 */
export function useViewport(): CanvasViewportHandle | null {
    const chart = useChartController('useViewport');
    return useSyncExternalStore(useLayoutSubscription(chart), () => chart.viewport, serverSnapshot);
}

/**
 * Calls `handler` for each event of this kind the chart reports, across every viewport the chart has.
 * The latest handler is always the one called, so it may be written inline; it does not re-subscribe.
 */
export function useChartEvent<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): void {
    const chart = useChartController('useChartEvent');
    const onEvent = useEffectEvent(handler);
    useLayoutEffect(() => chart.on(event, (payload) => onEvent(payload)), [chart, event]);
}

/** The visible bar range, kept up to date through pan, zoom, resize and new bars; null before there are bars. */
export function useVisibleRange(): BarRange | null {
    const chart = useChartController('useVisibleRange');
    return useChartValue(useLayoutSubscription(chart), () => chart.visibleRange());
}

/**
 * Where the chart's own crosshair is, from the pointer or the keyboard; null while it has none. Only the
 * components that call this re-render as the pointer moves: the chart and its series do not.
 */
export function useCrosshair(): Crosshair | null {
    const chart = useChartController('useCrosshair');
    return useSyncExternalStore(useEventSubscription(chart, 'pointerMove'), () => chart.crosshair, serverSnapshot);
}

/**
 * The time the chart shows a crosshair at, with its bar index and where it came from: the chart's own pointer
 * or keyboard, or a linked chart (`source: 'link'`, through `<LinkedCharts>` or `showCrosshairAt`). Null while
 * the chart draws none, including while a linked time's bar is out of view. It follows the frames drawn, so it
 * agrees with the line on screen, and reading it never sends anything back to a linked chart.
 */
export function useCrosshairTime(): CrosshairMark | null {
    const chart = useChartController('useCrosshairTime');
    return useChartValue(useEventSubscription(chart, 'crosshairChange'), () => chart.crosshairMark);
}

/**
 * The scene item or level line with an id under the pointer, and the pane it is in; null when there is none.
 * While any component calls this, the chart looks for items as the pointer moves; it does not otherwise.
 */
export function useHoveredItem(): ItemHover | null {
    const chart = useChartController('useHoveredItem');
    return useChartValue(useEventSubscription(chart, 'itemHover'), () => chart.hoveredItem);
}

/** Subscribes to one of the chart's events, and to the viewport coming and going, which resets what it reports. */
function useEventSubscription(chart: ChartController, event: keyof PanedViewportEvents): (listener: () => void) => Unsubscribe {
    return useCallback(
        (listener: () => void) => {
            const events = chart.on(event, listener);
            const layout = chart.onLayout(listener);
            return () => {
                events();
                layout();
            };
        },
        [chart, event]
    );
}

/** The index of the pane this is called in; it changes as panes above it come and go. Null while the pane is not on the chart. */
export function usePaneIndex(): PaneIndex | null {
    const chart = useChartController('usePaneIndex');
    const pane = usePaneController('usePaneIndex');
    return useChartValue(useLayoutSubscription(chart), () => chart.paneIndex(pane));
}

/**
 * A time and a price as a position in the pane this is called in, in CSS pixels from the pane's top left
 * corner, which is where the pane's own HTML children are placed from. It follows pan, zoom, resize and
 * the scale fitting to new data, moving in the same frame as the chart. Null while the pane has no bars
 * or no price scale.
 */
export function usePanePoint(time: UnixSeconds, price: number): PanePoint | null {
    const chart = useChartController('usePanePoint');
    const pane = usePaneController('usePanePoint');
    return useChartValue(useLayoutSubscription(chart), () => chart.panePoint(pane, time, price));
}

/** Where a pane is on the chart, for placing its HTML children over it. */
export function usePaneBox(chart: ChartController, pane: PaneController): PaneBox | null {
    return useChartValue(useLayoutSubscription(chart), () => chart.paneBox(pane));
}

/**
 * Where every pane of the chart is, top to bottom, the panes a host added to the viewport itself included: for HTML
 * placed over panes no `<Pane>` stands for. Null before the chart has a viewport.
 */
export function usePaneBoxes(): PaneBox[] | null {
    const chart = useChartController('usePaneBoxes');
    return useChartValue(useLayoutSubscription(chart), () => {
        const viewport = chart.viewport;
        if (!viewport) return null;
        return viewport.paneSizes().map(({ width, height }, index) => ({ top: viewport.paneTop(index), width, height }));
    });
}

/**
 * A bar index and value in pane `pane` as a position from the main pane's top-left corner, so HTML in `<MainPane>` can
 * stand at a point of any pane, with the height of the panes from the main pane's top to the bottom of the last. Null
 * while the pane has no layout or no price scale.
 */
export function useStackPoint(pane: PaneIndex, index: number, price: number): { x: number; y: number; stackHeight: number } | null {
    const chart = useChartController('useStackPoint');
    return useChartValue(useLayoutSubscription(chart), () => {
        const viewport = chart.viewport;
        if (!viewport) return null;
        const sizes = viewport.paneSizes();
        const lastIndex = sizes.length - 1;
        if (pane > lastIndex) return null;
        const coordinates = viewport.coordinates(pane);
        const x = coordinates.indexToX(index);
        const y = coordinates.priceToY(price);
        if (x === null || y === null) return null;
        const top = viewport.paneTop(0);
        return { x, y: viewport.paneTop(pane) - top + y, stackHeight: viewport.paneTop(lastIndex) + sizes[lastIndex]!.height - top };
    });
}
