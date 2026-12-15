import {
    formatPrice,
    type AreaStyle,
    type Bar,
    type BarRange,
    type HistogramStyle,
    type LineSeriesStyle,
    type PriceScaleOptions,
    type Scene,
    type StoryBar,
    type StoryCompanion,
    type TradeStory,
    type ValueSeriesHandle,
    type ViewportBehavior
} from '@tapeplot/core';
import type { ChartTheme, StoryViewport } from '../src/index';
import { renderScene, type DrawContext } from '../src/scene/renderScene';
import { companionsRewrittenAfter } from '../../core/test/companionFuture';
import { mulberry32 } from '../../core/test/seededRandom';
import { RecordingContext } from './recordingContext';

export const START = 1_704_205_800;

/**
 * A long breakout on 60 five-minute bars, with one-minute finer bars when asked: a range over bars 10-29, the signal on
 * 30, in on 31, a stop moved on 36, an add on 37, a trim on 40, out on 44, and bars after. Its storyboard is its own,
 * by time, so a story changed after some moment plays on the same timeline.
 */
export function storyDocument(options: { finer?: boolean } = {}): TradeStory {
    const random = mulberry32(7);
    const minutes: StoryBar[] = [];
    const bars: StoryBar[] = [];
    let close = 100;
    for (let i = 0; i < 60; i++) {
        const drift = i < 10 ? 0 : i < 30 ? (close > 101 ? -0.3 : close < 99.6 ? 0.3 : 0) : i < 44 ? 0.12 : -0.05;
        const own: StoryBar[] = [];
        for (let k = 0; k < 5; k++) {
            const open = close;
            close = Math.round((open + drift / 5 + (random() - 0.5) * 0.4) * 100) / 100;
            const high = Math.round((Math.max(open, close) + random() * 0.15) * 100) / 100;
            const low = Math.round((Math.min(open, close) - random() * 0.15) * 100) / 100;
            own.push([START + i * 300 + k * 60, open, high, low, close, Math.round(200 + random() * 800)]);
        }
        minutes.push(...own);
        bars.push([
            START + i * 300,
            own[0]![1],
            Math.max(...own.map((bar) => bar[2])),
            Math.min(...own.map((bar) => bar[3])),
            own[4]![4],
            own.reduce((sum, bar) => sum + bar[5], 0)
        ]);
    }
    const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;
    const priceAt = (bar: number, seconds: number): number => {
        const minute = minutes[bar * 5 + Math.floor(seconds / 60)]!;
        return minute[4];
    };
    const rangeBars = bars.slice(10, 30);
    const high = Math.max(...rangeBars.map((bar) => bar[2]));
    const low = Math.min(...rangeBars.map((bar) => bar[3]));
    return {
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars,
        ...(options.finer ? { finerBars: { intervalSeconds: 60, bars: minutes } } : {}),
        executions: [
            { kind: 'entry', time: at(31, 120), price: priceAt(31, 60), quantity: 100 },
            { kind: 'stop', time: at(31, 120), price: Math.round((low + 0.2) * 100) / 100 },
            { kind: 'stop', time: at(36), price: Math.round(high * 100) / 100 },
            { kind: 'scaleIn', time: at(37, 60), price: priceAt(37, 0), quantity: 50 },
            { kind: 'partialExit', time: at(40, 180), price: priceAt(40, 120), quantity: 75 },
            { kind: 'exit', time: at(44, 240), price: priceAt(44, 180), quantity: 75 }
        ],
        evidence: [
            { id: 'range', type: 'range', role: 'rule', label: 'Range', from: at(10), to: at(29), high, low },
            { id: 'volume', type: 'indicator', role: 'rule', label: 'Volume', time: at(30), value: 2.1 },
            {
                id: 'prior-high',
                type: 'level',
                role: 'context',
                label: 'Prior high',
                time: at(2),
                price: Math.round((high + 0.6) * 100) / 100
            },
            { id: 'trend', type: 'regime', role: 'context', label: 'Trend', from: at(33), state: 'up', supersededAt: at(46) }
        ],
        series: [
            {
                id: 'average',
                label: 'Average',
                role: 'context',
                values: bars.map((_, i) =>
                    i < 4 ? null : Math.round((bars.slice(i - 4, i + 1).reduce((sum, bar) => sum + bar[4], 0) / 5) * 100) / 100
                )
            }
        ],
        storyboard: {
            chapters: [
                { title: 'Setup', caption: 'The range.', from: at(8), to: at(30), durationMs: 4000, pauseMs: 500, spotlight: ['range'] },
                { title: 'Signal', caption: 'The breakout.', from: at(30), to: at(31), durationMs: 1800, pauseMs: 800, card: 'volume' },
                { title: 'Entry', caption: 'In.', from: at(31), to: at(32), durationMs: 2000, spotlight: ['execution-0', 'execution-1'] },
                { title: 'Holding', caption: 'Held.', from: at(32), to: at(44), durationMs: 5000 },
                { title: 'Exit', caption: 'Out.', from: at(44), to: at(45), durationMs: 2000, pauseMs: 1000 },
                { title: 'After', caption: 'After.', from: at(45), to: at(60), durationMs: 1500 }
            ]
        },
        outcome: { resultMoney: 1 },
        privacy: 'private'
    };
}

