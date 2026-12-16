import {
    ChartEditor,
    createDrawing,
    resolveDash,
    type Bar,
    type ChartLayout,
    type DrawingDocument,
    type StudyOutputs
} from '@tapeplot/core';
import {
    AXIS_FONT_FAMILY,
    bindChart,
    createCanvasViewport,
    darkTheme,
    drawingColor,
    lightTheme,
    withAlpha,
    type CanvasViewportHandle,
    type ChartBinding,
    type ChartTheme
} from '@tapeplot/web';
import { bollingerBands, exponentialAverage, movingAverageConvergence, relativeStrength, simpleAverage } from '../fixtures/demoIndicators';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// One chart made two ways, which must come out the same to the pixel: by hand, calling the viewport (?made=hand), or by a
// ChartEditor from the layout below, sent through JSON (?made=editor, the default). ?theme=light switches theme.
// The editor and its binding are on the window, for the tests that change the chart and change it back.

declare global {
    interface Window {
        tapeplotEditor?: ChartEditor;
        tapeplotBinding?: ChartBinding;
        tapeplotThemes?: { dark: ChartTheme; light: ChartTheme };
    }
}

const LAYOUT: ChartLayout = {
    version: 1,
    panes: [
        {
            id: 'main',
            size: { weight: 1 },
            scale: { mode: 'log', range: 'auto', padding: { above: 0.1, below: 0.1 } },
            studies: [
                {
                    id: 'bands',
                    name: 'BB 20 2',
                    source: 'bollinger',
                    params: { length: 20, deviations: 2 },
                    hidden: false,
                    series: [
                        {
                            kind: 'range',
                            id: 'band',
                            outputs: ['upper', 'lower'],
                            fill: { color: 'blue', opacity: 0.08 },
                            firstLine: { color: 'blue', width: 1 },
                            secondLine: { color: 'blue', width: 1, dash: 'dotted' }
                        }
                    ],
                    levels: []
                },
                {
                    id: 'sma',
                    name: 'SMA 20',
                    source: 'sma',
                    params: { length: 20 },
                    hidden: false,
                    series: [
                        { kind: 'line', id: 'line', output: 'value', color: 'accent', width: 1.5, lastValue: { tag: true, title: 'SMA' } }
                    ],
                    levels: []
                },
                {
                    id: 'ema',
                    name: 'EMA 50',
                    source: 'ema',
                    params: { length: 50 },
                    hidden: false,
                    series: [{ kind: 'line', id: 'line', output: 'value', color: 'violet', width: 1.5, dash: 'dashed' }],
                    levels: []
                }
            ]
        },
        {
            id: 'volume',
            size: { height: 80 },
            scale: { mode: 'linear', range: 'auto', decimals: 0, format: { kind: 'compact' }, floor: 0 },
            studies: [
                {
                    id: 'volume',
                    name: 'Volume',
                    source: 'volume',
                    params: {},
                    hidden: false,
                    series: [
                        {
                            kind: 'histogram',
                            id: 'columns',
                            output: 'value',
                            colors: { by: 'barDirection', up: { color: 'up', opacity: 0.55 }, down: { color: 'down', opacity: 0.55 } }
                        }
                    ],
                    levels: []
                }
            ]
        },
        {
            id: 'rsi',
            size: { weight: 0.26 },
            scale: { mode: 'linear', range: { min: 0, max: 100 }, decimals: 0 },
            studies: [
                {
                    id: 'rsi',
                    name: 'RSI 14',
                    source: 'rsi',
                    params: { length: 14 },
                    hidden: false,
                    series: [
                        {
                            kind: 'area',
                            id: 'area',
                            output: 'value',
                            color: 'pos',
                            width: 1.5,
                            fill: { top: { color: 'pos', opacity: 0.3 }, bottom: { color: 'pos', opacity: 0 } },
                            base: 50,
                            belowBase: { color: 'neg', fill: { color: 'neg', opacity: 0.2 } }
                        }
                    ],
                    levels: [
                        { id: 'low', value: 30, color: 'neutral', style: 'dashed', axisLabel: true },
                        { id: 'high', value: 70, color: 'ink', opacity: 0.5, style: 'dotted', title: 'HIGH' }
                    ]
                }
            ]
        },
        {
            id: 'macd',
            size: { weight: 0.26 },
            scale: { mode: 'linear', range: 'auto' },
            studies: [
                {
                    id: 'macd',
                    name: 'MACD',
                    source: 'macd',
                    params: { fast: 12, slow: 26, signal: 9 },
                    hidden: false,
                    series: [
                        {
                            kind: 'histogram',
                            id: 'histogram',
                            output: 'histogram',
                            colors: { by: 'sign', above: { color: 'pos', opacity: 0.6 }, below: { color: 'neg', opacity: 0.6 } }
                        },
                        { kind: 'line', id: 'macd', name: 'MACD', output: 'macd', color: 'blue', width: 1.5 },
                        { kind: 'line', id: 'signal', name: 'Signal', output: 'signal', color: 'pink', width: 1.5 }
                    ],
                    levels: []
                }
            ]
        }
    ]
};

