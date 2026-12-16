import type { PriceExtent } from './minMaxPyramid';
import {
    autoPriceViewMargins,
    linearToY,
    MAX_DECIMALS,
    roundStep,
    smallerRoundStep,
    stepMultiples,
    yToLinear,
    type RoundStep
} from './priceAxis';

/** How a price scale spaces prices: evenly, by ratio, or as the percent change from a base price. */
export type PriceScaleMode = 'linear' | 'log' | 'percent';

/** A pane's vertical scale: its mode and the prices at its bottom and top edges. */
export interface PriceScale {
    mode: PriceScaleMode;
    /** Price at the bottom edge and at the top edge of the pane. */
    min: number;
    max: number;
    /** The price that reads as 0% in percent mode; ignored otherwise. */
    base: number;
}

/** Empty space above the highest and below the lowest value in view, each a fraction of the pane's height. */
export interface ScalePadding {
    above: number;
    below: number;
}

export interface ScaleTick {
    /** Where the tick sits, as a price in every mode; place it with `scaleToY`. */
    value: number;
    label: string;
}

/** Decimals a percentage label always shows, so `+2.50%` and `-1.00%` line up on the axis. */
const PERCENT_DECIMALS = 2;
/** The smallest tick step there is: below it a double starts to lose digits, and no label could show it. */
const MIN_STEP = 1e-300;
/** How far from 1 a fitted log scale reaches, as a logarithm: inside what a double holds, however much padding is asked for. */
const LOG_LIMIT = 700;
/** Half the log-space height of a flat extent: the same one percent of the price a linear scale gives it. */
const FLAT_LOG_HALF_SPAN = Math.log1p(0.01) / 2;
/** The log-space height an extent must have not to be drawn as flat: the same fraction of the price as on a linear scale. */
const FLAT_LOG_SPAN = 1e-12;
/** Log ticks per decade, in order, when there is room for more than one. */
const DECADE_MULTIPLIERS = [1, 2, 5] as const;
const ONE_PER_DECADE = [1] as const;
/**
 * How far apart a short pane's closer ticks must be, in label heights: two labels' height of clear space between
 * neighbors, so a short pane gains a second label without its axis crowding.
 */
const SHORT_PANE_SPACING_LABELS = 3;

/**
 * Where a price sits along the scale before it is stretched over the pane: its logarithm on a log
 * scale and the price itself otherwise. Margins, zooming and panning all act on this coordinate,
 * which is what makes a log drag feel the same at any price level.
 */
const toCoordinate = (mode: PriceScaleMode, price: number): number => (mode === 'log' ? Math.log(price) : price);
const fromCoordinate = (mode: PriceScaleMode, coordinate: number): number => (mode === 'log' ? Math.exp(coordinate) : coordinate);

/** The y of a price, 0 at the top edge of a pane `height` pixels tall. */
export function scaleToY(scale: PriceScale, height: number, price: number): number {
    assertScale(scale);
    assertHeight(height);
    assertPrice(scale, price);
    const { mode } = scale;
    return linearToY(toCoordinate(mode, scale.min), toCoordinate(mode, scale.max), height, toCoordinate(mode, price));
}

/**
 * `scaleToY` for a whole frame: the scale and height are checked once, and the function returned
 * places a price with no checks at all, so it can run for every bar and every point of a line.
 * It gives exactly what `scaleToY` gives for any price `scaleToY` accepts. The caller keeps other
 * prices away from it: on a log scale a price of zero or below comes back as an infinity or NaN.
 */
export function scaleToYFunction(scale: PriceScale, height: number): (price: number) => number {
    assertScale(scale);
    assertHeight(height);
    if (scale.mode === 'log') {
        const low = Math.log(scale.min);
        const high = Math.log(scale.max);
        return (price) => linearToY(low, high, height, Math.log(price));
    }
    const { min, max } = scale;
    return (price) => linearToY(min, max, height, price);
}

