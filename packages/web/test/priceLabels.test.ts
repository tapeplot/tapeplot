import { describe, expect, test } from 'bun:test';
import type { PaneContents, PriceScaleOptions } from '@tapeplot/core';
import { paneAxisLabels } from '../src/renderer/priceLabels';

/** A price pane from 15,000 to 125,000 whose bottom margin, left for a volume strip, reaches below zero. */
function pricePane(changes: Partial<PriceScaleOptions> = {}): PaneContents {
    return {
        weight: 1,
        height: null,
        options: { mode: 'linear', range: 'auto', fitScene: true, decimals: 2, ...changes },
        scene: null,
        series: [],
        levels: [],
        scale: { mode: 'linear', min: -28_000, max: 140_000, base: 0 }
    };
}

describe('price axis labels with a floor', () => {
    test('labels, and so the grid lines drawn at them, stop at the floor; those above it stay where they were', () => {
        const plain = paneAxisLabels(pricePane(), 600);
        expect(plain.map((label) => label.text).slice(0, 2)).toEqual(['-20000.00', '0.00']);
        const floored = paneAxisLabels(pricePane({ floor: 0 }), 600);
        expect(floored[0]!.text).toBe('0.00');
        expect(floored).toEqual(plain.slice(1));
    });
});
