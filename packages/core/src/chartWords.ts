import { deepFreeze } from './deepFreeze';
/**
 * Every sentence the chart says to a screen reader, as one table of functions: the accessible name, the description
 * and the keyboard's announcements. The logic in `chartDescription` decides what is said and writes every number and
 * time with the chart's own formatters; a table only puts those pieces into words. A host that speaks another language
 * gives the chart a table of its own (`ChartAccessSettings.words`), written whole or as `{ ...ENGLISH_CHART_WORDS, … }`;
 * nothing else changes.
 */

/** What the host calls the chart's subject. The chart names nothing itself: either may be null. */
export interface ChartSubject {
    /** The instrument, as the host names it ("DEMO", "Demo Index Futures Mar 2027"). */
    instrument: string | null;
    /** The bar interval, as the host writes it ("5 minute", "daily"). */
    interval: string | null;
}

/** A change from one price to another, written as the chart writes it (`priceChangeText`). */
export interface ChangeWords {
    direction: 'up' | 'down' | 'unchanged';
    /** The signed amount in the pane's price format, as `+1.25` or `−1.25`. */
    amount: string;
    /** The signed percentage, as `+1.25%`; null when it cannot be taken (from a price of zero). */
    percent: string | null;
}

/** A named series and its value as written in its pane's format; null where it has none. */
export interface SeriesValueWords {
    name: string;
    value: string | null;
}

/** The named series of one pane, numbered from 1 for the price pane. */
export interface PaneValueWords {
    pane: number;
    series: readonly SeriesValueWords[];
}

/** One bar as the readout tape writes it. Open, high, low and close are null on a chart set from times, which has no bars. */
export interface BarWords {
    time: string;
    ohlc: { open: string; high: string; low: string; close: string } | null;
    /** The change from the previous close in percent, as the tape writes it; null for the first bar. */
    change: string | null;
    /** Null when the bars in view carry no volume. */
    volume: string | null;
}

/** A pane drawn on a logarithmic scale, or in percent from `base`, the value written as 0% there. */
export type ScaleWords = { pane: number; mode: 'log' } | { pane: number; mode: 'percent'; base: string };

/** The words for every sentence. Each takes pieces already written by the chart's formatters. */
export interface ChartWords {
    /** The chart's accessible name when the host gives no `label`. */
    name(subject: ChartSubject): string;
    /** The description of a chart with nothing on its time axis. */
    empty(subject: ChartSubject): string;
    /** The description of a chart holding bars none of which is in view. */
    outOfView(p: { subject: ChartSubject; count: number; bars: boolean; first: string; last: string }): string;
    /** The first, short sentence: what is plotted, over what span, and how it moved. */
    summary(p: { subject: ChartSubject; count: number; bars: boolean; from: string; to: string; change: ChangeWords | null }): string;
    /** The first and last close in view and the change between them. */
    closes(p: { first: string; last: string; change: ChangeWords }): string;
    /** The highest high and lowest low in view, with the times of their bars. */
    extremes(p: { high: string; highTime: string; low: string; lowTime: string }): string;
    /** The values of the last bar in view. */
    lastBar(p: BarWords): string;
    /** The newest bar the chart holds, when it lies past the right edge of the view. */
    newestOutOfView(p: { time: string; bars: number }): string;
    /** The named series' last values in view, pane by pane. */
    values(p: { panes: readonly PaneValueWords[] }): string;
    /** A pane drawn on a scale other than linear; `base` is the value that reads as 0% on a percent scale. */
    scale(p: ScaleWords): string;
    /** How to use the keyboard, for a chart that takes keys. */
    keys(): string;
    /** The two values of a range series at one bar. */
    pair(first: string, second: string): string;
    /** The announcement of the bar under the keyboard's crosshair, with the named series' values there in pane order. */
    bar(p: BarWords & { series: readonly SeriesValueWords[]; edge: 'first' | 'last' | 'only' | null }): string;
    /** The announcement after a key moved the view while the keyboard's crosshair is off. */
    view(p: { count: number; bars: boolean; from: string; to: string }): string;
    /** The announcement when the keyboard's crosshair is turned off. */
    inspectOff(): string;
}

const subjectText = ({ instrument, interval }: ChartSubject): string | null =>
    instrument !== null && interval !== null ? `${instrument}, ${interval}` : (instrument ?? interval);

const countText = (count: number, bars: boolean): string =>
    `${count.toLocaleString('en-US')} ${bars ? (count === 1 ? 'bar' : 'bars') : count === 1 ? 'point' : 'points'}`;

