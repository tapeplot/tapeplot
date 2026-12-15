import { DRAWING_TOOLS, lowerBound, tradeProfitPerUnit, upperBound } from '@tapeplot/core/internal';
import {
    TimeIndex,
    buildScene,
    createDrawing,
    parseTradeStory,
    prepareStory,
    tradeRibbonItems,
    usEquities,
    type Bar,
    type Drawing,
    type SceneItem,
    type StoryBar,
    type TradeRibbonStyle,
    type TradeSpan
} from '@tapeplot/core';
import {
    AXIS_FONT_FAMILY,
    createCanvasViewport,
    darkTheme,
    StoryChart,
    tradeRibbonStyle,
    withAlpha,
    type SessionShadingOptions
} from '@tapeplot/web';
import { exponentialAverage, relativeStrength, simpleAverage } from '../fixtures/demoIndicators';
import { extendedHoursBars, seededRandom, syntheticBars } from '../fixtures/syntheticBars';
import type { PlacedTrade, RealBenchData } from './realData';

/**
 * Measures how many marks a chart can carry before panning and zooming stop being smooth.
 *
 * These draw generated bars, and everything on them:
 * bars           no marks at all: what the bars alone cost, to subtract from the rest
 * merged         markers, merged into pixel columns when more than 4,000 are in view
 * labels         markers anchored above or below their bars, each with a label, merged as in the merged mode
 * ribbons        trade ribbons
 * panes          no marks; three moving averages over the candles, a volume pane and an RSI pane
 * sessions       no marks; extended-hours bars (04:00 to 20:00 New York) with pre-market and
 *                after-hours shaded and a line at the start of each trading day
 * lines          no bars and no marks: a chart set from the bars' times, with two lines joined across
 *                their gaps, each with a tag and a crosshair dot, as a balance chart is drawn
 * replay         a trade story replayed: each frame moves the cursor a quarter of a bar on and draws the frame
 *                (the forming bar, the story's scene and its result area), the view as wide as the row says
 * drawings       200 drawings of every tool over 5,000 bars (run.ts gives this mode no more bars, so the widest views
 *                hold every drawing); after each view, the time the pointer takes to find what is under it, a mouse
 *                move over the pane, timed in batches (hoverUs)
 *
 * These draw a data file's real bars and a real backtest's trades (see realData.ts), as the modes above draw
 * generated ones:
 * realBars       no marks at all
 * realLabels     an entry and an exit arrow for each trade, on their bars, each with a label, merged as in the merged mode
 * realRibbons    a trade ribbon for each trade
 */
export type BenchMode =
    | 'bars'
    | 'merged'
    | 'labels'
    | 'ribbons'
    | 'panes'
    | 'sessions'
    | 'lines'
    | 'replay'
    | 'drawings'
    | 'realBars'
    | 'realLabels'
    | 'realRibbons';

export interface BenchConfig {
    mode: BenchMode;
    /** Number of marks (or trades, for the ribbons mode). */
    points: number;
    bars: number;
    /** Frames measured per view, after the warm-up frames. */
    frames: number;
}

export interface FrameStats {
    /** Bars across the pane. */
    visibleBars: number;
    frames: number;
    medianMs: number;
    p95Ms: number;
    maxMs: number;
    /** Real-data modes with trades only: how many entry and exit markers lie in the view, over the measured frames. */
    markersInView?: { median: number; max: number };
    /** The drawings mode only: microseconds a mouse move over the pane takes, the drawings' hit test included. */
    hoverUs?: { median: number; p95: number };
}

export interface BenchResult extends BenchConfig {
    /** Building the chart with its marks and painting the first frame. */
    setupMs: number;
    views: FrameStats[];
}

interface Subject {
    setRange(from: number, to: number): void;
    destroy(): void;
    /** Times mouse moves over the pane as the last frame drew it, in microseconds per move, for a mode that measures them. */
    hover?(): { median: number; p95: number };
}

