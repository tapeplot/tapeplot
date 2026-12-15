import type { BarSeries } from './barSeries';
import {
    CHART_WORD_KEYS,
    ENGLISH_CHART_WORDS,
    type BarWords,
    type ChangeWords,
    type ChartSubject,
    type ChartWords,
    type PaneValueWords,
    type SeriesValueWords
} from './chartWords';
import type { PaneContents, PaneSeries } from './paneStack';
import { priceChangeText } from './priceChange';
import { formatPrice, type PriceTextOptions } from './priceFormat';
import type { UnixSeconds } from './types';
import type { BarRange } from './viewport';
import { deepFreeze } from './deepFreeze';

/**
 * A text description of a chart for screen readers, worked out from what the chart was given and is showing: its time
 * axis, its bars, its panes with their named series and scales, and the range in view. Pure: no DOM, and nothing read
 * but these. What is said is decided here; how it is worded comes from a `ChartWords` table, and every number and time
 * is written by the chart's own formatters (a pane's price format, `priceChangeText`, the crosshair's time tag).
 */

/** How the chart speaks to assistive technology; every field can be changed after the chart is made. */
export interface ChartAccessSettings {
    /** The instrument as the host names it; null names none. The chart never makes a name up. */
    instrument: string | null;
    /** The bar interval as the host writes it ("5 minute"); null leaves it unsaid. */
    interval: string | null;
    /** Whether the keyboard's inspection is announced through a polite live region. Defaults to true. */
    announce: boolean;
    /** The sentences, in one language. Defaults to `ENGLISH_CHART_WORDS`. */
    words: ChartWords;
}

export const DEFAULT_CHART_ACCESS: Readonly<ChartAccessSettings> = /* @__PURE__ */ deepFreeze({
    instrument: null,
    interval: null,
    announce: true,
    words: ENGLISH_CHART_WORDS
});

/** The settings with some fields changed. Throws, naming the field, on a value it cannot take or a name it does not know. */
export function changeChartAccess(current: Readonly<ChartAccessSettings>, changes: Partial<ChartAccessSettings>): ChartAccessSettings {
    for (const key of Object.keys(changes)) {
        if (!(key in DEFAULT_CHART_ACCESS)) {
            throw new Error(`Unknown accessibility setting "${key}"; known ones are ${Object.keys(DEFAULT_CHART_ACCESS).join(', ')}`);
        }
    }
    const next: ChartAccessSettings = { ...current };
    for (const field of ['instrument', 'interval'] as const) {
        const value = changes[field];
        if (value === undefined) continue;
        if (value !== null && (typeof value !== 'string' || value.trim() === '')) {
            throw new Error(
                `Accessibility setting ${field} must be text with something other than spaces, or null; got ${JSON.stringify(value)}`
            );
        }
        next[field] = value;
    }
    if (changes.announce !== undefined) {
        if (typeof changes.announce !== 'boolean')
            throw new Error(`Accessibility setting announce must be true or false, got ${String(changes.announce)}`);
        next.announce = changes.announce;
    }
    if (changes.words !== undefined) {
        const { words } = changes;
        const missing = CHART_WORD_KEYS.filter((key) => typeof (words as Partial<Record<keyof ChartWords, unknown>>)[key] !== 'function');
        if (missing.length > 0) throw new Error(`Accessibility words need a function for every sentence; missing ${missing.join(', ')}`);
        next.words = words;
    }
    return next;
}

/** What a chart shows, as its description reads it. */
export interface DescribedChart {
    subject: ChartSubject;
    /** The bars, or null for a chart whose time axis was set from times. */
    candles: BarSeries | null;
    /** The time of every slot on the axis. */
    times: readonly UnixSeconds[];
    /** Top to bottom, the price pane first. */
    panes: readonly PaneContents[];
    /** The bar indexes across the panes; null before the chart has a view. */
    range: BarRange | null;
    /** Whether the chart takes keys, so the description says how to use them. */
    keyboard: boolean;
    /** Writes a time as the crosshair's time tag does. */
    timeText(time: UnixSeconds): string;
}

/** The chart's description: a short first sentence, then the details, and the two joined as one text. */
export interface ChartDescription {
    summary: string;
    details: readonly string[];
    text: string;
}

/** How volume is written, as the readout tape writes it: abbreviated, whole below a thousand. */
const VOLUME_TEXT: PriceTextOptions = { decimals: 0, format: { kind: 'compact' } };

