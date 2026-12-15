import { buildScene, TimeTicks, ZoneClock, type PaneContents, type SceneItem } from '@tapeplot/core';
import { indexToX, PaneStack, paneTicks, scaleToYFunction, SlotAxis } from '@tapeplot/core/internal';
import { darkTheme, withAlpha, type Frame, type FramePane } from '@tapeplot/web';
import { syntheticBars } from '../fixtures/syntheticBars';

// One frame of a chart, built from its parts alone, with nothing from a page: the worker page draws it on the main
// thread and inside a worker, which builds its own, since a frame holds class instances a message cannot carry.
// It has a little of everything the renderer draws: bars, a line with its last value, a histogram pane, levels with a
// title and a tag, scene markers with labels and a zone, session bands, a day line, tick labels on both axes and a
// crosshair with its tags and a dot.

const WIDTH = 1200;
const HEIGHT = 640;
const PANE_WIDTH = 1124;
const TIME_AXIS_HEIGHT = 28;
const MAIN_HEIGHT = 420;
const BAR_COUNT = 390;
const SLOT_WIDTH = 4;
const PRICE_TICK_SPACING = 40;
const AXIS_FONT_SIZE = 11;
const TIME_TICK_SPACING = 76;
const CROSSHAIR_BAR = 200;

/**
 * Adds the face `family`, from the bytes of a font file, to a font set, the page's or a worker's own, and waits until
 * it is ready. The page fetches the file and hands the worker its bytes, so both draw in the very same face.
 */
export async function loadFont(fonts: FontFaceSet, { family, data }: WebFont): Promise<void> {
    const face = new FontFace(family, data);
    fonts.add(face);
    await face.load();
}

/** A face to draw in, from the bytes of its file. */
export interface WebFont {
    family: string;
    data: ArrayBuffer;
}

/** One frame, `pixelRatio` device pixels to the CSS pixel, its text in `fontFamily`. */
export function workerFrame(pixelRatio: number, fontFamily: string): Frame {
    const theme = darkTheme;
    const bars = syntheticBars(BAR_COUNT);
    const axis = new SlotAxis();
    const panes = new PaneStack(axis, 2, () => {});
    panes.setBars(bars);
    const indicator = panes.addPane(1);
    const average = panes.addLine(0, { color: '#5B9BF0', width: 1.5, lastValue: { tag: true, line: false } });
    average.setValues(
        movingAverage(
            bars.map((bar) => bar.close),
            20
        )
    );
    const volume = panes.addHistogram(indicator, { colors: { by: 'single', color: withAlpha(theme.accent, 0.6) } });
    volume.setValues(bars.map((bar) => bar.volume));
    const first = bars[0];
    const crossed = bars[CROSSHAIR_BAR];
    if (!first || !crossed) throw new Error(`The worker frame needs more than ${CROSSHAIR_BAR} bars`);
    panes.setScene(0, buildScene(sceneItems(bars.map((bar) => bar.close))));
    const view = { from: -0.5, slotWidth: SLOT_WIDTH };
    panes.fit({ from: 0, to: BAR_COUNT - 1 });

    const boxes = [
        { top: 0, height: MAIN_HEIGHT },
        { top: MAIN_HEIGHT + 1, height: HEIGHT - TIME_AXIS_HEIGHT - MAIN_HEIGHT - 1 }
    ];
    const [main, lower] = panes.panes;
    if (!main || !lower) throw new Error('The worker frame has two panes');
    const mainBox = boxes[0]!;
    const mainScale = main.scale;
    if (!mainScale) throw new Error('The main pane has no scale after fitting');
    const toY = scaleToYFunction(mainScale, mainBox.height);
    const levelPrice = first.close;
    const ticks = new TimeTicks(new ZoneClock('America/New_York'));
    ticks.setTimes(bars.map((bar) => bar.time));

    const mainPane: FramePane = {
        ...framePane(main, mainBox),
        bars: axis.candles,
        levels: [
            {
                price: levelPrice,
                color: '#B18CF2',
                style: 'dashed',
                width: null,
                left: null,
                right: null,
                title: 'Open',
                titleEnd: 'left',
                titleSide: 'above',
                titlePrice: null,
                label: levelPrice.toFixed(2)
            }
        ],
        lastPrice: { price: bars.at(-1)!.close, text: bars.at(-1)!.close.toFixed(2), change: '+0.12 +0.10%', rising: true, line: true },
        seriesTags: [{ y: toY(crossed.close), color: '#5B9BF0', text: crossed.close.toFixed(2), title: 'MA', tag: true, line: false }],
        crosshairDots: [{ y: toY(crossed.close), color: '#5B9BF0', radius: 3 }]
    };
    return {
        width: WIDTH,
        height: HEIGHT,
        pixelRatio,
        paneWidth: PANE_WIDTH,
        timeAxisTop: HEIGHT - TIME_AXIS_HEIGHT,
        theme,
        fontFamily,
        view,
        lastIndex: bars.length - 1,
        timeTicks: ticks.select(view, PANE_WIDTH, TIME_TICK_SPACING),
        panes: [mainPane, framePane(lower, boxes[1]!)],
        maxMarkers: 1000,
        sessions: {
            bands: [{ left: 0, right: 30 * SLOT_WIDTH, fill: withAlpha(theme.muted, 0.08) }],
            dayLines: [300 * SLOT_WIDTH],
            dayLineColor: theme.line
        },
        // One period boundary halfway along, and the band of the period before it.
        periods: { lines: [Math.round(150 * SLOT_WIDTH)], bands: [{ left: 0, right: Math.round(150 * SLOT_WIDTH) }] },
        crosshair: {
            x: indexToX(view, CROSSHAIR_BAR),
            timeText: ticks.fullLabel(crossed.time, true),
            level: { pane: 0, y: toY(crossed.high), priceText: crossed.high.toFixed(2) }
        }
    };
}

