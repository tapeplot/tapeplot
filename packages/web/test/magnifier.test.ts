import { beforeAll, describe, expect, test } from 'bun:test';
import { PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { SceneLabels, createDrawing } from '@tapeplot/core';
import type { FrameDrawings } from '../src/drawings/drawDrawings';
import type { Frame } from '../src/renderer/frame';
import { drawMagnifier, placeMagnifier } from '../src/renderer/magnifier';
import type { DrawContext } from '../src/scene/renderScene';
import { darkTheme } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

describe('where the magnifier goes', () => {
    test('above the finger where there is room, slid along at the sides', () => {
        expect(placeMagnifier({ x: 200, y: 300 }, 400, 600)).toEqual({ x: 200, y: 212, radius: 56 });
        expect(placeMagnifier({ x: 5, y: 300 }, 400, 600)).toEqual({ x: 60, y: 212, radius: 56 });
        expect(placeMagnifier({ x: 398, y: 300 }, 400, 600)).toEqual({ x: 340, y: 212, radius: 56 });
    });

    test('near the top it slides to the side with more room, and below where neither side has any', () => {
        const left = placeMagnifier({ x: 300, y: 60 }, 400, 600)!;
        expect(left).toMatchObject({ x: 212, y: 60 });
        expect(placeMagnifier({ x: 100, y: 60 }, 400, 600)).toMatchObject({ x: 188, y: 60 });
        expect(placeMagnifier({ x: 80, y: 20 }, 160, 600)).toMatchObject({ x: 80, y: 108 });
    });

    test('it is whole inside the chart wherever the finger is, and clear of the finger in any chart with room for both', () => {
        for (const [width, height] of [
            [320, 240],
            [390, 500],
            [1200, 640],
            [130, 400],
            [100, 90],
            [64, 64]
        ] as const) {
            for (let x = -20; x <= width + 20; x += 7) {
                for (let y = -20; y <= height + 20; y += 7) {
                    const circle = placeMagnifier({ x, y }, width, height)!;
                    const { radius } = circle;
                    expect(circle.x - radius).toBeGreaterThanOrEqual(0);
                    expect(circle.y - radius).toBeGreaterThanOrEqual(0);
                    expect(circle.x + radius).toBeLessThanOrEqual(width);
                    expect(circle.y + radius).toBeLessThanOrEqual(height);
                    if (width >= 320 && x >= 0 && x <= width && y >= 0 && y <= height)
                        expect(Math.hypot(circle.x - x, circle.y - y)).toBeGreaterThanOrEqual(radius + 31);
                }
            }
        }
    });

    test('a chart too small to hold one has none', () => {
        expect(placeMagnifier({ x: 20, y: 20 }, 400, 60)).toBeNull();
        expect(placeMagnifier({ x: 0, y: 0 }, 0, 0)).toBeNull();
    });
});

describe('what the magnifier draws', () => {
    function frameAt(ratio: number): Frame {
        const slots = new SlotAxis();
        slots.setBars(Array.from({ length: 20 }, (_, i) => ({ time: i * 60, open: 10, high: 12, low: 8, close: 11, volume: 1 })));
        const panes = new PaneStack(slots, 2, () => undefined);
        panes.fit({ from: -0.5, to: 19.5 });
        const drawing = createDrawing('horizontalLine', 'line', [{ time: 600, price: 10 }], 60);
        const drawings: FrameDrawings = {
            pane: 0,
            drawn: [
                {
                    id: 'line',
                    drawing,
                    primitives: [
                        { kind: 'line', x1: 0, y1: 150, x2: 300, y2: 150, width: 1, color: '#ABCDEF', dash: null },
                        { kind: 'handle', handle: 0, x: 157, y: 150 }
                    ],
                    left: 0,
                    right: 300,
                    top: 150,
                    bottom: 150
                } as unknown as FrameDrawings['drawn'][number]
            ],
            priceChips: [],
            timeChips: []
        };
        return {
            width: 360,
            height: 330,
            pixelRatio: ratio,
            paneWidth: 300,
            timeAxisTop: 300,
            theme: darkTheme,
            fontFamily: 'monospace',
            view: { from: -0.5, slotWidth: 15 },
            lastIndex: 19,
            timeTicks: [],
            panes: [
                {
                    top: 0,
                    height: 300,
                    scale: panes.pane(0).scale,
                    priceLabels: [],
                    bars: slots.candles,
                    series: [],
                    levels: [],
                    lastPrice: null,
                    seriesTags: [],
                    crosshairDots: [],
                    scene: null,
                    sceneLabels: new SceneLabels(),
                    levelLabels: []
                }
            ],
            maxMarkers: 100,
            sessions: null,
            periods: null,
            crosshair: null,
            drawings
        };
    }

    test('the frame again at twice its size inside the circle, the point under the crosshair, with no handle over it', () => {
        for (const ratio of [1, 2, 3]) {
            const ctx = new RecordingContext();
            // The finger is on the point, so the point is in the middle of the circle, 88 pixels above the finger.
            drawMagnifier(ctx as unknown as DrawContext, frameAt(ratio), { finger: { x: 157, y: 150 }, point: { x: 157, y: 150 } });
            const { log } = ctx;
            expect(log.findIndex(([name]) => name === 'clip')).toBeLessThan(log.findIndex(([name]) => name === 'fillRect'));
            // renderFrame's own transform: twice the density, moved so the point lands in the middle.
            const scale = ratio * 2;
            expect(log).toContainEqual(['setTransform', scale, 0, 0, scale, 157 * ratio - 157 * scale, 62 * ratio - 150 * scale]);
            expect(log.some(([name, color]) => name === 'strokeStyle' && color === '#ABCDEF')).toBe(true);
            expect(log.some(([name, color]) => name === 'strokeStyle' && color === darkTheme.accent)).toBe(false);
            // Four arms, as thick as a CSS pixel, around the middle.
            const arms = log.slice(log.findLastIndex(([name, color]) => name === 'fillStyle' && color === darkTheme.text) + 1);
            const rects = arms.filter(([name]) => name === 'fillRect');
            expect(rects).toHaveLength(4);
            for (const [, , , width, height] of rects) expect(Math.min(Number(width), Number(height))).toBe(ratio);
            expect(log.at(-1)).toEqual(['restore']);
            expect(log.filter(([name]) => name === 'save').length).toBe(log.filter(([name]) => name === 'restore').length);
        }
    });

    test('a second pane draws under its own clip and has its handles removed in the magnifier', () => {
        const frame = frameAt(1);
        const lower = { ...frame.panes[0]!, top: 301, bars: null };
        const drawings = frame.drawings!;
        const both = {
            ...frame,
            height: 631,
            timeAxisTop: 601,
            panes: [...frame.panes, lower],
            drawings: { ...drawings, additionalPanes: [{ ...drawings, pane: 1 }] }
        };
        const { x, y } = { x: 157, y: 451 };
        const ctx = new RecordingContext();
        drawMagnifier(ctx as unknown as DrawContext, both, { finger: { x, y }, point: { x, y } });
        const strokes = ctx.log.flatMap(([name, value], i) => (name === 'strokeStyle' && value === '#ABCDEF' ? [i] : []));
        expect(strokes).toHaveLength(2);
        const between = ctx.log.slice(strokes[0]!, strokes[1]!);
        // The second origin is the first plus the pane offset at twice the pixel ratio.
        expect(between).toContainEqual(['setTransform', 2, 0, 0, 2, -x, y - 88 - 2 * y + 2 * lower.top]);
        expect(between).toContainEqual(['clip']);
        expect(ctx.log).not.toContainEqual(['strokeStyle', darkTheme.accent]);
        expect(drawings.drawn[0]!.primitives).toHaveLength(2);
    });

    test('the chart’s own label layout, which says what a tap finds, is left alone', () => {
        const frame = frameAt(1);
        const [pane] = frame.panes;
        const before = pane!.levelLabels;
        drawMagnifier(new RecordingContext() as unknown as DrawContext, frame, { finger: { x: 50, y: 250 }, point: { x: 50, y: 250 } });
        expect(frame.panes[0]).toBe(pane!);
        expect(pane!.levelLabels).toBe(before);
        expect(frame.drawings!.drawn[0]!.primitives).toHaveLength(2);
    });
});