/** Every output of every study, worked out with the demo math; a host supplies its own. */
function outputsOf(bars: readonly Bar[]): Record<string, StudyOutputs> {
    const closes = bars.map((bar) => bar.close);
    const band = bollingerBands(closes, 20, 2);
    const macd = movingAverageConvergence(closes, 12, 26, 9);
    return {
        bands: { upper: band.upper, lower: band.lower },
        sma: { value: simpleAverage(closes, 20) },
        ema: { value: exponentialAverage(closes, 50) },
        volume: { value: bars.map((bar) => bar.volume) },
        rsi: { value: relativeStrength(closes, 14) },
        macd: { histogram: macd.histogram, macd: macd.macd, signal: macd.signal }
    };
}

/** One output that is a plain list of values. */
function values(outputs: Record<string, StudyOutputs>, study: string, output: string): ArrayLike<number> {
    const found = outputs[study]?.[output];
    if (!found || 'points' in found) throw new Error(`Study "${study}" has no values for "${output}"`);
    return found;
}

/** The chart of `LAYOUT`, made by calling the viewport. */
function makeByHand(
    viewport: CanvasViewportHandle,
    theme: ChartTheme,
    outputs: Record<string, StudyOutputs>,
    drawings: DrawingDocument
): void {
    const blue = drawingColor('blue', theme);
    viewport.setPriceScale(0, { mode: 'log', padding: { above: 0.1, below: 0.1 } });
    viewport
        .addRange(0, {
            fill: withAlpha(blue, 0.08),
            firstLine: { color: blue, width: 1 },
            secondLine: { color: blue, width: 1, dash: resolveDash('dotted', 1, 'The lower band') ?? undefined }
        })
        .setValues(values(outputs, 'bands', 'upper'), values(outputs, 'bands', 'lower'));
    viewport
        .addLine(0, { color: theme.accent, width: 1.5, lastValue: { tag: true, title: 'SMA' } })
        .setValues(values(outputs, 'sma', 'value'));
    viewport
        .addLine(0, { color: drawingColor('violet', theme), width: 1.5, dash: resolveDash('dashed', 1.5, 'The average') ?? undefined })
        .setValues(values(outputs, 'ema', 'value'));

    const volume = viewport.addPane(1);
    viewport.setPaneHeight(volume, 80);
    viewport.setPriceScale(volume, { decimals: 0, format: { kind: 'compact' }, floor: 0 });
    viewport
        .addHistogram(volume, { colors: { by: 'barDirection', up: withAlpha(theme.up, 0.55), down: withAlpha(theme.down, 0.55) } })
        .setValues(values(outputs, 'volume', 'value'));

    const rsi = viewport.addPane(0.26);
    viewport.setPriceScale(rsi, { range: { min: 0, max: 100 }, decimals: 0 });
    viewport
        .addArea(rsi, {
            color: theme.pos,
            width: 1.5,
            fill: { top: withAlpha(theme.pos, 0.3), bottom: withAlpha(theme.pos, 0) },
            base: 50,
            belowBase: { color: theme.neg, fill: withAlpha(theme.neg, 0.2) }
        })
        .setValues(values(outputs, 'rsi', 'value'));
    viewport.addLevel(rsi, { price: 30, color: theme.muted, style: 'dashed', axisLabel: true });
    viewport.addLevel(rsi, { price: 70, color: withAlpha(theme.text, 0.5), style: 'dotted', title: 'HIGH' });

    const macd = viewport.addPane(0.26);
    viewport
        .addHistogram(macd, { colors: { by: 'sign', above: withAlpha(theme.pos, 0.6), below: withAlpha(theme.neg, 0.6) } })
        .setValues(values(outputs, 'macd', 'histogram'));
    viewport.addLine(macd, { color: blue, width: 1.5 }).setValues(values(outputs, 'macd', 'macd'));
    viewport.addLine(macd, { color: drawingColor('pink', theme), width: 1.5 }).setValues(values(outputs, 'macd', 'signal'));

    viewport.drawings.setDocument(drawings);
    viewport.setVisibleRange({ from: 150.5, to: bars.length - 1 + viewport.behavior().rightMargin });
}

const query = new URLSearchParams(location.search);
const made = query.get('made') ?? 'editor';
const theme = query.get('theme') === 'light' ? lightTheme : darkTheme;
const bars = syntheticBars(390);

try {
    if (made !== 'hand' && made !== 'editor') throw new Error(`?made must be hand or editor, got "${made}"`);
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    const outputs = outputsOf(bars);
    const drawings: DrawingDocument = {
        version: 1,
        drawings: [
            createDrawing(
                'trendLine',
                'trend',
                [
                    { time: bars[200]!.time, price: bars[200]!.low },
                    { time: bars[320]!.time, price: bars[320]!.high }
                ],
                60
            )
        ]
    };
    if (made === 'hand') {
        viewport.setBars(bars);
        makeByHand(viewport, theme, outputs, drawings);
    } else {
        // The state goes through text and the chart is bound before it has bars, as a page that restores one does.
        const bars150To = bars.length - 1 - 150.5 + viewport.behavior().rightMargin;
        const view = { version: 1, time: { kind: 'latest', bars: bars150To }, priceRanges: {} } as const;
        const editor = new ChartEditor(JSON.parse(JSON.stringify({ layout: LAYOUT, view, drawings })) as object);
        window.tapeplotBinding = bindChart(viewport, editor, { theme });
        viewport.setBars(bars);
        for (const study of editor.pendingStudies) editor.setStudyData(study, outputs[study.id]!);
        window.tapeplotEditor = editor;
    }
    window.tapeplotThemes = { dark: darkTheme, light: lightTheme };
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
