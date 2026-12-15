import { describe, expect, test } from 'bun:test';
import { ZoneClock } from '../src/calendar';
import {
    changeChartAccess,
    DEFAULT_CHART_ACCESS,
    describeBar,
    describeChart,
    describeView,
    slotsInView,
    type DescribedChart
} from '../src/chartDescription';
import { CHART_WORD_KEYS, ENGLISH_CHART_WORDS, type ChartWords } from '../src/chartWords';
import { PaneStack } from '../src/paneStack';
import { SlotAxis } from '../src/slotAxis';
import { TimeTicks } from '../src/timeTicks';
import type { Bar } from '../src/types';
import type { BarRange } from '../src/viewport';

// 09:30 New York on Tuesday 2 January 2024, and five-minute bars from there.
const START = 1_704_205_800;
const FIVE_MINUTES = 300;
const ticks = new TimeTicks(new ZoneClock('America/New_York'));
const timeText = (time: number): string => ticks.fullLabel(time, true);

function bar(i: number, close: number, extra: Partial<Bar> = {}): Bar {
    return { time: START + i * FIVE_MINUTES, open: close - 0.5, high: close + 1, low: close - 1, close, volume: 1000 + i, ...extra };
}

/** A chart of `bars` with everything in view, its panes built by `build`, described as a viewport describes itself. */
function chart(
    bars: readonly Bar[],
    build: (panes: PaneStack) => void = () => {},
    options: { range?: BarRange | null; instrument?: string | null; interval?: string | null; keyboard?: boolean } = {}
): DescribedChart {
    const axis = new SlotAxis();
    axis.setBars(bars);
    const panes = new PaneStack(axis, 2, () => {});
    build(panes);
    const range = options.range === undefined ? { from: -0.5, to: bars.length - 0.5 } : options.range;
    if (range) panes.fit(range);
    return {
        subject: { instrument: options.instrument ?? null, interval: options.interval ?? null },
        candles: axis.candles,
        times: axis.time,
        panes: panes.panes,
        range,
        keyboard: options.keyboard ?? false,
        timeText
    };
}

const rising = Array.from({ length: 6 }, (_, i) => bar(i, 100 + i));

