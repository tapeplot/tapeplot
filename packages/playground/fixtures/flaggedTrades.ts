import { priceChangeText } from '@tapeplot/core/internal';
import type { Bar, TradeSpan } from '@tapeplot/core';

/**
 * A trade from the close of bar `entry` to the close of bar `exit`, with flags as a host would write them: the side and
 * the entry price at the entry ("L 182.10"), and the trade's result in percent at the exit, a short gaining as the
 * price falls.
 */
export function flaggedTrade(bars: readonly Bar[], side: TradeSpan['side'], entry: number, exit: number): TradeSpan {
    const entryBar = bars[entry];
    const exitBar = bars[exit];
    if (!entryBar || !exitBar) throw new Error(`There is no bar ${entry} or ${exit} to trade between`);
    const entryPrice = entryBar.close;
    const exitPrice = exitBar.close;
    // A short's result is the price's change turned over: its percent of the entry price, with the sign reversed.
    const result = priceChangeText(entryPrice, side === 'long' ? exitPrice : 2 * entryPrice - exitPrice, { decimals: 2 }).percent;
    if (result === null) throw new Error(`A trade cannot enter at a price of zero, as bar ${entry} closes`);
    return {
        side,
        entryTime: entryBar.time,
        entryPrice,
        exitTime: exitBar.time,
        exitPrice,
        entryText: `${side === 'long' ? 'L' : 'S'} ${entryPrice.toFixed(2)}`,
        exitText: result
    };
}

/** A trade entered at the close of bar `entry` and not yet closed, with its entry flag as `flaggedTrade` writes it. */
export function openTrade(bars: readonly Bar[], side: TradeSpan['side'], entry: number): TradeSpan {
    const entryBar = bars[entry];
    if (!entryBar) throw new Error(`There is no bar ${entry} to enter at`);
    return {
        side,
        entryTime: entryBar.time,
        entryPrice: entryBar.close,
        entryText: `${side === 'long' ? 'L' : 'S'} ${entryBar.close.toFixed(2)}`
    };
}
