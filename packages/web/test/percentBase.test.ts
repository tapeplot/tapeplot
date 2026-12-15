import { beforeAll, describe, expect, test } from 'bun:test';
import { PaneStack, SlotAxis, indexToX, scaleLabel, scaleToY } from '@tapeplot/core/internal';
import type { Bar, PaneContents } from '@tapeplot/core';
import type { DrawContext } from '../src/scene/renderScene';
import { renderFrame, type Frame, type FramePane } from '../src/renderer/frame';
import { frameCrosshairDots, frameLevels, frameSeriesTags, type OverlayAxis } from '../src/renderer/paneOverlays';
import { darkTheme } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

// What a frame draws for a series measured from its own percent base: its line, its last-value tag and its crosshair
// dot at its own changes on the pane's percent axis, while the pane's levels stay at their prices.

const HEIGHT = 200;
const WIDTH = 240;
const SPACING = 20;
const COMPARED_COLOR = '#E8A33D';

/** Ten bars closing at 100, 101, … 109. */
const BARS: Bar[] = Array.from({ length: 10 }, (_, i) => ({
    time: 1_700_000_000 + i * 60,
    open: 100 + i,
    high: 100.5 + i,
    low: 99.5 + i,
    close: 100 + i,
    volume: 1
}));
/** Four times the bars' price, falling by one percent of its first value a slot: 400, 396, 392, … */
const COMPARED = Array.from({ length: 10 }, (_, i) => 400 - 4 * i);

/** A percent pane of the bars with the second instrument on its own base, fitted to slots `first` to 9. */
function fitted(first: number): { pane: PaneContents; axis: OverlayAxis } {
    const slots = new SlotAxis();
    slots.setBars(BARS);
    const panes = new PaneStack(slots, 2, () => {});
    panes.setScaleOptions(0, { mode: 'percent' });
    panes.addLevel(0, { price: 104, color: '#888888', style: 'dashed', axisLabel: true });
    panes
        .addLine(0, {
            color: COMPARED_COLOR,
            width: 1,
            percentBase: 'own',
            lastValue: { tag: true, title: 'CMP' },
            crosshairDot: { radius: 3 }
        })
        .setValues(COMPARED);
    // From 0.4 into slot `first`, so that slot is the first in view and none of the slot before it is.
    const from = first - 0.4;
    panes.fit({ from, to: 9.5 });
    return { pane: panes.pane(0), axis: { view: { from, slotWidth: SPACING }, paneWidth: WIDTH, slots: null, candles: slots.candles } };
}

describe('a series measured from its own base, as a frame draws it', () => {
    test('its tag reads its own change since the first slot in view, at the height of that change', () => {
        for (const first of [0, 5]) {
            const { pane, axis } = fitted(first);
            const scale = pane.scale!;
            const [tag] = frameSeriesTags(pane, HEIGHT, axis);
            const change = COMPARED[9]! / COMPARED[first]! - 1;
            expect(tag?.text).toBe(`${(change * 100).toFixed(2)}%`);
            expect(tag?.title).toBe('CMP');
            expect(tag?.y).toBeCloseTo(scaleToY(scale, HEIGHT, scale.base * (1 + change)), 9);
        }
    });

    test('its crosshair dot sits on its line, and its first value in view at 0%', () => {
        const { pane } = fitted(5);
        const scale = pane.scale!;
        const [atFirst] = frameCrosshairDots(pane, HEIGHT, 5);
        expect(atFirst?.y).toBeCloseTo(scaleToY(scale, HEIGHT, scale.base), 9);
        expect(atFirst?.color).toBe(COMPARED_COLOR);
    });

    test('its line is drawn through its changes, and the level at its price on the pane’s scale', () => {
        const { pane, axis } = fitted(5);
        const scale = pane.scale!;
        const framePane: FramePane = {
            top: 0,
            height: HEIGHT,
            scale,
            priceLabels: [],
            bars: null,
            series: pane.series,
            levels: frameLevels(pane, axis),
            lastPrice: null,
            seriesTags: [],
            crosshairDots: [],
            scene: null
        };
        const frame: Frame = {
            width: 300,
            height: 230,
            pixelRatio: 1,
            paneWidth: WIDTH,
            timeAxisTop: HEIGHT,
            theme: darkTheme,
            fontFamily: 'monospace',
            view: axis.view,
            lastIndex: -1,
            timeTicks: [],
            panes: [framePane],
            maxMarkers: 100,
            sessions: null,
            periods: null,
            crosshair: null
        };
        const ctx = new RecordingContext();
        renderFrame(ctx as unknown as DrawContext, frame);
        const stroke = ctx.log.findIndex((call) => call[0] === 'stroke' && call[1] === COMPARED_COLOR);
        expect(stroke).toBeGreaterThan(0);
        // The first point drawn is the slot before the view, then slot 5 at 0%, slot 6 one percent of it lower, …, each on
        // the middle of its device pixel, as a line one pixel wide is drawn.
        const points = ctx.log.slice(stroke + 1, stroke + 4);
        const x = (index: number): number => Math.round(indexToX(axis.view, index)) + 0.5;
        const y = (value: number): number => Math.round(scaleToY(scale, HEIGHT, scale.base * (value / COMPARED[5]!))) + 0.5;
        expect(points).toEqual([
            ['moveTo', x(4), y(COMPARED[4]!)],
            ['lineTo', x(5), y(COMPARED[5]!)],
            ['lineTo', x(6), y(COMPARED[6]!)]
        ]);
        // The level at 104 is labeled with the change of a bar that closed at 104 from the bars' base.
        expect(frame.panes[0]!.levels[0]).toMatchObject({ price: 104, label: scaleLabel(scale, 104, 2) });
    });
});