const MERGE_ABOVE = 4000;
/** The generated bars are one-minute bars. */
const GENERATED_BAR_SECONDS = 60;
const WARM_UP_FRAMES = 8;
/** A view stops early after this long, so one slow combination cannot stall the whole run. */
const VIEW_BUDGET_MS = 15_000;
/** Small enough that every bar fits in the pane at once, so the widest view has every mark in it. */
const MIN_SLOT_WIDTH = 0.001;

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

function container(): HTMLElement {
    const element = document.getElementById('chart');
    if (!element) throw new Error('The benchmark page has no #chart element');
    return element;
}

interface Mark {
    index: number;
    price: number;
    up: boolean;
}

function marks(bars: readonly Bar[], count: number): Mark[] {
    const random = seededRandom(count);
    const result: Mark[] = [];
    for (let i = 0; i < count; i++) {
        const index = Math.floor(random() * bars.length);
        const bar = bars[index]!;
        const up = random() < 0.5;
        result.push({ index, price: up ? bar.low : bar.high, up });
    }
    return result.sort((a, b) => a.index - b.index);
}

function trades(bars: readonly Bar[], count: number): TradeSpan[] {
    const random = seededRandom(count + 1);
    const result: TradeSpan[] = [];
    for (let i = 0; i < count; i++) {
        const entryIndex = Math.floor(random() * (bars.length - 120));
        const entry = bars[entryIndex]!;
        const exit = bars[entryIndex + 5 + Math.floor(random() * 110)]!;
        const side = random() < 0.5 ? 'long' : 'short';
        result.push({
            side,
            entryTime: entry.time,
            entryPrice: entry.close,
            exitTime: exit.time,
            exitPrice: exit.close,
            // Flags on every trade, as a host showing its trades gives them, so their layout is in the measure.
            entryText: `${side === 'long' ? 'L' : 'S'} ${entry.close.toFixed(2)}`,
            exitText: `${((exit.close - entry.close) / entry.close) * 100 >= 0 ? '+' : ''}${(((exit.close - entry.close) / entry.close) * 100).toFixed(1)}%`
        });
    }
    return result;
}

interface OwnOptions {
    sessions?: SessionShadingOptions;
    /** The generated bars' minute unless given. */
    barIntervalSeconds?: number;
}

function ownViewport(bars: readonly Bar[], { sessions, barIntervalSeconds = GENERATED_BAR_SECONDS }: OwnOptions = {}) {
    const viewport = createCanvasViewport({
        container: container(),
        theme: darkTheme,
        barIntervalSeconds,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        maxMarkers: MERGE_ABOVE,
        minSlotWidth: MIN_SLOT_WIDTH,
        sessions
    });
    viewport.setBars(bars);
    return viewport;
}

function ownSubject(bars: readonly Bar[], items: SceneItem[] | null, options?: OwnOptions): Subject {
    const viewport = ownViewport(bars, options);
    if (items) viewport.setScene(0, buildScene(items));
    return { setRange: (from, to) => viewport.setVisibleRange({ from, to }), destroy: () => viewport.destroy() };
}

/** What a typical indicator chart carries: overlays on the candles and two panes below them. */
function ownPanesSubject(bars: readonly Bar[]): Subject {
    const viewport = ownViewport(bars);
    const closes = bars.map((bar) => bar.close);
    viewport.addLine(0, { color: darkTheme.accent, width: 1.5 }).setValues(simpleAverage(closes, 20));
    viewport.addLine(0, { color: '#5B9BF0', width: 1.5 }).setValues(exponentialAverage(closes, 50));
    viewport.addLine(0, { color: '#B18CF2', width: 1.5 }).setValues(simpleAverage(closes, 200));
    const volume = viewport.addPane(0.25);
    viewport
        .addHistogram(volume, {
            colors: { by: 'barDirection', up: withAlpha(darkTheme.up, 0.55), down: withAlpha(darkTheme.down, 0.55) }
        })
        .setValues(bars.map((bar) => bar.volume));
    const oscillator = viewport.addPane(0.3);
    viewport.setPriceScale(oscillator, { range: { min: 0, max: 100 } });
    for (const price of [30, 70]) viewport.addLevel(oscillator, { price, color: darkTheme.muted, style: 'dashed' });
    viewport.addLine(oscillator, { color: '#B18CF2', width: 1.5 }).setValues(relativeStrength(closes, 14));
    return { setRange: (from, to) => viewport.setVisibleRange({ from, to }), destroy: () => viewport.destroy() };
}

