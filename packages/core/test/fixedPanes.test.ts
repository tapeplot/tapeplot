import { describe, expect, test } from 'bun:test';
import { separatorSizes, separatorWeights, stackPanes } from '../src/paneLayout';

const heights = (boxes: readonly { height: number }[]): number[] => boxes.map((box) => box.height);

describe('panes of fixed height', () => {
    test('without fixed heights the layout is exactly the weighted one', () => {
        expect(stackPanes([3, 1, 1], 500, 2, 32, [null, null, null])).toEqual(stackPanes([3, 1, 1], 500, 2, 32));
        expect(separatorSizes([3, 1], [null, null], 0, 40, 500, 2, 32)).toEqual({
            weights: separatorWeights([3, 1], 0, 40, 500, 2, 32),
            fixed: [null, null]
        });
    });

    test('a fixed pane keeps its height and the weighted panes share the rest by weight', () => {
        // 600 pixels less two separators: 598, of which 84 are fixed and 514 shared 3:1.
        const boxes = stackPanes([3, 1, 5], 600, 1, 32, [null, null, 84]);
        expect(heights(boxes)).toEqual([386, 128, 84]);
        expect(boxes[2]!.top + boxes[2]!.height).toBe(600);
        // A taller chart gives the extra height to the weighted panes only.
        expect(heights(stackPanes([3, 1, 5], 800, 1, 32, [null, null, 84]))[2]).toBe(84);
    });

    test('fixed panes give way first when the chart is too short, so weighted panes keep their minimum', () => {
        const boxes = stackPanes([1, 1, 1], 200, 1, 32, [null, 150, 150]);
        const [weighted, first, second] = heights(boxes);
        expect(weighted).toBeGreaterThanOrEqual(32);
        expect(first).toBe(second);
        expect(weighted! + first! + second!).toBe(198);
    });

    test('a stack of only fixed panes shares the height in proportion to them', () => {
        expect(heights(stackPanes([1, 1], 301, 1, 0, [100, 200]))).toEqual([100, 200]);
        expect(heights(stackPanes([1, 1], 151, 1, 0, [100, 200]))).toEqual([50, 100]);
    });

    test('dragging the separator above a fixed pane changes its fixed height and leaves the weights above alone', () => {
        const before = stackPanes([3, 1, 1], 600, 1, 32, [null, null, 84]);
        const sizes = separatorSizes([3, 1, 1], [null, null, 84], 1, -20, 600, 1, 32);
        expect(sizes.fixed).toEqual([null, null, 104]);
        expect(sizes.weights[0]).toBe(3);
        const after = stackPanes(sizes.weights, 600, 1, 32, sizes.fixed);
        expect(after[0]!.height).toBe(before[0]!.height);
        expect(after[1]!.height).toBe(before[1]!.height - 20);
        expect(after[2]!.height).toBe(104);
    });

    test('dragging between two fixed panes moves height between them only', () => {
        const sizes = separatorSizes([1, 1, 1], [null, 100, 100], 1, 30, 600, 1, 32);
        expect(sizes).toEqual({ weights: [1, 1, 1], fixed: [null, 130, 70] });
    });

    test('a drag stops at the minimum height on either side', () => {
        const sizes = separatorSizes([1, 1], [null, 84], 0, 1000, 600, 1, 32);
        expect(sizes.fixed[1]).toBe(32);
    });

    test('a fixed height must be positive and finite, or null, and there must be one per pane', () => {
        expect(() => stackPanes([1, 1], 100, 1, 0, [null, 0])).toThrow(
            'Pane 1 needs a positive, finite height in pixels, or null for none; got 0'
        );
        expect(() => stackPanes([1, 1], 100, 1, 0, [null])).toThrow('There are 2 panes but 1 fixed heights');
        expect(() => separatorSizes([1, 1], [null, 50], 1, 5, 100, 1, 0)).toThrow('no separator below pane 1');
    });
});
