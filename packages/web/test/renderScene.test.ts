import { beforeAll, describe, expect, test } from 'bun:test';
import { buildScene, SceneLabels, type SceneItem } from '@tapeplot/core';
import { hitTestScene } from '@tapeplot/core/internal';
import { renderScene, type DrawContext } from '../src/scene/renderScene';
import { forgetTextWidths, sceneTextMeasure } from '../src/scene/textMeasure';
import reference from './recordedDrawCalls.json';
import { recordCases } from './recordedScenes';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

/** The recording context stands in for a canvas; it has every member the scene renderer touches. */
const asContext = (ctx: RecordingContext): DrawContext => ctx as unknown as DrawContext;

/** Measured once per font to bound every string's width before any string is measured. */
const WIDE_CHARACTERS = 4;

const priceToY = (price: number): number => 400 - (price - 90) * 10;

describe('the scene renderer', () => {
    test('draw calls match the recorded reference', async () => {
        const now = recordCases();
        // TAPEPLOT_RECORD=1 writes today's calls as the new reference; see recordedScenes.ts.
        if (process.env.TAPEPLOT_RECORD === '1') {
            await Bun.write(new URL('./recordedDrawCalls.json', import.meta.url), JSON.stringify(now));
            return;
        }
        expect(now.map((recording) => recording.name)).toEqual(reference.map((recording) => recording.name));
        for (const [i, recording] of now.entries()) {
            const recorded = reference[i]!;
            expect(JSON.parse(JSON.stringify(recording.calls)), recording.name).toEqual(recorded.calls);
            for (const [pass, stats] of recording.stats.entries()) expect(stats, recording.name).toEqual(recorded.stats[pass]!);
        }
    });
});