/** The slots of `range` that a pane's fit takes in: every slot any part of which is in view (see `PaneStack.fit`). Null for none. */
export function slotsInView(range: BarRange | null, length: number): { first: number; last: number } | null {
    if (!range || length === 0) return null;
    const first = Math.max(0, Math.ceil(range.from - 0.5));
    const last = Math.min(length - 1, Math.floor(range.to + 0.5));
    return first <= last ? { first, last } : null;
}

/** The change from one price to another in the pane's format, with its direction. */
function changeWords(from: number, to: number, text: PriceTextOptions): ChangeWords {
    const { amount, percent } = priceChangeText(from, to, text);
    return { direction: to > from ? 'up' : to < from ? 'down' : 'unchanged', amount, percent };
}

/** Whether any bar from `first` to `last` traded volume; a feed without volume gives zeros. */
function carriesVolume(candles: BarSeries, first: number, last: number): boolean {
    for (let index = first; index <= last; index++) if (candles.volume[index] !== 0) return true;
    return false;
}

/** The price pane: it always exists. */
function mainPane(chart: DescribedChart): PaneContents {
    const pane = chart.panes[0];
    if (!pane) throw new Error('A chart always has a price pane');
    return pane;
}

function barWords(chart: DescribedChart, candles: BarSeries | null, index: number, volume: boolean): BarWords {
    const time = chart.times[index];
    if (time === undefined) throw new Error(`Slot ${index} is not on the chart, which has ${chart.times.length}`);
    if (!candles) return { time: chart.timeText(time), ohlc: null, change: null, volume: null };
    const text = mainPane(chart).options;
    const close = candles.close[index]!;
    const previous = index > 0 ? candles.close[index - 1]! : null;
    return {
        time: chart.timeText(time),
        ohlc: {
            open: formatPrice(text, candles.open[index]!),
            high: formatPrice(text, candles.high[index]!),
            low: formatPrice(text, candles.low[index]!),
            close: formatPrice(text, close)
        },
        change: previous === null ? null : priceChangeText(previous, close, text).percent,
        volume: volume ? formatPrice(VOLUME_TEXT, candles.volume[index]!) : null
    };
}

/** A series' value at a slot, written in its pane's format; null where it has none. A range series gives both values. */
function valueAt(series: PaneSeries, index: number, text: PriceTextOptions, words: ChartWords): string | null {
    if (series.kind !== 'range') {
        const value = series.values.valueAt(index, false);
        return value === null ? null : formatPrice(text, value);
    }
    const first = series.first.valueAt(index, false);
    const second = series.second.valueAt(index, false);
    return first === null || second === null ? null : words.pair(formatPrice(text, first), formatPrice(text, second));
}

/** The slot of a series' last value from `first` to `last`, or -1 for none; for a range series, where both lines have one. */
function lastValueIndex(series: PaneSeries, first: number, last: number): number {
    if (series.kind !== 'range') return series.values.lastIndex(first, last);
    for (let end = last; end >= first;) {
        const a = series.first.lastIndex(first, end);
        if (a < 0) return -1;
        if (series.second.valueAt(a, false) !== null) return a;
        end = a - 1;
    }
    return -1;
}

/** Each named series of each pane with its value, pane by pane, leaving out panes with none. */
function namedValues(chart: DescribedChart, valueOf: (series: PaneSeries, text: PriceTextOptions) => string | null): PaneValueWords[] {
    const panes: PaneValueWords[] = [];
    for (const [index, pane] of chart.panes.entries()) {
        const series: SeriesValueWords[] = [];
        for (const item of pane.series) {
            const { name } = item.style;
            if (name !== undefined) series.push({ name, value: valueOf(item, pane.options) });
        }
        if (series.length > 0) panes.push({ pane: index + 1, series });
    }
    return panes;
}

/**
 * The chart's description, worded by `words`. It reads only what `chart` holds: the bars and slots it was given, and
 * of them only those in view for the figures (closes, change, high, low, last bar, series values); the newest bar is
 * mentioned when it lies past the view's right edge. Costs one pass over the bars in view.
 */
