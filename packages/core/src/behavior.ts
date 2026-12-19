import { deepFreeze } from './deepFreeze';

/** How to draw prices. Hollow candles show the change from the previous close in color and from the open in the body. */
export type BarStyle = 'candles' | 'hollowCandles' | 'ohlc';
export const BAR_STYLES: readonly BarStyle[] = ['candles', 'hollowCandles', 'ohlc'];

/** What pane 0 shows of the last price: a line across the pane and a tag on the axis, the tag alone, or neither. */
export type LastPriceDisplay = 'lineAndTag' | 'tag' | 'none';

/**
 * The second, smaller line of the last-price tag, under the price. `previousClose` writes the change of the last bar's
 * close from the previous bar's close, as an amount in the main pane's price format and a percentage with two
 * decimals, signed (`+0.14 +0.07%`, `−0.14 −0.07%`); it is left out while there is no previous bar, and the percentage
 * while the previous close is zero. `{ text }` writes the host's own text instead, such as the change on the day for
 * intraday bars; `none` shows the price alone.
 */
export type LastPriceChange = 'previousClose' | 'none' | { text: string };

/**
 * How the chart responds to the user and what it shows besides the data. Every switch can be changed
 * after the chart is made, with `CanvasViewportHandle.setBehavior`.
 */
export interface ViewportBehavior {
    /**
     * The wheel zooms and scrolls the chart. Off, the chart leaves the wheel to the page, so a page with a
     * chart in it scrolls as usual when the pointer is over the chart. A trackpad pinch, which reaches the
     * page as a wheel with Control held, follows `pinch` instead.
     */
    wheel: boolean;
    /** Two fingers zoom and pan the chart, and so does a trackpad pinch. */
    pinch: boolean;
    /** A drag through a pane or along the time axis pans the chart, and a flick glides on. */
    dragPan: boolean;
    /**
     * A finger that swipes up or down over the chart scrolls the page, as it would anywhere else on it, while a sideways
     * swipe pans the chart, two fingers pinch, and a finger held still shows the crosshair, which then follows it every
     * way. A touch that begins on a price axis, a separator or the selected drawing, or while a drawing tool is armed, is
     * the chart's whichever way it goes. A one-finger drag then never moves a price scale set by hand up or down; drag its
     * axis instead. Off, the chart takes every touch, as suits a chart that fills the screen. A pen follows the same rule,
     * and a mouse is unaffected. A change applies from the next touch. A chart that neither pans nor pinches leaves
     * touches to the page whatever this says.
     */
    touchPageScroll: boolean;
    /** A drag, the wheel or a pinch on the price axis stretches that pane's scale. Off, the wheel there acts as it does over the pane. */
    priceAxisDrag: boolean;
    /** A drag on a separator moves height between the panes either side. */
    separatorDrag: boolean;
    /** The chart takes keys when it has focus, and can be reached with Tab. */
    keyboard: boolean;
    /** The crosshair's horizontal line and its price tag. Off, only the vertical line and its time tag show. */
    crosshairPrice: boolean;
    /** How the main pane draws its bars. Defaults to `candles`. A bound chart editor sets this from its layout. */
    barStyle?: BarStyle;
    /** What pane 0 shows of the last close. Has no effect on a chart set from times, which has no closes. */
    lastPrice: LastPriceDisplay;
    /** The line under the price in the last-price tag; see `LastPriceChange`. */
    lastPriceChange: LastPriceChange;
    /**
     * A barely visible band on every other major period of the time axis (every other month on daily bars), behind
     * the grid. The lines at the periods' boundaries are drawn either way.
     */
    periodBands: boolean;
    /**
     * Empty slots left after the last one when the chart fits all its data (`fitAll`, the first fit, a
     * double click on the time axis, End) and while the view follows new data. Zero or more; may be fractional.
     */
    rightMargin: number;
}

/**
 * The switches a viewport starts with: every gesture on, the last price shown as a line and a tag with its change from
 * the previous close, period bands on, no right margin. Frozen; spread it to change some (`{ ...DEFAULT_BEHAVIOR,
 * wheel: false }`).
 */
export const DEFAULT_BEHAVIOR: Readonly<ViewportBehavior> = /* @__PURE__ */ deepFreeze({
    wheel: true,
    pinch: true,
    dragPan: true,
    touchPageScroll: true,
    priceAxisDrag: true,
    separatorDrag: true,
    keyboard: true,
    crosshairPrice: true,
    barStyle: 'candles',
    lastPrice: 'lineAndTag',
    lastPriceChange: 'previousClose',
    periodBands: true,
    rightMargin: 0
});

const SWITCHES = [
    'wheel',
    'pinch',
    'dragPan',
    'touchPageScroll',
    'priceAxisDrag',
    'separatorDrag',
    'keyboard',
    'crosshairPrice',
    'periodBands'
] as const;
const LAST_PRICE: readonly LastPriceDisplay[] = ['lineAndTag', 'tag', 'none'];

/** The behavior with some switches changed. Throws, naming the switch, on a value it cannot take, and on a name it does not know. */
export function changeBehavior(current: Readonly<ViewportBehavior>, changes: Partial<ViewportBehavior>): ViewportBehavior {
    for (const key of Object.keys(changes)) {
        if (!(key in DEFAULT_BEHAVIOR))
            throw new Error(`Unknown behavior "${key}"; known ones are ${Object.keys(DEFAULT_BEHAVIOR).join(', ')}`);
    }
    const next: ViewportBehavior = { ...current };
    for (const key of SWITCHES) {
        const value = changes[key];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') throw new Error(`Behavior ${key} must be true or false, got ${String(value)}`);
        next[key] = value;
    }
    if (changes.barStyle !== undefined) {
        if (!BAR_STYLES.includes(changes.barStyle)) {
            throw new Error(`Behavior barStyle must be candles, hollowCandles or ohlc, got ${JSON.stringify(changes.barStyle)}`);
        }
        next.barStyle = changes.barStyle;
    }
    if (changes.lastPrice !== undefined) {
        if (!LAST_PRICE.includes(changes.lastPrice)) {
            throw new Error(`Behavior lastPrice must be lineAndTag, tag or none, got ${JSON.stringify(changes.lastPrice)}`);
        }
        next.lastPrice = changes.lastPrice;
    }
    if (changes.lastPriceChange !== undefined) next.lastPriceChange = checkedLastPriceChange(changes.lastPriceChange);
    if (changes.rightMargin !== undefined) {
        if (!(changes.rightMargin >= 0 && changes.rightMargin < Infinity)) {
            throw new Error(`Behavior rightMargin must be a finite number of slots, zero or more; got ${changes.rightMargin}`);
        }
        next.rightMargin = changes.rightMargin;
    }
    return next;
}

function checkedLastPriceChange(change: LastPriceChange): LastPriceChange {
    if (change === 'previousClose' || change === 'none') return change;
    if (typeof change === 'object' && change !== null && typeof change.text === 'string' && !/[\r\n]/.test(change.text)) {
        return { text: change.text };
    }
    throw new Error(
        `Behavior lastPriceChange must be previousClose, none or { text } with one line of text; got ${JSON.stringify(change)}`
    );
}