/** A chart without bars: one slot a time, and two lines with points on different slots, joined across the rest. */
function ownLinesSubject(bars: readonly Bar[]): Subject {
    const viewport = createCanvasViewport({
        container: container(),
        theme: darkTheme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        minSlotWidth: MIN_SLOT_WIDTH
    });
    viewport.setTimes(bars.map((bar) => bar.time));
    const random = seededRandom(97);
    // Each line has a point on about a third of the slots, so most of what it draws crosses gaps.
    const sampled = (offset: number): number[] => bars.map((bar) => (random() < 0.35 ? bar.close + offset : Number.NaN));
    for (const [color, offset] of [
        [darkTheme.accent, 0],
        ['#5B9BF0', -5]
    ] as const) {
        viewport
            .addLine(0, { color, width: 1.5, gaps: 'join', lastValue: { tag: true, line: true }, crosshairDot: { radius: 3 } })
            .setValues(sampled(offset));
    }
    return { setRange: (from, to) => viewport.setVisibleRange({ from, to }), destroy: () => viewport.destroy() };
}

/**
 * A replay of an open long trade over the bars, entered 1,000 bars in, with a range of evidence before it and a level,
 * playing one bar a second from the last bar the widest view needs before it. Each frame moves the cursor a quarter of a
 * bar on, whatever range is asked for; the camera is as wide as the range.
 */
function ownReplaySubject(bars: readonly Bar[]): Subject {
    const story = parseTradeStory({
        version: 1,
        instrument: { label: 'BENCH' },
        interval: { seconds: GENERATED_BAR_SECONDS },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: bars.map((bar): StoryBar => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume]),
        executions: [{ kind: 'entry', time: bars[1000]!.time, price: bars[1000]!.open }],
        evidence: [
            {
                id: 'range',
                type: 'range',
                role: 'rule',
                label: 'Range',
                from: bars[900]!.time,
                to: bars[999]!.time,
                high: bars[999]!.high,
                low: bars[999]!.low
            },
            { id: 'level', type: 'level', role: 'context', label: 'Level', time: bars[950]!.time, price: bars[950]!.close }
        ],
        storyboard: {
            chapters: [
                { title: 'Replay', caption: 'Bar by bar.', from: bars[5000]!.time, to: bars[bars.length - 1]!.time, barsPerSecond: 1 }
            ]
        },
        privacy: 'shared'
    });
    const viewport = createCanvasViewport({
        container: container(),
        theme: darkTheme,
        barIntervalSeconds: GENERATED_BAR_SECONDS,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        maxMarkers: MERGE_ABOVE,
        minSlotWidth: MIN_SLOT_WIDTH
    });
    let chart: StoryChart | null = null;
    let width = 0;
    let position = 0;
    return {
        setRange: (from, to) => {
            if (to - from !== width || !chart) {
                // A new width is a new camera: the story is prepared again for it, in the warm-up frames.
                width = to - from;
                chart?.dispose();
                chart = new StoryChart(viewport, prepareStory(story, { camera: { span: width, maxSpan: width, room: 2 } }), darkTheme);
                position = 5000;
            }
            position = Math.min(position + 0.25, bars.length - 1);
            chart.show(chart.prepared.timeline.timeOf(position));
        },
        destroy: () => {
            chart?.dispose();
            viewport.destroy();
        }
    };
}

/** How many drawings the drawings mode carries, and how many mouse moves make one timed batch. */
const DRAWINGS = 200;
const HOVER_BATCHES = 30;
const HOVER_BATCH = 50;