/** The price at a y, 0 being the top edge of a pane `height` pixels tall. */
export function scaleToPrice(scale: PriceScale, height: number, y: number): number {
    assertScale(scale);
    assertHeight(height);
    if (!Number.isFinite(y)) throw new Error(`The y to convert must be a finite number, got ${y}`);
    const { mode } = scale;
    const price = fromCoordinate(mode, yToLinear(toCoordinate(mode, scale.min), toCoordinate(mode, scale.max), height, y));
    if (!Number.isFinite(price))
        throw new Error(`y ${y} is so far outside the pane that its price on this ${mode} scale is not a finite number`);
    return price;
}

/**
 * A scale that shows an extent with `padding` empty above and below: one fraction of the pane (< 0.5) for
 * both, or a fraction for each. A flat extent still gets a range around it. On a log scale the padding is
 * measured in log space, and an extent that reaches zero or below is an error: the caller chooses another
 * mode or extent.
 */
export function autoScale(mode: PriceScaleMode, extent: PriceExtent, padding: number | ScalePadding, base: number): PriceScale {
    assertMode(mode);
    if (!Number.isFinite(extent.min) || !Number.isFinite(extent.max))
        throw new Error(`Price extent is not finite: ${extent.min} to ${extent.max}`);
    if (extent.min > extent.max) throw new Error(`Price extent is reversed: ${extent.min} to ${extent.max}`);
    if (mode === 'percent') assertBase(base);
    const top = typeof padding === 'number' ? padding : padding.above;
    const bottom = typeof padding === 'number' ? padding : padding.below;
    if (mode !== 'log') return checked({ mode, ...autoPriceViewMargins(extent, top, bottom), base });
    if (!(extent.min > 0)) throw new Error(`A log scale needs positive prices, but the extent reaches ${extent.min}`);
    const low = Math.log(extent.min);
    const high = Math.log(extent.max);
    // As on a linear scale, an extent no wider than rounding is flat.
    const half = high - low > FLAT_LOG_SPAN ? 0 : FLAT_LOG_HALF_SPAN;
    const view = autoPriceViewMargins({ min: low - half, max: high + half }, top, bottom);
    return checked({ mode, min: Math.exp(Math.max(-LOG_LIMIT, view.min)), max: Math.exp(Math.min(LOG_LIMIT, view.max)), base });
}

/** Stretches or squeezes the scale about the price at `anchorY` (dragging on the price axis). factor > 1 shows a smaller range. */
export function zoomScale(scale: PriceScale, height: number, anchorY: number, factor: number): PriceScale {
    assertScale(scale);
    assertHeight(height);
    if (!Number.isFinite(anchorY)) throw new Error(`Zoom anchor must be a finite y, got ${anchorY}`);
    if (!(factor > 0 && factor < Infinity)) throw new Error(`Zoom factor must be a positive finite number, got ${factor}`);
    const { mode } = scale;
    const low = toCoordinate(mode, scale.min);
    const high = toCoordinate(mode, scale.max);
    const anchor = yToLinear(low, high, height, anchorY);
    return checked({
        mode,
        min: fromCoordinate(mode, anchor - (anchor - low) / factor),
        max: fromCoordinate(mode, anchor + (high - anchor) / factor),
        base: scale.base
    });
}

/** Moves the scale so the content shifts down by `dy` pixels (dragging the pane vertically). */
export function panScale(scale: PriceScale, height: number, dy: number): PriceScale {
    assertScale(scale);
    assertHeight(height);
    if (!Number.isFinite(dy)) throw new Error(`Pan distance must be a finite number of pixels, got ${dy}`);
    const { mode } = scale;
    const low = toCoordinate(mode, scale.min);
    const high = toCoordinate(mode, scale.max);
    const shift = (dy / height) * (high - low);
    return checked({ mode, min: fromCoordinate(mode, low + shift), max: fromCoordinate(mode, high + shift), base: scale.base });
}

/**
 * Limits on a scale the user drags, wheels or pinches, so a gesture taken to an extreme stops at a scale
 * that can still be drawn and labeled instead of collapsing, overflowing or reaching zero on a log
 * scale. The host can set any range through the options; a gesture that starts outside these limits
 * may move back towards them but never further out.
 */
