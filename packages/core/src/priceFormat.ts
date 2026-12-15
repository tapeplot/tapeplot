import { scaleLabel, scaleTicks, type PriceScale, type ScaleTick } from './priceScale';

/**
 * How a pane writes prices on its axis, its tags and the crosshair, when plain decimals (the pane's
 * `decimals` option) are not what it shows. The presets are plain data, so a host can save them and
 * two of them can be compared by content; `custom` holds a function, which compares by identity.
 *
 * A format applies on linear and log scales. A pane in percent mode writes the change from its base, as
 * `+2.50%`, whatever its format.
 */
export type PriceFormat =
    /** Abbreviated: 950, 1.2K, 3.4M, 5.6B, 7.8T. `decimals` after the point of an abbreviated value; defaults to 1. */
    | { kind: 'compact'; decimals?: number }
    /** The value followed by a percent sign, as `-12.40%`, for values that are percentages already (a drawdown). */
    | { kind: 'percent'; decimals: number }
    /**
     * Anything else. It must return a string for every finite price. `amount` writes a change between two prices (given
     * without its sign, which is put before it), for a format whose prices are not amounts, such as percents from a
     * base; without it a change is written as a price is.
     */
    | { kind: 'custom'; format: (price: number) => string; amount?: (change: number) => string };

/** What of a pane's options decides how a price is written. */
export interface PriceTextOptions {
    decimals: number;
    format?: PriceFormat;
}

const COMPACT_UNITS = [
    { size: 1e12, suffix: 'T' },
    { size: 1e9, suffix: 'B' },
    { size: 1e6, suffix: 'M' },
    { size: 1e3, suffix: 'K' }
] as const;

/** Throws unless a format can write prices. `what` names the pane in the message. */
export function assertPriceFormat(what: string, format: PriceFormat | undefined): void {
    if (format === undefined) return;
    switch (format.kind) {
        case 'compact':
            if (format.decimals !== undefined) assertFormatDecimals(what, format.decimals);
            return;
        case 'percent':
            assertFormatDecimals(what, format.decimals);
            return;
        case 'custom':
            if (typeof format.format !== 'function')
                throw new Error(`${what}: a custom price format needs a function, got ${typeof format.format}`);
            if (format.amount !== undefined && typeof format.amount !== 'function')
                throw new Error(`${what}: a custom price format's amount must be a function, got ${typeof format.amount}`);
            return;
        default:
            throw new Error(
                `${what} has price format ${JSON.stringify((format as { kind: unknown }).kind)}; use compact, percent or custom`
            );
    }
}

/** A price as a pane with these options writes it on a linear or log scale. */
export function formatPrice(options: PriceTextOptions, price: number): string {
    const { format } = options;
    if (format === undefined) return fixed(price, options.decimals);
    switch (format.kind) {
        case 'compact':
            return abbreviatedText(price, format.decimals ?? 1);
        case 'percent':
            return `${fixed(price, format.decimals)}%`;
        case 'custom': {
            const text: unknown = format.format(price);
            if (typeof text !== 'string')
                throw new Error(`A custom price format returned ${typeof text} for ${price}; it must return a string`);
            return text;
        }
    }
}

/** The label of any price on a pane's scale: the crosshair, the last price, level and series tags. */
export function paneLabel(scale: PriceScale, price: number, options: PriceTextOptions): string {
    // Without a format, exactly what the scale writes, so a pane that sets none looks as it always has.
    if (options.format === undefined || scale.mode === 'percent') return scaleLabel(scale, price, options.decimals);
    if (!Number.isFinite(price)) throw new Error(`Price must be a finite number, got ${price}`);
    if (scale.mode === 'log' && !(price > 0))
        throw new Error(`Price ${price} cannot be placed on a log scale; prices there must be positive`);
    return formatPrice(options, price);
}

/** What of a pane's options decides its ticks: how they are written, and the floor below which there are none. */
export interface PaneTickOptions extends PriceTextOptions {
    floor?: number;
}

/**
 * A pane's tick labels: where `scaleTicks` puts them, written in the pane's format. See `scaleTicks` for `labelHeight`.
 *
 * Ticks below the pane's floor are dropped and one exactly at it is kept. The rest are chosen as without a floor, so
 * the ticks above it, and the grid lines drawn at them, are the same whether a floor is set or not.
 */
export function paneTicks(
    scale: PriceScale,
    height: number,
    minSpacing: number,
    options: PaneTickOptions,
    labelHeight?: number
): ScaleTick[] {
    const { floor } = options;
    if (floor !== undefined && !Number.isFinite(floor)) throw new Error(`A pane's floor must be a finite number, got ${floor}`);
    const all = scaleTicks(scale, height, minSpacing, options.decimals, labelHeight);
    const ticks = floor === undefined ? all : all.filter((tick) => tick.value >= floor);
    if (options.format === undefined || scale.mode === 'percent') return ticks;
    return ticks.map((tick) => ({ value: tick.value, label: formatPrice(options, tick.value) }));
}

/** An abbreviated amount, keeping its sign. Below a thousand it is a whole number. */
function abbreviatedText(value: number, decimals: number): string {
    const size = Math.abs(value);
    // Anything that rounds to under a thousand is written whole, so 999 stays 999.
    if (Math.round(size) < 1000) return fixed(value, 0);
    for (const unit of COMPACT_UNITS) {
        // A value that rounds up to the next unit is written in it: 999,960 is 1.0M, not 1000.0K.
        if (Number((size / unit.size).toFixed(decimals)) >= 1) return `${fixed(value / unit.size, decimals)}${unit.suffix}`;
    }
    return fixed(value, 0);
}

/** A number with fixed decimals, never `-0.00`. */
function fixed(value: number, decimals: number): string {
    const text = value.toFixed(decimals);
    return value < 0 && Number(text) === 0 ? (0).toFixed(decimals) : text;
}

function assertFormatDecimals(what: string, decimals: number): void {
    if (!(Number.isInteger(decimals) && decimals >= 0 && decimals <= 20)) {
        throw new Error(`${what}: a price format's decimals must be a whole number from 0 to 20, got ${decimals}`);
    }
}