/** Records what a story chart gives a viewport, holding the bars and values as the viewport would. */
export class RecordingViewport implements StoryViewport {
    bars: Bar[] = [];
    readonly series: {
        kind: 'line' | 'area' | 'histogram';
        pane: number;
        style: LineSeriesStyle | AreaStyle | HistogramStyle;
        values: number[];
        removed: boolean;
    }[] = [];
    /** The price pane's scene. */
    scene: Scene | null = null;
    /** Every pane's scene, by index. */
    readonly scenes = new Map<number, Scene | null>();
    /** Each pane's weight, the price pane's first, and what was set of its scale. */
    readonly panes: { weight: number; scale: Partial<PriceScaleOptions> }[] = [{ weight: 1, scale: {} }];
    range: BarRange | null = null;
    behavior: Partial<ViewportBehavior> = {};
    readonly calls: string[] = [];
    destroyed = false;

    setBehavior(changes: Partial<ViewportBehavior>): void {
        this.behavior = { ...this.behavior, ...changes };
    }

    setBars(bars: readonly Bar[]): void {
        this.calls.push('setBars');
        this.bars = bars.map((bar) => ({ ...bar }));
    }

    updateBar(bar: Bar): void {
        this.calls.push('updateBar');
        const last = this.bars[this.bars.length - 1];
        if (last && last.time === bar.time) this.bars[this.bars.length - 1] = { ...bar };
        else if (!last || bar.time > last.time) this.bars.push({ ...bar });
        else throw new Error(`updateBar at ${bar.time} before the last bar at ${last.time}`);
    }

    addArea(pane: number, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        return this.#add('area', pane, style);
    }

    addLine(pane: number, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        return this.#add('line', pane, style);
    }

    addHistogram(pane: number, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        return this.#add('histogram', pane, style);
    }

    addPane(weight: number): number {
        this.calls.push('addPane');
        this.panes.push({ weight, scale: {} });
        return this.panes.length - 1;
    }

    removePane(pane: number): void {
        if (pane < 1 || pane >= this.panes.length) throw new Error(`No pane ${pane} to remove`);
        this.calls.push(`removePane ${pane}`);
        this.panes.splice(pane, 1);
        this.scenes.delete(pane);
        for (const entry of this.series) if (entry.pane === pane) entry.removed = true;
    }

    paneWeights(): number[] {
        return this.panes.map((pane) => pane.weight);
    }

    setPriceScale(pane: number, options: Partial<PriceScaleOptions>): void {
        const target = this.panes[pane];
        if (!target) throw new Error(`No pane ${pane}`);
        target.scale = { ...target.scale, ...options };
    }

    setScene(pane: number, scene: Scene | null): void {
        if (pane >= this.panes.length) throw new Error(`No pane ${pane} for a scene`);
        if (pane === 0) this.scene = scene;
        this.scenes.set(pane, scene);
    }

    measurePriceAxis(): void {
        this.calls.push('measurePriceAxis');
    }

    setVisibleRange(range: BarRange): void {
        this.range = { ...range };
    }

