import { describe, expect, test } from 'bun:test';
import { parseTradeStory, prepareStory, shareStory, spotlitSeries, STORY_PANES_MAX, TradeStoryError, type TradeStory } from '../src/index';

const T = 1_704_205_800;
const at = (bar: number, seconds = 0): number => T + bar * 300 + seconds;

/** Twelve five-minute bars, a long in on bar 5 and out on bar 8, an EMA over the closes and an RSI in a pane of its own. */
function document(): Record<string, unknown> {
    const closes = [100.5, 100.2, 100.6, 100.4, 101.8, 102.4, 101.3, 102.9, 103.6, 103, 102.5, 102.6];
    return {
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: closes.map((close, i) => [at(i), close - 0.2, close + 0.5, close - 0.6, close, 1000]),
        executions: [
            { kind: 'entry', time: at(5, 60), price: 101.9 },
            { kind: 'exit', time: at(8, 240), price: 103.5 }
        ],
        panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 0, max: 100 } }],
        series: [
            { id: 'ema', label: 'EMA 21', role: 'rule', values: closes.map((close, i) => (i < 2 ? null : close - 0.3)) },
            { id: 'rsi', label: 'RSI 14', role: 'rule', pane: 'rsi-pane', values: closes.map((_, i) => 40 - i * 2) }
        ],
        evidence: [
            { id: 'cross', type: 'indicator', role: 'rule', label: 'Close above EMA 21', time: at(4), value: 101.5, seriesId: 'ema' },
            { id: 'oversold', type: 'indicator', role: 'rule', label: 'RSI 14 below 30', time: at(4), value: 32, seriesId: 'rsi' },
            { id: 'thirty', type: 'level', role: 'rule', label: 'RSI 30', time: at(0), price: 30, pane: 'rsi-pane' },
            { id: 'prior-high', type: 'level', role: 'context', label: 'Prior high', time: at(1), price: 101 }
        ],
        privacy: 'private'
    };
}

const story = (changes: Record<string, unknown> = {}): TradeStory => parseTradeStory({ ...document(), ...changes });

function refused(changes: Record<string, unknown>, message: string): void {
    expect(() => story(changes)).toThrow(TradeStoryError);
    expect(() => story(changes)).toThrow(message);
}

const evidence = (): Record<string, unknown>[] => document().evidence as Record<string, unknown>[];
const series = (): Record<string, unknown>[] => document().series as Record<string, unknown>[];

