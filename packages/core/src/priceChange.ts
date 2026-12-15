import { formatPrice, type PriceTextOptions } from './priceFormat';

/** The minus sign the chart writes before a fall, which is as wide as the plus sign, so signed figures line up. */
export const MINUS = '−';

/** A change from one price to another, written: the amount in a pane's price format and the percentage, each signed. */
export interface PriceChangeText {
    /** As `+0.14` or `−0.14`; a change written as zero (`+0.00`), a fall too small to show included, has a plus sign. */
    amount: string;
    /** As `+0.07%` with two decimals; null when the price it is a change from is zero, of which no percentage can be taken. */
    percent: string | null;
}

/**
 * The change from `from` to `to`, written as a pane with `options` writes prices: the amount, and the percentage of
 * `from`. Both are signed, a fall with a true minus sign. Throws for a price that is not finite.
 */
export function priceChangeText(from: number, to: number, options: PriceTextOptions): PriceChangeText {
    if (!Number.isFinite(from) || !Number.isFinite(to)) throw new Error(`A change runs between finite prices, got ${from} and ${to}`);
    const change = to - from;
    // A minus sign only before a figure that is not written as zero, so a tiny fall does not read as "−0.00".
    const signed = (value: number, text: string): string => `${value < 0 && /[1-9]/.test(text) ? MINUS : '+'}${text}`;
    const writer = options.format?.kind === 'custom' ? options.format.amount : undefined;
    const amount = signed(change, writer ? writer(Math.abs(change)) : formatPrice(options, Math.abs(change)));
    if (from === 0) return { amount, percent: null };
    const percent = (change / Math.abs(from)) * 100;
    return { amount, percent: `${signed(percent, Math.abs(percent).toFixed(2))}%` };
}
