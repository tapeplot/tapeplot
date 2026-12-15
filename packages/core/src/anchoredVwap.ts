import type { BarSeries } from './barSeries';

/**
 * The volume-weighted average price from an anchor bar on: at each bar from the anchor to the last, the sum of each
 * bar's typical price, (high + low + close) / 3, times its volume, over the sum of the volumes, both from the anchor's
 * bar through that bar. The value depends on the bars it reads, and so on the chart's bar interval: the same anchor on
 * daily and on minute bars gives different lines.
 *
 * It keeps the running sums and carries them on as bars change: a new last bar or a changed last bar costs one step,
 * and only bars replaced whole (`BarSeries.revision` moved) or a new anchor sum again from the anchor. Where no volume
 * has traded since the anchor the value is NaN, a gap: with no volume there is nothing to weight.
 */
export class AnchoredVwap {
    private anchor: number;
    /** Running sums of typical price times volume, and of volume, at each bar from the anchor; index 0 is the anchor's bar. */
    private readonly priceVolume: number[] = [];
    private readonly volumes: number[] = [];
    /** The bars' revision and length the sums were taken at, or -1 before the first sum. */
    private revision = -1;
    private summedTo = -1;

    /** @param anchor The anchor's bar, a whole slot index. */
    constructor(anchor: number) {
        this.anchor = checkedAnchor(anchor);
    }

    /** The anchor's bar. */
    get anchorBar(): number {
        return this.anchor;
    }

    /** Moves the anchor; the sums start again at the next `sync`. */
    setAnchor(anchor: number): void {
        const next = checkedAnchor(anchor);
        if (next === this.anchor) return;
        this.anchor = next;
        this.revision = -1;
    }

    /**
     * Brings the sums up to date with the bars. Between replacements only the last bar can have changed and new bars
     * been added, so it sums from the last bar it summed on. An anchor before the first bar or after the last has no
     * sums.
     */
    sync(bars: BarSeries): void {
        const count = bars.length;
        const anchor = this.anchor;
        let from: number;
        if (this.revision !== bars.revision || this.summedTo >= count || this.summedTo < anchor) {
            this.priceVolume.length = 0;
            this.volumes.length = 0;
            from = anchor;
        } else {
            // The last bar summed may have changed since; it and everything after it are summed again.
            from = this.summedTo;
            this.priceVolume.length = from - anchor;
            this.volumes.length = from - anchor;
        }
        this.revision = bars.revision;
        if (anchor < 0 || anchor >= count) {
            this.priceVolume.length = 0;
            this.volumes.length = 0;
            this.summedTo = -1;
            return;
        }
        const { high, low, close, volume } = bars;
        let sumPriceVolume = from > anchor ? this.priceVolume[from - anchor - 1]! : 0;
        let sumVolume = from > anchor ? this.volumes[from - anchor - 1]! : 0;
        for (let bar = from; bar < count; bar++) {
            const typical = (high[bar]! + low[bar]! + close[bar]!) / 3;
            sumPriceVolume += typical * volume[bar]!;
            sumVolume += volume[bar]!;
            this.priceVolume.push(sumPriceVolume);
            this.volumes.push(sumVolume);
        }
        this.summedTo = count - 1;
    }

    /** The last bar with a value; -1 when there is none. */
    get lastBar(): number {
        return this.summedTo;
    }

    /** The value at a bar, as of the latest `sync`; NaN outside the anchor's bar to the last bar, and where no volume has traded. */
    value(bar: number): number {
        const offset = bar - this.anchor;
        if (!Number.isInteger(bar) || offset < 0 || bar > this.summedTo) return Number.NaN;
        const volume = this.volumes[offset]!;
        return volume > 0 ? this.priceVolume[offset]! / volume : Number.NaN;
    }
}

function checkedAnchor(anchor: number): number {
    if (!Number.isInteger(anchor)) throw new Error(`An anchored VWAP is anchored on a whole bar, got ${anchor}`);
    return anchor;
}
