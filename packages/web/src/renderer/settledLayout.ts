import type { BarSeries, BarStyle, LastPriceChange, LastPriceDisplay, PaneContents, SceneLabels } from '@tapeplot/core';
import type { PaneBox } from '@tapeplot/core/internal';
import type { MeasureContext } from '../scene/textMeasure';
import { CHROME } from '../theme/tokens';
import { AXIS_FONT_SIZE } from './drawAxes';
import { barRising } from './drawBars';
import type { AxisLabel, FrameLevel, FramePane, FrameSeriesTag } from './frame';
import { frameCrosshairDots, lastPriceChangeText, type SettledOverlays } from './paneOverlays';
import { extentTexts, type AxisText, type AxisTextKind } from './priceLabels';

/** The narrowest the price axis is, in CSS pixels. */
const MIN_PRICE_AXIS_WIDTH = 56;

/** Room either side of a chip on the axis: from the pane to the chip, and from the chip to the chart's edge. */
const CHIP_MARGINS = CHROME.chipInset * 2;
/**
 * How each kind of text on the price axis is set, and the room it needs besides its own width: a tick label's room is
 * that of the crosshair's chip, which may hold any price; a chip's is its text inset and as much again after the
 * text, and its margins; the last price and its change line start after the notch and keep the same room after them.
 */
const AXIS_TEXT_SETTING: Readonly<Record<AxisTextKind, { font: string; room: number }>> = {
    label: { font: `500 ${AXIS_FONT_SIZE}px`, room: CHROME.plainChipTextInset * 2 + CHIP_MARGINS },
    chip: { font: `${AXIS_FONT_SIZE}px`, room: CHROME.plainChipTextInset * 2 + CHIP_MARGINS },
    seriesChip: { font: `${AXIS_FONT_SIZE}px`, room: CHROME.chipTextInset + CHROME.plainChipTextInset + CHIP_MARGINS },
    lastPrice: { font: `700 ${CHROME.tagFontSize}px`, room: CHROME.tagTextInset + CHROME.plainChipTextInset },
    change: { font: `500 ${CHROME.tagChangeFontSize}px`, room: CHROME.tagTextInset + CHROME.plainChipTextInset }
};

/** The last close as pane 0 shows it. */
export interface LastPrice {
    price: number;
    rising: boolean;
    /** Whether a line runs across the pane as well as the tag. */
    line: boolean;
    /** The close of the bar before the last, which the change line is worked out from; null for a single bar. */
    previous: number | null;
    /** What the tag's second line shows. */
    change: LastPriceChange;
}

/** The last close as pane 0 shows it, or null when `display` hides it or there are no bars. */
export function lastPriceOf(
    candles: BarSeries | null,
    display: LastPriceDisplay,
    change: LastPriceChange,
    barStyle?: BarStyle
): LastPrice | null {
    if (!candles || candles.length === 0 || display === 'none') return null;
    const last = candles.length - 1;
    const price = candles.close[last]!;
    return {
        price,
        rising: barRising(candles, last, last, barStyle),
        line: display === 'lineAndTag',
        previous: last > 0 ? candles.close[last - 1]! : null,
        change
    };
}

/**
 * The texts the axis is sized for when the bars or the panes change: the extremes of the bars and every series
 * (`extentTexts`), and the last-price tag's change line, written as the tag will write it, which depends on the last two
 * closes and pane 0's format but not on the view.
 */
export function measuredTexts(panes: readonly PaneContents[], candles: BarSeries | null, lastPrice: LastPrice | null): AxisText[] {
    const texts = extentTexts(panes, candles, lastPrice !== null);
    const main = panes[0];
    if (lastPrice !== null && main !== undefined) {
        const change = lastPriceChangeText(lastPrice, main.options);
        if (change !== null) texts.push({ text: change, kind: 'change' });
    }
    return texts;
}

/** What `framePanes` puts in each pane besides what the layout keeps. */
interface FramePaneInputs {
    contents: readonly PaneContents[];
    boxes: readonly PaneBox[];
    /** Pane 0's bars; null on a chart set from times. */
    candles: BarSeries | null;
    lastPrice: LastPrice | null;
    /** The slot the chart's own crosshair is on, for series' dots; null for none. */
    dotsAt: number | null;
    /** Where a pane's scene labels are laid out as they are drawn. */
    labelsOf: (pane: PaneContents) => SceneLabels;
}

