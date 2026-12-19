import type { Bar, BarSeries, BarStyle } from '@tapeplot/core';
import { SlotAxis } from '@tapeplot/core/internal';
import { beforeAll, describe, expect, test } from 'bun:test';
import { drawBars } from '../src/renderer/drawBars';
import { FrameViewport } from '../src/renderer/frameViewport';
import { paneGeometry } from '../src/renderer/paneGeometry';
import { lastPriceOf } from '../src/renderer/settledLayout';
import type { DrawContext } from '../src/scene/renderScene';
import { darkTheme } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext, type RecordedCall } from './recordingContext';

beforeAll(installRecordingPath);

type Prices = [open: number, high: number, low: number, close: number];
const bars = (...prices: Prices[]): Bar[] =>
    prices.map(([open, high, low, close], index) => ({ time: 1_700_000_000 + index * 60, open, high, low, close, volume: 1 }));

function series(...prices: Prices[]): BarSeries {
    const slots = new SlotAxis();
    slots.setBars(bars(...prices));
    return slots.candles!;
}

/** The rectangles batched into the first path filled with a color. */
function rectangles(log: RecordedCall[], color: string): RecordedCall[] {
    const first = log.findIndex(([operation, ink]) => operation === 'fill' && ink === color) + 1;
    let end = first;
    while (log[end]?.[0] === 'rect') end++;
    return log.slice(first, end);
}

function draw(data: BarSeries, style?: BarStyle, slotWidth = 10, ratio = 1, from = -0.5): { up: RecordedCall[]; down: RecordedCall[] } {
    const ctx = new RecordingContext();
    const geometry = paneGeometry({ from, slotWidth }, data.length * slotWidth, 40, ratio, (price) => 40 - price);
    drawBars(ctx as unknown as DrawContext, data, geometry, darkTheme, style);
    return { up: rectangles(ctx.log, darkTheme.up), down: rectangles(ctx.log, darkTheme.down) };
}

describe('price bar styles', () => {
    const pair = series([10, 22, 5, 20], [15, 25, 11, 12]);

    test('ordinary candles still draw one full wick and one filled body in the original positions', () => {
        expect(draw(pair)).toEqual({
            up: [
                ['rect', 5, 18, 1, 17],
                ['rect', 2, 20, 7, 10]
            ],
            down: [
                ['rect', 15, 15, 1, 14],
                ['rect', 12, 25, 7, 3]
            ]
        });
        expect(draw(pair, 'candles')).toEqual(draw(pair));
    });

    test('OHLC puts open on the left and close on the right, on whole device pixels at either density', () => {
        expect(draw(pair, 'ohlc').down).toEqual([
            ['rect', 15, 15, 1, 14],
            ['rect', 12, 25, 4, 1],
            ['rect', 15, 28, 4, 1]
        ]);
        expect(draw(pair, 'ohlc', 10, 2).up).toEqual([
            ['rect', 4.5, 18, 1, 17],
            ['rect', 1.5, 29.5, 4, 1],
            ['rect', 4.5, 19.5, 4, 1]
        ]);
    });

    test('hollow bodies have an empty center and no wick through them, including on a gap down', () => {
        const gap = series([10, 22, 5, 20], [9, 16, 8, 15]);
        const { up, down } = draw(gap, 'hollowCandles');
        expect(up).toHaveLength(6);
        expect(down).toEqual([
            ['rect', 15, 24, 1, 1],
            ['rect', 15, 31, 1, 1],
            ['rect', 12, 25, 7, 1],
            ['rect', 12, 30, 7, 1],
            ['rect', 12, 25, 1, 6],
            ['rect', 18, 25, 1, 6]
        ]);
        // Moving the first bar offscreen must not change the second bar's color.
        expect(draw(gap, 'hollowCandles', 10, 1, 1).down).toHaveLength(6);
        expect(lastPriceOf(gap, 'tag', 'none', 'hollowCandles')?.rising).toBe(false);
        expect(lastPriceOf(gap, 'tag', 'none', 'ohlc')?.rising).toBe(true);
    });

    test('a gap up can be filled and green, and a flat bar remains visible', () => {
        const prices = series([15, 16, 9, 10], [25, 27, 18, 20], [20, 20, 20, 20]);
        expect(draw(prices, 'hollowCandles').up).toEqual([
            ['rect', 15, 13, 1, 9],
            ['rect', 12, 15, 7, 5],
            ['rect', 25, 20, 1, 1],
            ['rect', 22, 20, 7, 1]
        ]);
    });

    test('narrow slots use a stem, then subpixel slots use the full extent and direction of each column', () => {
        const prices = series([10, 22, 5, 20], [9, 16, 8, 15], [20, 21, 5, 10], [9, 19, 8, 18]);
        for (const style of ['ohlc', 'hollowCandles'] as const) {
            expect(draw(pair, style, 1).up).toEqual([['rect', 0, 18, 1, 17]]);
        }
        const first = ['rect', 0, 18, 1, 17];
        const second = ['rect', 1, 19, 1, 16];
        expect(draw(prices, 'ohlc', 0.5)).toEqual({ up: [first], down: [second] });
        expect(draw(prices, 'hollowCandles', 0.5)).toEqual({ up: [first, second], down: [] });
    });

    test('an offscreen frame follows style changes without replacing its bars', () => {
        const chart = new FrameViewport({
            measure: new RecordingContext(),
            width: 320,
            height: 240,
            pixelRatio: 1,
            theme: darkTheme,
            barIntervalSeconds: 60,
            timeZone: 'UTC'
        });
        chart.setBehavior({ lastPrice: 'none' });
        chart.setBars(bars([10, 22, 5, 20]));
        const picture = (): RecordedCall[] => {
            const ctx = new RecordingContext();
            chart.draw(ctx as unknown as DrawContext, { x: 0, y: 0 });
            return rectangles(ctx.log, darkTheme.up);
        };
        const original = picture();
        expect(original).toHaveLength(2);
        chart.setBehavior({ barStyle: 'ohlc' });
        expect(picture()).toHaveLength(3);
        chart.setBehavior({ barStyle: 'hollowCandles' });
        expect(picture()).toHaveLength(6);
        chart.setBehavior({ barStyle: 'candles' });
        expect(picture()).toEqual(original);
        chart.destroy();
    });
});
