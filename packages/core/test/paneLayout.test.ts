import { describe, expect, test } from 'bun:test';
import { separatorSizes, separatorWeights, stackPanes, type PaneBox } from '../src/paneLayout';

const RATIOS = [1, 1.25, 1.5, 2, 3];

/** Checks what every layout must hold: in order, on whole device pixels, one device pixel apart, ending at the bottom. */
function expectWellFormed(boxes: readonly PaneBox[], available: number, ratio: number): void {
    const onPixel = (value: number): void => expect(Math.abs(value * ratio - Math.round(value * ratio))).toBeLessThan(1e-9);
    expect(boxes[0]?.top).toBe(0);
    for (const [pane, box] of boxes.entries()) {
        expect(box.height).toBeGreaterThanOrEqual(0);
        onPixel(box.top);
        const next = boxes[pane + 1];
        if (next) {
            onPixel(box.top + box.height);
            expect((next.top - (box.top + box.height)) * ratio).toBeCloseTo(1, 9);
        } else {
            expect(box.top + box.height).toBeCloseTo(available, 9);
        }
    }
}

describe('stacking panes', () => {
    test('a single pane fills the height exactly, whatever the pixel ratio', () => {
        for (const ratio of RATIOS)
            for (const available of [1, 333.5, 614]) expect(stackPanes([1], available, ratio, 32)).toEqual([{ top: 0, height: available }]);
    });

    test('heights follow the weights, on whole device pixels, with one device pixel between panes', () => {
        for (const ratio of RATIOS) {
            const boxes = stackPanes([1, 0.25, 0.25, 0.5], 614, ratio, 32);
            expect(boxes).toHaveLength(4);
            expectWellFormed(boxes, 614, ratio);
            const content = 614 - 3 / ratio;
            for (const [pane, weight] of [1, 0.25, 0.25, 0.5].entries()) {
                // Rounding each boundary to a device pixel moves a pane by at most one pixel in all.
                expect(Math.abs(boxes[pane]!.height - (content * weight) / 2)).toBeLessThanOrEqual(1 / ratio + 1e-9);
            }
        }
    });

    test('rounding does not build up down a long stack', () => {
        const weights = Array.from({ length: 12 }, () => 1);
        for (const ratio of RATIOS) {
            const boxes = stackPanes(weights, 600, ratio, 0);
            expectWellFormed(boxes, 600, ratio);
            const ideal = (600 - 11 / ratio) / 12;
            for (const box of boxes) expect(Math.abs(box.height - ideal)).toBeLessThanOrEqual(1 / ratio + 1e-9);
        }
    });

    test('no pane is shorter than the minimum while there is room; the others share what is left by weight', () => {
        const boxes = stackPanes([1, 0.02, 0.5], 400, 1, 40);
        expectWellFormed(boxes, 400, 1);
        expect(boxes[1]!.height).toBe(40);
        // The rest, 358 pixels less two separators, split two to one.
        expect(boxes[0]!.height / boxes[2]!.height).toBeCloseTo(2, 1);
        expect(boxes[0]!.height + boxes[2]!.height).toBe(400 - 2 - 40);
    });

    test('raising one pane to the minimum can push another below it, and that one is raised too', () => {
        const boxes = stackPanes([10, 1, 1.2], 300, 1, 40);
        expectWellFormed(boxes, 300, 1);
        expect(boxes[1]!.height).toBe(40);
        expect(boxes[2]!.height).toBe(40);
        expect(boxes[0]!.height).toBe(300 - 2 - 80);
    });

    test('when there is not room for every minimum, every pane shrinks by its weight instead', () => {
        const boxes = stackPanes([2, 1, 1], 61, 1, 40);
        expectWellFormed(boxes, 61, 1);
        expect(boxes.map((box) => box.height)).toEqual([30, 14, 15]);
    });

    test('a chart too short for its separators still gives every pane a place, of no height', () => {
        const boxes = stackPanes([1, 1, 1], 1, 2, 32);
        for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(0);
        expect(boxes[2]!.top + boxes[2]!.height).toBeLessThanOrEqual(1);
    });

    test('bad input is refused', () => {
        expect(() => stackPanes([], 100, 1, 0)).toThrow('at least one pane');
        expect(() => stackPanes([1, 0], 100, 1, 0)).toThrow('Pane 1 needs a positive, finite weight, got 0');
        expect(() => stackPanes([1, Number.NaN], 100, 1, 0)).toThrow('Pane 1');
        expect(() => stackPanes([1], -1, 1, 0)).toThrow('Height to lay out');
        expect(() => stackPanes([1], 100, 0, 0)).toThrow('Pixel ratio');
        expect(() => stackPanes([1], 100, 1, -5)).toThrow('Minimum pane height');
    });
});

