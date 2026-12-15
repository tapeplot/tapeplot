import { viewRange, type PaneStack } from '@tapeplot/core/internal';
import type { TimeView } from '@tapeplot/core';
import type { ChartGeometry } from './chartGeometry';
import type { ChartView } from './chartView';
import { settledOverlays, type OverlayAxis } from './paneOverlays';
import type { LastPrice, SettledLayout } from './settledLayout';

/** What settling a chart's layout reads and changes: its panes, where they are, its axis's width and its view. */
interface SettleParts {
    panes: PaneStack;
    geometry: ChartGeometry;
    layout: SettledLayout;
    timeView: ChartView;
    /** The time axis as the overlays read it, for a view. */
    overlayAxis: (view: TimeView) => OverlayAxis;
    lastPrice: LastPrice | null;
}

/**
 * Brings every pane's scale and labels, and the width of the price axis, up to date with the data, the view and the
 * size, for a chart whose view is `view`. Every viewport settles this way, on a screen or off it.
 *
 * The price axis is as wide as its longest label, and the panes take the rest. A wider axis narrows the panes, which
 * can change the labels, so the layout is settled in two passes.
 */
export function settleLayout(parts: SettleParts, view: TimeView): void {
    const { panes, geometry, layout, timeView, lastPrice } = parts;
    let current = view;
    for (let pass = 0; pass < 2; pass++) {
        panes.fit(viewRange(current, geometry.paneWidth()));
        const overlays = settledOverlays(panes.panes, geometry.boxes(), parts.overlayAxis(current), lastPrice);
        layout.keep(overlays);
        const needed = layout.widthFor(overlays.texts);
        if (needed <= layout.own) break;
        const paneBefore = geometry.paneWidth();
        layout.own = needed;
        // A floor at least as wide as the texts need leaves the panes, and so the labels just laid out, as they were.
        if (geometry.paneWidth() === paneBefore) break;
        // The panes just got narrower: a held fit stays the fit of them; any other view keeps its right edge.
        timeView.followWidth(paneBefore, 'rightEdge');
        current = timeView.current ?? current;
    }
}