/** `count` drawings of every tool in turn, at seeded places over the bars, each a few to a few hundred bars long. */
function benchDrawings(bars: readonly Bar[], count: number): Drawing[] {
    const random = seededRandom(count + 7);
    const drawings: Drawing[] = [];
    for (let i = 0; i < count; i++) {
        const tool = DRAWING_TOOLS[i % DRAWING_TOOLS.length]!;
        const start = Math.floor(random() * (bars.length - 400));
        const end = start + 5 + Math.floor(random() * 300);
        const a = bars[start]!;
        const b = bars[end]!;
        const span = Math.max(0.05, Math.abs(b.close - a.close));
        const anchor = (bar: Bar, price: number): { time: number; price: number } => ({
            time: bar.time,
            price: Math.round(price * 100) / 100
        });
        const anchors =
            tool === 'horizontalLine' || tool === 'verticalLine' || tool === 'anchoredVwap'
                ? [anchor(a, a.close)]
                : tool === 'parallelChannel'
                  ? [anchor(a, a.close), anchor(b, b.close), anchor(bars[start + Math.floor((end - start) / 2)]!, a.close + span)]
                  : tool === 'position'
                    ? [anchor(a, a.close), anchor(b, a.close - span / 2), anchor(b, a.close + span)]
                    : [anchor(a, a.close), anchor(b, b.close === a.close ? b.close + span : b.close)];
        drawings.push(createDrawing(tool, `d${i}`, anchors, GENERATED_BAR_SECONDS));
    }
    return drawings;
}

/** The bars with drawings over them; the pointer is moved over the pane between views to time what finds a drawing under it. */
function ownDrawingsSubject(bars: readonly Bar[]): Subject {
    const viewport = ownViewport(bars);
    viewport.drawings.setDocument({ version: 1, drawings: benchDrawings(bars, DRAWINGS) });
    const canvas = container().querySelector('canvas');
    if (!canvas) throw new Error('The benchmark chart has no canvas');
    const random = seededRandom(11);
    return {
        setRange: (from, to) => viewport.setVisibleRange({ from, to }),
        destroy: () => viewport.destroy(),
        hover: () => {
            const box = canvas.getBoundingClientRect();
            const { width, height } = viewport.coordinates(0).size();
            const perMove: number[] = [];
            for (let batch = 0; batch < HOVER_BATCHES; batch++) {
                const moves = Array.from(
                    { length: HOVER_BATCH },
                    () =>
                        new PointerEvent('pointermove', {
                            pointerType: 'mouse',
                            clientX: box.left + random() * width,
                            clientY: box.top + random() * height,
                            bubbles: true
                        })
                );
                const started = performance.now();
                for (const move of moves) canvas.dispatchEvent(move);
                perMove.push(((performance.now() - started) * 1000) / HOVER_BATCH);
            }
            canvas.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
            perMove.sort((p, q) => p - q);
            return { median: percentile(perMove, 0.5), p95: percentile(perMove, 0.95) };
        }
    };
}

function markerItems(bars: readonly Bar[], points: number): SceneItem[] {
    return marks(bars, points).map((mark) => ({
        kind: 'marker',
        at: { index: mark.index, price: mark.price },
        shape: 'circle',
        radius: 3,
        fill: mark.up ? darkTheme.up : darkTheme.down
    }));
}

/** Entry and exit arrows on their bars, each labeled, as a strategy's signals are drawn. */
function labeledMarkerItems(bars: readonly Bar[], points: number): SceneItem[] {
    return marks(bars, points).map((mark) => ({
        kind: 'marker',
        at: { index: mark.index, bar: mark.up ? 'below' : 'above' },
        shape: mark.up ? 'arrowUp' : 'arrowDown',
        radius: 4,
        fill: mark.up ? darkTheme.up : darkTheme.down,
        label: { text: mark.up ? 'Long' : 'Exit', color: darkTheme.text }
    }));
}

const RIBBON_STYLE: TradeRibbonStyle = tradeRibbonStyle(darkTheme);

function ribbonItems(bars: readonly Bar[], points: number): SceneItem[] {
    const timeIndex = new TimeIndex(
        bars.map((bar) => bar.time),
        GENERATED_BAR_SECONDS
    );
    return tradeRibbonItems(trades(bars, points), timeIndex, RIBBON_STYLE);
}

const signedAmount = (amount: number): string => `${amount >= 0 ? '+' : ''}${amount.toFixed(2)}`;