describe('dragging a separator', () => {
    const heightsOf = (weights: readonly number[], available: number, ratio: number, min: number): number[] =>
        stackPanes(weights, available, ratio, min).map((box) => box.height);

    test('the panes either side trade height, keep their combined height, and the others do not move', () => {
        for (const ratio of RATIOS) {
            const weights = [1, 0.25, 0.25, 0.5];
            const before = heightsOf(weights, 614, ratio, 32);
            for (const dy of [-40, -7.5, 0, 12, 40]) {
                const next = separatorWeights(weights, 1, dy, 614, ratio, 32);
                const after = heightsOf(next, 614, ratio, 32);
                expect(after[0]).toBe(before[0]!);
                expect(after[3]).toBe(before[3]!);
                expect(after[1]! + after[2]!).toBeCloseTo(before[1]! + before[2]!, 9);
                // The new boundary falls on a whole device pixel, so it is off the pointer by less than one.
                expect(Math.abs(after[1]! - (before[1]! + dy))).toBeLessThanOrEqual(1 / ratio + 1e-9);
                // The weights of the pair keep their sum, so the host reads back no rounding drift.
                expect(next[1]! + next[2]!).toBeCloseTo(0.5, 12);
            }
        }
    });

    test('neither pane is squeezed below the minimum height, however far the separator is dragged', () => {
        const weights = [1, 0.3, 0.3];
        for (const dy of [-1000, 1000]) {
            const after = heightsOf(separatorWeights(weights, 0, dy, 600, 1, 32), 600, 1, 32);
            expect(Math.min(after[0]!, after[1]!)).toBe(32);
            expect(after[2]).toBe(heightsOf(weights, 600, 1, 32)[2]!);
        }
    });

    test('a pane held at the minimum grows from the minimum, not from its own small weight', () => {
        const weights = [1, 0.02, 0.5];
        const before = heightsOf(weights, 400, 1, 40);
        expect(before[1]).toBe(40);
        // Already at the minimum, it cannot give up height.
        expect(heightsOf(separatorWeights(weights, 0, 15, 400, 1, 40), 400, 1, 40)).toEqual(before);
        const after = heightsOf(separatorWeights(weights, 0, -15, 400, 1, 40), 400, 1, 40);
        expect(after[1]).toBe(55);
        expect(after[0]).toBe(before[0]! - 15);
        expect(after[2]).toBe(before[2]!);
    });

    test('panes already shorter than the minimum, in a short chart, are not stretched to it by a drag', () => {
        const weights = [1, 1];
        const before = heightsOf(weights, 41, 1, 32);
        const next = separatorWeights(weights, 0, -100, 41, 1, 32);
        for (const weight of next) expect(weight > 0 && weight < Infinity).toBe(true);
        const after = heightsOf(next, 41, 1, 32);
        expect(after[0]! + after[1]!).toBe(before[0]! + before[1]!);
        expect(Math.min(...after)).toBeGreaterThanOrEqual(Math.min(...before));
    });

    test('bad input is refused', () => {
        expect(() => separatorWeights([1, 1], 1, 10, 400, 1, 32)).toThrow('There is no separator below pane 1');
        expect(() => separatorWeights([1, 1], -1, 10, 400, 1, 32)).toThrow('separators are below panes 0 to 0');
        expect(() => separatorWeights([1], 0, 10, 400, 1, 32)).toThrow('There is no separator below pane 0');
        expect(() => separatorWeights([1, 1], 0, Number.NaN, 400, 1, 32)).toThrow('finite number of pixels');
        expect(() => separatorWeights([1, 0], 0, 10, 400, 1, 32)).toThrow('Pane 1 needs a positive, finite weight');
    });
});

describe('a gap between panes', () => {
    test('is the gap asked for in whole device pixels, ground the panes do not take, and the last pane still ends at the bottom', () => {
        for (const ratio of [1, 1.5, 2]) {
            const boxes = stackPanes([3, 1, 1], 500, ratio, 30, undefined, 8);
            const rows = Math.round(8 * ratio);
            for (let pane = 0; pane < boxes.length - 1; pane++) {
                const upper = boxes[pane]!;
                const lower = boxes[pane + 1]!;
                expect(Math.round((lower.top - upper.top - upper.height) * ratio)).toBe(rows);
                expect(Math.round(lower.top * ratio)).toBeCloseTo(lower.top * ratio, 9);
            }
            const last = boxes.at(-1)!;
            expect(last.top + last.height).toBeCloseTo(500, 9);
            // The panes share what the gaps leave, by weight.
            const heights = boxes.map((box) => box.height);
            expect(heights.reduce((sum, height) => sum + height, 0)).toBeCloseTo(500 - (2 * rows) / ratio, 9);
        }
    });

    test('is one device pixel when not given or when asked for less, and refuses a gap that is not a size', () => {
        expect(stackPanes([1, 1], 101, 1, 0)).toEqual(stackPanes([1, 1], 101, 1, 0, undefined, 0.2));
        expect(stackPanes([1, 1], 101, 1, 0)).toEqual([
            { top: 0, height: 50 },
            { top: 51, height: 50 }
        ]);
        expect(() => stackPanes([1, 1], 100, 1, 0, undefined, -1)).toThrow('The gap between panes must be zero or more');
    });

    test('a separator drag moves height between the panes either side as far as the pointer moved, gap or no gap', () => {
        const before = stackPanes([1, 1], 408, 1, 30, undefined, 8);
        const weights = separatorWeights([1, 1], 0, 20, 408, 1, 30, 8);
        const after = stackPanes(weights, 408, 1, 30, undefined, 8);
        expect(after[0]!.height - before[0]!.height).toBe(20);
        expect(after[1]!.top - before[1]!.top).toBe(20);
        const sizes = separatorSizes([1, 1], [100, null], 0, -10, 408, 1, 30, 8);
        expect(stackPanes(sizes.weights, 408, 1, 30, sizes.fixed, 8)[0]!.height).toBe(90);
    });
});
