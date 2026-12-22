import type { BarSeries } from './barSeries';

/** The running sums of a least-squares fit, centered on their means so that long spans and large prices lose nothing. */
interface FitSums {
    count: number;
    meanX: number;
    meanY: number;
    xx: number;
    xy: number;
    yy: number;
}

const NO_BARS: Readonly<FitSums> = { count: 0, meanX: 0, meanY: 0, xx: 0, xy: 0, yy: 0 };

/** The sums with one more point (Welford's update). */
function withPoint(sums: Readonly<FitSums>, x: number, y: number): FitSums {
    const count = sums.count + 1;
    const dx = x - sums.meanX;
    const dy = y - sums.meanY;
    const meanX = sums.meanX + dx / count;
    const meanY = sums.meanY + dy / count;
    return {
        count,
        meanX,
        meanY,
        xx: sums.xx + dx * (x - meanX),
        xy: sums.xy + dx * (y - meanY),
        yy: sums.yy + dy * (y - meanY)
    };
}

/**
 * The straight line that best fits the closes of a span of bars (ordinary least squares over the bars' slots), and how far
 * the closes stand from it: the standard deviation is the root mean square of their distances from the line. On a log
 * scale the logarithms of the closes are fitted, so the line and its bands are straight on screen there too.
 *
 * It reads the bars it is given and none past the last of them, so on a chart that is replaying it uses nothing after the
 * replay's cursor: a span that reaches past the cursor is fitted to the bars shown so far.
 *
 * It keeps the running sums and carries them on as bars change: a new or changed last bar costs one step, and only bars
 * replaced whole (`BarSeries.revision` moved), another first bar or an earlier end sum again from the first bar.
 */
export class RegressionFit {
    private from = 0;
    private last = -1;
    private log = false;
    private revision = -1;
    /** The sums of every bar of the span but the last, which may still change. */
    private settled: Readonly<FitSums> = NO_BARS;
    private slope = 0;
    private level = 0;
    private meanX = 0;
    private deviation = 0;

    /**
     * Brings the fit up to date with bars `from` to `to`, whole slots, both included. The span ends at the last bar there
     * is; one that starts before the first bar or after the last has no fit.
     */
    sync(bars: BarSeries, from: number, to: number, log: boolean): void {
        if (!Number.isInteger(from) || !Number.isInteger(to) || to < from)
            throw new Error(`A regression is fitted from one whole bar to the same or a later one, got ${from} to ${to}`);
        const last = Math.min(to, bars.length - 1);
        if (from < 0 || last < from) {
            this.last = -1;
            this.revision = -1;
            return;
        }
        const carriesOn =
            this.revision === bars.revision && this.from === from && this.log === log && this.last >= from && last >= this.last;
        const { close } = bars;
        const y = (bar: number): number => (log ? Math.log(close[bar]!) : close[bar]!);
        let sums = carriesOn ? this.settled : NO_BARS;
        for (let bar = carriesOn ? this.last : from; bar < last; bar++) sums = withPoint(sums, bar - from, y(bar));
        this.settled = sums;
        const all = withPoint(sums, last - from, y(last));
        this.from = from;
        this.last = last;
        this.log = log;
        this.revision = bars.revision;
        this.slope = all.xx > 0 ? all.xy / all.xx : 0;
        this.level = all.meanY;
        this.meanX = all.meanX;
        this.deviation = Math.sqrt(Math.max(0, all.yy - this.slope * all.xy) / all.count);
    }

    /** The last bar fitted; -1 when there is no fit. */
    get lastBar(): number {
        return this.last;
    }

    /**
     * The price of the line at a slot, `deviations` standard deviations above it (below, when negative). NaN when there
     * is no fit, or on a log scale when a close is at or below zero.
     */
    price(slot: number, deviations = 0): number {
        if (this.last < 0) return Number.NaN;
        const value = this.level + this.slope * (slot - this.from - this.meanX) + deviations * this.deviation;
        return this.log ? Math.exp(value) : value;
    }
}