/**
 * An entry and an exit arrow for each real trade, on the bars it was placed on, as a backtest's trades are drawn:
 * the entry labeled with its side, the exit with the trade's profit when the file gives one.
 */
function placedTradeMarkerItems(placed: readonly PlacedTrade[]): SceneItem[] {
    const items: SceneItem[] = [];
    for (const trade of placed) {
        const long = trade.side === 'long';
        const profit = trade.profit ?? tradeProfitPerUnit(trade);
        items.push(
            {
                kind: 'marker',
                at: { index: trade.entryIndex, bar: long ? 'below' : 'above' },
                shape: long ? 'arrowUp' : 'arrowDown',
                radius: 4,
                fill: long ? darkTheme.up : darkTheme.down,
                label: { text: long ? 'Long' : 'Short', color: darkTheme.text }
            },
            {
                kind: 'marker',
                at: { index: trade.exitIndex, bar: long ? 'above' : 'below' },
                shape: long ? 'arrowDown' : 'arrowUp',
                radius: 4,
                fill: profit >= 0 ? darkTheme.pos : darkTheme.neg,
                label: { text: trade.profit === undefined ? 'Exit' : signedAmount(trade.profit), color: darkTheme.text }
            }
        );
    }
    return items;
}

/** A ribbon for each real trade, its ends at the open times of the bars it was placed on. */
function placedRibbonItems(data: RealBenchData): SceneItem[] {
    const { bars } = data;
    const timeIndex = new TimeIndex(
        bars.map((bar) => bar.time),
        data.barIntervalSeconds
    );
    const spans: TradeSpan[] = data.trades.map((trade) => ({
        ...trade,
        entryTime: bars[trade.entryIndex]!.time,
        exitTime: bars[trade.exitIndex]!.time
    }));
    return tradeRibbonItems(spans, timeIndex, RIBBON_STYLE);
}

/** The bar index of every entry and exit, ascending, to count the markers in a view. */
function markerIndexes(placed: readonly PlacedTrade[]): Float64Array {
    const indexes = new Float64Array(placed.length * 2);
    placed.forEach((trade, i) => {
        indexes[i * 2] = trade.entryIndex;
        indexes[i * 2 + 1] = trade.exitIndex;
    });
    return indexes.sort();
}

const REAL_MODES: ReadonlySet<BenchMode> = new Set(['realBars', 'realLabels', 'realRibbons']);

function subjectFor(config: BenchConfig, bars: readonly Bar[], data: RealBenchData | undefined): Subject {
    const real = (): RealBenchData => {
        if (!data) throw new Error(`Mode ${config.mode} draws a data file's bars, and none was given`);
        return data;
    };
    switch (config.mode) {
        case 'bars':
            return ownSubject(bars, null);
        case 'merged':
            return ownSubject(bars, markerItems(bars, config.points));
        case 'labels':
            return ownSubject(bars, labeledMarkerItems(bars, config.points));
        case 'ribbons':
            return ownSubject(bars, ribbonItems(bars, config.points));
        case 'panes':
            return ownPanesSubject(bars);
        case 'lines':
            return ownLinesSubject(bars);
        case 'replay':
            return ownReplaySubject(bars);
        case 'drawings':
            return ownDrawingsSubject(bars);
        case 'sessions': {
            const shade = withAlpha('#5B9BF0', 0.09);
            return ownSubject(bars, null, {
                sessions: {
                    calendar: usEquities(),
                    fills: { pre: shade, post: shade },
                    dayLine: withAlpha(darkTheme.muted, 0.4)
                }
            });
        }
        case 'realBars':
            return ownSubject(bars, null, { barIntervalSeconds: real().barIntervalSeconds });
        case 'realLabels':
            return ownSubject(bars, placedTradeMarkerItems(real().trades), { barIntervalSeconds: real().barIntervalSeconds });
        case 'realRibbons':
            return ownSubject(bars, placedRibbonItems(real()), { barIntervalSeconds: real().barIntervalSeconds });
    }
}