/** Edges of a gestured scale stay within this distance of zero: doubles still hold whole numbers exactly there, and labels stay in plain notation. */
export const GESTURE_PRICE_LIMIT = 1e15;
/** The lowest price a gestured log scale shows. Labels of prices this small still fit `toFixed`. */
export const GESTURE_LOG_FLOOR = 1e-10;
/**
 * The narrowest a gestured scale gets, as a fraction of the prices it shows (on a log scale, as the
 * ratio of its edges less one). A pane a millionth of its price tall is far past any real use, while
 * neighboring labels are still told apart easily within a double's sixteen digits.
 */
export const GESTURE_MIN_RELATIVE_SPAN = 1e-6;
/** The narrowest a gestured linear scale gets near zero, where a fraction of the price would allow no height at all. */
export const GESTURE_MIN_SPAN = 1e-10;

/** The coordinates a gesture may move a scale within: the limits above, widened to take in the scale it starts from. */
function gestureEnvelope(mode: PriceScaleMode, low: number, high: number): { low: number; high: number } {
    return mode === 'log'
        ? { low: Math.min(Math.log(GESTURE_LOG_FLOOR), low), high: Math.max(Math.log(GESTURE_PRICE_LIMIT), high) }
        : { low: Math.min(-GESTURE_PRICE_LIMIT, low), high: Math.max(GESTURE_PRICE_LIMIT, high) };
}

/**
 * `zoomScale` for a gesture: the factor is cut short where the scale would pass the gesture limits, so
 * any factor from zero to infinity gives a scale that can be drawn. `anchorY` is kept inside the pane.
 */
export function gestureZoomScale(scale: PriceScale, height: number, anchorY: number, factor: number): PriceScale {
    assertScale(scale);
    assertHeight(height);
    if (!Number.isFinite(anchorY)) throw new Error(`Zoom anchor must be a finite y, got ${anchorY}`);
    if (!(factor >= 0)) throw new Error(`Zoom factor must be zero or more, got ${factor}`);
    const { mode } = scale;
    const y = Math.min(height, Math.max(0, anchorY));
    const low = toCoordinate(mode, scale.min);
    const high = toCoordinate(mode, scale.max);
    const anchor = yToLinear(low, high, height, y);
    const span = high - low;
    // Zooming in brings both edges towards the anchor, so the prices shown end up close to the anchor's.
    // With span s at least r|a| / (1 − r), s is also at least r times the largest price it then shows.
    const narrowest =
        mode === 'log'
            ? GESTURE_MIN_RELATIVE_SPAN
            : Math.max(GESTURE_MIN_SPAN, (GESTURE_MIN_RELATIVE_SPAN * Math.abs(anchor)) / (1 - GESTURE_MIN_RELATIVE_SPAN));
    let limited = Math.min(factor, span / Math.min(span, narrowest));
    // Zooming out moves each edge away from the anchor in proportion to its distance from it.
    const envelope = gestureEnvelope(mode, low, high);
    if (anchor > low) limited = Math.max(limited, (anchor - low) / (anchor - envelope.low));
    if (high > anchor) limited = Math.max(limited, (high - anchor) / (envelope.high - anchor));
    return zoomScale(scale, height, y, limited);
}

/**
 * `panScale` for a gesture: the distance is cut short where the scale would leave the gesture limits.
 * A linear scale is also kept from moving so far from zero that it would be narrower than
 * `GESTURE_MIN_RELATIVE_SPAN` of the prices it shows.
 */
export function gesturePanScale(scale: PriceScale, height: number, dy: number): PriceScale {
    assertScale(scale);
    assertHeight(height);
    if (!Number.isFinite(dy)) throw new Error(`Pan distance must be a finite number of pixels, got ${dy}`);
    const { mode } = scale;
    const low = toCoordinate(mode, scale.min);
    const high = toCoordinate(mode, scale.max);
    const span = high - low;
    const envelope = gestureEnvelope(mode, low, high);
    // How far the scale may move down and up, as shifts of its coordinates. Both bounds allow no move at all.
    let down = envelope.low - low;
    let up = envelope.high - high;
    if (mode !== 'log') {
        const reach = span / GESTURE_MIN_RELATIVE_SPAN;
        down = Math.max(down, Math.min(0, -reach - low));
        up = Math.min(up, Math.max(0, reach - high));
    }
    const shift = Math.min(up, Math.max(down, (dy / height) * span));
    return panScale(scale, height, (shift / span) * height);
}