/**
 * The width of the price axis and what each pane shows on it and over its series, as of the latest settle.
 * The axis is as wide as its widest text and only grows for a set of bars, so labels changing length while
 * the user scrolls, or the last price's change line as bars come in, do not make it jitter; it is measured again
 * when the bars or the panes change. A host may ask for the axis to be wider still, as linked charts that share
 * one width do.
 */
export class SettledLayout {
    /** The width the chart's own texts need, which only grows between measures. */
    own = MIN_PRICE_AXIS_WIDTH;
    /** The width the host asked the axis to be at least, or null for none. */
    floor: number | null = null;
    private labels: AxisLabel[][] = [];
    private levels: FrameLevel[][] = [];
    private tags: FrameSeriesTag[][] = [];
    private lastPriceText = '';
    private lastPriceChange: string | null = null;
    private readonly ctx: MeasureContext;
    private readonly fontFamily: string;

    constructor(ctx: MeasureContext, fontFamily: string) {
        this.ctx = ctx;
        this.fontFamily = fontFamily;
    }

    /** The width the price axis is drawn at: what the chart's texts need, or the host's floor when that is wider. */
    get width(): number {
        return this.floor === null ? this.own : Math.max(this.own, this.floor);
    }

    /** The width the chart's texts need to show these texts too; never narrower than they needed already. */
    widthFor(texts: readonly AxisText[]): number {
        return Math.max(this.own, this.textsWidth(texts));
    }

    /**
     * Sizes the axis from scratch for the lowest and highest value of the bars and of every series, in view or not,
     * the bars as the last-price tag writes them while `lastPrice` is shown, and for the change line under that tag.
     * The change line is known from the bars alone and often outgrows the prices, so leaving it out would let the
     * axis widen at the next frame and move a view set just after new bars (see `measuredTexts`).
     */
    measure(panes: readonly PaneContents[], candles: BarSeries | null, lastPrice: LastPrice | null): void {
        const texts = measuredTexts(panes, candles, lastPrice);
        this.own = MIN_PRICE_AXIS_WIDTH;
        if (texts.length > 0) this.own = this.widthFor(texts);
    }

    /** The width the widest of these texts needs with its room, rounded up to a multiple of four pixels. */
    private textsWidth(texts: readonly AxisText[]): number {
        const { ctx } = this;
        let widest = 0;
        let font = '';
        for (const { text, kind } of texts) {
            const setting = AXIS_TEXT_SETTING[kind];
            if (setting.font !== font) {
                font = setting.font;
                ctx.font = `${font} ${this.fontFamily}`;
            }
            widest = Math.max(widest, ctx.measureText(text).width + setting.room);
        }
        return Math.ceil(widest / 4) * 4;
    }

    /** Keeps what a settle worked out for each pane. */
    keep(overlays: SettledOverlays): void {
        this.labels = overlays.labels;
        this.levels = overlays.levels;
        this.tags = overlays.tags;
        if (overlays.lastPriceText !== null) this.lastPriceText = overlays.lastPriceText;
        this.lastPriceChange = overlays.lastPriceChange;
    }

    /** Every pane as a frame draws it, top to bottom. */
    framePanes({ contents, boxes, candles, lastPrice, dotsAt, labelsOf }: FramePaneInputs): FramePane[] {
        return contents.map((pane, index) => {
            const box = boxes[index];
            if (!box) throw new Error(`Pane ${index} has no place in the layout`);
            return {
                top: box.top,
                height: box.height,
                scale: pane.scale,
                priceLabels: this.labels[index] ?? [],
                bars: index === 0 ? candles : null,
                series: pane.series,
                levels: this.levels[index] ?? [],
                lastPrice:
                    index === 0 && lastPrice
                        ? {
                              price: lastPrice.price,
                              rising: lastPrice.rising,
                              line: lastPrice.line,
                              text: this.lastPriceText,
                              change: this.lastPriceChange
                          }
                        : null,
                seriesTags: this.tags[index] ?? [],
                crosshairDots: dotsAt !== null && box.height > 0 ? frameCrosshairDots(pane, box.height, dotsAt) : [],
                scene: pane.scene,
                levelLabels: [],
                ...(pane.scene ? { sceneLabels: labelsOf(pane) } : {})
            };
        });
    }
}
