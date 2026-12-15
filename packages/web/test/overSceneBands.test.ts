import { beforeAll, describe, expect, test } from 'bun:test';
import { buildScene, type Bar, type SceneItem } from '@tapeplot/core';
import { PaneStack, SlotAxis } from '@tapeplot/core/internal';
import type { DrawContext } from '../src/scene/renderScene';
import { renderFrame, type Frame } from '../src/renderer/frame';
import { frameLevels } from '../src/renderer/paneOverlays';
import { darkTheme } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

// A series with `overSceneBands` is drawn after the bands of the scene over the bars, so a veil does not dim it, and
// before the scene's shapes and markers, which still go over it. Every other series keeps its place under the veil.

const HEIGHT = 200;
const WIDTH = 240;
const VEIL = '#101010aa';
const UNDER = '#4F86F7';
const OVER = '#E8A33D';
const SEGMENT = '#D24B4B';

const BARS: Bar[] = Array.from({ length: 10 }, (_, i) => ({
    time: 1_700_000_000 + i * 60,
    open: 100 + i,
    high: 100.5 + i,
    low: 99.5 + i,
    close: 100 + i,
    volume: 1
}));

/** The drawing calls of a frame of one pane: two lines, a veil over the bars and a segment over the veil. */
function drawn(over: boolean, withScene = true): RecordingContext {
    const slots = new SlotAxis();
    slots.setBars(BARS);
    const panes = new PaneStack(slots, 2, () => {});
    const values = BARS.map((bar) => bar.close - 0.25);
    panes.addLine(0, { color: UNDER, width: 1 }).setValues(values);
    panes.addLine(0, { color: OVER, width: 1.5, overSceneBands: over }).setValues(values);
    const view = { from: -0.5, slotWidth: WIDTH / 10 };
    panes.fit({ from: -0.5, to: 9.5 });
    const pane = panes.pane(0);
    const items: SceneItem[] = [
        { kind: 'band', fromIndex: -1, toIndex: 11, fill: VEIL, layer: 'above' },
        { kind: 'segment', from: { index: 2, price: 103 }, to: { index: 8, price: 103 }, stroke: SEGMENT, width: 1, layer: 'above' }
    ];
    const frame: Frame = {
        width: 300,
        height: 230,
        pixelRatio: 1,
        paneWidth: WIDTH,
        timeAxisTop: HEIGHT,
        theme: darkTheme,
        fontFamily: 'monospace',
        view,
        lastIndex: 9,
        timeTicks: [],
        panes: [
            {
                top: 0,
                height: HEIGHT,
                scale: pane.scale!,
                priceLabels: [],
                bars: null,
                series: pane.series,
                levels: frameLevels(pane, { view, paneWidth: WIDTH, slots: null, candles: slots.candles }),
                lastPrice: null,
                seriesTags: [],
                crosshairDots: [],
                scene: withScene ? buildScene(items) : null
            }
        ],
        maxMarkers: 100,
        sessions: null,
        periods: null,
        crosshair: null
    };
    const ctx = new RecordingContext();
    renderFrame(ctx as unknown as DrawContext, frame);
    return ctx;
}

const at = (ctx: RecordingContext, call: string, style: string): number =>
    ctx.log.findIndex((entry) => entry[0] === call && entry[1] === style);

describe('a series drawn over the scene’s bands', () => {
    test('by default every series is drawn before the veil, which then dims it', () => {
        const ctx = drawn(false);
        const veil = at(ctx, 'fill', VEIL);
        expect(veil).toBeGreaterThan(0);
        expect(at(ctx, 'stroke', UNDER)).toBeLessThan(veil);
        expect(at(ctx, 'stroke', OVER)).toBeLessThan(veil);
    });

    test('with overSceneBands it is drawn after the veil and before the scene’s segments; the other series stays under', () => {
        const ctx = drawn(true);
        const veil = at(ctx, 'fill', VEIL);
        const over = at(ctx, 'stroke', OVER);
        expect(at(ctx, 'stroke', UNDER)).toBeLessThan(veil);
        expect(over).toBeGreaterThan(veil);
        expect(at(ctx, 'stroke', SEGMENT)).toBeGreaterThan(over);
    });

    test('without a scene it is drawn after the other series', () => {
        const ctx = drawn(true, false);
        expect(at(ctx, 'stroke', OVER)).toBeGreaterThan(at(ctx, 'stroke', UNDER));
    });

    test('a value that is not a boolean is refused', () => {
        const slots = new SlotAxis();
        slots.setBars(BARS);
        const panes = new PaneStack(slots, 2, () => {});
        expect(() => panes.addLine(0, { color: OVER, width: 1, overSceneBands: 'yes' as unknown as boolean })).toThrow(
            'has overSceneBands "yes"; use true or false'
        );
    });
});