function percentile(sorted: readonly number[], fraction: number): number {
    const value = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
    if (value === undefined) throw new Error('No frames were measured');
    return Math.round(value * 100) / 100;
}

/** Where a view of `width` bars starts on each frame, warm-up frames included. */
interface ViewPlan {
    width: number;
    from(frame: number): number;
}

/** A window of `visibleBars` panned across the data one step per frame. */
function viewPlan(totalBars: number, visibleBars: number, frames: number): ViewPlan {
    const width = Math.min(visibleBars, totalBars);
    const travel = totalBars - width;
    // A full-width view cannot pan, so it alternates by one bar to force a redraw each frame.
    const step = travel > 0 ? travel / (frames + WARM_UP_FRAMES) : 0;
    return { width, from: (frame) => (travel > 0 ? frame * step : frame % 2) };
}

/** Pans a view across the data as its plan says and times each frame. */
async function measureView(subject: Subject, plan: ViewPlan, frames: number): Promise<FrameStats> {
    const { width } = plan;
    const durations: number[] = [];
    const started = performance.now();
    let last = started;
    for (let frame = 0; frame < frames + WARM_UP_FRAMES; frame++) {
        const from = plan.from(frame);
        subject.setRange(from, from + width);
        await nextFrame();
        const now = performance.now();
        if (frame >= WARM_UP_FRAMES) durations.push(now - last);
        last = now;
        if (now - started > VIEW_BUDGET_MS && durations.length >= 5) break;
    }
    durations.sort((a, b) => a - b);
    return {
        visibleBars: width,
        frames: durations.length,
        medianMs: percentile(durations, 0.5),
        p95Ms: percentile(durations, 0.95),
        maxMs: percentile(durations, 1)
    };
}

/** The markers whose bar lies in the view on each frame that was measured, counted after the timing. */
function markersInView(plan: ViewPlan, measuredFrames: number, indexes: Float64Array): { median: number; max: number } {
    const counts: number[] = [];
    for (let frame = WARM_UP_FRAMES; frame < WARM_UP_FRAMES + measuredFrames; frame++) {
        const from = plan.from(frame);
        counts.push(upperBound(indexes, from + plan.width) - lowerBound(indexes, from));
    }
    counts.sort((a, b) => a - b);
    return { median: percentile(counts, 0.5), max: percentile(counts, 1) };
}

function benchBars(config: BenchConfig, data: RealBenchData | undefined): readonly Bar[] {
    const real = REAL_MODES.has(config.mode);
    if (real !== (data !== undefined)) {
        throw new Error(real ? `Mode ${config.mode} needs a data file` : `Mode ${config.mode} draws generated bars and takes no data file`);
    }
    if (data) {
        if (config.bars !== data.bars.length) {
            throw new Error(`Mode ${config.mode} was asked for ${config.bars} bars; the data file has ${data.bars.length}`);
        }
        return data.bars;
    }
    return config.mode === 'sessions' ? extendedHoursBars(config.bars) : syntheticBars(config.bars);
}

/** Measures one mode. The real-data modes draw `data`, which the other modes must not be given. */
export async function runBench(config: BenchConfig, data?: RealBenchData): Promise<BenchResult> {
    const bars = benchBars(config, data);
    await nextFrame();
    const started = performance.now();
    const subject = subjectFor(config, bars, data);
    await nextFrame();
    await nextFrame();
    const setupMs = Math.round(performance.now() - started);
    const markers = data && config.mode !== 'realBars' ? markerIndexes(data.trades) : null;
    const views: FrameStats[] = [];
    for (const visibleBars of [300, 5000, config.bars]) {
        const plan = viewPlan(config.bars, visibleBars, config.frames);
        const stats = await measureView(subject, plan, config.frames);
        const hover = subject.hover?.();
        views.push({
            ...stats,
            ...(markers ? { markersInView: markersInView(plan, stats.frames, markers) } : {}),
            ...(hover ? { hoverUs: hover } : {})
        });
    }
    subject.destroy();
    return { ...config, setupMs, views };
}

declare global {
    interface Window {
        tapeplotBench?: { run: typeof runBench };
    }
}
window.tapeplotBench = { run: runBench };
