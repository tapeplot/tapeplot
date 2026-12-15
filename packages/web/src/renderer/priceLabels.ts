import { formatPrice, type BarSeries, type PaneContents, type PriceExtent } from '@tapeplot/core';
import { paneTicks, scaleToYFunction } from '@tapeplot/core/internal';
import { AXIS_FONT_SIZE } from './drawAxes';
import type { AxisLabel } from './frame';

/**
 * The texts on the price axis: each pane's tick labels for a frame, and the texts the axis is sized for
 * before any frame. Both write prices the way the pane's options say.
 */

/**
 * What a text on the price axis is drawn as, which decides its font and the room around it: a tick label (or the
 * crosshair's chip, which any price may be in), a level's chip, a series' chip with its dot, the last price, or the
 * change line under it.
 */
export type AxisTextKind = 'label' | 'chip' | 'seriesChip' | 'lastPrice' | 'change';

/** A text the price axis must have room for, and what it is drawn as. */
export interface AxisText {
    text: string;
    kind: AxisTextKind;
}

/** Minimum distance between a pane's tick labels, in CSS pixels. */
export const PRICE_TICK_SPACING = 44;

/**
 * A pane's tick labels at their heights; none while it has no scale or no height, and none below its floor. A pane too
 * short for the spacing to leave two labels written gets closer round ticks when two fit without overlapping (see
 * `scaleTicks`). The grid lines are drawn at these labels, so they stop at the floor too.
 */
export function paneAxisLabels(pane: PaneContents, height: number): AxisLabel[] {
    const { scale } = pane;
    if (!scale || !(height > 0)) return [];
    const toY = scaleToYFunction(scale, height);
    return paneTicks(scale, height, PRICE_TICK_SPACING, pane.options, AXIS_FONT_SIZE).map((tick) => ({
        at: toY(tick.value),
        text: tick.label
    }));
}

/**
 * The texts of the lowest and highest value of the bars and of every series, whether in view or not,
 * which the axis is sized for. A series in a band adds its values only when it shows its last value in a
 * tag, since nothing else of it reaches the axis. `candles` are the bars pane 0 draws, if any; their values are
 * sized as the last-price tag writes them when `lastPrice` is shown, and a series' as its chip when it shows one.
 */
export function extentTexts(panes: readonly PaneContents[], candles: BarSeries | null, lastPrice: boolean): AxisText[] {
    const texts: AxisText[] = [];
    const all: PriceExtent = { min: 0, max: 0 };
    for (const [index, pane] of panes.entries()) {
        const text = sizingText(pane);
        const add = (found: boolean, kind: AxisTextKind): void => {
            if (found) texts.push({ text: text(all.min), kind }, { text: text(all.max), kind });
        };
        if (index === 0 && candles) add(candles.extent(0, candles.length - 1, all), lastPrice ? 'lastPrice' : 'label');
        for (const item of pane.series) {
            if (item.kind === 'range') {
                if (item.style.band) continue;
                add(item.first.extent(0, item.first.length - 1, all), 'label');
                add(item.second.extent(0, item.second.length - 1, all), 'label');
            } else {
                const chip = item.style.lastValue?.tag === true;
                if (item.style.band && !chip) continue;
                add(item.values.extent(0, item.values.length - 1, all), chip ? 'seriesChip' : 'label');
            }
        }
    }
    return texts;
}

/** A price as the axis is sized for it: with the pane's decimals when it has no format, else as its format writes it. */
function sizingText(pane: PaneContents): (value: number) => string {
    const { options } = pane;
    return (value) => (options.format === undefined ? value.toFixed(options.decimals) : formatPrice(options, value));
}