    setTheme(_theme: ChartTheme): void {
        this.calls.push('setTheme');
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    /** Everything a frame shows, for comparing two viewports. */
    state(): unknown {
        return {
            bars: this.bars,
            series: this.series.map((entry) => ({ pane: entry.pane, style: entry.style, values: trimGaps(entry.values) })),
            items: this.scene?.items ?? null,
            panes: this.panes,
            scenes: [...this.scenes.entries()].map(([pane, scene]) => [pane, scene?.items ?? null]),
            range: this.range
        };
    }

    #add<TStyle extends LineSeriesStyle | AreaStyle | HistogramStyle>(
        kind: 'line' | 'area' | 'histogram',
        pane: number,
        style: TStyle
    ): ValueSeriesHandle<TStyle> {
        if (pane >= this.panes.length) throw new Error(`No pane ${pane} for a series`);
        const entry = { kind, pane, style: style as LineSeriesStyle | AreaStyle | HistogramStyle, values: [] as number[], removed: false };
        this.series.push(entry);
        return {
            pane: () => entry.pane,
            setStyle: (next) => {
                entry.style = next;
            },
            remove: () => {
                entry.removed = true;
            },
            setValues: (values) => {
                entry.values = Array.from(values);
            },
            setPoints: () => {
                throw new Error('A story chart sets values by index');
            },
            setValue: (index, value) => {
                while (entry.values.length < index) entry.values.push(Number.NaN);
                entry.values[index] = value;
            }
        };
    }
}

/** Values with trailing gaps dropped, which draw nothing either way. */
function trimGaps(values: readonly number[]): (number | null)[] {
    let end = values.length;
    while (end > 0 && Number.isNaN(values[end - 1]!)) end--;
    return values.slice(0, end).map((value) => (Number.isNaN(value) ? null : value));
}

/** The draw calls of a scene in both passes over a fixed projection. */
export function drawCalls(scene: Scene | null, bars: { high: number; low: number }[]): unknown {
    const ctx = new RecordingContext();
    if (!scene) return [];
    const projection = {
        x0: 0,
        slotWidth: 12,
        priceToY: (price: number) => 600 - price * 4,
        height: 600,
        barExtent: (from: number, to: number, out: { min: number; max: number }) => {
            const shown = bars.slice(Math.max(0, Math.floor(from)), Math.floor(to) + 1);
            if (shown.length === 0) return false;
            out.min = Math.min(...shown.map((bar) => bar.low));
            out.max = Math.max(...shown.map((bar) => bar.high));
            return true;
        }
    };
    for (const layer of ['below', 'above'] as const) {
        renderScene(ctx as unknown as DrawContext, scene, projection, {
            fromIndex: -10,
            toIndex: 80,
            maxMarkers: 4000,
            layer,
            fontFamily: 'Mono'
        });
    }
    return ctx.calls;
}

const DAY = 86_400;

/** One bar of `bars`, opening at `time`. */
export function aggregate(bars: readonly StoryBar[], time: number): StoryBar {
    return [
        time,
        bars[0]![1],
        Math.max(...bars.map((bar) => bar[2])),
        Math.min(...bars.map((bar) => bar[3])),
        bars.at(-1)![4],
        bars.reduce((sum, bar) => sum + bar[5], 0)
    ];
}

/**
 * The story with three companions: its own instrument by day (twelve days before and the story's day, made of its five
 * minute bars) and by hour (four hours before and the story's five, made of them too), and an index on fifteen minutes
 * made of one-minute bars of its own. With `unformed`, the story's day is the exchange's, which opened at an auction
 * price 1% under the first five-minute bar's open, so its bars, starting elsewhere, do not form it.
 */
