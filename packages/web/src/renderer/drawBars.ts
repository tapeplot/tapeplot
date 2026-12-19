import { columnBars, type BarSpan } from '@tapeplot/core/internal';
import type { BarSeries, BarStyle, PriceExtent } from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import type { ChartTheme } from '../theme/tokens';
import { addDeviceRect, candleWidths, columnLeft, type PaneGeometry } from './paneGeometry';

/** Reused from frame to frame; drawing is single-threaded within one realm, so one of each is enough. */
const span: BarSpan = { first: 0, last: 0 };
const extent: PriceExtent = { min: 0, max: 0 };

/** A bar or column takes its color from the open, or for hollow candles from the close before it, even off screen. */
export function barRising(bars: BarSeries, first: number, last: number, style: BarStyle = 'candles'): boolean {
    const reference = style === 'hollowCandles' && first > 0 ? bars.close[first - 1]! : bars.open[first]!;
    return bars.close[last]! >= reference;
}

/**
 * Draws the bars in the chosen style, or as one vertical line per pixel column once bars are narrower than
 * a device pixel. In the second form the work depends on the width of the pane, not on how many
 * bars are in view.
 */
export function drawBars(ctx: DrawContext, bars: BarSeries, geometry: PaneGeometry, theme: ChartTheme, style: BarStyle = 'candles'): void {
    const count = bars.length;
    if (count === 0) return;
    const { ratio, yOf, spacing, view } = geometry;
    const rising = new Path2D();
    const falling = new Path2D();

    if (geometry.dense) {
        for (let column = 0; column < geometry.columns; column++) {
            if (!columnBars(view.from, spacing, column, count, span) || !bars.extent(span.first, span.last, extent)) continue;
            const path = barRising(bars, span.first, span.last, style) ? rising : falling;
            addDeviceRect(path, ratio, column, yOf(extent.max), 1, yOf(extent.min));
        }
    } else {
        const first = Math.max(0, geometry.first);
        const last = Math.min(count - 1, geometry.last);
        const { body, wick } = candleWidths(spacing, ratio);
        const stroke = style === 'candles' ? wick : Math.min(body, wick);
        const arm = (body - stroke) / 2;
        for (let i = first; i <= last; i++) {
            const path = barRising(bars, i, i, style) ? rising : falling;
            const left = columnLeft(geometry, i, body);
            const center = left + arm;
            const high = yOf(bars.high[i]!);
            const low = yOf(bars.low[i]!);
            if (arm <= 0) {
                addDeviceRect(path, ratio, center, high, stroke, low);
                continue;
            }
            const open = yOf(bars.open[i]!);
            const close = yOf(bars.close[i]!);
            if (style === 'ohlc') {
                // The open tick points left and the close tick right. Both meet the stem, even at the low.
                const offset = Math.floor(stroke / 2);
                addDeviceRect(path, ratio, center, high, stroke, low);
                addDeviceRect(path, ratio, left, open - offset, arm + stroke, open - offset + stroke);
                addDeviceRect(path, ratio, center, close - offset, arm + stroke, close - offset + stroke);
            } else if (style === 'hollowCandles' && body > 2 * stroke && open - close > 2 * stroke) {
                // Split the wick so the background, grid and any series behind the candle show through.
                if (high < close) addDeviceRect(path, ratio, center, high, stroke, close);
                if (low > open) addDeviceRect(path, ratio, center, open, stroke, low);
                addDeviceRect(path, ratio, left, close, body, close + stroke);
                addDeviceRect(path, ratio, left, open - stroke, body, open);
                addDeviceRect(path, ratio, left, close, stroke, open);
                addDeviceRect(path, ratio, left + body - stroke, close, stroke, open);
            } else {
                addDeviceRect(path, ratio, center, high, stroke, low);
                addDeviceRect(path, ratio, left, Math.min(open, close), body, Math.max(open, close));
            }
        }
    }
    ctx.fillStyle = theme.up;
    ctx.fill(rising);
    ctx.fillStyle = theme.down;
    ctx.fill(falling);
}