describe('lower panes in the story document', () => {
    test('panes, the series and evidence in them, and readings on series come back as given and survive JSON and sharing', () => {
        const parsed = story();
        expect(parsed.panes).toEqual([{ id: 'rsi-pane', title: 'RSI 14', range: { min: 0, max: 100 } }]);
        expect(parsed.series![1]).toMatchObject({ id: 'rsi', pane: 'rsi-pane' });
        expect(parsed.evidence![2]).toMatchObject({ type: 'level', price: 30, pane: 'rsi-pane' });
        expect(parseTradeStory(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
        const shared = shareStory(parsed, { strategy: 'shown', rules: 'shown', prices: 'real' });
        expect(shared.panes).toEqual(parsed.panes);
        expect(shared.series).toEqual(parsed.series);
        expect(parseTradeStory(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
    });

    test('a level in a pane may be any number; one on the price pane is still a price above 0', () => {
        const below = evidence().map((item) => (item.id === 'thirty' ? { ...item, price: -5 } : item));
        expect(story({ evidence: below }).evidence![2]).toMatchObject({ price: -5 });
        const onPrice = evidence().map((item) => (item.id === 'prior-high' ? { ...item, price: -5 } : item));
        refused({ evidence: onPrice }, 'story.evidence[3].price must be above 0, got -5');
    });

    test('a histogram in a lower pane is read; on the price pane it is refused', () => {
        const histogram = series().map((entry) => (entry.id === 'rsi' ? { ...entry, kind: 'histogram' } : entry));
        expect(story({ series: histogram }).series![1]!.kind).toBe('histogram');
        const onPrice = series().map((entry) => (entry.id === 'ema' ? { ...entry, kind: 'histogram' } : entry));
        refused({ series: onPrice }, 'story.series[0].kind is histogram, which is drawn only in a lower pane; name one with pane');
        const unknown = series().map((entry) => (entry.id === 'rsi' ? { ...entry, kind: 'bars' } : entry));
        refused({ series: unknown }, 'story.series[1].kind');
    });

    test('refuses unknown pane ids, duplicate ids, empty or inverted ranges and too many panes', () => {
        refused(
            { series: series().map((entry) => (entry.id === 'rsi' ? { ...entry, pane: 'macd' } : entry)) },
            'story.series[1].pane is "macd", which no pane has'
        );
        refused(
            { evidence: evidence().map((item) => (item.id === 'thirty' ? { ...item, pane: 'macd' } : item)) },
            'story.evidence[2].pane is "macd", which no pane has'
        );
        refused({ panes: [], series: series() }, 'story.evidence[2].pane is "rsi-pane", which no pane has; the story declares no panes');
        refused(
            {
                panes: [
                    { id: 'rsi-pane', title: 'RSI 14' },
                    { id: 'ema', title: 'EMA' }
                ]
            },
            'story.panes[1].id is "ema", which another execution, evidence, series, companion or pane already has'
        );
        refused(
            {
                panes: [
                    { id: 'rsi-pane', title: 'RSI 14' },
                    { id: 'rsi-pane', title: 'Again' }
                ]
            },
            'story.panes[1].id is "rsi-pane", which another execution, evidence, series, companion or pane already has'
        );
        refused(
            { panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 50, max: 50 } }] },
            'story.panes[0].range.max is 50, the same as min, which leaves the range empty'
        );
        refused(
            { panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 100, max: 0 } }] },
            'story.panes[0].range.max is 0, below min 100'
        );
        refused({ panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 0 } }] }, 'story.panes[0].range.max must be a finite number');
        const many = Array.from({ length: STORY_PANES_MAX + 1 }, (_, i) => ({
            id: i === 0 ? 'rsi-pane' : `pane-${i}`,
            title: `Pane ${i}`
        }));
        refused(
            { panes: many },
            `story.panes holds ${STORY_PANES_MAX + 1} panes; a story has at most ${STORY_PANES_MAX} below its price pane`
        );
        refused({ panes: [{ id: 'rsi-pane', title: '' }] }, 'story.panes[0].title must be a non-empty string');
        refused({ panes: [{ id: 'rsi-pane', title: 'RSI', height: 80 }] }, 'story.panes[0].height is not a field of a trade story here');
    });

    test('refuses a pane on evidence that is drawn on the price pane', () => {
        for (const item of [
            { id: 'box', type: 'range', role: 'rule', label: 'Range', from: at(0), to: at(3), high: 101, low: 99.5 },
            { id: 'trend', type: 'regime', role: 'context', label: 'Trend', from: at(2), state: 'up' },
            {
                id: 'shape',
                type: 'pattern',
                role: 'context',
                label: 'Flag',
                points: [
                    { time: at(1), price: 100 },
                    { time: at(3), price: 101 }
                ]
            },
            { id: 'score', type: 'score', role: 'rule', label: 'Score', time: at(4), value: 7 },
            { id: 'mark', type: 'custom', name: 'note', role: 'context', label: 'Note', time: at(4) }
        ]) {
            refused(
                { evidence: [...evidence(), { ...item, pane: 'rsi-pane' }] },
                `story.evidence[4].pane is given, but ${item.type} evidence is drawn on the price pane; only level and indicator evidence can be in a lower pane`
            );
        }
    });

    test('a reading on a series must stand on one of its values, in its pane, with nothing else placing the mark', () => {
        const withReading = (changes: Record<string, unknown>): Record<string, unknown>[] =>
            evidence().map((item) => (item.id === 'oversold' ? { ...item, ...changes } : item));
        refused(
            { evidence: withReading({ price: 101 }) },
            'story.evidence[1].price must be left out with seriesId: the mark stands on the series'
        );
        refused(
            {
                evidence: [
                    ...evidence(),
                    { id: 'loose', type: 'indicator', role: 'rule', label: 'RSI', time: at(4), value: 30, pane: 'rsi-pane', price: 30 }
                ]
            },
            'story.evidence[4].price must be left out with pane: the mark stands at the value in the pane'
        );
        refused(
            { evidence: evidence().map((item) => (item.id === 'cross' ? { ...item, pane: 'rsi-pane' } : item)) },
            'story.evidence[0].pane is "rsi-pane", but its series "ema" is drawn on the price pane; the mark goes on the series'
        );
        refused(
            { evidence: evidence().map((item) => (item.id === 'cross' ? { ...item, time: at(1) } : item)) },
            'story.evidence[0].seriesId is "ema", which has no value on bar 1, the bar holding the reading\'s time'
        );
        refused(
            { evidence: withReading({ knownFrom: at(4, 120) }) },
            `story.evidence[1].knownFrom is ${at(4, 120)}, while bar 4 still forms, but series "rsi" has no forming value there`
        );
        const forming = series().map((entry) =>
            entry.id === 'rsi' ? { ...entry, formingValues: (entry.values as number[]).map((v) => v + 1) } : entry
        );
        expect(story({ series: forming, evidence: withReading({ knownFrom: at(4, 120) }) }).evidence![1]).toMatchObject({
            knownFrom: at(4, 120)
        });
        expect(story({ evidence: withReading({ pane: 'rsi-pane' }) }).evidence![1]).toMatchObject({ pane: 'rsi-pane' });
    });
});