export function withCompanions(document: TradeStory, options: { unformed?: boolean } = {}): TradeStory {
    const random = mulberry32(11);
    const bars = document.bars;
    const prior = (count: number, interval: number): StoryBar[] => {
        let close = bars[0]![1] - count * 0.2;
        return Array.from({ length: count }, (_, k): StoryBar => {
            const open = close;
            close = Math.round((open + 0.2 + (random() - 0.5) * 1.2) * 100) / 100;
            const high = Math.round((Math.max(open, close) + random() * 0.6) * 100) / 100;
            const low = Math.round((Math.min(open, close) - random() * 0.6) * 100) / 100;
            return [START - (count - k) * interval, open, high, low, close, Math.round(1000 + random() * 4000)];
        });
    };
    const day = aggregate(bars, START);
    const hours = Array.from({ length: 5 }, (_, h) => aggregate(bars.slice(h * 12, h * 12 + 12), START + h * 3600));
    let level = 4700;
    const minutes = Array.from({ length: 300 }, (_, m): StoryBar => {
        const open = level;
        level = Math.round((open + (random() - 0.48) * 1.6) * 100) / 100;
        const high = Math.round((Math.max(open, level) + random() * 0.5) * 100) / 100;
        const low = Math.round((Math.min(open, level) - random() * 0.5) * 100) / 100;
        return [START + m * 60, open, high, low, level, 0];
    });
    const index = Array.from({ length: 20 }, (_, q) => aggregate(minutes.slice(q * 15, q * 15 + 15), START + q * 900));
    const companions: StoryCompanion[] = [
        {
            id: 'daily',
            instrument: { label: 'DEMO', decimals: 2 },
            interval: { seconds: DAY, label: '1D' },
            relation: 'own',
            bars: [...prior(12, DAY), options.unformed ? auctionOpen(day) : day],
            finerBars: 'story'
        },
        {
            id: 'hourly',
            instrument: { label: 'DEMO', decimals: 2 },
            interval: { seconds: 3600, label: '1h' },
            relation: 'own',
            bars: [...prior(4, 3600), ...hours],
            finerBars: 'story'
        },
        {
            id: 'index',
            instrument: { label: 'INDEX', decimals: 1 },
            interval: { seconds: 900, label: '15m' },
            relation: 'other',
            bars: index,
            finerBars: { intervalSeconds: 60, bars: minutes }
        }
    ];
    return { ...document, companions };
}

/** A day opening at an auction price 1% under its first bar's open, its low reaching it. */
function auctionOpen(day: StoryBar): StoryBar {
    const open = Math.round(day[1] * 0.99 * 100) / 100;
    return [day[0], open, day[2], Math.min(day[3], open), day[4], day[5]];
}

/**
 * Companions with everything after `time` rewritten with no agreement kept (`companionsRewrittenAfter`, shared with the
 * core's proofs), a different rewrite for each `seed`.
 */
export function companionsChangedAfter(document: TradeStory, time: number, seed = 1): StoryCompanion[] | undefined {
    return companionsRewrittenAfter(document.companions, time, mulberry32(seed));
}

/**
 * A story with everything after `time` changed: later bars, fills and evidence, and series values not yet known. With
 * finer bars, every minute not closed by `time` changes, and the chart bars are made from the minutes again, the
 * forming one included; without, the forming bar is kept, as its path is drawn from the whole bar (it is illustrative).
 */
export function changedAfter(document: TradeStory, time: number, closed: number): TradeStory {
    const scale = (price: number): number => Math.round(price * 3 * 100) / 100;
    const scaled = (bar: StoryBar): StoryBar => [bar[0], scale(bar[1]), scale(bar[2]), scale(bar[3]), scale(bar[4]), bar[5] * 7];
    const finer = document.finerBars;
    const minutes = finer?.bars.map((bar) => (bar[0] + finer.intervalSeconds <= time ? bar : scaled(bar)));
    const bars = document.bars.map((bar, i): StoryBar => {
        if (minutes) {
            const own = minutes.filter((minute) => minute[0] >= bar[0] && minute[0] < bar[0] + 300);
            return [
                bar[0],
                own[0]![1],
                Math.max(...own.map((m) => m[2])),
                Math.min(...own.map((m) => m[3])),
                own.at(-1)![4],
                own.reduce((sum, m) => sum + m[5], 0)
            ];
        }
        return i <= closed ? bar : scaled(bar);
    });
    return {
        ...document,
        bars,
        ...(finer && minutes ? { finerBars: { intervalSeconds: finer.intervalSeconds, bars: minutes } } : {}),
        executions: document.executions.map((execution) =>
            execution.time > time ? { ...execution, price: scale(execution.price) } : execution
        ),
        evidence: document.evidence!.map((item) =>
            item.type === 'regime' && item.from + 300 > time
                ? { ...item, state: 'down' }
                : item.type === 'level' && item.time + 300 > time
                  ? { ...item, price: scale(item.price) }
                  : item
        ),
        // A value is known once its bar closes; a forming value only while its bar forms.
        series: document.series!.map((entry) => ({
            ...entry,
            values: entry.values.map((value, i) => (i < closed || value === null ? value : scale(value))),
            ...(entry.formingValues
                ? { formingValues: entry.formingValues.map((value, i) => (i <= closed || value === null ? value : scale(value))) }
                : {})
        })),
        // The outcome is known once the exit is.
        outcome: document.executions.some((execution) => execution.kind === 'exit' && execution.time <= time) ? document.outcome! : {}
    };
}

