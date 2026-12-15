import { describe, expect, test } from 'bun:test';
import { dayLineColumns, sessionBands, type ColumnBand, type SessionFills } from '../src/sessionBands';
import type { SessionKind, SessionRun } from '../src/sessions';
import type { TimeView } from '../src/timeAxis';

const RATIOS = [1, 1.25, 1.5, 2, 3];

/** `days` trading days of 960 one-minute bars: 330 pre-market, 390 regular, 240 after-hours. */
function extendedDays(days: number): SessionRun[] {
    const runs: SessionRun[] = [];
    for (let day = 0; day < days; day++) {
        const start = day * 960;
        runs.push({ from: start, to: start + 329, kind: 'pre', tradingDay: day });
        runs.push({ from: start + 330, to: start + 719, kind: 'regular', tradingDay: day });
        runs.push({ from: start + 720, to: start + 959, kind: 'post', tradingDay: day });
    }
    return runs;
}

/** The fill of the session under the center of device column `column`, found bar by bar: the rule the bands must follow. */
function fillUnderColumn(runs: readonly SessionRun[], view: TimeView, ratio: number, column: number, fills: SessionFills): string | null {
    const index = view.from + (column + 0.5) / ratio / view.slotWidth;
    // Bar i's slot runs from i − 0.5 to i + 0.5.
    const bar = Math.floor(index + 0.5);
    const run = runs.find((candidate) => candidate.from <= bar && bar <= candidate.to);
    return run ? (fills[run.kind] ?? null) : null;
}

function fillOfBand(bands: readonly ColumnBand[], column: number): string | null {
    return bands.find((band) => band.left <= column && column < band.right)?.fill ?? null;
}

describe('session bands', () => {
    test('a wide run covers its bars edge to edge, from the first index less a half to the last plus a half', () => {
        const runs: SessionRun[] = [
            { from: 0, to: 2, kind: 'pre', tradingDay: 1 },
            { from: 3, to: 5, kind: 'regular', tradingDay: 1 },
            { from: 6, to: 7, kind: 'post', tradingDay: 1 }
        ];
        const view = { from: -0.5, slotWidth: 10 };
        expect(sessionBands(runs, view, 1, 100, { pre: 'P', post: 'Q' })).toEqual([
            { left: 0, right: 30, fill: 'P' },
            { left: 60, right: 80, fill: 'Q' }
        ]);
        expect(sessionBands(runs, view, 2, 200, { pre: 'P', post: 'Q' })).toEqual([
            { left: 0, right: 60, fill: 'P' },
            { left: 120, right: 160, fill: 'Q' }
        ]);
    });

    test('a kind without a fill is not shaded, and bands are cut to the pane', () => {
        const runs = extendedDays(2);
        const view = { from: 500, slotWidth: 1 };
        const bands = sessionBands(runs, view, 1, 400, { post: 'Q' });
        // After-hours starts at bar 720, whose slot begins at 719.5: x = 219.5, the center of column 219.
        expect(bands).toEqual([{ left: 219, right: 400, fill: 'Q' }]);
    });

    test('after-hours and the next pre-market, shaded alike, join into one band', () => {
        const runs = extendedDays(2);
        const view = { from: -0.5, slotWidth: 0.5 };
        const bands = sessionBands(runs, view, 1, 960, { pre: 'S', post: 'S' });
        expect(bands).toEqual([
            { left: 0, right: 165, fill: 'S' },
            { left: 360, right: 645, fill: 'S' },
            { left: 840, right: 960, fill: 'S' }
        ]);
    });

    test('at any zoom each device column takes the session under its center, one band at most per column', () => {
        const runs = extendedDays(60);
        const fillSets: SessionFills[] = [{ pre: 'S', post: 'S' }, { pre: 'P', post: 'Q' }, { regular: 'R' }];
        for (const ratio of RATIOS) {
            const columns = Math.round(700 * ratio);
            for (const slotWidth of [12, 1, 0.37, 0.05, 0.012, 0.0031]) {
                for (const from of [-3.7, 0, 151.25, 9_000.5]) {
                    const view = { from, slotWidth };
                    for (const fills of fillSets) {
                        const bands = sessionBands(runs, view, ratio, columns, fills);
                        for (const [i, band] of bands.entries()) {
                            expect(band.left).toBeGreaterThanOrEqual(0);
                            expect(band.right).toBeLessThanOrEqual(columns);
                            expect(band.right).toBeGreaterThan(band.left);
                            const next = bands[i + 1];
                            // Ordered, and two bands touch only if their fills differ.
                            if (next) expect(next.left > band.right || (next.left === band.right && next.fill !== band.fill)).toBe(true);
                        }
                        expect(bands.length).toBeLessThanOrEqual(columns);
                        for (let column = 0; column < columns; column++)
                            expect(fillOfBand(bands, column)).toBe(fillUnderColumn(runs, view, ratio, column, fills));
                    }
                }
            }
        }
    });
});

describe('day lines', () => {
    test('each line sits in the first column of its day, where the day would start a band', () => {
        const runs = extendedDays(3);
        const view = { from: -0.5, slotWidth: 0.4 };
        const lines = dayLineColumns([960, 1920], view, 1, 1200);
        expect(lines).toEqual([384, 768]);
        const firstBands = sessionBands(runs, view, 1, 1200, { pre: 'P' });
        expect(firstBands.slice(1).map((band) => band.left)).toEqual(lines);
    });

    test('days narrower than a column share one line, and lines outside the pane are left out', () => {
        const dayStarts = Array.from({ length: 400 }, (_, day) => day * 960);
        const view = { from: 100_000, slotWidth: 0.0005 };
        for (const ratio of RATIOS) {
            const columns = Math.round(120 * ratio);
            const lines = dayLineColumns(dayStarts, view, ratio, columns);
            for (const [i, column] of lines.entries()) {
                expect(column).toBeGreaterThanOrEqual(0);
                expect(column).toBeLessThan(columns);
                if (i > 0) expect(column).toBeGreaterThan(lines[i - 1]!);
            }
            // Two days to a column at ratio 1: roughly half as many lines as days in view.
            expect(lines.length).toBeLessThanOrEqual(columns);
            expect(lines.length).toBeGreaterThan(0);
        }
    });

    test('no days, no lines', () => {
        expect(dayLineColumns([], { from: 0, slotWidth: 1 }, 1, 100)).toEqual([]);
    });
});

test('a fill for every kind shades every column that has a session under it', () => {
    // A record of every kind, so a kind added to the union shows up here as a type error.
    const fills: Record<SessionKind, string> = { pre: 'F', regular: 'F', post: 'F', closed: 'F' };
    expect(sessionBands(extendedDays(1), { from: -0.5, slotWidth: 1 }, 1, 960, fills)).toEqual([{ left: 0, right: 960, fill: 'F' }]);
});