/** A pane with its tick labels, series and scene, and nothing over them. */
function framePane(pane: PaneContents, box: { top: number; height: number }): FramePane {
    const { scale } = pane;
    const toY = scale ? scaleToYFunction(scale, box.height) : null;
    return {
        top: box.top,
        height: box.height,
        scale,
        priceLabels:
            scale && toY
                ? paneTicks(scale, box.height, PRICE_TICK_SPACING, pane.options, AXIS_FONT_SIZE).map((tick) => ({
                      at: toY(tick.value),
                      text: tick.label
                  }))
                : [],
        bars: null,
        series: pane.series,
        levels: [],
        lastPrice: null,
        seriesTags: [],
        crosshairDots: [],
        scene: pane.scene
    };
}

/** The mean of each value and the `length - 1` before it; NaN, a gap, until there are that many. */
function movingAverage(values: readonly number[], length: number): number[] {
    let sum = 0;
    return values.map((value, index) => {
        sum += value;
        const leaving = values[index - length];
        if (leaving !== undefined) sum -= leaving;
        return index >= length - 1 ? sum / length : Number.NaN;
    });
}

/** Markers above and below bars with labels, a zone under the bars named along its top, and a dashed segment. */
function sceneItems(closes: readonly number[]): SceneItem[] {
    const close = (index: number): number => {
        const value = closes[index];
        if (value === undefined) throw new Error(`The worker frame has no bar ${index}`);
        return value;
    };
    const theme = darkTheme;
    const background = withAlpha(theme.bg, 0.8);
    return [
        {
            kind: 'rect',
            id: 'zone',
            from: { index: 60, price: close(60) + 0.6 },
            to: { index: 110, price: close(60) - 0.6 },
            fill: withAlpha(theme.accent, 0.12),
            layer: 'below'
        },
        {
            kind: 'text',
            id: 'zone-name',
            at: { index: 85, price: close(60) + 0.6 },
            text: 'Base',
            color: theme.accent,
            size: 'small',
            weight: 'medium',
            placement: 'below',
            background
        },
        {
            kind: 'marker',
            id: 'entry',
            at: { index: 40, bar: 'below' },
            shape: 'arrowUp',
            radius: 5,
            fill: theme.up,
            label: { text: 'Long', color: theme.up, weight: 'medium', background }
        },
        {
            kind: 'marker',
            id: 'exit',
            at: { index: 150, bar: 'above' },
            shape: 'arrowDown',
            radius: 5,
            fill: theme.down,
            label: { text: 'Exit', color: theme.text, background }
        },
        { kind: 'marker', id: 'dot', at: { index: 250, bar: 'above' }, shape: 'circle', radius: 3.5, fill: '#5B9BF0' },
        {
            kind: 'segment',
            id: 'target',
            from: { index: 220, price: close(220) + 1 },
            to: { index: 340, price: close(220) + 1 },
            stroke: theme.muted,
            width: 1,
            dash: 'dashed'
        }
    ];
}