/** Values over `bars`, rounded to two decimals, from `make` given each bar's index; null before `from`. */
function valuesOver(bars: readonly StoryBar[], from: number, make: (index: number) => number): (number | null)[] {
    return bars.map((_, i) => (i < from ? null : Math.round(make(i) * 100) / 100));
}

/**
 * The fixture story with lower panes: an 8-bar average of the closes as a rule series on the price pane (`ema`), an RSI-like
 * line in a pane held at 0 to 100 (`rsi`, in `rsi-pane`) with a 30 line in it (`thirty`), volume as a histogram in a pane
 * of its own (`volume-bars`, in `volume-pane`), readings on both lines at the signal bar (`cross`, `oversold`), and forming
 * values for both lines. Its Signal chapter lights the readings and the 30 line, the RSI reading on its card.
 */
export function withPanes(document: TradeStory): TradeStory {
    const { bars } = document;
    const close = (i: number): number => bars[i]![4];
    const ema = valuesOver(
        bars,
        8,
        (i) => (close(i) + close(i - 1) + close(i - 2) + close(i - 3) + close(i - 4) + close(i - 5) + close(i - 6) + close(i - 7)) / 8
    );
    const emaForming = valuesOver(
        bars,
        8,
        (i) => (bars[i]![1] + close(i - 1) + close(i - 2) + close(i - 3) + close(i - 4) + close(i - 5) + close(i - 6) + close(i - 7)) / 8
    );
    const rsi = valuesOver(bars, 2, (i) => 50 + 30 * Math.sin(i / 4));
    const signal = 30;
    const at = (bar: number): number => bars[bar]![0];
    const chapters = document.storyboard!.chapters.map((chapter) =>
        chapter.title === 'Signal' ? { ...chapter, spotlight: ['cross', 'oversold', 'thirty'], card: 'oversold' } : chapter
    );
    return {
        ...document,
        panes: [
            { id: 'rsi-pane', title: 'RSI 14', range: { min: 0, max: 100 } },
            { id: 'volume-pane', title: 'Volume' }
        ],
        series: [
            ...(document.series ?? []),
            { id: 'ema', label: 'EMA 8', role: 'rule', values: ema, formingValues: emaForming },
            {
                id: 'rsi',
                label: 'RSI 14',
                role: 'rule',
                pane: 'rsi-pane',
                values: rsi,
                formingValues: rsi.map((value) => (value === null ? null : value - 1))
            },
            {
                id: 'volume-bars',
                label: 'Volume',
                role: 'context',
                pane: 'volume-pane',
                kind: 'histogram',
                values: bars.map((bar) => bar[5])
            }
        ],
        evidence: [
            ...(document.evidence ?? []),
            {
                id: 'cross',
                type: 'indicator',
                role: 'rule',
                label: 'Close above EMA 8',
                time: at(signal),
                value: close(signal),
                seriesId: 'ema'
            },
            { id: 'oversold', type: 'indicator', role: 'rule', label: 'RSI', time: at(signal), value: rsi[signal]!, seriesId: 'rsi' },
            { id: 'thirty', type: 'level', role: 'rule', label: 'RSI 30', time: at(0), price: 30, pane: 'rsi-pane' }
        ],
        storyboard: { chapters }
    };
}

/** Every string in a value, however deep. */
export function strings(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const entry of value) strings(entry, out);
    else if (typeof value === 'object' && value !== null) for (const entry of Object.values(value)) strings(entry, out);
    return out;
}

/** The private story's prices as its instrument writes them, which no indexed picture may hold. */
export function writtenPrices(story: TradeStory): Set<string> {
    const options = { decimals: story.instrument.decimals ?? 2 };
    const prices = new Set<string>();
    for (const bar of [...story.bars, ...(story.finerBars?.bars ?? [])])
        for (const price of bar.slice(1, 5)) prices.add(formatPrice(options, price));
    for (const execution of story.executions) prices.add(formatPrice(options, execution.price));
    for (const item of story.evidence ?? []) {
        if (item.type === 'level' && item.pane === undefined) prices.add(formatPrice(options, item.price));
        if (item.type === 'range') [item.high, item.low].forEach((price) => prices.add(formatPrice(options, price)));
    }
    return prices;
}
