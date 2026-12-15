import { indexToX, scaleToPrice, scaleToY, xToIndex } from '@tapeplot/core/internal';
import type { PaneCoordinates, PaneSize, PriceScale, TimeView } from '@tapeplot/core';

/** What a pane's coordinates read, each time they are asked, so they follow the view and the scale as they change. */
interface CoordinateSource {
    /** The view now; null before there are slots. */
    view(): TimeView | null;
    /** The pane's height and scale now; null while it has no scale or no height. */
    scaled(): { height: number; scale: PriceScale } | null;
    size(): PaneSize;
}

/** Converts between data and a pane's CSS pixels, reading the view and the scale on every call. */
export function paneCoordinates(source: CoordinateSource): PaneCoordinates {
    return {
        indexToX: (index) => {
            const view = source.view();
            return view ? indexToX(view, index) : null;
        },
        xToIndex: (x) => {
            const view = source.view();
            return view ? xToIndex(view, x) : null;
        },
        priceToY: (price) => {
            const pane = source.scaled();
            return pane ? scaleToY(pane.scale, pane.height, price) : null;
        },
        yToPrice: (y) => {
            const pane = source.scaled();
            return pane ? scaleToPrice(pane.scale, pane.height, y) : null;
        },
        slotWidth: () => source.view()?.slotWidth ?? null,
        size: () => source.size()
    };
}