describe('the description', () => {
    test('of no bars says there is nothing to show, naming only what the host named', () => {
        expect(describeChart(chart([], undefined, { range: null })).text).toBe('No data to show.');
        expect(describeChart(chart([], undefined, { range: null, instrument: 'DEMO', interval: '5 minute' })).text).toBe(
            'DEMO, 5 minute: no data to show.'
        );
    });

    test('opens with a short summary, then the closes, the high and low with their times, the last bar and the keys', () => {
        const description = describeChart(chart(rising, undefined, { instrument: 'DEMO', interval: '5 minute', keyboard: true }));
        expect(description.summary).toBe('DEMO, 5 minute: 6 bars from Tue 2 Jan 2024  09:30 to Tue 2 Jan 2024  09:55, up 5.00%.');
        expect(description.details).toEqual([
            'First close 100.00, last close 105.00, a change of +5.00 (+5.00%).',
            'High 106.00 on Tue 2 Jan 2024  09:55; low 99.00 on Tue 2 Jan 2024  09:30.',
            'Last bar in view, Tue 2 Jan 2024  09:55: open 104.50, high 106.00, low 104.00, close 105.00, change +0.96%, volume 1.0K.',
            ENGLISH_CHART_WORDS.keys()
        ]);
        expect(description.text).toBe([description.summary, ...description.details].join(' '));
    });

    test('of one bar gives its time and values, and no change', () => {
        const description = describeChart(chart([bar(0, 100)]));
        expect(description.summary).toBe('1 bar, Tue 2 Jan 2024  09:30.');
        expect(description.details.some((line) => line.startsWith('First close'))).toBe(false);
        expect(description.details).toEqual([
            'Last bar in view, Tue 2 Jan 2024  09:30: open 99.50, high 101.00, low 99.00, close 100.00, volume 1.0K.'
        ]);
    });

    test('reads only the bars in view, and says where the newest bar is when it lies past the view', () => {
        const description = describeChart(chart(rising, undefined, { range: { from: 0.5, to: 3.4 } }));
        // Bars 1 to 3 touch the view, as a pane's fit takes them in.
        expect(slotsInView({ from: 0.5, to: 3.4 }, 6)).toEqual({ first: 0, last: 3 });
        expect(description.summary).toBe('4 bars from Tue 2 Jan 2024  09:30 to Tue 2 Jan 2024  09:45, up 3.00%.');
        expect(description.details).toContain('The newest bar, Tue 2 Jan 2024  09:55, is 2 bars to the right, out of view.');
        expect(description.text).not.toContain('105.00');
    });

    test('with no bar in view says so and gives the span the chart holds', () => {
        expect(describeChart(chart(rising, undefined, { range: { from: 20, to: 30 } })).text).toBe(
            'Nothing in view; the chart holds 6 bars from Tue 2 Jan 2024  09:30 to Tue 2 Jan 2024  09:55.'
        );
    });

    test('takes gaps in time as the axis does, and reads a series across its own gaps to its last value', () => {
        // An overnight gap: the last two bars open the next morning.
        const bars = [bar(0, 100), bar(1, 101), bar(2, 99, { time: START + 86_400 }), bar(3, 98, { time: START + 86_400 + 300 })];
        const description = describeChart(
            chart(bars, (panes) =>
                panes.addLine(0, { color: '#fff', width: 1, name: 'SMA 2' }).setValues([Number.NaN, 100.5, Number.NaN, Number.NaN])
            )
        );
        expect(description.summary).toBe('4 bars from Tue 2 Jan 2024  09:30 to Wed 3 Jan 2024  09:35, down 2.00%.');
        expect(description.details).toContain('Last values in view: SMA 2 100.50.');
    });

    test("names only the series the host named, pane by pane, each in its pane's format", () => {
        const description = describeChart(
            chart(rising, (panes) => {
                panes.addLine(0, { color: '#fff', width: 1, name: 'SMA 3' }).setValues([Number.NaN, Number.NaN, 101, 102, 103, 104]);
                panes.addLine(0, { color: '#fff', width: 1 }).setValues([1, 2, 3, 4, 5, 6]);
                panes.addLine(0, { color: '#fff', width: 1, name: 'EMA 50' }).setValues(Array.from({ length: 6 }, () => Number.NaN));
                const lower = panes.addPane(0.3);
                panes.setScaleOptions(lower, { decimals: 1 });
                panes.addLine(lower, { color: '#fff', width: 1, name: 'RSI 14' }).setValues([50, 55, 60, 65, 70, 61.24]);
                const bands = panes.addPane(0.3);
                panes.addRange(bands, { fill: '#fff', name: 'Band' }).setValues([1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, Number.NaN]);
            })
        );
        expect(description.details).toContain(
            'Last values in view: SMA 3 104.00 and EMA 50 no value; in pane 2, RSI 14 61.2; in pane 3, Band 5.00 and 4.00.'
        );
        expect(description.text).not.toContain(' 6.00');
    });

    test('says when a pane is drawn on a log or a percent scale, and not when log falls back to linear', () => {
        const log = describeChart(chart(rising, (panes) => panes.setScaleOptions(0, { mode: 'log' })));
        expect(log.details).toContain('The price pane is on a logarithmic scale.');
        const percent = describeChart(chart(rising, (panes) => panes.setScaleOptions(0, { mode: 'percent' })));
        expect(percent.details).toContain('The price pane reads in percent from 100.00, its first value in view.');
        // A lower pane holding a value below zero cannot be drawn on a log scale, so it is drawn, and described, as linear.
        const below = describeChart(
            chart(rising, (panes) => {
                const lower = panes.addPane(0.3);
                panes.setScaleOptions(lower, { mode: 'log' });
                panes
                    .addHistogram(lower, { colors: { by: 'single', color: '#fff' }, name: 'MACD' })
                    .setValues([-0.5, -0.25, 0, 0.25, 0.5, -1.5]);
            })
        );
        expect(below.text).not.toContain('logarithmic');
        expect(below.details).toContain('Last values in view: in pane 2, MACD -1.50.');
    });

    test('of a fall below zero writes signed changes with a true minus', () => {
        const spread = [bar(0, 0.5), bar(1, -0.25), bar(2, -1.5)];
        const description = describeChart(chart(spread));
        expect(description.summary).toBe('3 bars from Tue 2 Jan 2024  09:30 to Tue 2 Jan 2024  09:40, down 400.00%.');
        expect(description.details[0]).toBe('First close 0.50, last close -1.50, a change of −2.00 (−400.00%).');
        expect(description.details[1]).toBe('High 1.50 on Tue 2 Jan 2024  09:30; low -2.50 on Tue 2 Jan 2024  09:40.');
    });

    test('keeps a name as the host wrote it, however long, and never capitalizes it', () => {
        expect(describeChart(chart(rising, undefined, { instrument: 'iDemo Small Cap Index Fund' })).summary).toStartWith(
            'iDemo Small Cap Index Fund: 6 bars'
        );
        expect(
            describeBar(
                chart([bar(0, 100)], (panes) => panes.addLine(0, { color: '#fff', width: 1, name: 'vwap' }).setValues([100])),
                0
            )
        ).toContain(' vwap 100.00. The only bar.');
        const name = 'Demo Index Futures, March 2027 contract, Example Exchange, electronic session';
        const description = describeChart(
            chart(rising, (panes) => panes.addLine(0, { color: '#fff', width: 1, name }).setValues([1, 2, 3, 4, 5, 6]), {
                instrument: name
            })
        );
        expect(description.summary.startsWith(`${name}: 6 bars`)).toBe(true);
        expect(description.text).toContain(`${name} 6.00`);
    });

    test('of a chart set from times speaks of points and the named lines, with no closes', () => {
        const axis = new SlotAxis();
        axis.setTimes([START, START + 60, START + 120]);
        const panes = new PaneStack(axis, 2, () => {});
        panes.addLine(0, { color: '#fff', width: 1, name: 'Equity' }).setValues([1000, 1010, 990]);
        const range = { from: -0.5, to: 2.5 };
        panes.fit(range);
        const lines: DescribedChart = {
            subject: { instrument: null, interval: null },
            candles: null,
            times: axis.time,
            panes: panes.panes,
            range,
            keyboard: false,
            timeText
        };
        expect(describeChart(lines).text).toBe(
            '3 points from Tue 2 Jan 2024  09:30 to Tue 2 Jan 2024  09:32. Last values in view: Equity 990.00.'
        );
        expect(describeBar(lines, 1)).toBe('Tue 2 Jan 2024  09:31. Equity 1010.00.');
    });

    test('writes prices with a custom format, so an indexed chart never states a real price', () => {
        const indexed = describeChart(
            chart(rising, (panes) =>
                panes.setScaleOptions(0, {
                    format: {
                        kind: 'custom',
                        format: (price) => `${(price - 100).toFixed(2)}% from entry`,
                        amount: (change) => `${change.toFixed(2)} pts`
                    }
                })
            )
        );
        expect(indexed.details[0]).toBe('First close 0.00% from entry, last close 5.00% from entry, a change of +5.00 pts (+5.00%).');
        expect(indexed.text).not.toMatch(/10[0-6]\.\d\d(?!%)/);
    });
});

