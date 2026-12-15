import { columnBars, type BarSpan } from '@tapeplot/core/internal';
import type { BarSeries, PriceExtent } from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import type { ChartTheme } from '../theme/tokens';
import { addDeviceRect, candleWidths, columnLeft, type PaneGeometry } from './paneGeometry';

/** Reused from frame to frame; drawing is single-threaded within one realm, so one of each is enough. */
const span: BarSpan = { first: 0, last: 0 };
const extent: PriceExtent = { min: 0, max: 0 };

/**
 * Whether the bars of a pixel column read as rising: the last one closed at or above where the first
 * one opened. The dense forms of candles and of histograms colored by bar direction both use it.
 */
const columnRising = (bars: BarSeries, first: number, last: number): boolean => bars.close[last]! >= bars.open[first]!;

/**
 * Draws the bars as candles, or as one vertical line per pixel column once bars are narrower than
 * a device pixel. In the second form the work depends on the width of the pane, not on how many
 * bars are in view.
 */
export function drawBars(ctx: DrawContext, bars: BarSeries, geometry: PaneGeometry, theme: ChartTheme): void {
    const count = bars.length;
    if (count === 0) return;
    const { ratio, yOf, spacing, view } = geometry;
    const rising = new Path2D();
    const falling = new Path2D();

    if (geometry.dense) {
        for (let column = 0; column < geometry.columns; column++) {
            if (!columnBars(view.from, spacing, column, count, span) || !bars.extent(span.first, span.last, extent)) continue;
            const path = columnRising(bars, span.first, span.last) ? rising : falling;
            addDeviceRect(path, ratio, column, yOf(extent.max), 1, yOf(extent.min));
        }
    } else {
        const first = Math.max(0, geometry.first);
        const last = Math.min(count - 1, geometry.last);
        const { body, wick } = candleWidths(spacing, ratio);
        for (let i = first; i <= last; i++) {
            const open = bars.open[i]!;
            const close = bars.close[i]!;
            const path = close >= open ? rising : falling;
            const left = columnLeft(geometry, i, body);
            addDeviceRect(path, ratio, left + (body - wick) / 2, yOf(bars.high[i]!), wick, yOf(bars.low[i]!));
            if (body > wick) addDeviceRect(path, ratio, left, yOf(Math.max(open, close)), body, yOf(Math.min(open, close)));
        }
    }
    ctx.fillStyle = theme.up;
    ctx.fill(rising);
    ctx.fillStyle = theme.down;
    ctx.fill(falling);
}
