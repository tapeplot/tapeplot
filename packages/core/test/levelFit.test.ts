import { describe, expect, test } from 'bun:test';
import { PaneStack } from '../src/paneStack';
import { autoScale } from '../src/priceScale';
import { SlotAxis } from '../src/slotAxis';
import type { Bar } from '../src/types';
import type { LevelLine } from '../src/viewport';

/** Ten one-minute bars from 1,000 seconds, every one from 99 to 101. */
const BARS: Bar[] = Array.from({ length: 10 }, (_, i) => ({ time: 1000 + i * 60, open: 100, high: 101, low: 99, close: 100, volume: 1 }));
const timeOf = (slot: number): number => 1000 + slot * 60;
const ALL = { from: -0.5, to: 9.5 };

function stack(): PaneStack {
    const panes = new PaneStack(new SlotAxis(), 2, () => {});
    panes.setBars(BARS);
    return panes;
}

const level = (price: number, changes: Partial<LevelLine> = {}): LevelLine => ({ price, color: '#fff', style: 'dashed', ...changes });
const fitted = (min: number, max: number) => autoScale('linear', { min, max }, 0.1, 0);

describe('level lines in auto-fit', () => {
    test('by default a level line does not count, so a pane fits as it always did', () => {
        const panes = stack();
        panes.addLevel(0, level(120));
        panes.addLevel(0, level(80, { autoFit: false }));
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(fitted(99, 101));
    });

    test('a full-width level with autoFit is always taken in', () => {
        const panes = stack();
        panes.addLevel(0, level(120, { autoFit: true }));
        panes.fit({ from: 2, to: 4 });
        expect(panes.pane(0).scale).toEqual(fitted(99, 120));
    });

    test('a bounded level counts while any of it is in view by time, and not once it has scrolled out', () => {
        const panes = stack();
        // From slot 6 to slot 8.
        panes.addLevel(0, level(90, { autoFit: true, from: timeOf(6), to: timeOf(8) + 30 }));
        panes.fit({ from: 0, to: 6 });
        expect(panes.pane(0).scale).toEqual(fitted(90, 101));
        panes.fit({ from: 8, to: 9.5 });
        expect(panes.pane(0).scale).toEqual(fitted(90, 101));
        panes.fit({ from: 0, to: 5.9 });
        expect(panes.pane(0).scale).toEqual(fitted(99, 101));
        panes.fit({ from: 8.1, to: 9.5 });
        expect(panes.pane(0).scale).toEqual(fitted(99, 101));
    });

    test('ends beyond the slots are clamped to the first and the last, as the line is drawn', () => {
        const panes = stack();
        panes.addLevel(0, level(130, { autoFit: true, from: 0 }));
        panes.addLevel(0, level(70, { autoFit: true, to: 99_999_999 }));
        panes.fit({ from: 9, to: 12 });
        expect(panes.pane(0).scale).toEqual(fitted(70, 130));
        // Before the first slot only the line that runs from the left edge reaches.
        panes.fit({ from: -5, to: -1 });
        expect(panes.pane(0).scale).toEqual(fitted(70, 70));
    });

    test('a bounded level takes no part before the chart has slots, and a fixed range ignores levels', () => {
        const panes = new PaneStack(new SlotAxis(), 2, () => {});
        panes.addLevel(0, level(50, { autoFit: true, from: 1000 }));
        panes.fit(ALL);
        expect(panes.pane(0).scale).toBeNull();
        panes.addLevel(0, level(40, { autoFit: true }));
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(fitted(40, 40));
        panes.setScaleOptions(0, { range: { min: 0, max: 10 } });
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual({ mode: 'linear', min: 0, max: 10, base: 0 });
    });

    test('updating a level to count, or removing it, changes the next fit', () => {
        const panes = stack();
        const handle = panes.addLevel(0, level(110));
        handle.update(level(110, { autoFit: true }));
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(fitted(99, 110));
        handle.remove();
        panes.fit(ALL);
        expect(panes.pane(0).scale).toEqual(fitted(99, 101));
    });
});

describe("a level's title placement", () => {
    test('is checked when the level is added or updated', () => {
        const panes = stack();
        expect(() => panes.addLevel(0, level(100, { title: 'KL', titlePlacement: 'tag' }))).toThrow(
            'sets its title with its price but shows no price'
        );
        expect(() => panes.addLevel(0, level(100, { titlePlacement: 'middle' as unknown as LevelLine['titlePlacement'] }))).toThrow(
            'use left, right or tag'
        );
        expect(() => panes.addLevel(0, level(100, { autoFit: 'yes' as unknown as boolean }))).toThrow('autoFit must be true or false');
        expect(() => panes.addLevel(0, level(100, { title: 'PDL', titleSide: 'under' as unknown as 'below' }))).toThrow(
            'has its title on side "under"; use above or below'
        );
        const handle = panes.addLevel(0, level(100, { title: 'KL', titlePlacement: 'tag', axisLabel: true }));
        expect(() => handle.update(level(100, { title: 'KL', titlePlacement: 'tag' }))).toThrow('shows no price');
        handle.update(level(100, { title: 'KL', titlePlacement: 'right' }));
        expect(panes.pane(0).levels[0]?.titlePlacement).toBe('right');
    });
});