describe('the announcement of a bar', () => {
    const withSeries = chart(rising, (panes) => {
        panes.addLine(0, { color: '#fff', width: 1, name: 'SMA 3' }).setValues([Number.NaN, Number.NaN, 101, 102, 103, 104]);
        const lower = panes.addPane(0.3);
        panes
            .addHistogram(lower, { colors: { by: 'single', color: '#fff' }, name: 'Volume', band: { top: 0.8, bottom: 1 } })
            .setValues([1, 2, 3, 4, 5, 6]);
    });

    test('reads as the readout tape does: time, open, high, low, close, change, volume, then the series in pane order', () => {
        expect(describeBar(withSeries, 3)).toBe(
            'Tue 2 Jan 2024  09:45: open 102.50, high 104.00, low 102.00, close 103.00, change +0.98%, volume 1.0K. SMA 3 102.00 and Volume 4.00.'
        );
    });

    test('says which end of the bars it is at, gives no change for the first bar, and leaves out a series with no value there', () => {
        expect(describeBar(withSeries, 0)).toBe(
            'Tue 2 Jan 2024  09:30: open 99.50, high 101.00, low 99.00, close 100.00, volume 1.0K. Volume 1.00. The first bar.'
        );
        expect(describeBar(withSeries, 5)).toEndWith('The last bar.');
        expect(describeBar(chart([bar(0, 100)]), 0)).toEndWith('The only bar.');
    });

    test('leaves volume out of a feed that gives none', () => {
        const noVolume = chart(rising.map((item) => ({ ...item, volume: 0 })));
        expect(describeBar(noVolume, 2)).not.toContain('volume');
    });

    test('refuses a slot the chart does not have', () => {
        expect(() => describeBar(withSeries, 6)).toThrow('slots 0 to 5');
    });
});