describe('labels', () => {
    const labeled = (count: number, text: (i: number) => string): SceneItem[] =>
        Array.from({ length: count }, (_, i) => ({
            kind: 'marker' as const,
            at: { index: i, bar: i % 2 === 0 ? ('above' as const) : ('below' as const) },
            shape: 'arrowDown' as const,
            radius: 4,
            fill: '#F2695C',
            label: { text: text(i), color: '#EEF1F5' }
        }));
    const bars = (from: number, to: number, out: { min: number; max: number }): boolean => {
        out.min = 95 + Math.sin(from) - 1;
        out.max = 96 + Math.cos(to) + 1;
        return true;
    };
    const projection = (slotWidth: number) => ({ x0: 0, slotWidth, priceToY, height: 480, barExtent: bars });

    test('each distinct string is measured once, however many frames and markers show it', () => {
        forgetTextWidths();
        const scene = buildScene(labeled(400, (i) => (i % 3 === 0 ? 'Long' : i % 3 === 1 ? 'Short' : 'Funding')));
        const ctx = new RecordingContext();
        for (let frame = 0; frame < 5; frame++) {
            const stats = renderScene(asContext(ctx), scene, projection(30), {
                fromIndex: frame,
                toIndex: frame + 40,
                maxMarkers: 4000,
                layer: 'above',
                fontFamily: 'Mono'
            });
            expect(stats.labels).toBeGreaterThan(0);
        }
        expect(ctx.measured).toBe(3 + WIDE_CHARACTERS);
    });

    test('a new label uses its own font after the axes have drawn on the same canvas', () => {
        forgetTextWidths();
        const ctx = new RecordingContext();
        const measure = sceneTextMeasure(ctx, 'Mono');
        measure.width('0  327.24', 'small', 'regular');
        const font = ctx.font;
        ctx.font = '500 11px Mono';
        measure.width('0  328.24', 'small', 'regular');
        expect(ctx.font).toBe(font);
        expect(ctx.measured).toBe(2);
    });

    test('only the labels the collision pass keeps are measured', () => {
        forgetTextWidths();
        const scene = buildScene(labeled(3000, (i) => `Label ${i}`));
        const ctx = new RecordingContext();
        const stats = renderScene(asContext(ctx), scene, projection(0.5), {
            fromIndex: 0,
            toIndex: 2999,
            maxMarkers: 4000,
            layer: 'above',
            fontFamily: 'Mono'
        });
        expect(stats.labelCandidates).toBe(3000);
        // A few rows of labels fit across the pane; the rest of the 3,000 are dropped.
        expect(stats.labels).toBeLessThan(150);
        expect(stats.labelsMeasured).toBe(stats.labels);
        expect(ctx.measured).toBe(stats.labels + WIDE_CHARACTERS);
    });

    test('above the marker limit, markers merge and carry no text', () => {
        const scene = buildScene(labeled(3000, () => 'Long'));
        const ctx = new RecordingContext();
        const stats = renderScene(asContext(ctx), scene, projection(0.4), {
            fromIndex: 0,
            toIndex: 2999,
            maxMarkers: 1000,
            layer: 'above',
            fontFamily: 'Mono'
        });
        expect(stats.merged).toBe(true);
        expect(stats.labelCandidates).toBe(0);
        expect(ctx.log.some((call) => call[0] === 'fillText')).toBe(false);
    });

    test('a frame with labels and no font family throws', () => {
        const scene = buildScene(labeled(3, () => 'Long'));
        expect(() =>
            renderScene(asContext(new RecordingContext()), scene, projection(10), {
                fromIndex: 0,
                toIndex: 10,
                maxMarkers: 4000,
                layer: 'above'
            })
        ).toThrow('no fontFamily');
    });

    test('a bar-anchored marker through a projection without bars throws', () => {
        const scene = buildScene([{ kind: 'marker', at: { index: 2, bar: 'above' }, shape: 'circle', radius: 3, fill: '#fff' }]);
        expect(() =>
            renderScene(
                asContext(new RecordingContext()),
                scene,
                { x0: 0, slotWidth: 5, priceToY, height: 400 },
                { fromIndex: 0, toIndex: 10, maxMarkers: 4000, layer: 'above' }
            )
        ).toThrow('no bars');
    });

    test('hit testing answers from the labels the frame drew', () => {
        forgetTextWidths();
        const items: SceneItem[] = labeled(60, (i) => `L${i}`).map((item, i) => ({ ...item, id: `m${i}` }));
        const scene = buildScene(items);
        const ctx = new RecordingContext();
        const labels = new SceneLabels();
        renderScene(asContext(ctx), scene, projection(12), {
            fromIndex: 0,
            toIndex: 60,
            maxMarkers: 4000,
            layer: 'above',
            fontFamily: 'Mono',
            labels
        });
        expect(labels.count).toBeGreaterThan(10);
        const measure = sceneTextMeasure(ctx, 'Mono');
        for (let k = 0; k < labels.count; k++) {
            const x = labels.x0 + labels.lefts[k]! + labels.widths[k]! / 2;
            const y = labels.tops[k]! + labels.heights[k]! / 2;
            const id = hitTestScene(scene, projection(12), x, y, {
                fromIndex: 0,
                toIndex: 60,
                maxMarkers: 4000,
                tolerance: 0,
                measureText: measure
            });
            expect(id).toBe(SceneLabels.idOf(scene, labels.owners[k]!) ?? null);
        }
    });
});

describe('arrows', () => {
    test('are filled one at a time, after the shared path of their fill, on device pixel edges', () => {
        const scene = buildScene([
            { kind: 'marker', at: { index: 1, price: 100 }, shape: 'arrowUp', radius: 4, fill: 'a' },
            { kind: 'marker', at: { index: 2, price: 100 }, shape: 'circle', radius: 2, fill: 'a' },
            { kind: 'marker', at: { index: 3, price: 100.05 }, shape: 'arrowDown', radius: 4, fill: 'b' }
        ]);
        const ctx = new RecordingContext();
        ctx.ratio = 2;
        renderScene(
            asContext(ctx),
            scene,
            { x0: 0.3, slotWidth: 10, priceToY, height: 480 },
            { fromIndex: 0, toIndex: 10, maxMarkers: 4000, layer: 'above' }
        );
        // Bar 1 is at x 10.3; a stem of round(2 * 4 * 0.4 * 2) = 6 device pixels is centered between two of them.
        // Price 100.05 is at y 299.5, so the second arrow's box runs from 295.5 to 303.5.
        expect(ctx.log).toEqual([
            ['fillStyle', 'a'],
            ['fill', 'a'],
            ['moveTo', 22.3, 300],
            ['arc', 20.3, 300, 2, 0, 6.283185],
            ['fill', 'a'],
            ['moveTo', 10.5, 296],
            ['lineTo', 14.5, 300],
            ['lineTo', 6.5, 300],
            ['closePath'],
            ['fillRect', 9, 300, 3, 4],
            ['fillStyle', 'b'],
            ['fill', 'b'],
            ['fill', 'b'],
            ['moveTo', 30.5, 303.5],
            ['lineTo', 34.5, 299.5],
            ['lineTo', 26.5, 299.5],
            ['closePath'],
            ['fillRect', 29, 295.5, 3, 4]
        ]);
    });
});

