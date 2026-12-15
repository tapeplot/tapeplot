import { describe, expect, test } from 'bun:test';
import { PaneStack } from '../src/paneStack';
import { rebasedPercentScale, samePercentChange, scaleLabel, scaleToY, type PriceScale } from '../src/priceScale';
import { paneValueAt, seriesBox } from '../src/seriesReadouts';
import { SlotAxis } from '../src/slotAxis';
import type { Bar } from '../src/types';

// A series measured from its own percent base (`percentBase: 'own'`): two instruments at different prices in one pane
// in percent mode, each reading 0% at its own first value in view.

const HEIGHT = 400;

/** Ten bars closing at 100, 101, … 109. */
function bars(): Bar[] {
    return Array.from({ length: 10 }, (_, i) => ({
        time: 1_700_000_000 + i * 60,
        open: 100 + i,
        high: 100.5 + i,
        low: 99.5 + i,
        close: 100 + i,
        volume: 1
    }));
}

function barsStack(): PaneStack {
    const axis = new SlotAxis();
    axis.setBars(bars());
    const panes = new PaneStack(axis, 2, () => {});
    panes.setScaleOptions(0, { mode: 'percent' });
    return panes;
}

const ALL = { from: -0.5, to: 9.5 };
const compared = { color: '#E8A33D', width: 2, percentBase: 'own' as const };
/** A second instrument four times the price of the bars: 400, 404, 408, … */
const COMPARED = Array.from({ length: 10 }, (_, i) => 400 + 4 * i);

/** The y of a series' value where the frame draws it, on the scale `seriesBox` gives it. */
function drawnY(panes: PaneStack, pane: number, series: number, value: number): number | null {
    const contents = panes.pane(pane);
    const box = seriesBox(contents.series[series]!, contents.scale, HEIGHT);
    return box ? box.top + scaleToY(box.scale, box.height, value) : null;
}

describe('rebasing a value and a scale', () => {
    test('a value keeps its change in percent, from either sign of base', () => {
        expect(samePercentChange(110, 100, 400)).toBe(440);
        expect(samePercentChange(90, 100, 400)).toBe(360);
        expect(samePercentChange(100, 100, 400)).toBe(400);
        // A negative base: a value above it is still a rise, and stays one.
        expect(samePercentChange(-90, -100, 50)).toBe(55);
        expect(() => samePercentChange(1, 0, 1)).toThrow('non-zero base');
        expect(() => samePercentChange(NaN, 1, 1)).toThrow('finite');
    });

    test('a rebased scale puts every change at the height the pane scale puts it, and labels it from the new base', () => {
        const pane: PriceScale = { mode: 'percent', min: 95, max: 115, base: 100 };
        const own = rebasedPercentScale(pane, 400);
        expect(own).toEqual({ mode: 'percent', min: 380, max: 460, base: 400 });
        for (const change of [-5, 0, 7.5, 15]) {
            expect(scaleToY(own, HEIGHT, 400 * (1 + change / 100))).toBeCloseTo(scaleToY(pane, HEIGHT, 100 * (1 + change / 100)), 9);
        }
        expect(scaleLabel(own, 412, 2)).toBe('+3.00%');
        expect(rebasedPercentScale(pane, 100)).toBe(pane);
        expect(() => rebasedPercentScale({ mode: 'linear', min: 0, max: 1, base: 0 }, 1)).toThrow('Only a percent scale');
    });
});