/**
 * Round tick values at least `minSpacing` pixels apart, with their labels. `minDecimals` is the fewest decimals a price
 * label shows; percentage labels always show two. Steps are 1, 2, 2.5 or 5 times a power of ten (of the base's
 * percentages in percent mode); a log scale ticks at 1, 2 and 5 times each power of ten, or fewer, or round linear
 * steps when the view spans less than a decade. With `labelHeight`, a pane too short to write two labels at
 * `minSpacing` takes the largest smaller round step that writes two at least three label heights apart.
 */
export function scaleTicks(scale: PriceScale, height: number, minSpacing: number, minDecimals: number, labelHeight?: number): ScaleTick[] {
    assertScale(scale);
    assertHeight(height);
    if (!(minSpacing > 0 && minSpacing < Infinity))
        throw new Error(`Tick spacing must be a positive finite number of pixels, got ${minSpacing}`);
    assertDecimals(minDecimals);
    const ticks = spacedTicks(scale, height, minSpacing, minDecimals);
    if (labelHeight === undefined) return ticks;
    if (!(labelHeight > 0 && labelHeight < Infinity))
        throw new Error(`Label height must be a positive finite number of pixels, got ${labelHeight}`);
    if (height >= 2 * minSpacing) return ticks;
    const toY = scaleToYFunction(scale, height);
    const written = (candidates: readonly ScaleTick[]): number[] => writtenLabelYs(candidates, toY, height, labelHeight);
    if (written(ticks).length >= 2) return ticks;
    return shortPaneTicks(scale, height, minSpacing, minDecimals, labelHeight * SHORT_PANE_SPACING_LABELS, written) ?? ticks;
}

/** The ticks `scaleTicks` gives without regard to labels: round values at least `minSpacing` pixels apart. */
function spacedTicks(scale: PriceScale, height: number, minSpacing: number, minDecimals: number): ScaleTick[] {
    if (scale.mode === 'log') return logTicks(scale.min, scale.max, height, minSpacing, minDecimals);
    const space = stepSpace(scale, minDecimals);
    const rough = ((space.high - space.low) * minSpacing) / height;
    return isStep(rough) ? stepTicks(space, roundStep(rough)) : [];
}

/** Whether round steps can be taken this far apart; a range at the ends of what a double holds has no ticks. */
const isStep = (rough: number): boolean => rough >= MIN_STEP && rough < Infinity;

/**
 * Where a scale's round steps are taken, and how a multiple of one is labeled: in prices on a linear or log scale, and
 * in percentages of the base on a percent scale, which is linear in price, so its round percentages are evenly spaced.
 */
interface StepSpace {
    low: number;
    high: number;
    tick(multiple: number, step: RoundStep): ScaleTick;
}

function stepSpace(scale: PriceScale, minDecimals: number): StepSpace {
    if (scale.mode !== 'percent') {
        return {
            low: scale.min,
            high: scale.max,
            tick: (value, step) => ({ value, label: fixedText(value, Math.max(minDecimals, step.decimals)) })
        };
    }
    const { base } = scale;
    const unit = Math.abs(base) / 100;
    return {
        low: (scale.min - base) / unit,
        high: (scale.max - base) / unit,
        tick: (change, step) => ({ value: base + change * unit, label: percentText(change, Math.max(PERCENT_DECIMALS, step.decimals)) })
    };
}

/** Every multiple of `step` in the space, as a tick. */
const stepTicks = (space: StepSpace, step: RoundStep): ScaleTick[] =>
    stepMultiples(space.low, space.high, step).map((multiple) => space.tick(multiple, step));

