import { AnchoredVwap } from '../src/anchoredVwap';
import {
    BarSeries,
    createDrawing,
    type Bar,
    type Drawing,
    type DrawingAnchor,
    type DrawingDocument,
    type DrawingOf,
    type DrawingSpace,
    type DrawingTool
} from '../src/index';
import { defaultDrawingOptions } from '../src/drawingDocument';
import { RegressionFit } from '../src/regressionFit';
import { anchorSlot, slotOpenTime } from '../src/drawingAnchors';
import type { GeometryInput } from '../src/drawingGeometry';

/** Synthetic data for the drawing tests: minute bars from an arbitrary start, no market's. */
export const T0 = 1_800_000_000;
export const MINUTE = 60;

/** A small repeatable generator, so the test data is the same on every run. */
export function generator(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

/** `count` minute bars wandering around 100, one interval apart. */
export function syntheticBars(count: number, seed = 7, interval = MINUTE, start = T0): Bar[] {
    const random = generator(seed);
    const bars: Bar[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        const open = price;
        const close = open + (random() - 0.5) * 2;
        const high = Math.max(open, close) + random();
        const low = Math.min(open, close) - random();
        bars.push({ time: start + i * interval, open, high, low, close, volume: Math.round(100 + random() * 900) });
        price = close;
    }
    return bars;
}

export interface TestSpaceOptions {
    bars?: Bar[];
    width?: number;
    height?: number;
    slotWidth?: number;
    /** The slot at the pane's left edge. */
    fromSlot?: number;
    /** The prices at the pane's top and bottom. */
    top?: number;
    bottom?: number;
    log?: boolean;
    interval?: number;
    decimals?: number;
}

/** A pane over bars, linear or logarithmic in price, as a chart's coordinates would give it. */
export function testSpace(options: TestSpaceOptions = {}): DrawingSpace & { series: BarSeries } {
    const series = new BarSeries();
    series.setBars(options.bars ?? syntheticBars(100));
    const width = options.width ?? 800;
    const height = options.height ?? 400;
    const slotWidth = options.slotWidth ?? 8;
    const fromSlot = options.fromSlot ?? -0.5;
    const top = options.top ?? 110;
    const bottom = options.bottom ?? 90;
    const log = options.log ?? false;
    const interval = options.interval ?? MINUTE;
    const scale = (price: number): number => (log ? Math.log(price) : price);
    const unscale = (value: number): number => (log ? Math.exp(value) : value);
    const priceY = (price: number): number => {
        if (log && !(price > 0)) return Number.NaN;
        return ((scale(top) - scale(price)) / (scale(top) - scale(bottom))) * height;
    };
    const yToPrice = (y: number): number => unscale(scale(top) - (y / height) * (scale(top) - scale(bottom)));
    return {
        series,
        width,
        height,
        slotWidth,
        fromSlot,
        toSlot: fromSlot + width / slotWidth,
        intervalSeconds: interval,
        priceDecimals: options.decimals ?? 2,
        slotX: (slot) => (slot - fromSlot) * slotWidth,
        xToSlot: (x) => x / slotWidth + fromSlot,
        priceY,
        yToPrice,
        anchorSlot: (anchor: DrawingAnchor, drawnInterval: number) => anchorSlot(anchor.time, drawnInterval, interval, series.time),
        slotTime: (slot) => slotOpenTime(slot, interval, series.time),
        bar: (slot) =>
            slot >= 0 && slot < series.length
                ? { open: series.open[slot]!, high: series.high[slot]!, low: series.low[slot]!, close: series.close[slot]! }
                : null
    };
}

/** Labels written and measured simply: every character 6 pixels wide. */
export function geometryInput(space: DrawingSpace & { series: BarSeries }): GeometryInput {
    const vwaps = new Map<string, AnchoredVwap>();
    return {
        projection: space,
        text: {
            price: (value) => value.toFixed(2),
            change: (from, to) => ({
                amount: (to - from).toFixed(2),
                percent: from === 0 ? null : `${(((to - from) / from) * 100).toFixed(2)}%`
            }),
            time: (time) => String(time),
            measure: { advance: () => 6, width: (text) => text.length * 6 }
        },
        look: {
            stroke: (color) => (color.startsWith('#') ? color : `#8A94A3`),
            ink: () => '#EEF1F5',
            tint: (hex, opacity) => `${hex}/${opacity}`,
            text: '#EEF1F5',
            label: '#B4BDC9',
            muted: '#8A94A3',
            bg: '#0A0D12',
            accent: '#F4B740',
            pos: '#22C7A0',
            neg: '#F2695C',
            chipLine: '#2C3644'
        },
        sources: {
            bars: space.series,
            lastSlot: space.series.length - 1,
            vwap: (drawing: DrawingOf<'anchoredVwap'>, anchorBar: number) => {
                let vwap = vwaps.get(drawing.id);
                if (!vwap) {
                    vwap = new AnchoredVwap(anchorBar);
                    vwaps.set(drawing.id, vwap);
                }
                vwap.setAnchor(anchorBar);
                vwap.sync(space.series);
                return vwap;
            },
            regression: (_drawing, from, to) => {
                const fit = new RegressionFit();
                // The middle of the pane is at the middle price of a linear scale, and below it on a log one.
                const middle = space.yToPrice(space.height / 2);
                const log = Math.abs(middle - (space.yToPrice(0) + space.yToPrice(space.height)) / 2) > 1e-9;
                fit.sync(space.series, from, to, log);
                return fit;
            }
        }
    };
}

/** The anchor on a slot of the test bars at a price. */
export const at = (slot: number, price: number): DrawingAnchor => ({ time: T0 + slot * MINUTE, price });

/** One drawing of each tool, on the test bars, every one in view of the default test pane. */
export function everyTool(): Drawing[] {
    const make = (tool: DrawingTool, anchors: DrawingAnchor[]): Drawing => createDrawing(tool, tool, anchors, MINUTE);
    const callout = make('callout', [at(60, 96), at(64, 106)]);
    const withText = { ...callout, options: { ...defaultDrawingOptions('callout'), text: 'Breakout\nsecond line' } } as Drawing;
    const textNote = make('textNote', [at(85, 108)]);
    const note = { ...textNote, options: { ...defaultDrawingOptions('textNote'), text: 'Range\nhigh' } } as Drawing;
    return [
        make('trendLine', [at(5, 95), at(30, 105)]),
        make('ray', [at(10, 92), at(20, 94)]),
        make('horizontalLine', [at(40, 101)]),
        make('verticalLine', [at(45, 100)]),
        make('zone', [at(50, 98), at(70, 102)]),
        make('parallelChannel', [at(10, 96), at(40, 100), at(20, 99)]),
        make('fibRetracement', [at(20, 94), at(50, 106)]),
        make('position', [at(30, 100), at(60, 98), at(60, 104)]),
        make('anchoredVwap', [at(15, 100)]),
        make('ruler', [at(70, 97), at(90, 103)]),
        withText,
        make('extendedLine', [at(55, 97), at(75, 99)]),
        make('horizontalRay', [at(62, 94)]),
        make('arrow', [at(72, 93), at(82, 97)]),
        make('polyline', [at(8, 104), at(16, 107), at(24, 103), at(32, 108)]),
        make('ellipse', [at(34, 92), at(48, 96)]),
        make('regressionChannel', [at(20, 100), at(60, 100)]),
        make('pitchfork', [at(50, 95), at(58, 101), at(62, 97)]),
        make('fibExtension', [at(55, 95), at(65, 101), at(70, 98)]),
        note
    ];
}

export function documentOf(drawings: Drawing[]): DrawingDocument {
    return { version: 1, drawings };
}