describe('a series measured from its own base on a percent pane', () => {
    test('both instruments read 0% at the first slot in view, and are rebased again as the view moves', () => {
        const panes = barsStack();
        panes.addLine(0, compared).setValues(COMPARED);
        for (const [range, first] of [
            [ALL, 0],
            // A slot counts while any of it is in view: from 3.6 the first is slot 4, whose left half is.
            [{ from: 3.6, to: 9.5 }, 4],
            [{ from: 1.6, to: 6 }, 2]
        ] as const) {
            panes.fit(range);
            const scale = panes.pane(0).scale!;
            expect(scale.base).toBe(100 + first);
            expect(panes.pane(0).series[0]!.ownScale?.base).toBe(COMPARED[first]);
            // The first value in view of each is at the height of 0% on the pane's axis.
            expect(drawnY(panes, 0, 0, COMPARED[first]!)).toBeCloseTo(scaleToY(scale, HEIGHT, scale.base), 9);
            // The instrument's last value reads as its own change since that slot, at the height of that change.
            const last = COMPARED[9]!;
            const change = (last - COMPARED[first]!) / COMPARED[first]!;
            expect(scaleLabel(panes.pane(0).series[0]!.ownScale!, last, 2)).toBe(`+${(change * 100).toFixed(2)}%`);
            expect(drawnY(panes, 0, 0, last)).toBeCloseTo(scaleToY(scale, HEIGHT, scale.base * (1 + change)), 9);
        }
    });

    test('auto-fit takes the series in where it is drawn, not at its own prices', () => {
        const panes = barsStack();
        // Falls to half its first value while the bars rise by 9%.
        panes.addLine(0, compared).setValues([400, 300, 200]);
        panes.fit(ALL);
        const scale = panes.pane(0).scale!;
        expect(scale.min).toBeLessThan(samePercentChange(200, 400, 100));
        expect(scale.max).toBeLessThan(200);
        expect(scale.max).toBeGreaterThan(109.5);
    });

    test('a gap at the first slot is never read as zero: the base is the first value in view', () => {
        const panes = barsStack();
        panes.addLine(0, compared).setValues([NaN, NaN, 410, 420]);
        panes.fit(ALL);
        const scale = panes.pane(0).scale!;
        expect(scale.base).toBe(100);
        expect(panes.pane(0).series[0]!.ownScale?.base).toBe(410);
        expect(drawnY(panes, 0, 0, 410)).toBeCloseTo(scaleToY(scale, HEIGHT, 100), 9);
    });

    test('with no value in view, or a first value of zero, it has no base and is not drawn or fitted', () => {
        const panes = barsStack();
        const handle = panes.addLine(0, compared);
        handle.setValues([NaN, NaN, NaN, NaN, NaN, NaN, 1_000_000]);
        panes.fit({ from: -0.5, to: 4.5 });
        expect(panes.pane(0).series[0]!.ownScale).toBeNull();
        expect(drawnY(panes, 0, 0, 1_000_000)).toBeNull();
        expect(panes.pane(0).scale!.max).toBeLessThan(110);

        handle.setValues([0, 5, 10]);
        panes.fit(ALL);
        expect(panes.pane(0).series[0]!.ownScale).toBeNull();
        expect(drawnY(panes, 0, 0, 5)).toBeNull();
    });

    test('on a linear or log pane it is drawn at its values on the pane’s scale, as any series is', () => {
        for (const mode of ['linear', 'log'] as const) {
            const panes = barsStack();
            panes.setScaleOptions(0, { mode });
            panes.addLine(0, compared).setValues(COMPARED);
            panes.fit(ALL);
            const scale = panes.pane(0).scale!;
            expect(scale.mode).toBe(mode);
            expect(scale.max).toBeGreaterThan(436);
            expect(panes.pane(0).series[0]!.ownScale).toBeNull();
            expect(drawnY(panes, 0, 0, 420)).toBe(scaleToY(scale, HEIGHT, 420));
        }
    });

    test('a series on the pane’s base is drawn at its prices, as before', () => {
        const panes = barsStack();
        panes.addLine(0, { color: '#888', width: 1 }).setValues([100.5, 101.5]);
        panes.fit(ALL);
        const scale = panes.pane(0).scale!;
        expect(panes.pane(0).series[0]!.ownScale).toBeNull();
        expect(drawnY(panes, 0, 0, 101.5)).toBe(scaleToY(scale, HEIGHT, 101.5));
    });

    test('level lines and other prices stay at their prices on the pane’s scale', () => {
        const panes = barsStack();
        panes.addLevel(0, { price: 104, color: '#888', style: 'dashed', axisLabel: true });
        panes.addLine(0, compared).setValues(COMPARED);
        panes.fit(ALL);
        const scale = panes.pane(0).scale!;
        expect(panes.pane(0).levels[0]!.price).toBe(104);
        // The level is where the bar that closed at 104 closed, and reads as that bar's change from the base.
        expect(scaleLabel(scale, 104, 2)).toBe('+4.00%');
    });

    test('in a pane without bars, the keyboard’s crosshair reads a series measured from its own base where it is drawn', () => {
        const panes = barsStack();
        const pane = panes.addPane(1);
        panes.setScaleOptions(pane, { mode: 'percent' });
        panes.addLine(pane, compared).setValues([NaN, ...COMPARED.slice(1)]);
        panes.addLine(pane, { color: '#888', width: 1 }).setValues([50, 55]);
        panes.fit(ALL);
        const contents = panes.pane(pane);
        // The pane's base is its first series' first value in view, which is that series' own base too.
        expect(contents.scale?.base).toBe(404);
        expect(paneValueAt(contents, null, 1)).toBe(404);
        // Before the series has a value, the next series is read, on the pane's base.
        expect(paneValueAt(contents, null, 0)).toBe(50);

        panes.setScaleOptions(pane, { range: { min: 300, max: 500 } });
        panes.fit({ from: 2.6, to: 9.5 });
        const fixed = panes.pane(pane);
        expect(fixed.scale?.base).toBe(412);
        expect(fixed.series[0]!.ownScale?.base).toBe(412);
        expect(paneValueAt(fixed, null, 5)).toBe(COMPARED[5]);
    });

    test('a style is refused for an unknown base, or for an own base in a band', () => {
        const panes = barsStack();
        expect(() => panes.addLine(0, { ...compared, band: { top: 0.8, bottom: 1 } })).toThrow('cannot be measured from its own');
        expect(() => panes.addLine(0, { color: '#888', width: 1, percentBase: 'first' as unknown as 'own' })).toThrow(
            'percentBase "first"; use pane or own'
        );
        const area = panes.addArea(0, { ...compared, fill: '#888' });
        expect(() => area.setStyle({ ...compared, fill: '#888', band: { top: 0, bottom: 0.5 } })).toThrow('band');
        panes.addHistogram(0, { colors: { by: 'single', color: '#888' }, percentBase: 'own' });
        panes.addRange(0, { fill: '#888', percentBase: 'own' });
    });
});