/** The y of each tick whose label the axis writes: those at least half a label inside both edges of the pane. */
function writtenLabelYs(ticks: readonly ScaleTick[], toY: (price: number) => number, height: number, labelHeight: number): number[] {
    const half = labelHeight / 2;
    const ys: number[] = [];
    for (const tick of ticks) {
        const y = toY(tick.value);
        if (y > half && y < height - half) ys.push(y);
    }
    return ys;
}

/**
 * Ticks for a short pane that `minSpacing` leaves with fewer than two labels written: round steps in the scale's step
 * space (round prices on a log scale too, as across less than a decade), from the one `minSpacing` gives downwards,
 * until one writes two labels. Null when those labels are closer than `closestSpacing`, as every smaller step's would be.
 */
function shortPaneTicks(
    scale: PriceScale,
    height: number,
    minSpacing: number,
    minDecimals: number,
    closestSpacing: number,
    written: (ticks: readonly ScaleTick[]) => number[]
): ScaleTick[] | null {
    const space = stepSpace(scale, minDecimals);
    const pixelsPerUnit = height / (space.high - space.low);
    const rough = ((space.high - space.low) * minSpacing) / height;
    if (!isStep(rough)) return null;
    for (let step = roundStep(rough); ; step = smallerRoundStep(step)) {
        // Neighboring ticks are this far apart on a linear or percent scale, and closer near the top of a log one, so
        // once this is too close no smaller step can write two labels far enough apart either.
        if (step.step * pixelsPerUnit < closestSpacing) return null;
        const ticks = stepTicks(space, step);
        const ys = written(ticks);
        if (ys.length < 2) continue;
        let closest = Infinity;
        for (let index = 1; index < ys.length; index++) closest = Math.min(closest, Math.abs(ys[index]! - ys[index - 1]!));
        return closest >= closestSpacing ? ticks : null;
    }
}

/**
 * The value that is as far from base `to`, in percent of `to`, as `value` is from base `from`, in percent of `from`: where
 * a series measured from its own base `from` is drawn on a percent scale whose base is `to`. Both bases must be finite
 * and not zero. It is linear and rising in `value`, so it keeps the order of values and maps an extent to an extent.
 */
export function samePercentChange(value: number, from: number, to: number): number {
    assertBase(from);
    assertBase(to);
    if (!Number.isFinite(value)) throw new Error(`The value to rebase must be a finite number, got ${value}`);
    return to + (Math.abs(to) * (value - from)) / Math.abs(from);
}

/**
 * The percent scale with base `base` that puts every percentage at the height `scale` puts it: a series measured from
 * its own base `base` and drawn on this scale lines up, change for change, with what `scale` draws from its own base,
 * and its values are labeled as changes from `base`. `scale` must be a percent scale.
 */
export function rebasedPercentScale(scale: PriceScale, base: number): PriceScale {
    assertScale(scale);
    if (scale.mode !== 'percent') throw new Error(`Only a percent scale can be rebased; this one is ${scale.mode}`);
    if (base === scale.base) return scale;
    return checked({
        mode: 'percent',
        min: samePercentChange(scale.min, scale.base, base),
        max: samePercentChange(scale.max, scale.base, base),
        base
    });
}

/** The label for any price on this scale (the crosshair and last-price tags use it). In percent mode `decimals` is ignored. */
export function scaleLabel(scale: PriceScale, price: number, decimals: number): string {
    assertScale(scale);
    assertPrice(scale, price);
    assertDecimals(decimals);
    if (scale.mode === 'percent') return percentText(((price - scale.base) / Math.abs(scale.base)) * 100, PERCENT_DECIMALS);
    return fixedText(price, decimals);
}

