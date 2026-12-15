import { indexToX, scaleToYFunction, type SeriesBox } from '@tapeplot/core/internal';
import type { TimeView } from '@tapeplot/core';

/**
 * How one pane maps data to device pixels for one frame. Everything that draws bars or series in a
 * pane reads it, so they all agree on where a bar and a price fall and which form they draw.
 *
 * Positions are worked out in whole device pixels and drawn in CSS pixels (device pixels over the
 * pixel ratio), which is what keeps edges sharp at any pixel density.
 */
export interface PaneGeometry {
    /** Device pixels per CSS pixel. */
    ratio: number;
    view: TimeView;
    /** Size of the pane in CSS pixels. */
    width: number;
    height: number;
    /** The y of a price in device pixels from the top of the pane, rounded to a whole pixel. Unchecked: see `scaleToYFunction`. */
    yOf: (price: number) => number;
    /** The y, in device pixels from the top of the pane, that an area without a base fills down to. */
    floor: number;
    /** Width of one bar in device pixels. */
    spacing: number;
    /**
     * True when bars are narrower than a device pixel. Each pixel column is then drawn as one mark
     * summing up its bars, so the cost follows the width of the pane rather than the bars in view.
     */
    dense: boolean;
    /** Device pixel columns across the pane, for the dense form. */
    columns: number;
    /** The bars whose slots touch the pane, for the exact form. Not clipped to the data. */
    first: number;
    last: number;
}

export function paneGeometry(view: TimeView, width: number, height: number, ratio: number, toY: (price: number) => number): PaneGeometry {
    const spacing = view.slotWidth * ratio;
    return {
        ratio,
        view,
        width,
        height,
        yOf: (price) => Math.round(toY(price) * ratio),
        floor: Math.round(height * ratio),
        spacing,
        dense: spacing < 1,
        columns: Math.ceil(width * ratio),
        first: Math.ceil(view.from - 0.5),
        last: Math.floor(view.from + width / view.slotWidth + 0.5)
    };
}

/**
 * The geometry of a series drawn in a band of the pane, on its own scale: prices fall within the band, and
 * an area without a base fills down to the band's bottom. Everything across the pane is as for the pane.
 */
export function bandGeometry(geometry: PaneGeometry, box: SeriesBox): PaneGeometry {
    const toY = scaleToYFunction(box.scale, box.height);
    const { ratio } = geometry;
    const { top } = box;
    return { ...geometry, yOf: (price) => Math.round((top + toY(price)) * ratio), floor: Math.round((top + box.height) * ratio) };
}

/** The center of bar `index` in whole device pixels. */
export const barX = (geometry: PaneGeometry, index: number): number => Math.round(indexToX(geometry.view, index) * geometry.ratio);

/** The left edge, in device pixels, of a column `width` device pixels wide centered on bar `index`: a candle body or a histogram column. */
export const columnLeft = (geometry: PaneGeometry, index: number, width: number): number =>
    Math.round(indexToX(geometry.view, index) * geometry.ratio - width / 2);

/**
 * Widths of a candle's body and wick, in device pixels, for a bar `spacing` device pixels wide.
 * Histogram columns take the body width, so they line up with the candles above them.
 */
export function candleWidths(spacing: number, ratio: number): { body: number; wick: number } {
    const wick = Math.max(1, Math.floor(ratio));
    let body = Math.max(1, Math.floor(spacing * 0.72));
    // Body and wick must share a center, so their widths differ by an even number of pixels.
    if (body > wick && (body - wick) % 2 === 1) body--;
    return { body, wick };
}

/** Adds a rectangle given in device pixels, at least one pixel tall, to a path drawn in CSS pixels. */
export function addDeviceRect(path: Path2D, ratio: number, x: number, top: number, width: number, bottom: number): void {
    path.rect(x / ratio, top / ratio, width / ratio, Math.max(1, bottom - top) / ratio);
}

/** A line width in whole device pixels, never below one. */
export const deviceLineWidth = (width: number, ratio: number): number => Math.max(1, Math.round(width * ratio));
