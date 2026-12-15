import type { RibbonItem } from './scene';
import type { TimeIndex } from './timeIndex';
import type { UnixSeconds } from './types';

/**
 * One round trip: a single entry and a single exit; or a trade still open, entered and not yet exited, which has
 * neither `exitTime` nor `exitPrice` (give both or neither).
 */
export interface TradeSpan {
    side: 'long' | 'short';
    entryTime: UnixSeconds;
    entryPrice: number;
    /** When the trade closed; absent, with `exitPrice`, while it is open. */
    exitTime?: UnixSeconds;
    exitPrice?: number;
    /** The text of the flag at the entry, such as "L 182.10"; no flag when absent. */
    entryText?: string;
    /** The text of the flag at the exit, such as "+3.4%"; no flag when absent. An open trade has none. */
    exitText?: string;
    /**
     * Whether the trade made money, which colors its exit flag. Defaults to the sign of `tradeProfitPerUnit`, a trade
     * at break-even counting as a profit. An open trade has none.
     */
    outcome?: 'profit' | 'loss';
    /** Reported by hit testing for a point on the ribbon or its flags. */
    id?: string;
}

/** A flag's fill and the color of its text. */
export interface TradeFlagStyle {
    fill: string;
    ink: string;
}

/** The colors of the trade ribbons `tradeRibbonItems` makes: the span's tint, its price lines and its flags. */
export interface TradeRibbonStyle {
    /** The tint of the span from entry to exit. Usually translucent. */
    fill: string;
    /** The hairlines at the entry and exit prices. */
    line: string;
    /** The flag at the entry. */
    entryFlag: TradeFlagStyle;
    /** The flag at the exit of a trade that made money, and of one that lost it. */
    profit: TradeFlagStyle;
    loss: TradeFlagStyle;
}

/** Profit per unit of a closed trade, positive when the trade made money. Throws for an open trade, which has none yet. */
export function tradeProfitPerUnit(trade: TradeSpan): number {
    if (trade.exitPrice === undefined) throw new Error('An open trade has no profit yet');
    return trade.side === 'long' ? trade.exitPrice - trade.entryPrice : trade.entryPrice - trade.exitPrice;
}

/**
 * The scene items for a set of trades: a ribbon for each, its span tinted from the entry bar's slot to the exit bar's,
 * a hairline at each price across it, and a flag at each end that has text (see `RibbonItem`). An open trade's ribbon
 * runs on through the chart's last bar, with only the entry's hairline and flag. Throws for a trade with an exit time
 * and no exit price or the other way round, and for an open trade with exit text or an outcome.
 */
export function tradeRibbonItems(trades: readonly TradeSpan[], timeIndex: TimeIndex, style: TradeRibbonStyle): RibbonItem[] {
    const items: RibbonItem[] = [];
    for (const trade of trades) {
        if ((trade.exitTime === undefined) !== (trade.exitPrice === undefined)) {
            throw new Error(
                `Trade entered at ${trade.entryTime} has an exit ${trade.exitTime === undefined ? 'price' : 'time'} alone; give both or neither`
            );
        }
        if (trade.outcome !== undefined && trade.outcome !== 'profit' && trade.outcome !== 'loss') {
            throw new Error(`Trade outcome must be profit or loss, got ${JSON.stringify(trade.outcome)}`);
        }
        const base = {
            kind: 'ribbon' as const,
            ...(trade.id === undefined ? {} : { id: trade.id }),
            entry: { index: timeIndex.indexOf(trade.entryTime), price: trade.entryPrice },
            side: trade.side,
            fill: style.fill,
            line: style.line,
            ...(trade.entryText === undefined ? {} : { entryFlag: { text: trade.entryText, ...style.entryFlag } })
        };
        if (trade.exitTime === undefined || trade.exitPrice === undefined) {
            if (trade.exitText !== undefined || trade.outcome !== undefined) {
                throw new Error(`Trade entered at ${trade.entryTime} is open, so it can have no exit text or outcome`);
            }
            items.push(base);
            continue;
        }
        if (trade.exitTime < trade.entryTime) {
            throw new Error(`Trade exits before it enters: entry ${trade.entryTime}, exit ${trade.exitTime}`);
        }
        const outcome = trade.outcome ?? (tradeProfitPerUnit(trade) >= 0 ? 'profit' : 'loss');
        const exitStyle = outcome === 'profit' ? style.profit : style.loss;
        items.push({
            ...base,
            exit: { index: timeIndex.indexOf(trade.exitTime), price: trade.exitPrice },
            ...(trade.exitText === undefined ? {} : { exitFlag: { text: trade.exitText, ...exitStyle } })
        });
    }
    return items;
}