describe('squares', () => {
    const render = (items: SceneItem[]): RecordingContext => {
        const ctx = new RecordingContext();
        renderScene(
            asContext(ctx),
            buildScene(items),
            { x0: 0.3, slotWidth: 10, priceToY, height: 480 },
            { fromIndex: 0, toIndex: 10, maxMarkers: 4000, layer: 'above' }
        );
        return ctx;
    };
    const square = (index: number, fill: string): SceneItem => ({
        kind: 'marker',
        at: { index, price: 100 },
        shape: 'square',
        radius: 3,
        fill
    });

    test('of an opaque fill with no other shape are filled as rects, on device pixel edges', () => {
        expect(render([square(1, '#22c7a0'), square(2, '#22c7a0')]).log).toEqual([
            ['fillStyle', '#22c7a0'],
            ['fillRect', 7, 297, 6, 6],
            ['fillRect', 17, 297, 6, 6]
        ]);
    });

    test('share their fill’s path, in the order met, beside another shape or in a color that is not opaque', () => {
        const circle: SceneItem = { kind: 'marker', at: { index: 3, price: 100 }, shape: 'circle', radius: 2, fill: '#22c7a0' };
        expect(render([square(1, '#22c7a0'), circle, square(4, '#22c7a0')]).log).toEqual([
            ['fillStyle', '#22c7a0'],
            ['fill', '#22c7a0'],
            ['rect', 7, 297, 6, 6],
            ['moveTo', 32.3, 300],
            ['arc', 30.3, 300, 2, 0, 6.283185],
            ['rect', 37, 297, 6, 6]
        ]);
        expect(render([square(1, 'rgba(34, 199, 160, 0.5)')]).log).toEqual([
            ['fillStyle', 'rgba(34, 199, 160, 0.5)'],
            ['fill', 'rgba(34, 199, 160, 0.5)'],
            ['rect', 7, 297, 6, 6]
        ]);
    });
});

describe('markers that grow with the slot width', () => {
    const render = (slotWidth: number, items: SceneItem[]): RecordingContext => {
        const ctx = new RecordingContext();
        renderScene(
            asContext(ctx),
            buildScene(items),
            { x0: 0, slotWidth, priceToY, height: 480 },
            { fromIndex: 0, toIndex: 10, maxMarkers: 4000, layer: 'above' }
        );
        return ctx;
    };
    const items: SceneItem[] = [
        { kind: 'marker', at: { index: 1, price: 100 }, shape: 'circle', radius: 3, maxRadius: 10, fill: 'a' },
        { kind: 'marker', at: { index: 2, price: 100 }, shape: 'square', radius: 3, maxRadius: 10, fill: '#22c7a0' }
    ];

    test('are drawn at their radius on close bars, and grown, up to their maxRadius, on wide ones', () => {
        expect(render(4, items).log).toEqual([
            ['fillStyle', 'a'],
            ['fill', 'a'],
            ['moveTo', 7, 300],
            ['arc', 4, 300, 3, 0, 6.283185],
            ['fillStyle', '#22c7a0'],
            ['fillRect', 5, 297, 6, 6]
        ]);
        // 0.35 × 20 = 7.
        expect(render(20, items).log).toEqual([
            ['fillStyle', 'a'],
            ['fill', 'a'],
            ['moveTo', 27, 300],
            ['arc', 20, 300, 7, 0, 6.283185],
            ['fillStyle', '#22c7a0'],
            ['fillRect', 33, 293, 14, 14]
        ]);
        expect(render(60, items).log).toEqual([
            ['fillStyle', 'a'],
            ['fill', 'a'],
            ['moveTo', 70, 300],
            ['arc', 60, 300, 10, 0, 6.283185],
            ['fillStyle', '#22c7a0'],
            ['fillRect', 110, 290, 20, 20]
        ]);
    });
});