describe('what a spotlight lights', () => {
    test('a series named, and the series a lit reading names', () => {
        const parsed = story();
        expect(spotlitSeries(parsed, undefined).size).toBe(0);
        expect([...spotlitSeries(parsed, ['cross'])]).toEqual(['ema']);
        expect([...spotlitSeries(parsed, ['rsi', 'thirty'])]).toEqual(['rsi']);
        expect([...spotlitSeries(parsed, ['prior-high'])]).toEqual([]);
    });

    test('the default signal chapter lights the rule evidence and the rule series known by the entry, and cards the first rule', () => {
        const prepared = prepareStory(story());
        const signal = prepared.chapters.find((chapter) => chapter.kind === 'signal')!;
        expect(signal.spotlight).toEqual(['cross', 'oversold', 'thirty', 'ema', 'rsi']);
        expect(signal.card).toBe('cross');
        // A series known only after the entry bar starts is not lit at the signal.
        const late = series().map((entry) => (entry.id === 'rsi' ? { ...entry, knownFrom: at(6) } : entry));
        const later = prepareStory(story({ series: late, evidence: evidence().filter((item) => item.id !== 'oversold') }));
        expect(later.chapters.find((chapter) => chapter.kind === 'signal')!.spotlight).toEqual(['cross', 'thirty', 'ema']);
    });
});

describe('one rule for cards and spotlights', () => {
    test("in the default storyboard a card always joins its chapter's spotlight, making one where the chapter had none", () => {
        const prepared = prepareStory(story({ defaultChapters: { holding: { card: 'prior-high' }, exit: { card: 'cross' } } }));
        const byKind = (kind: string) => prepared.chapters.find((chapter) => chapter.kind === kind)!;
        expect(byKind('holding').spotlight).toEqual(['prior-high']);
        expect(byKind('holding').card).toBe('prior-high');
        expect(byKind('exit').spotlight).toEqual(['execution-1', 'cross']);
        // A context card on a signal with no rules lights itself.
        const discretionary = prepareStory(
            story({
                origin: 'discretionary',
                series: series().map((entry) => ({ ...entry, role: 'context' })),
                evidence: evidence().map((item) => ({ ...item, role: 'context' }))
            })
        );
        const signal = discretionary.chapters.find((chapter) => chapter.kind === 'signal')!;
        expect(signal.card).toBe('cross');
        expect(signal.spotlight).toEqual(['cross']);
    });

    test("in a story's own storyboard too", () => {
        const prepared = prepareStory(
            story({
                storyboard: {
                    chapters: [
                        { title: 'Before', caption: 'Before.', from: at(1), to: at(5), durationMs: 1000, card: 'cross' },
                        {
                            title: 'In',
                            caption: 'In.',
                            from: at(5),
                            to: at(9),
                            durationMs: 1000,
                            spotlight: ['execution-0'],
                            card: 'oversold'
                        },
                        {
                            title: 'After',
                            caption: 'After.',
                            from: at(9),
                            to: at(12),
                            durationMs: 1000,
                            spotlight: ['thirty'],
                            card: 'thirty'
                        }
                    ]
                }
            })
        );
        expect(prepared.chapters.map((chapter) => chapter.spotlight)).toEqual([['cross'], ['execution-0', 'oversold'], ['thirty']]);
        expect(prepared.chapters.map((chapter) => chapter.card)).toEqual(['cross', 'oversold', 'thirty']);
    });
});
