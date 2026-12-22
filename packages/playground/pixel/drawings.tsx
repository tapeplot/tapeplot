import {
    ChartEditor,
    EMPTY_CHART_LAYOUT,
    buildScene,
    createDrawing,
    indicatorPane,
    TimeIndex,
    tradeRibbonItems,
    type Bar,
    type ChartPane,
    type Drawing,
    type DrawingAnchor,
    type DrawingDocument,
    type DrawingTool
} from '@tapeplot/core';
import { defaultDrawingOptions } from '@tapeplot/core/internal';
import {
    Chart,
    DrawingManager,
    DrawingTools,
    EditorChart,
    MainPane,
    useChartDrawings,
    useEditorState,
    type DrawingToolbarLayout
} from '@tapeplot/react';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, tradeRibbonStyle, type CanvasViewportHandle } from '@tapeplot/web';
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { flaggedTrade } from '../fixtures/flaggedTrades';
import { relativeStrength } from '../fixtures/demoIndicators';
import { seededRandom, syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Drawings on a chart. ?case= picks the picture; &theme=light switches theme.
//   grid      one small chart per tool, each with its drawing; &state=selected selects each, &state=placing leaves each
//             tool armed for the test to place all but its last point. The twelfth chart holds a locked zone, selected,
//             and a hidden trend line, which is not drawn. &tools=newer holds the tools added after 0.5.0, then three of
//             them with other options: a pitchfork with inner lines, a wide regression channel and a large note.
//   log       a log scale over a tenfold rise: a trend line and a channel stay straight, a retracement in price steps
//             beside one in log steps, and a position; &tools=newer the tools added after 0.5.0 instead
//   crowded   many drawings whose labels and axis chips would cover one another
//   scene     drawings among trade ribbons and level lines
//   labels    the grid's retracement and anchored VWAP on its bars at full size, the VWAP selected so its axis chip shows
//   manager   the drawing manager beside an editable chart with price and RSI drawings, plus a choice of bar styles
//   tools     the React drawing tools on a chart: the rail at the left (&rail=top along the top), a selected trend
//             line with its toolbar; &narrow=on in a narrow chart, &size=390x560 in one of that size; &layout= sets the
//             toolbar's layout; &select=fib or note selects a retracement or a callout instead, and &arm=<tool> arms a tool
//   play      an empty chart with the drawing tools, for the browser tests; &controlled=on keeps the document in the
//             host's state, which accepts each proposal unless told to refuse
// window.tapeplotViewports holds the charts; window.drawingsPage what the tests read and change.

export interface DrawingsPage {
    bars: Bar[];
    /** Where bar `index` at `price` is on the page, in chart `chart` (zero-based), on its price pane by default. */
    point?: (chart: number, index: number, price: number, pane?: number) => { x: number; y: number };
    /** The document the host holds on the controlled page, and every document proposed to it. */
    hostDocument?: () => DrawingDocument;
    proposals?: DrawingDocument[];
    /** Whether the controlled host takes proposals; true at first. */
    setAccepting?: (accepting: boolean) => void;
    /** Re-renders the play page with or without its rail. */
    setRail?: (rail: 'left' | 'top' | 'none') => void;
}

declare global {
    interface Window {
        drawingsPage?: DrawingsPage;
    }
}

const query = new URLSearchParams(location.search);
const theme = query.get('theme') === 'light' ? lightTheme : darkTheme;
const kind = query.get('case') ?? 'grid';
const MINUTE = 60;
const DAY = 86_400;

const FIRST_TOOLS: readonly DrawingTool[] = [
    'trendLine',
    'ray',
    'horizontalLine',
    'verticalLine',
    'zone',
    'parallelChannel',
    'fibRetracement',
    'position',
    'anchoredVwap',
    'ruler',
    'callout'
];
const NEWER_TOOLS: readonly DrawingTool[] = [
    'extendedLine',
    'horizontalRay',
    'arrow',
    'polyline',
    'ellipse',
    'regressionChannel',
    'pitchfork',
    'fibExtension',
    'textNote'
];
const ALL_TOOLS: readonly DrawingTool[] = [...FIRST_TOOLS, ...NEWER_TOOLS];

/** Whether `&tools=newer` asks for the tools added after 0.5.0. */
function newerAsked(): boolean {
    const tools = query.get('tools');
    if (tools !== null && tools !== 'newer') throw new Error(`?tools must be newer, got "${tools}"`);
    return tools === 'newer';
}

/** Places anchors on bars: `at(index, fraction)` is the bar's time and the price `fraction` of the way up the bars' range. */
function placer(bars: readonly Bar[], from = 0, to = bars.length): (index: number, fraction: number) => DrawingAnchor {
    const shown = bars.slice(from, to);
    const low = Math.min(...shown.map((bar) => bar.low));
    const high = Math.max(...shown.map((bar) => bar.high));
    return (index, fraction) => {
        const bar = bars[index];
        if (!bar) throw new Error(`The drawings page has no bar ${index}`);
        return { time: bar.time, price: Math.round((low + (high - low) * fraction) * 100) / 100 };
    };
}

/** One drawing of each tool over bars `from` to `from + span`, ids the tools' names. */
function toolDrawing(
    tool: DrawingTool,
    at: (index: number, fraction: number) => DrawingAnchor,
    from: number,
    span: number,
    interval: number
): Drawing {
    const i = (fraction: number): number => from + Math.round(span * fraction);
    const make = (anchors: DrawingAnchor[]): Drawing => createDrawing(tool, tool, anchors, interval);
    switch (tool) {
        case 'trendLine':
            return make([at(i(0.15), 0.25), at(i(0.75), 0.75)]);
        case 'ray':
            return make([at(i(0.2), 0.3), at(i(0.45), 0.5)]);
        case 'horizontalLine':
            return make([at(i(0.5), 0.6)]);
        case 'verticalLine':
            return make([at(i(0.55), 0.5)]);
        case 'zone':
            return make([at(i(0.25), 0.35), at(i(0.7), 0.6)]);
        case 'parallelChannel':
            return make([at(i(0.1), 0.2), at(i(0.7), 0.55), at(i(0.3), 0.5)]);
        case 'fibRetracement':
            return make([at(i(0.15), 0.1), at(i(0.65), 0.9)]);
        case 'position':
            return make([at(i(0.3), 0.45), at(i(0.8), 0.3), at(i(0.8), 0.75)]);
        case 'anchoredVwap':
            return make([at(i(0.25), 0.5)]);
        case 'ruler':
            return make([at(i(0.3), 0.3), at(i(0.7), 0.7)]);
        case 'callout': {
            const callout = make([at(i(0.4), 0.45), at(i(0.5), 0.85)]);
            return { ...callout, options: { ...defaultDrawingOptions('callout'), text: 'Breakout\nabove the range' } } as Drawing;
        }
        case 'extendedLine':
            return make([at(i(0.35), 0.4), at(i(0.6), 0.55)]);
        case 'horizontalRay':
            return make([at(i(0.35), 0.7)]);
        case 'arrow':
            return make([at(i(0.3), 0.25), at(i(0.6), 0.75)]);
        case 'polyline':
            return make([at(i(0.1), 0.3), at(i(0.3), 0.8), at(i(0.5), 0.35), at(i(0.7), 0.9), at(i(0.9), 0.5)]);
        case 'ellipse':
            return make([at(i(0.3), 0.3), at(i(0.7), 0.75)]);
        case 'regressionChannel':
            return make([at(i(0.2), 0.5), at(i(0.8), 0.5)]);
        case 'pitchfork':
            return make([at(i(0.1), 0.25), at(i(0.3), 0.7), at(i(0.45), 0.3)]);
        case 'fibExtension':
            return make([at(i(0.1), 0.1), at(i(0.35), 0.45), at(i(0.5), 0.25)]);
        case 'textNote': {
            const note = make([at(i(0.35), 0.85)]);
            return { ...note, options: { ...defaultDrawingOptions('textNote'), text: 'Range high\nheld twice' } } as Drawing;
        }
    }
}

function viewportIn(container: HTMLElement, label: string, interval = MINUTE): CanvasViewportHandle {
    return createCanvasViewport({
        container,
        theme,
        barIntervalSeconds: interval,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        label,
        behavior: { rightMargin: 4 }
    });
}

function grid(): void {
    const root = chartElement();
    root.className = 'grid';
    const state = query.get('state') ?? 'rest';
    if (state !== 'rest' && state !== 'selected' && state !== 'placing')
        throw new Error(`?state must be rest, selected or placing, got "${state}"`);
    const bars = syntheticBars(120);
    const at = placer(bars, 0, 120);
    const viewports: CanvasViewportHandle[] = [];
    const newer = newerAsked();
    for (const tool of newer ? NEWER_TOOLS : [...FIRST_TOOLS, null]) {
        const cell = document.createElement('div');
        root.append(cell);
        const viewport = viewportIn(cell, tool ?? 'Locked and hidden');
        viewport.setBars(bars);
        viewports.push(viewport);
        if (tool === null) {
            const zone = { ...toolDrawing('zone', at, 10, 100, MINUTE), locked: true };
            const hidden = { ...toolDrawing('trendLine', at, 10, 100, MINUTE), hidden: true };
            viewport.drawings.setDocument({ version: 1, drawings: [zone, hidden] });
            viewport.drawings.select('zone');
            continue;
        }
        if (state === 'placing') continue;
        viewport.drawings.setDocument({ version: 1, drawings: [toolDrawing(tool, at, 10, 100, MINUTE)] });
        if (state === 'selected') viewport.drawings.select(tool);
    }
    if (newer) {
        const varied = (tool: DrawingTool, options: object): Drawing => {
            const drawing = toolDrawing(tool, at, 10, 100, MINUTE);
            return {
                ...drawing,
                style: { ...drawing.style, color: 'violet', width: 2 },
                options: { ...drawing.options, ...options }
            } as Drawing;
        };
        for (const drawing of [
            varied('pitchfork', { innerLines: true }),
            varied('regressionChannel', { deviations: 3, extendLeft: true, extendRight: true }),
            varied('textNote', { size: 'large' })
        ]) {
            const cell = document.createElement('div');
            root.append(cell);
            const viewport = viewportIn(cell, `${drawing.tool} with other options`);
            viewport.setBars(bars);
            viewport.drawings.setDocument({ version: 1, drawings: [drawing] });
            viewports.push(viewport);
        }
    }
    window.tapeplotViewports = viewports;
    window.drawingsPage = { bars };
}

/** Daily bars that rise about tenfold, for the log scale. */
function risingBars(count: number): Bar[] {
    const random = seededRandom(27);
    const bars: Bar[] = [];
    let price = 12;
    const start = 1_704_153_600;
    for (let i = 0; i < count; i++) {
        const open = price;
        price *= Math.exp(Math.log(10) / count + (random() - 0.5) * 0.05);
        const close = price;
        const high = Math.max(open, close) * (1 + random() * 0.02);
        const low = Math.min(open, close) * (1 - random() * 0.02);
        bars.push({ time: start + i * DAY, open, high, low, close, volume: 1000 + Math.round(random() * 9000) });
    }
    return bars;
}

function log(): void {
    const bars = risingBars(220);
    const viewport = viewportIn(chartElement(), 'Drawings on a log scale', DAY);
    viewport.setBars(bars);
    viewport.setPriceScale(0, { mode: 'log' });
    const at = (index: number, price: number): DrawingAnchor => {
        const bar = bars[index];
        if (!bar) throw new Error(`The log page has no bar ${index}`);
        return { time: bar.time, price };
    };
    if (newerAsked()) {
        const blue = (drawing: Drawing): Drawing => ({ ...drawing, style: { ...drawing.style, color: 'blue' } }) as Drawing;
        viewport.drawings.setDocument({
            version: 1,
            drawings: [
                createDrawing('regressionChannel', 'regression', [at(10, 20), at(130, 20)], DAY),
                blue(createDrawing('pitchfork', 'pitchfork', [at(60, 15), at(80, 34), at(95, 22)], DAY)),
                createDrawing('fibExtension', 'extension', [at(130, 35), at(150, 62), at(160, 48)], DAY),
                createDrawing('ellipse', 'ellipse', [at(190, 70), at(215, 125)], DAY),
                createDrawing('extendedLine', 'extended', [at(20, 11), at(180, 60)], DAY)
            ]
        });
        viewport.drawings.select('regression');
        window.tapeplotViewport = viewport;
        window.drawingsPage = { bars };
        return;
    }
    const priceFib = createDrawing('fibRetracement', 'fibPrice', [at(20, 14), at(110, 60)], DAY);
    const logFib = createDrawing('fibRetracement', 'fibLog', [at(130, 50), at(210, 120)], DAY);
    const logOptions = logFib.tool === 'fibRetracement' ? { ...logFib.options, spacing: 'logPrice' as const } : logFib.options;
    viewport.drawings.setDocument({
        version: 1,
        drawings: [
            createDrawing('trendLine', 'trend', [at(5, 11), at(200, 100)], DAY),
            createDrawing('parallelChannel', 'channel', [at(30, 13), at(120, 40), at(60, 25)], DAY),
            { ...priceFib, style: { ...priceFib.style, color: 'blue' } },
            { ...logFib, options: logOptions, style: { ...logFib.style, color: 'violet' } } as Drawing,
            createDrawing('position', 'position', [at(150, 70), at(200, 55), at(200, 105)], DAY)
        ]
    });
    viewport.drawings.select('channel');
    window.tapeplotViewport = viewport;
    window.drawingsPage = { bars };
}

function crowded(): void {
    const bars = syntheticBars(240);
    const viewport = viewportIn(chartElement(), 'Many drawings');
    viewport.setBars(bars);
    const at = placer(bars);
    const drawings: Drawing[] = [];
    const colors = ['neutral', 'ink', 'blue', 'violet', 'pink'] as const;
    // Ten horizontal lines a few cents apart: their chips on the price axis are spread so none covers another.
    for (let n = 0; n < 10; n++) {
        const line = createDrawing('horizontalLine', `h${n}`, [at(100 + n, 0.5 + n * 0.006)], MINUTE);
        drawings.push({ ...line, style: { ...line.style, color: colors[n % colors.length]! } });
    }
    // Vertical lines a few bars apart: their time chips would overlap.
    for (let n = 0; n < 4; n++) drawings.push(createDrawing('verticalLine', `v${n}`, [at(150 + n * 3, 0.5)], MINUTE));
    // Two retracements over one another, so their level labels crowd.
    drawings.push(createDrawing('fibRetracement', 'fibA', [at(20, 0.1), at(90, 0.9)], MINUTE));
    drawings.push(createDrawing('fibRetracement', 'fibB', [at(30, 0.15), at(95, 0.85)], MINUTE));
    drawings.push(createDrawing('ruler', 'rulerA', [at(160, 0.2), at(200, 0.4)], MINUTE));
    drawings.push(createDrawing('ruler', 'rulerB', [at(165, 0.25), at(205, 0.45)], MINUTE));
    drawings.push(createDrawing('position', 'position', [at(180, 0.6), at(230, 0.5), at(230, 0.8)], MINUTE));
    drawings.push(createDrawing('anchoredVwap', 'vwap', [at(60, 0.5)], MINUTE));
    for (let n = 0; n < 3; n++) {
        const callout = createDrawing('callout', `note${n}`, [at(120 + n * 10, 0.3), at(118 + n * 12, 0.88 - n * 0.03)], MINUTE);
        drawings.push({ ...callout, options: { text: `Note ${n + 1}` } } as Drawing);
    }
    drawings.push(createDrawing('trendLine', 'trend', [at(5, 0.2), at(230, 0.8)], MINUTE));
    const trend = drawings[drawings.length - 1]!;
    if (trend.tool === 'trendLine') drawings[drawings.length - 1] = { ...trend, options: { ...trend.options, measure: true } };
    viewport.drawings.setDocument({ version: 1, drawings });
    window.tapeplotViewport = viewport;
    window.drawingsPage = { bars };
}

function scene(): void {
    const bars = syntheticBars(390);
    const viewport = viewportIn(chartElement(), 'Drawings among ribbons and levels');
    viewport.setBars(bars);
    const timeIndex = new TimeIndex(
        bars.map((bar) => bar.time),
        MINUTE
    );
    viewport.setScene(
        0,
        buildScene(
            tradeRibbonItems(
                [flaggedTrade(bars, 'long', 40, 120), flaggedTrade(bars, 'short', 200, 290)],
                timeIndex,
                tradeRibbonStyle(theme)
            )
        )
    );
    const at = placer(bars);
    viewport.addLevel(0, {
        price: at(0, 0.62).price,
        color: theme.accent,
        style: 'dashed',
        title: 'Target',
        titlePlacement: 'tag',
        axisLabel: true
    });
    viewport.addLevel(0, {
        price: at(0, 0.3).price,
        color: theme.neg,
        style: 'solid',
        title: 'Stop',
        titlePlacement: 'tag',
        axisLabel: true
    });
    viewport.drawings.setDocument({
        version: 1,
        drawings: [
            createDrawing('horizontalLine', 'line', [at(200, 0.64)], MINUTE),
            createDrawing('trendLine', 'trend', [at(30, 0.2), at(330, 0.7)], MINUTE),
            createDrawing('fibRetracement', 'fib', [at(150, 0.15), at(260, 0.85)], MINUTE),
            createDrawing('zone', 'zone', [at(300, 0.4), at(370, 0.55)], MINUTE)
        ]
    });
    viewport.drawings.select('trend');
    window.tapeplotViewport = viewport;
    window.drawingsPage = { bars };
}

/** The grid's retracement and anchored VWAP, over the same bars, on one full-size chart: their labels at full size. */
function labels(): void {
    const bars = syntheticBars(120);
    const at = placer(bars, 0, 120);
    const viewport = viewportIn(chartElement(), 'Drawing labels at full size');
    viewport.setBars(bars);
    viewport.drawings.setDocument({
        version: 1,
        drawings: [toolDrawing('fibRetracement', at, 10, 100, MINUTE), toolDrawing('anchoredVwap', at, 10, 100, MINUTE)]
    });
    viewport.drawings.select('anchoredVwap');
    window.tapeplotViewport = viewport;
    window.drawingsPage = { bars };
}

function publish(viewport: CanvasViewportHandle | null): void {
    window.tapeplotViewport = viewport ?? undefined;
}

/** Selects `id` once the chart's drawings hold it, and then arms `tool`, if one is given. */
function SelectOnce({ id, tool }: { id: string; tool: DrawingTool | null }): null {
    const drawings = useChartDrawings();
    useEffect(() => {
        if (!drawings || drawings.selection !== null) return;
        drawings.select(id);
        if (tool) drawings.arm(tool);
    }, [drawings, id, tool]);
    return null;
}

/** The `&layout=` of the toolbar, `auto` by default. */
function layoutAsked(): DrawingToolbarLayout {
    const layout = query.get('layout') ?? 'auto';
    if (layout !== 'auto' && layout !== 'floating' && layout !== 'docked')
        throw new Error(`?layout must be auto, floating or docked, got "${layout}"`);
    return layout;
}

/** The `&arm=` tool, or null. */
function toolAsked(): DrawingTool | null {
    const name = query.get('arm');
    if (name === null) return null;
    const tool = ALL_TOOLS.find((each) => each === name);
    if (!tool) throw new Error(`?arm must be a drawing tool, got "${name}"`);
    return tool;
}

/** Gives the chart the `&size=` asked for, such as 390x560. */
function sizeChart(element: HTMLElement): void {
    const size = query.get('size');
    if (size === null) return;
    const [, width, height] = /^(\d+)x(\d+)$/.exec(size) ?? [];
    if (width === undefined || height === undefined) throw new Error(`?size must be a width and a height such as 390x560, got "${size}"`);
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
}

function ToolsPage({ bars }: { bars: Bar[] }): ReactNode {
    const at = placer(bars);
    const selected = query.get('select') ?? 'trend';
    const trend = createDrawing('trendLine', 'trend', [at(60, 0.25), at(240, 0.7)], MINUTE);
    const document: DrawingDocument = {
        version: 1,
        drawings: [
            createDrawing('zone', 'zone', [at(260, 0.3), at(340, 0.55)], MINUTE),
            { ...trend, style: { ...trend.style, color: 'blue', width: 2 } },
            createDrawing('horizontalLine', 'line', [at(100, 0.8)], MINUTE),
            ...(selected === 'fib' ? [createDrawing('fibRetracement', 'fib', [at(60, 0.2), at(240, 0.8)], MINUTE)] : []),
            ...(selected === 'note' ? [createDrawing('callout', 'note', [at(150, 0.5), at(120, 0.75)], MINUTE)] : [])
        ]
    };
    const rail = query.get('rail') === 'top' ? 'top' : 'left';
    return (
        <Chart
            bars={bars}
            theme={theme}
            barIntervalSeconds={MINUTE}
            timeZone="America/New_York"
            viewportRef={publish}
            style={{ width: '100%', height: '100%' }}
        >
            <MainPane />
            <DrawingTools
                defaultDocument={document}
                defaultSwitches={{ magnet: true }}
                shortcuts={{ t: 'trendLine', h: 'horizontalLine' }}
                rail={rail}
                layout={layoutAsked()}
            />
            <SelectOnce id={selected} tool={toolAsked()} />
        </Chart>
    );
}

const rsiPane: ChartPane = {
    id: 'RSI 14',
    size: { weight: 0.4 },
    scale: { mode: 'linear', range: { min: 0, max: 100 } },
    studies: [
        {
            id: 'rsi',
            name: 'RSI 14',
            source: 'rsi',
            params: { length: 14 },
            hidden: false,
            levels: [],
            series: [{ id: 'line', kind: 'line', output: 'value', width: 1.5, color: 'violet', lastValue: { title: 'RSI', tag: true } }]
        }
    ]
};

/** A single history for the manager, tools and layout controls. Removing and restoring RSI keeps its drawings. */
function ManagerPage({ bars }: { bars: Bar[] }): ReactNode {
    const [editor] = useState(() => {
        const at = placer(bars);
        const pane = indicatorPane(rsiPane.id);
        return new ChartEditor({
            layout: { version: 1, barStyle: 'hollowCandles', panes: [...EMPTY_CHART_LAYOUT.panes, rsiPane] },
            drawings: {
                version: 1,
                drawings: [
                    createDrawing('trendLine', 'trend', [at(12, 0.2), at(68, 0.72)], MINUTE),
                    createDrawing('horizontalLine', 'upper', [{ time: bars[30].time, price: 70 }], MINUTE, pane),
                    createDrawing('horizontalLine', 'lower', [{ time: bars[30].time, price: 30 }], MINUTE, pane)
                ]
            }
        });
    });
    const [viewport, setViewport] = useState<CanvasViewportHandle | null>(null);
    const { layout, pendingStudies } = useEditorState(editor);
    const hasRsi = layout.panes.length > 1;
    useEffect(() => {
        publish(viewport);
        return () => publish(null);
    }, [viewport]);
    useEffect(() => {
        for (const study of pendingStudies)
            editor.setStudyData(study, {
                value: relativeStrength(
                    bars.map((bar) => bar.close),
                    14
                )
            });
    }, [editor, bars, pendingStudies]);
    return (
        <div className="manager-page" style={{ color: theme.text, background: theme.bg }}>
            <div className="manager-chart">
                <div role="group" aria-label="Chart settings">
                    {(
                        [
                            ['candles', 'Candles'],
                            ['hollowCandles', 'Hollow candles'],
                            ['ohlc', 'OHLC bars']
                        ] as const
                    ).map(([style, label]) => (
                        <button
                            key={style}
                            aria-pressed={(layout.barStyle ?? 'candles') === style}
                            onClick={() => editor.dispatch({ type: 'setBarStyle', style })}
                        >
                            {label}
                        </button>
                    ))}
                    <button
                        aria-pressed={hasRsi}
                        onClick={() =>
                            editor.dispatch(hasRsi ? { type: 'removePane', id: rsiPane.id } : { type: 'addPane', pane: rsiPane })
                        }
                    >
                        RSI 14
                    </button>
                </div>
                <EditorChart
                    editor={editor}
                    bars={bars}
                    theme={theme}
                    barIntervalSeconds={MINUTE}
                    timeZone="America/New_York"
                    viewportRef={setViewport}
                    style={{ flex: 1, minHeight: 0 }}
                >
                    <DrawingTools shortcuts={{ h: 'horizontalLine', t: 'trendLine' }} />
                </EditorChart>
            </div>
            {/* Fix the line box in the fixture so each pane heading takes the same space in all three engines. */}
            <DrawingManager drawings={viewport?.drawings ?? null} theme={theme} style={{ minHeight: 0, lineHeight: '13px' }} />
        </div>
    );
}

function PlayPage({ bars, controlled }: { bars: Bar[]; controlled: boolean }): ReactNode {
    const [document, setDocument] = useState<DrawingDocument>({ version: 1, drawings: [] });
    const [rail, setRail] = useState<'left' | 'top' | 'none'>('left');
    const [accepting] = useState(() => ({ value: true }));
    useEffect(() => {
        const page = window.drawingsPage;
        if (!page) throw new Error('The play page has no drawingsPage');
        page.setRail = (next) => flushSync(() => setRail(next));
        if (!controlled) return;
        page.proposals = [];
        page.setAccepting = (next) => {
            accepting.value = next;
        };
    }, [controlled, accepting]);
    useEffect(() => {
        const page = window.drawingsPage;
        if (page && controlled) page.hostDocument = () => document;
    }, [controlled, document]);
    const onDocumentChange = (next: DrawingDocument): void => {
        window.drawingsPage?.proposals?.push(next);
        if (controlled && accepting.value) setDocument(next);
    };
    return (
        <Chart
            bars={bars}
            theme={theme}
            barIntervalSeconds={MINUTE}
            timeZone="America/New_York"
            viewportRef={publish}
            style={{ width: '100%', height: '100%' }}
        >
            <MainPane />
            <DrawingTools
                {...(controlled ? { document, onDocumentChange } : {})}
                shortcuts={{ t: 'trendLine', h: 'horizontalLine', v: 'verticalLine' }}
                rail={rail}
                layout={layoutAsked()}
            />
        </Chart>
    );
}

/** The page point of bar `index` at `price` in chart `chart`, each chart's canvas taken in page order. */
function pagePoint(chart: number, index: number, price: number, pane = 0): { x: number; y: number } {
    const viewport = (window.tapeplotViewports ?? (window.tapeplotViewport ? [window.tapeplotViewport] : []))[chart];
    const canvas = document.querySelectorAll('#chart canvas')[chart];
    if (!viewport || !canvas) throw new Error(`The drawings page has no chart ${chart}`);
    const coordinates = viewport.coordinates(pane);
    const x = coordinates.indexToX(index);
    const y = coordinates.priceToY(price);
    if (x === null || y === null) throw new Error(`Bar ${index} at ${price} has no place in chart ${chart} yet`);
    const box = canvas.getBoundingClientRect();
    return { x: box.left + x, y: box.top + viewport.paneTop(pane) + y };
}

async function main(): Promise<void> {
    document.body.style.background = theme.bg;
    switch (kind) {
        case 'grid':
            grid();
            break;
        case 'log':
            log();
            break;
        case 'crowded':
            crowded();
            break;
        case 'scene':
            scene();
            break;
        case 'labels':
            labels();
            break;
        case 'manager': {
            const element = chartElement();
            element.className = 'manager';
            sizeChart(element);
            const bars = syntheticBars(96);
            window.drawingsPage = { bars };
            const root = createRoot(element);
            flushSync(() => root.render(<ManagerPage bars={bars} />));
            break;
        }
        case 'tools':
        case 'play': {
            const element = chartElement();
            if (query.get('narrow') === 'on') element.className = 'narrow';
            sizeChart(element);
            // A long page, so a test can tell the page never scrolls under the chart's keys.
            const end = document.createElement('div');
            end.id = 'page-end';
            document.body.append(end);
            const bars = syntheticBars(390);
            window.drawingsPage = { bars };
            const root = createRoot(element);
            flushSync(() =>
                root.render(
                    kind === 'tools' ? <ToolsPage bars={bars} /> : <PlayPage bars={bars} controlled={query.get('controlled') === 'on'} />
                )
            );
            break;
        }
        default:
            throw new Error(`?case must be grid, log, crowded, scene, labels, manager, tools or play, got "${kind}"`);
    }
    const page = window.drawingsPage;
    if (!page) throw new Error('The drawings page set up no drawingsPage');
    page.point = pagePoint;
    await markReady();
}

main().catch(markFailed);
