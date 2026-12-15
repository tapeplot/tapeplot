import type { Bar } from './types';

/**
 * How a bar that is still forming is drawn during a replay, when the host has no finer bars for it.
 *
 * The bar follows a stated path through its own open, high, low and close: a rising bar (closing at or above its open)
 * goes open → low → high → close, a falling one open → high → low → close. It moves along that path at a constant speed
 * in price, so each leg takes a share of the bar's time in proportion to its length; a bar whose open, high, low and
 * close are all equal stays at its open. Its high and low are the furthest it has been so far, its close is where it is
 * now, and its volume grows in step with the fraction (half the bar's time, half its volume). The path is made from the
 * finished bar, so it is illustrative: a replay says so (`ReplayView.illustrative`) for a host to label it.
 */
export function pathBar(bar: Readonly<Bar>, fraction: number, out: Bar): Bar {
    if (!(fraction >= 0 && fraction <= 1)) throw new Error(`A forming bar's fraction must be from 0 to 1, got ${fraction}`);
    const { open, high, low, close } = bar;
    out.time = bar.time;
    out.open = open;
    out.volume = bar.volume * fraction;
    const rising = close >= open;
    // The three legs, in the order the bar travels them.
    const first = rising ? open - low : high - open;
    const second = high - low;
    const third = rising ? high - close : close - low;
    const traveled = fraction * (first + second + third);
    if (traveled <= first) {
        const price = rising ? open - traveled : open + traveled;
        out.close = price;
        out.high = rising ? open : price;
        out.low = rising ? price : open;
    } else if (traveled <= first + second) {
        const along = traveled - first;
        const price = rising ? low + along : high - along;
        out.close = price;
        out.high = rising ? Math.max(open, price) : high;
        out.low = rising ? low : Math.min(open, price);
    } else {
        const along = traveled - first - second;
        out.close = rising ? high - along : low + along;
        out.high = high;
        out.low = low;
    }
    // At the end of the path the bar is the bar itself, exactly, whatever the rounding on the way.
    if (fraction === 1) out.close = close;
    return out;
}

/** Writes a copy of `bar` into `out`. */
export function copyBar(bar: Readonly<Bar>, out: Bar): Bar {
    out.time = bar.time;
    out.open = bar.open;
    out.high = bar.high;
    out.low = bar.low;
    out.close = bar.close;
    out.volume = bar.volume;
    return out;
}

/** A bar with every field zero, for scratch space that is overwritten before it is read. */
export const emptyBar = (): Bar => ({ time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 });
