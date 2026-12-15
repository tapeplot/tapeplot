import { describe, expect, test } from 'bun:test';
import { SharedAxisWidth } from '../src/renderer/sharedAxisWidth';

/**
 * A chart as the shared width sees it, modeled on the canvas viewport: its axis is as wide as its own need or the
 * floor it was given, whichever is wider; on each frame it lays out its labels for the panes that leaves, and its
 * need grows (never shrinks) to what those labels take. It reports a changed need after the frame, as the viewport does.
 */
class ModelChart {
    own: number;
    floor: number | null = null;
    /** Whether something changed that the next frame must lay out. */
    dirty = true;
    /** Every axis width the chart was drawn at. */
    readonly drawnWidths: number[] = [];
    /** The need last reported. */
    private reported: number;
    private readonly chartWidth: number;
    private readonly needAt: (paneWidth: number) => number;

    constructor(own: number, chartWidth: number, needAt: (paneWidth: number) => number) {
        this.own = own;
        this.reported = own;
        this.chartWidth = chartWidth;
        this.needAt = needAt;
    }

    get width(): number {
        return this.floor === null ? this.own : Math.max(this.own, this.floor);
    }

    setFloor(width: number | null): void {
        if (width === this.floor) return;
        this.floor = width;
        this.dirty = true;
    }

    /** Draws a frame if one is due; returns the need to report when it changed since it was last reported. */
    frame(): number | null {
        if (!this.dirty) return null;
        this.dirty = false;
        const before = this.own;
        this.own = Math.max(this.own, this.needAt(this.chartWidth - this.width));
        this.drawnWidths.push(this.width);
        // A wider axis narrows the panes, which the next frame lays out again.
        if (this.own !== before) this.dirty = true;
        if (this.own === this.reported) return null;
        this.reported = this.own;
        return this.own;
    }

    /** New bars: the axis is measured afresh, which may need less than before. */
    remeasure(own: number): void {
        this.own = own;
        this.dirty = true;
    }
}

/** Links model charts with a shared width, as `linkCharts` does, and draws frames until every chart is still. */
function linkModels(charts: readonly ModelChart[]): { share: SharedAxisWidth<ModelChart>; settle: () => number } {
    const share = new SharedAxisWidth<ModelChart>((chart, width) => chart.setFloor(width));
    for (const chart of charts) share.need(chart, chart.own);
    const settle = (): number => {
        let frames = 0;
        while (charts.some((chart) => chart.dirty)) {
            if (++frames > 50) throw new Error('The charts never settled');
            const reports = charts.map((chart) => chart.frame());
            for (const [index, need] of reports.entries()) if (need !== null) share.need(charts[index]!, need);
        }
        return frames;
    };
    return { share, settle };
}

describe('a price axis width shared by linked charts', () => {
    test('every chart takes the widest need, and the narrower charts are drawn at it from their first frame', () => {
        const a = new ModelChart(60, 1400, () => 60);
        const b = new ModelChart(56, 1400, () => 56);
        const c = new ModelChart(56, 1400, () => 56);
        const { share, settle } = linkModels([a, b, c]);
        expect(share.width).toBe(60);
        expect(settle()).toBe(1);
        expect([a.width, b.width, c.width]).toEqual([60, 60, 60]);
        expect([b.drawnWidths, c.drawnWidths]).toEqual([[60], [60]]);
    });

    test('a chart that comes to need more widens the others in the next frame, and they settle there', () => {
        // Narrower panes give the second chart longer labels: it needs 64 once its panes are under 1340 pixels wide.
        const a = new ModelChart(56, 1400, (paneWidth) => (paneWidth < 1342 ? 60 : 56));
        const b = new ModelChart(56, 1400, (paneWidth) => (paneWidth < 1340 ? 64 : 56));
        const { settle } = linkModels([a, b]);
        expect(settle()).toBe(1);
        a.remeasure(62);
        expect(settle()).toBeLessThanOrEqual(3);
        expect([a.width, b.width]).toEqual([64, 64]);
        // Nobody was ever drawn narrower after being drawn wider: no width went back and forth.
        for (const chart of [a, b]) {
            for (let i = 1; i < chart.drawnWidths.length; i++)
                expect(chart.drawnWidths[i]!).toBeGreaterThanOrEqual(chart.drawnWidths[i - 1]!);
        }
    });

    test('never oscillates, whatever each chart needs at each pane width', () => {
        let seed = 99;
        const next = (): number => {
            seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
            return seed / 2_147_483_648;
        };
        for (let round = 0; round < 300; round++) {
            const charts = Array.from({ length: 2 + Math.floor(next() * 3) }, () => {
                const table = Array.from({ length: 64 }, () => 56 + 4 * Math.floor(next() * 12));
                return new ModelChart(56, 1000, (paneWidth) => table[paneWidth % 64]!);
            });
            const { share, settle } = linkModels(charts);
            settle();
            const widest = Math.max(...charts.map((chart) => chart.own));
            expect(share.width).toBe(widest);
            for (const chart of charts) expect(chart.width).toBe(widest);
        }
    });

    test('a chart that needs less after its bars are set afresh lets the others narrow; dissolving gives each its own width', () => {
        const a = new ModelChart(80, 1400, () => 56);
        const b = new ModelChart(60, 1400, () => 56);
        const { share, settle } = linkModels([a, b]);
        settle();
        expect(b.width).toBe(80);
        a.remeasure(56);
        settle();
        expect([a.width, b.width]).toEqual([60, 60]);
        share.dissolve();
        expect([a.floor, b.floor, share.width]).toEqual([null, null, null]);
        expect([a.width, b.width]).toEqual([56, 60]);
    });

    test('refuses a need that is not a width', () => {
        const share = new SharedAxisWidth<string>(() => {});
        expect(() => share.need('a', Number.NaN)).toThrow('cannot need a price axis');
        expect(() => share.need('a', -1)).toThrow('cannot need a price axis');
    });
});
