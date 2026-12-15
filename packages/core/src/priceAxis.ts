import type { PriceExtent } from './barSeries';

/** The vertical view of a pane: `max` is the price at the top edge, `min` at the bottom edge. */
interface PriceView {
    min: number;
    max: number;
}

/**
 * `priceToY` on bare numbers, for scales that first map a price into another space (a logarithm)
 * and must not build a view object per point to do it.
 */
export const linearToY = (min: number, max: number, height: number, value: number): number => ((max - value) / (max - min)) * height;
export const yToLinear = (min: number, max: number, height: number, y: number): number => max - (y / height) * (max - min);

export const priceToY = (view: PriceView, height: number, price: number): number => linearToY(view.min, view.max, height, price);
export const yToPrice = (view: PriceView, height: number, y: number): number => yToLinear(view.min, view.max, height, y);

/**
 * A view that shows a price extent with empty space above and below it.
 * @param margin Fraction of the pane height left empty at each of the top and bottom, below 0.5.
 */
export function autoPriceView(extent: PriceExtent, margin: number): PriceView {
    if (!(margin >= 0 && margin < 0.5)) throw new Error(`Margin must be at least 0 and below 0.5, got ${margin}`);
    if (!Number.isFinite(extent.min) || !Number.isFinite(extent.max)) throw new Error('Price extent is not finite');
    const middle = (extent.max + extent.min) / 2;
    // A flat range still needs height: one percent of the price, or one unit at zero.
    const span = extent.max > extent.min ? extent.max - extent.min : Math.abs(middle) * 0.01 || 1;
    const full = span / (1 - 2 * margin);
    return { min: middle - full / 2, max: middle + full / 2 };
}

/**
 * As `autoPriceView`, with a different fraction of the pane left empty at the top and at the bottom.
 * Equal margins give exactly what `autoPriceView` gives, so a pane given its default margins draws the same.
 */
export function autoPriceViewMargins(extent: PriceExtent, top: number, bottom: number): PriceView {
    if (top === bottom) return autoPriceView(extent, top);
    if (!(top >= 0 && bottom >= 0 && top + bottom < 1)) {
        throw new Error(`Margins must be at least 0 and together below 1, got ${top} at the top and ${bottom} at the bottom`);
    }
    if (!Number.isFinite(extent.min) || !Number.isFinite(extent.max)) throw new Error('Price extent is not finite');
    const middle = (extent.max + extent.min) / 2;
    const span = extent.max > extent.min ? extent.max - extent.min : Math.abs(middle) * 0.01 || 1;
    const full = span / (1 - top - bottom);
    const low = middle - span / 2;
    return { min: low - full * bottom, max: low + span + full * top };
}

interface PriceTicks {
    values: number[];
    /** Decimal places needed to tell neighboring ticks apart. */
    decimals: number;
}

/** Round tick values (steps of 1, 2, 2.5 or 5 times a power of ten) at least `minSpacing` pixels apart. */
export function priceTicks(view: PriceView, height: number, minSpacing: number): PriceTicks {
    const span = view.max - view.min;
    if (!(span > 0) || !(height > 0)) return { values: [], decimals: 0 };
    const step = roundStep((span * minSpacing) / height);
    return { values: stepMultiples(view.min, view.max, step), decimals: step.decimals };
}

export interface RoundStep {
    step: number;
    /** Decimal places needed to tell neighboring multiples of the step apart. */
    decimals: number;
}

/** The smallest round step (1, 2, 2.5 or 5 times a power of ten) that is at least `rough`. */
export function roundStep(rough: number): RoundStep {
    if (!(rough > 0 && rough < Infinity)) throw new Error(`A tick step must be a positive finite number, got ${rough}`);
    const power = Math.floor(Math.log10(rough));
    const unit = 10 ** power;
    const fraction = rough / unit;
    const multiple = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
    return { step: multiple * unit, decimals: Math.max(0, (multiple === 2.5 ? 1 : 0) - power - (multiple === 10 ? 1 : 0)) };
}

/**
 * The next round step below `current`: 10 → 5 → 2.5 → 2 → 1 → 0.5 and so on. Neighboring round steps are at most
 * twice apart and steps two apart at least 2.5 times apart, so the smallest round step at least a hair under half of
 * `current` is always the next one down.
 */
export function smallerRoundStep(current: RoundStep): RoundStep {
    return roundStep(current.step / 2.01);
}

/** Every multiple of a round step from `min` to `max`, both included. */
export function stepMultiples(min: number, max: number, { step, decimals }: RoundStep): number[] {
    const first = Math.ceil(min / step);
    const last = Math.floor(max / step);
    const values: number[] = [];
    // Multiplying an integer by the step avoids the drift that repeated addition builds up.
    for (let k = first; k <= last; k++) values.push(Number((k * step).toFixed(Math.min(decimals + 2, 20))));
    return values;
}