export function describeChart(chart: DescribedChart, words: ChartWords = ENGLISH_CHART_WORDS): ChartDescription {
    const { subject, candles, times } = chart;
    const done = (summary: string, details: string[] = []): ChartDescription => ({
        summary,
        details,
        text: [summary, ...details].join(' ')
    });
    if (times.length === 0) return done(words.empty(subject));
    const bars = candles !== null;
    const view = slotsInView(chart.range, times.length);
    if (!view) {
        return done(
            words.outOfView({
                subject,
                count: times.length,
                bars,
                first: chart.timeText(times[0]!),
                last: chart.timeText(times[times.length - 1]!)
            })
        );
    }
    const { first, last } = view;
    const count = last - first + 1;
    const text = mainPane(chart).options;
    const details: string[] = [];
    let change: ChangeWords | null = null;
    if (candles) {
        const firstClose = candles.close[first]!;
        const lastClose = candles.close[last]!;
        if (count > 1) {
            change = changeWords(firstClose, lastClose, text);
            details.push(words.closes({ first: formatPrice(text, firstClose), last: formatPrice(text, lastClose), change }));
        }
        // One bar's high and low are its own, said with the bar below.
        if (count > 1) {
            let high = first;
            let low = first;
            for (let index = first + 1; index <= last; index++) {
                if (candles.high[index]! > candles.high[high]!) high = index;
                if (candles.low[index]! < candles.low[low]!) low = index;
            }
            details.push(
                words.extremes({
                    high: formatPrice(text, candles.high[high]!),
                    highTime: chart.timeText(times[high]!),
                    low: formatPrice(text, candles.low[low]!),
                    lowTime: chart.timeText(times[low]!)
                })
            );
        }
        details.push(words.lastBar(barWords(chart, candles, last, carriesVolume(candles, first, last))));
    }
    if (last < times.length - 1)
        details.push(words.newestOutOfView({ time: chart.timeText(times[times.length - 1]!), bars: times.length - 1 - last }));
    const values = namedValues(chart, (series, paneText) => {
        const index = lastValueIndex(series, first, last);
        return index < 0 ? null : valueAt(series, index, paneText, words);
    });
    if (values.length > 0) details.push(words.values({ panes: values }));
    for (const [index, pane] of chart.panes.entries()) {
        const scale = pane.scale;
        if (!scale || scale.mode === 'linear') continue;
        details.push(
            scale.mode === 'log'
                ? words.scale({ pane: index + 1, mode: 'log' })
                : words.scale({ pane: index + 1, mode: 'percent', base: formatPrice(pane.options, scale.base) })
        );
    }
    if (chart.keyboard) details.push(words.keys());
    const summary = words.summary({ subject, count, bars, from: chart.timeText(times[first]!), to: chart.timeText(times[last]!), change });
    return done(summary, details);
}

/**
 * What the keyboard's crosshair announces at slot `index`: its time, its open, high, low and close, its change from the
 * previous close in percent and its volume when the bars in view carry volume, then the value there of each named
 * series in pane order, as the readout tape orders them; and whether it is the first or last bar.
 */
export function describeBar(chart: DescribedChart, index: number, words: ChartWords = ENGLISH_CHART_WORDS): string {
    const { candles, times } = chart;
    if (!Number.isInteger(index) || index < 0 || index >= times.length) {
        throw new Error(`The keyboard's crosshair is on slot ${index}, but the chart has slots 0 to ${times.length - 1}`);
    }
    // Volume is read when the bars in view, and this bar, carry any: a feed without volume gives zeros, never "volume 0".
    const view = slotsInView(chart.range, times.length) ?? { first: index, last: index };
    const volume = candles !== null && carriesVolume(candles, Math.min(index, view.first), Math.max(index, view.last));
    const series = namedValues(chart, (item, text) => valueAt(item, index, text, words)).flatMap((pane) =>
        pane.series.filter((item) => item.value !== null)
    );
    const only = times.length === 1;
    const edge = only ? 'only' : index === 0 ? 'first' : index === times.length - 1 ? 'last' : null;
    return words.bar({ ...barWords(chart, candles, index, volume), series, edge });
}

/** What is said after a key moved the view while the keyboard's crosshair is off: the span now in view. */
export function describeView(chart: DescribedChart, words: ChartWords = ENGLISH_CHART_WORDS): string | null {
    const view = slotsInView(chart.range, chart.times.length);
    if (!view) return null;
    const { first, last } = view;
    return words.view({
        count: last - first + 1,
        bars: chart.candles !== null,
        from: chart.timeText(chart.times[first]!),
        to: chart.timeText(chart.times[last]!)
    });
}