/** "a", "a and b", "a, b and c". */
const listText = (items: readonly string[]): string =>
    items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]!}`;

/** "up 1.25%": the direction says the sign, so the figure is written without it. */
const changeText = (change: ChangeWords): string =>
    change.direction === 'unchanged' ? 'unchanged' : `${change.direction} ${(change.percent ?? change.amount).replace(/^[+−-]/, '')}`;

/** The chart's own words as a sentence: capitalized, with a full stop. */
const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

/** A sentence that opens with the host's name for the subject, kept as the host wrote it ("iDemo…"); else the chart's own. */
const subjectSentence = (subject: ChartSubject, rest: string): string => {
    const text = subjectText(subject);
    return text === null ? sentence(rest) : `${text}: ${rest}.`;
};

const barFields = (bar: BarWords): string[] => [
    ...(bar.ohlc ? [`open ${bar.ohlc.open}`, `high ${bar.ohlc.high}`, `low ${bar.ohlc.low}`, `close ${bar.ohlc.close}`] : []),
    ...(bar.change === null ? [] : [`change ${bar.change}`]),
    ...(bar.volume === null ? [] : [`volume ${bar.volume}`])
];

const seriesText = (series: SeriesValueWords): string => `${series.name} ${series.value ?? 'no value'}`;

const paneName = (pane: number): string => (pane === 1 ? 'the price pane' : `pane ${pane}`);

/** The chart's sentences in English. */
export const ENGLISH_CHART_WORDS: Readonly<ChartWords> = /* @__PURE__ */ deepFreeze({
    name: (subject) => {
        const text = subjectText(subject);
        return text === null ? 'Price chart' : `${text} price chart`;
    },
    empty: (subject) => subjectSentence(subject, 'no data to show'),
    outOfView: ({ subject, count, bars, first, last }) =>
        subjectSentence(subject, `nothing in view; the chart holds ${countText(count, bars)} from ${first} to ${last}`),
    summary: ({ subject, count, bars, from, to, change }) => {
        const span = count === 1 ? `${countText(count, bars)}, ${from}` : `${countText(count, bars)} from ${from} to ${to}`;
        return subjectSentence(subject, `${span}${change === null ? '' : `, ${changeText(change)}`}`);
    },
    closes: ({ first, last, change }) =>
        sentence(
            `first close ${first}, last close ${last}, a change of ${change.amount}${change.percent === null ? '' : ` (${change.percent})`}`
        ),
    extremes: ({ high, highTime, low, lowTime }) => sentence(`high ${high} on ${highTime}; low ${low} on ${lowTime}`),
    lastBar: (bar) => sentence(`last bar in view, ${bar.time}: ${barFields(bar).join(', ')}`),
    newestOutOfView: ({ time, bars }) => sentence(`the newest bar, ${time}, is ${countText(bars, true)} to the right, out of view`),
    values: ({ panes }) => {
        const parts = panes.map(({ pane, series }) => {
            const list = listText(series.map(seriesText));
            return pane === 1 ? list : `in pane ${pane}, ${list}`;
        });
        return sentence(`last values in view: ${parts.join('; ')}`);
    },
    scale: (scale) =>
        sentence(
            scale.mode === 'log'
                ? `${paneName(scale.pane)} is on a logarithmic scale`
                : `${paneName(scale.pane)} reads in percent from ${scale.base}, its first value in view`
        ),
    keys: () => 'Press Enter to inspect one bar at a time with the left and right arrow keys, Home and End; Escape stops.',
    pair: (first, second) => `${first} and ${second}`,
    bar: (bar) => {
        const fields = barFields(bar);
        // The time and the series' names are written as given; only the chart's own words are capitalized.
        const parts = [`${fields.length === 0 ? bar.time : `${bar.time}: ${fields.join(', ')}`}.`];
        if (bar.series.length > 0) parts.push(`${listText(bar.series.map(seriesText))}.`);
        if (bar.edge !== null) parts.push(sentence(bar.edge === 'only' ? 'the only bar' : `the ${bar.edge} bar`));
        return parts.join(' ');
    },
    view: ({ count, bars, from, to }) =>
        sentence(count === 1 ? `showing ${countText(count, bars)}, ${from}` : `showing ${countText(count, bars)} from ${from} to ${to}`),
    inspectOff: () => 'Inspection off.'
});

/** The keys every table of words has, for checking one a host gives. */
export const CHART_WORD_KEYS: readonly (keyof ChartWords)[] = /* @__PURE__ */ deepFreeze(
    Object.keys(ENGLISH_CHART_WORDS) as (keyof ChartWords)[]
);