function logTicks(min: number, max: number, height: number, minSpacing: number, minDecimals: number): ScaleTick[] {
    const logSpan = Math.log(max) - Math.log(min);
    const pixelsPerLog = height / logSpan;
    const decadePixels = Math.LN10 * pixelsPerLog;
    // 1 to 2 and 5 to 10 are the closest pair in a 1-2-5 decade, both a factor of two apart.
    const multipliers = Math.LN2 * pixelsPerLog >= minSpacing ? DECADE_MULTIPLIERS : ONE_PER_DECADE;
    const stride = decadePixels >= minSpacing ? 1 : decadeStride(minSpacing / decadePixels);
    // One decade of slack at each end absorbs rounding in log10; the range test below is exact.
    const start = Math.ceil((Math.floor(Math.log10(min)) - 1) / stride) * stride;
    const end = Math.floor(Math.log10(max)) + 1;
    const ticks: ScaleTick[] = [];
    for (let power = start; power <= end; power += stride) {
        for (const multiplier of multipliers) {
            // Parsing the decimal form gives the exact double; 10 ** power can be one bit off for negative powers.
            const value = Number(`${multiplier}e${power}`);
            if (value >= min && value <= max) ticks.push({ value, label: fixedText(value, Math.max(minDecimals, -power)) });
        }
    }
    if (logSpan >= Math.LN10) return ticks;
    // Across less than a decade there may be one power-of-ten tick or none, so try round linear
    // steps. Ticks crowd together towards the top of a log scale, so the step is sized for the top.
    const rough = max * Math.expm1(minSpacing / pixelsPerLog);
    if (!isStep(rough)) return ticks;
    const linear = stepTicks(stepSpace({ mode: 'log', min, max, base: 1 }, minDecimals), roundStep(rough));
    return linear.length <= ticks.length ? ticks : linear;
}

/** The smallest of 1, 2, 5, 10, 20, 50… decades that is at least `rough`. */
function decadeStride(rough: number): number {
    for (let unit = 1; ; unit *= 10) {
        for (const multiplier of DECADE_MULTIPLIERS) if (multiplier * unit >= rough) return multiplier * unit;
    }
}

/** A price with a fixed number of decimals, as many as `toFixed` can give, never showing a negative zero such as `-0.00`. */
function fixedText(value: number, decimals: number): string {
    const places = Math.min(decimals, MAX_DECIMALS);
    const text = value.toFixed(places);
    return value < 0 && Number(text) === 0 ? (0).toFixed(places) : text;
}

/** A change in percent with its sign: `+2.50%`, `-1.00%`, and `0.00%` for anything that rounds to zero. */
function percentText(change: number, decimals: number): string {
    const text = Math.abs(change).toFixed(Math.min(decimals, MAX_DECIMALS));
    if (Number(text) === 0) return `${text}%`;
    return `${change > 0 ? '+' : '-'}${text}%`;
}

function checked(scale: PriceScale): PriceScale {
    assertScale(scale);
    return scale;
}

/** Throws for a mode other than `linear`, `log` or `percent`. */
export function assertMode(mode: PriceScaleMode): void {
    if (mode !== 'linear' && mode !== 'log' && mode !== 'percent') {
        throw new Error(`Unknown price scale mode ${JSON.stringify(mode)}; use linear, log or percent`);
    }
}

function assertScale(scale: PriceScale): void {
    const { mode, min, max } = scale;
    assertMode(mode);
    if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error(`Price scale range is not finite: ${min} to ${max}`);
    if (!(max > min)) throw new Error(`Price scale range is empty or reversed: ${min} to ${max}`);
    if (mode === 'log' && !(min > 0)) throw new Error(`A log scale needs positive prices, but its range starts at ${min}`);
    if (mode === 'percent') assertBase(scale.base);
}

function assertBase(base: number): void {
    if (!Number.isFinite(base) || base === 0) throw new Error(`A percent scale needs a finite, non-zero base price, got ${base}`);
}

function assertHeight(height: number): void {
    if (!(height > 0 && height < Infinity)) throw new Error(`Pane height must be a positive finite number of pixels, got ${height}`);
}

function assertPrice(scale: PriceScale, price: number): void {
    if (!Number.isFinite(price)) throw new Error(`Price must be a finite number, got ${price}`);
    if (scale.mode === 'log' && !(price > 0))
        throw new Error(`Price ${price} cannot be placed on a log scale; prices there must be positive`);
}

/** Throws unless `decimals` is a whole number `toFixed` accepts. */
export function assertDecimals(decimals: number): void {
    if (!(Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS)) {
        throw new Error(`Decimals must be a whole number from 0 to ${MAX_DECIMALS}, got ${decimals}`);
    }
}