describe('the view announcement', () => {
    test("gives the span in view, counting every bar whose slot reaches into it, as a pane's fit does", () => {
        expect(describeView(chart(rising, undefined, { range: { from: 1.6, to: 3.6 } }))).toBe(
            'Showing 3 bars from Tue 2 Jan 2024  09:40 to Tue 2 Jan 2024  09:50.'
        );
    });
});

describe('the words', () => {
    test('come from one table, so another language replaces every sentence and keeps the figures', () => {
        // Every sentence of a table of tags proves the logic writes no words of its own.
        const tagged = Object.fromEntries(
            CHART_WORD_KEYS.map((key) => [key, (...args: unknown[]) => `<${key}${args.length > 0 ? ` ${JSON.stringify(args[0])}` : ''}>`])
        ) as unknown as ChartWords;
        const described = chart(
            rising,
            (panes) => panes.addLine(0, { color: '#fff', width: 1, name: 'SMA' }).setValues([1, 2, 3, 4, 5, 6]),
            { keyboard: true }
        );
        const text = describeChart(described, tagged).text;
        // Nothing is left once the tags are taken out: every word came from the table.
        expect(text.replace(/<[a-zA-Z]+( \{.*?\})?>/g, '').trim()).toBe('');
        expect(text).toContain('<closes {"first":"100.00","last":"105.00"');
        expect(describeBar(described, 2, tagged)).toStartWith('<bar ');
    });

    test('are checked when given: a table missing a sentence is refused, naming it', () => {
        const { keys: _keys, ...partial } = ENGLISH_CHART_WORDS;
        expect(() => changeChartAccess(DEFAULT_CHART_ACCESS, { words: partial as ChartWords })).toThrow('missing keys');
        expect(() => changeChartAccess(DEFAULT_CHART_ACCESS, { instrument: '  ' })).toThrow('instrument');
        expect(() => changeChartAccess(DEFAULT_CHART_ACCESS, { announce: 'yes' as unknown as boolean })).toThrow('announce');
        expect(() => changeChartAccess(DEFAULT_CHART_ACCESS, { language: 'fr' } as never)).toThrow(
            'Unknown accessibility setting "language"'
        );
        expect(changeChartAccess(DEFAULT_CHART_ACCESS, { instrument: 'DEMO', announce: false })).toEqual({
            ...DEFAULT_CHART_ACCESS,
            instrument: 'DEMO',
            announce: false
        });
    });

    test('name the chart from the host\'s names, and say "Price chart" without them', () => {
        expect(ENGLISH_CHART_WORDS.name({ instrument: null, interval: null })).toBe('Price chart');
        expect(ENGLISH_CHART_WORDS.name({ instrument: 'DEMO', interval: '1 minute' })).toBe('DEMO, 1 minute price chart');
    });
});
