import { describe, expect, test } from 'bun:test';
import {
    chapterCaption,
    parseTradeStory,
    prepareStory,
    shareStory,
    storyOutcome,
    storyResultAt,
    STORYBOARD,
    TradeStoryError,
    type StoryItem,
    type TradeStory
} from '../src/index';
import { storyResultInView } from '../src/storyReplay';

const T = 1_704_205_800;
const at = (bar: number, seconds = 0): number => T + bar * 300 + seconds;

/** A breakout long on five-minute bars: a range over bars 0-3, the signal on bar 4, in on 5, a dip on 6, out on 8. */
function document(): Record<string, unknown> {
    return {
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: [
            [at(0), 100, 101, 99.5, 100.5, 1000],
            [at(1), 100.5, 101, 100, 100.2, 900],
            [at(2), 100.2, 100.9, 99.8, 100.6, 800],
            [at(3), 100.6, 101, 100.1, 100.4, 700],
            [at(4), 100.4, 102, 100.3, 101.8, 2000],
            [at(5), 101.8, 102.6, 101.2, 102.4, 1500],
            [at(6), 102.4, 102.5, 101, 101.3, 1200],
            [at(7), 101.3, 103, 101.2, 102.9, 1100],
            [at(8), 102.9, 103.8, 102.7, 103.6, 1000],
            [at(9), 103.6, 103.7, 102.9, 103, 800],
            [at(10), 103, 103.2, 102.2, 102.5, 700],
            [at(11), 102.5, 102.8, 102, 102.6, 600]
        ],
        executions: [
            { kind: 'entry', time: at(5, 60), price: 101.9, quantity: 100 },
            { kind: 'stop', time: at(5, 60), price: 100.9, id: 'initial-stop' },
            { kind: 'scaleIn', time: at(7, 120), price: 102.5, quantity: 50 },
            { kind: 'partialExit', time: at(8, 60), price: 103.2, quantity: 75 },
            { kind: 'exit', time: at(8, 240), price: 103.5, quantity: 75 }
        ],
        evidence: [
            { id: 'range', type: 'range', role: 'rule', label: 'Opening range', from: at(0), to: at(3), high: 101, low: 99.5 },
            {
                id: 'volume',
                type: 'indicator',
                role: 'rule',
                label: 'Volume surge',
                detail: 'Twice the average.',
                time: at(4),
                value: 2000
            },
            { id: 'prior-high', type: 'level', role: 'context', label: 'Prior high', time: at(1), price: 101, knownFrom: at(2) }
        ],
        strategy: { name: 'Range breakout', exitRule: 'Trail under the last bar' },
        outcome: { resultMoney: 187.5 },
        privacy: 'private'
    };
}

const story = (changes: Record<string, unknown> = {}): TradeStory => parseTradeStory({ ...document(), ...changes });

/** How long the default storyboard's setup plays and holds: when the chapter after it starts. */
const STORYBOARD_SETUP_TOTAL = STORYBOARD.setupMs + STORYBOARD.setupPauseMs;

function refused(changes: Record<string, unknown>, message: string): void {
    expect(() => story(changes)).toThrow(TradeStoryError);
    expect(() => story(changes)).toThrow(message);
}

describe('the trade story document', () => {
    test('a valid document comes back as itself, and survives a trip through JSON', () => {
        const parsed = story();
        expect(JSON.parse(JSON.stringify(parsed))).toEqual(document());
        expect(parseTradeStory(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    });

    test('refuses other versions and fields it does not know, naming the field', () => {
        refused({ version: 2 }, 'story.version must be 1, the only version this library reads, got 2');
        refused({ color: 'red' }, 'story.color is not a field of a trade story here');
        refused({ timeZone: 'Mars/Olympus' }, 'story.timeZone must be an IANA time zone');
        refused({ instrument: { label: 'X', decimals: 1.5 } }, 'story.instrument.decimals must be a whole number from 0 to 12, got 1.5');
    });

    test('refuses bars that are out of order or whose high and low do not hold the open and close', () => {
        const bars = document().bars as number[][];
        refused({ bars: [bars[1], bars[0]] }, `story.bars[1][0] must be after the bar before it at ${at(1)}, got ${at(0)}`);
        refused({ bars: [[at(0), 100, 99, 98, 100, 1]] }, 'story.bars[0] has open 100, high 99, low 98, close 100');
        refused({ bars: [[at(0), 100, 101, 99, 'x', 1]] }, 'story.bars[0][4] must be a finite number, got "x"');
    });

    test('refuses executions that do not make one trade', () => {
        const executions = document().executions as Record<string, unknown>[];
        refused(
            { executions: [executions[2], ...executions] },
            'story.executions[0].kind is scaleIn, but the first fill must be the entry'
        );
        refused(
            { executions: [executions[0], { ...executions[2], time: at(4) }] },
            `story.executions[1].time is ${at(4)}, before the execution listed before it`
        );
        refused(
            { executions: [executions[0], { ...executions[4], quantity: 50 }] },
            'story.executions[1].quantity is 50, but 100 is open; the exit closes all of it'
        );
        refused(
            { executions: [executions[0], { ...executions[4], quantity: undefined }] },
            'story.executions[1].quantity must be given on every fill or on none'
        );
        const unsized = executions.map(({ quantity: _quantity, ...rest }) => rest);
        refused(
            { executions: [unsized[0], unsized[4], { ...unsized[1], time: at(9) }] },
            'story.executions[2] comes after the exit; nothing follows it'
        );
        refused(
            { executions: [{ ...executions[0], time: at(12, 1) }] },
            `story.executions[0].time is ${at(12, 1)}, which is not inside any bar`
        );
    });

    test("a shared story may hold no money and no size: only each fill as a share of the entry's", () => {
        const quantity = (document().executions as { quantity: number }[])[0]!.quantity;
        refused(
            { privacy: 'shared' },
            `story.executions[0].quantity is ${quantity}, but a shared story, which hides position size, gives each fill as a share of the entry's, at 1`
        );
        const executions = (document().executions as Record<string, unknown>[]).map(({ quantity: _quantity, ...rest }) => rest);
        refused({ privacy: 'shared', executions }, 'story.outcome.resultMoney must be left out of a shared story, which hides money');
    });

    test('keeps rule and context apart: a discretionary trade has no rules', () => {
        refused(
            { origin: 'discretionary' },
            'story.evidence[0].role is rule, but a discretionary trade follows no strategy rule; mark it context'
        );
        const evidence = document().evidence as Record<string, unknown>[];
        refused({ evidence: [{ ...evidence[0], role: 'reason' }] }, 'story.evidence[0].role must be one of rule, context, got "reason"');
    });

    test('refuses evidence known before what it is about, unknown kinds, and ids that do not resolve', () => {
        const evidence = document().evidence as Record<string, unknown>[];
        refused(
            { evidence: [{ ...evidence[0], knownFrom: at(2) }] },
            `story.evidence[0].knownFrom is ${at(2)}, before ${at(3)}, the latest time it is about; nothing is known before it happens`
        );
        refused(
            { evidence: [{ ...evidence[0], type: 'gap' }] },
            'story.evidence[0].type must be one of level, range, pattern, indicator, regime, confluence, score, custom, got "gap"; for another kind use custom with a name'
        );
        refused(
            {
                evidence: [
                    ...evidence,
                    { id: 'both', type: 'confluence', role: 'rule', label: 'Both', time: at(4), items: ['range', 'nope'] }
                ]
            },
            'story.evidence[3].items[1] is "nope", which no evidence has'
        );
        refused(
            { evidence: [evidence[0], { ...evidence[1], id: 'range' }] },
            'story.evidence[1].id is "range", which another execution, evidence, series, companion or pane already has'
        );
        const custom = {
            id: 'gap',
            type: 'custom',
            name: 'gap',
            role: 'context',
            label: 'Gap up',
            time: at(0),
            price: 100,
            meta: { size: 0.4 }
        };
        expect(story({ evidence: [custom] }).evidence).toEqual([custom as never]);
    });

    test('refuses a storyboard whose chapters leave gaps or name what the story lacks', () => {
        const chapter = { title: 'One', caption: 'First.', from: at(0), to: at(5), durationMs: 1000 };
        refused(
            { storyboard: { chapters: [chapter, { ...chapter, from: at(6), to: at(8) }] } },
            `story.storyboard.chapters[1].from is ${at(6)}, but the chapter before ends at ${at(5)}`
        );
        refused(
            { storyboard: { chapters: [{ ...chapter, card: 'prior' }] } },
            'story.storyboard.chapters[0].card is "prior", which no evidence has'
        );
        refused(
            { storyboard: { chapters: [{ ...chapter, barsPerSecond: 2 }] } },
            'story.storyboard.chapters[0] must give one of durationMs and barsPerSecond'
        );
    });
});

describe('an execution at the end of a bar', () => {
    /** Two sessions of four bars: bars 0-3, then bars 4-7 a day later, so nothing opens where bar 3 ends. */
    const DAY = 86_400;
    const open = (bar: number): number => (bar < 4 ? at(bar) : at(bar - 4) + DAY);
    const bars = Array.from({ length: 8 }, (_, i) => [open(i), 100 + i, 101 + i, 99 + i, 100.5 + i, 1000]);
    const minutes = bars.flatMap(([time, o, h, l, c]) =>
        Array.from({ length: 5 }, (_, k) => [time! + k * 60, k === 0 ? o : c, h, k === 0 ? l : o, c, 200])
    );
    const finerBars = { intervalSeconds: 60, bars: minutes };
    const trade = (executions: Record<string, unknown>[], changes: Record<string, unknown> = {}): TradeStory =>
        story({ bars, executions, evidence: undefined, outcome: undefined, signal: null, ...changes });
    const entry = { kind: 'entry', time: open(1), price: 101 };
    const shown = (prepared: ReturnType<typeof prepareStory>, position: number, kind: string): boolean =>
        prepared.source
            .cursor(position)
            .view.items()
            .some((item) => item.kind === 'execution' && item.execution.kind === kind);

    for (const [name, finer] of [
        ['without finer bars', {}],
        ['with finer bars', { finerBars }]
    ] as const) {
        test(`an exit at the session's close is on its last bar and shows once that bar has closed, ${name}`, () => {
            const prepared = prepareStory(trade([entry, { kind: 'exit', time: at(4), price: 103.5 }], finer));
            expect(prepared.exitBar).toBe(3);
            expect(prepared.exitTime).toBe(at(4));
            expect(prepared.timeline.chapters.find((chapter) => chapter.kind === 'exit')).toMatchObject({ from: 3, to: 4 });
            expect(shown(prepared, 3.99, 'exit')).toBe(false);
            expect(shown(prepared, 4, 'exit')).toBe(true);
            expect(prepared.source.cursor(4).view.lastClose()).toBe(103.5);
            // The next session's bars reach 108; the trade was closed before them.
            expect(prepared.outcome.mfePercent).toBeCloseTo(((104 - 101) / 101) * 100, 10);
        });
    }

    test("it may be the end of the story's last bar", () => {
        expect(prepareStory(trade([entry, { kind: 'exit', time: open(7) + 300, price: 107.5 }])).exitBar).toBe(7);
    });

    test('at the shared edge of two bars it stays on the later one', () => {
        expect(prepareStory(trade([entry, { kind: 'exit', time: at(3), price: 103 }])).exitBar).toBe(3);
    });

    test('a second past the end, or inside the gap, is still refused', () => {
        for (const time of [at(4) + 1, open(4) - 1]) {
            expect(() => trade([entry, { kind: 'exit', time, price: 103.5 }])).toThrow(
                `story.executions[1].time is ${time}, which is not inside any bar`
            );
        }
    });

    test('an entry at the close is on that bar, which counts in neither its worst nor its best moment', () => {
        const executions = [
            { kind: 'entry', time: at(4), price: 103.5 },
            { kind: 'stop', time: at(4), price: 98.5 },
            { kind: 'exit', time: open(4) + 120, price: 104 }
        ];
        for (const finer of [{}, { finerBars }]) {
            const prepared = prepareStory(trade(executions, finer));
            expect([prepared.entryBar, prepared.exitBar]).toEqual([3, 4]);
            expect(shown(prepared, 3.99, 'entry')).toBe(false);
            expect(shown(prepared, 4, 'entry')).toBe(true);
            // Bar 3 fell to 102 before the entry; bar 4 opened at 104 and fell to 103.
            expect(prepared.outcome.maePercent).toBeCloseTo(((103 - 103.5) / 103.5) * 100, 10);
            expect(prepared.outcome.rMultiple).toBeCloseTo(0.1, 10);
        }
    });

    test('evidence, a signal and a decision at the end of a bar are still refused', () => {
        const exit = { kind: 'exit', time: at(4), price: 103.5 };
        const level = { id: 'level', type: 'level', role: 'context', label: 'Level', time: at(4), price: 103 };
        expect(() => trade([entry, exit], { evidence: [level] })).toThrow(
            `story.evidence[0].time is ${at(4)}, which is not inside any bar`
        );
        const late = [{ kind: 'entry', time: open(4), price: 104 }];
        expect(() => trade(late, { signal: { time: at(4) } })).toThrow(`story.signal.time is ${at(4)}, which is not inside any bar`);
        expect(() => trade(late, { signal: { time: at(3), decidedAt: at(4) } })).toThrow('story.signal.decidedAt');
    });

    test('a story shared with indexed prices keeps the fill at the close', () => {
        const executions = [entry, { kind: 'exit', time: at(4), price: 103.5 }];
        const shared = shareStory(trade(executions), { strategy: 'shown', rules: 'shown', prices: 'indexed' });
        expect(prepareStory(parseTradeStory(JSON.parse(JSON.stringify(shared)))).exitBar).toBe(3);
    });
});

describe('the outcome', () => {
    test('is worked out from the fills and bars where the document leaves it out', () => {
        const outcome = storyOutcome(story());
        // Bought 100 at 101.90 and 50 at 102.50 (15,315 in), sold 75 at 103.20 and 75 at 103.50 against an average of 102.10.
        expect(outcome.resultPercent).toBeCloseTo((187.5 / 15315) * 100, 12);
        expect(outcome.resultMoney).toBe(187.5);
        // Without the document's money, the profit is worked out from the quantities; with its own percent alone, none is.
        expect(storyOutcome(story({ outcome: undefined })).resultMoney).toBeCloseTo(187.5, 9);
        expect(storyOutcome(story({ outcome: { resultPercent: 1.1 } })).resultMoney).toBeNull();
        // The initial stop is a point below the entry.
        expect(outcome.rMultiple).toBeCloseTo((187.5 / 15315) * 101.9, 12);
        // Chart bars 5 to 8 count whole: high 103.80, low 101.00.
        expect(outcome.mfePercent).toBeCloseTo((1.9 / 101.9) * 100, 12);
        expect(outcome.maePercent).toBeCloseTo((-0.9 / 101.9) * 100, 12);
        expect(outcome.holdingSeconds).toBe(1080);
        expect(outcome.open).toBe(false);
    });

    test('with finer bars, only the time the trade was open counts', () => {
        const minutes: number[][] = [];
        for (const bar of document().bars as number[][]) {
            const [time, open, high, low, close, volume] = bar as [number, number, number, number, number, number];
            // Five one-minute bars per chart bar: open, low, high, close in turn, then flat.
            const path = [open, low, high, close, close];
            for (let k = 0; k < 5; k++) {
                const from = k === 0 ? open : path[k - 1]!;
                const to = path[k]!;
                minutes.push([time + k * 60, from, Math.max(from, to), Math.min(from, to), to, k === 0 ? volume : 0]);
            }
        }
        const outcome = storyOutcome(story({ finerBars: { intervalSeconds: 60, bars: minutes } }));
        // In from minute 1 of bar 5 (its low comes at minute 1, its high at minute 2) to minute 4 of bar 8 (flat at 103.60).
        expect(outcome.mfePercent).toBeCloseTo((1.9 / 101.9) * 100, 12);
        expect(outcome.maePercent).toBeCloseTo((-0.9 / 101.9) * 100, 12);
        const late = storyOutcome(
            story({
                finerBars: { intervalSeconds: 60, bars: minutes },
                executions: [
                    { kind: 'entry', time: at(6, 240), price: 101.3 },
                    { kind: 'exit', time: at(6, 290), price: 101.3 }
                ],
                outcome: {}
            })
        );
        // Open only in minute 4 of bar 6, flat at its close: no excursion at all, where the whole bar would give 1.2 up and 0.3 down.
        expect(late.mfePercent).toBe(0);
        expect(late.maePercent).toBe(0);
    });

    test('on daily bars with regular-session minutes, an entry and exit mid-day count only the minutes the trade was open', () => {
        // Three days of six hourly "finer" bars from 09:30; each day's own bar opens and closes a few cents off them and
        // has more volume, as an official daily bar does, while its high and low agree.
        const DAY = 86_400;
        const day0 = 1_704_171_600; // Tuesday 2 January 2024, 00:00 in New York.
        const hours: number[][] = [];
        const days: number[][] = [];
        // Each hour's close: day 0 dips to 96 in its first hour; day 1 peaks at 106 by noon and falls to 97 after.
        const shapes = [
            [96, 100, 101, 99.5, 100, 100.5],
            [100.5, 102, 106, 103, 97, 99],
            [99, 100, 101, 100, 102, 103]
        ];
        for (const [d, closes] of shapes.entries()) {
            const open = d === 0 ? 100 : shapes[d - 1]![5]!;
            const own: number[][] = [];
            let last = open;
            for (const [h, close] of closes.entries()) {
                const time = day0 + d * DAY + 9.5 * 3600 + h * 3600;
                own.push([time, last, Math.max(last, close), Math.min(last, close), close, 1000]);
                last = close;
            }
            hours.push(...own);
            const high = Math.max(...own.map((bar) => bar[2]!));
            const low = Math.min(...own.map((bar) => bar[3]!));
            days.push([day0 + d * DAY, open + 0.04, high, low, last - 0.03, 7000]);
        }
        const daily = (changes: Record<string, unknown>): TradeStory =>
            parseTradeStory({
                ...document(),
                interval: { seconds: DAY, label: '1D' },
                bars: days,
                finerBars: { intervalSeconds: 3600, bars: hours },
                evidence: [],
                outcome: {},
                ...changes
            });
        // In at 12:00 on day 0 (after the morning low of 96), out at 12:00 on day 1 (before the afternoon low of 97).
        const midDay = daily({
            executions: [
                { kind: 'entry', time: day0 + 12 * 3600, price: 101, quantity: 10 },
                { kind: 'exit', time: day0 + DAY + 12 * 3600, price: 105, quantity: 10 }
            ]
        });
        const outcome = storyOutcome(midDay);
        // The hours holding the fills count whole: 11:30 to 15:30 on day 0 (low 99.50) and 09:30 to 12:30 on day 1 (high 106).
        expect(outcome.maePercent).toBeCloseTo(((99.5 - 101) / 101) * 100, 12);
        expect(outcome.mfePercent).toBeCloseTo(((106 - 101) / 101) * 100, 12);
        // The days whole would have counted the morning low of 96 and the afternoon low of 97.
        const whole = storyOutcome(midDay, 0);
        expect(whole.maePercent).toBeCloseTo(((96 - 101) / 101) * 100, 12);
        // Prepared, the summary says how many of the played days form from the hours, and how far off they are.
        const prepared = prepareStory(midDay);
        expect(prepared.finer?.formed).toBe(prepared.finer?.bars);
        expect(prepared.finer!.largestDifference!).toBeGreaterThan(0);
        expect(prepared.finer!.largestDifference!).toBeLessThan(0.001);
        expect(prepareStory(midDay, { finerTolerance: 0 }).finer?.formed).toBe(0);
    });

    test("shared, it keeps the result and drops the money and size, keeping each fill as a share of the entry's", () => {
        const own = story();
        const shared = shareStory(own, { strategy: 'shown', rules: 'shown', prices: 'real' });
        expect(shared.privacy).toBe('shared');
        const first = own.executions[0]!.quantity!;
        expect(shared.executions.map((execution) => execution.quantity)).toEqual(
            own.executions.map((execution) => (execution.quantity === undefined ? undefined : execution.quantity / first))
        );
        expect(parseTradeStory(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
        const outcome = storyOutcome(shared);
        expect(outcome.resultPercent).toBeCloseTo((187.5 / 15315) * 100, 12);
        expect(outcome.resultMoney).toBeNull();
    });
});

describe('the live result', () => {
    test('is flat before the entry, moves while open, and locks at the exit', () => {
        const parsed = story();
        expect(storyResultAt(parsed, at(5, 59), 101.9)).toEqual({ state: 'flat' });
        expect(storyResultAt(parsed, at(5, 60), 102.92)).toEqual({
            state: 'open',
            percent: expect.closeTo(((102.92 - 101.9) / 101.9) * 100, 12),
            basis: 101.9,
            price: 102.92
        });
        // After the scale-in the basis is the average, 102.10.
        const scaled = storyResultAt(parsed, at(7, 200), 103);
        expect(scaled.state === 'open' && scaled.basis).toBeCloseTo(102.1, 12);
        const closed = storyResultAt(parsed, at(9), 90);
        expect(closed).toEqual({
            state: 'closed',
            percent: expect.closeTo((187.5 / 15315) * 100, 12),
            money: 187.5,
            basis: expect.closeTo(102.1, 12),
            price: 103.5
        });
        // The document's own result wins once the exit is known.
        expect(storyResultAt(story({ outcome: { resultPercent: 1.5 } }), at(9), 90)).toMatchObject({
            state: 'closed',
            percent: 1.5,
            money: null
        });
    });

    test('without quantities, follows the entry price', () => {
        const executions = (document().executions as Record<string, unknown>[]).map(({ quantity: _quantity, ...rest }) => rest);
        const parsed = story({ executions, outcome: {} });
        expect(storyResultAt(parsed, at(7, 200), 103)).toEqual({
            state: 'open',
            percent: expect.closeTo((1.1 / 101.9) * 100, 12),
            basis: 101.9,
            price: 103
        });
    });
});

describe('a prepared story', () => {
    test('plays the default storyboard with captions, spotlights and a card from what the story holds', () => {
        const prepared = prepareStory(story());
        expect(prepared.entryBar).toBe(5);
        expect(prepared.exitBar).toBe(8);
        // The range starts on bar 0, but half the bars before the signal bar stay closed as context: the setup starts on bar 2.
        expect(prepared.chapters.map((chapter) => [chapter.kind, chapter.from, chapter.to])).toEqual([
            ['setup', 2, 4],
            ['signal', 4, 5],
            ['entry', 5, 6],
            ['holding', 6, 8],
            ['exit', 8, 9],
            ['after', 9, 12]
        ]);
        expect(prepared.chapters.map((chapter) => chapter.caption)).toEqual([
            'Opening range: 99.50 to 101.00.',
            'Range breakout: Opening range, Volume surge.',
            'Long at 101.90, stop 100.90.',
            'The position is held while each bar forms.',
            'Trail under the last bar: out at 103.50.',
            'The bars that came after the exit, shown faded as context.'
        ]);
        expect(prepared.chapters[0]!.spotlight).toEqual(['range']);
        expect(prepared.chapters[1]!.spotlight).toEqual(['range', 'volume']);
        expect(prepared.chapters[1]!.card).toBe('range');
        expect(prepared.chapters[2]!.spotlight).toEqual(['execution-0', 'initial-stop']);
        expect(prepared.chapters[4]!.spotlight).toEqual(['execution-4']);
    });

    test("tells a chapter's caption only once its bars have closed, with its lead before", () => {
        const prepared = prepareStory(story());
        const [setup, signal, entry, holding] = prepared.chapters;
        // The range's prices are known when the setup's last bar closes, and the fill's when the entry bar does.
        expect(setup!.lead).toBe('The bars before the trade form.');
        expect(chapterCaption(setup!, 3.9)).toBe('The bars before the trade form.');
        expect(chapterCaption(setup!, 4)).toBe('Opening range: 99.50 to 101.00.');
        expect(chapterCaption(signal!, 4.5)).toBe('The bar before the entry forms and closes.');
        expect(chapterCaption(entry!, 5.4)).toBe('The entry bar forms, and the trade is entered at its fill.');
        expect(chapterCaption(entry!, 6)).toBe('Long at 101.90, stop 100.90.');
        // A chapter whose caption the story does not fill in tells nothing to keep back, and shows it throughout.
        expect(chapterCaption(holding!, 6.5)).toBe('The position is held while each bar forms.');
        expect(chapterCaption(holding!, 8)).toBe('The position is held while each bar forms.');
        // A story's own chapter may give a lead.
        const own = prepareStory(
            parseTradeStory({
                ...story(),
                storyboard: {
                    chapters: [
                        { title: 'All', lead: 'Watch the range.', caption: 'It broke out.', from: at(1), to: at(12), durationMs: 4000 }
                    ]
                }
            })
        );
        expect(own.chapters[0]!.lead).toBe('Watch the range.');
        expect(chapterCaption(own.chapters[0]!, 6)).toBe('Watch the range.');
    });

    test('shows each execution from its fill and each item of evidence from when it was known', () => {
        const prepared = prepareStory(story());
        const cursor = prepared.source.cursor(0);
        const shown = (position: number): string[] => {
            cursor.seek(position);
            return cursor.view.items().map((item: StoryItem) => item.id);
        };
        expect(shown(1.99)).toEqual([]);
        // The prior high is known from bar 2's open; the range once bar 3 closes; the volume reading once bar 4 closes.
        expect(shown(2)).toEqual(['prior-high']);
        expect(shown(4)).toEqual(['range', 'prior-high']);
        expect(shown(5)).toEqual(['range', 'volume', 'prior-high']);
        // The entry and the stop are filled a minute into bar 5: a fifth of the way along it.
        expect(shown(5.19)).toEqual(['range', 'volume', 'prior-high']);
        expect(shown(5.2)).toEqual(['execution-0', 'initial-stop', 'range', 'volume', 'prior-high']);
        expect(storyResultInView(prepared, cursor.view)).toMatchObject({ state: 'open' });
        cursor.seek(9);
        expect(storyResultInView(prepared, cursor.view)).toMatchObject({ state: 'closed', price: 103.5 });
    });

    test("plays the story's own storyboard, by time, with badges on bars already closed", () => {
        const prepared = prepareStory(
            story({
                storyboard: {
                    chapters: [
                        { title: 'Before', caption: 'The range forms.', from: at(1), to: at(5, 60), durationMs: 3000, pauseMs: 500 },
                        {
                            title: 'After',
                            caption: 'The rest.',
                            from: at(5, 60),
                            to: at(12),
                            barsPerSecond: 4,
                            spotlight: ['execution-0'],
                            card: 'volume'
                        }
                    ]
                }
            })
        );
        expect(prepared.chapters.map((chapter) => [chapter.from, chapter.to])).toEqual([
            [1, 5.2],
            [5.2, 12]
        ]);
        expect(prepared.chapters[0]!.badge).toEqual({ index: 0, price: 101 });
        expect(prepared.chapters[1]!.badge).toEqual({ index: 4, price: 102 });
        expect(prepared.timeline.duration).toBe(3500 + (6.8 / 4) * 1000);
    });
});

describe('a recorded signal and the host’s chapter text', () => {
    const kinds = (prepared: ReturnType<typeof prepareStory>) =>
        prepared.chapters.map((chapter) => [chapter.kind, chapter.from, chapter.to]);

    test('a signal bar the host records plays as the signal, with the bars from it to the entry as their own chapter', () => {
        const prepared = prepareStory(story({ signal: { time: at(3, 120) } }));
        expect(kinds(prepared)).toEqual([
            ['setup', 2, 3],
            ['signal', 3, 4],
            ['wait', 4, 5],
            ['entry', 5, 6],
            ['holding', 6, 8],
            ['exit', 8, 9],
            ['after', 9, 12]
        ]);
        expect(prepared.chapters[2]!.title).toBe('Until entry');
        expect(prepared.chapters[2]!.caption).toBe('The market moves on from the decision to the entry bar.');
        // Each badge stands on the last bar closed when its chapter starts.
        expect(prepared.chapters.map((chapter) => chapter.badge?.index)).toEqual([1, 2, 3, 4, 5, 7, 8]);
    });

    test('a decision made while its bar formed stops the signal chapter there, so the bar is never shown complete at it', () => {
        const prepared = prepareStory(story({ signal: { time: at(4), decidedAt: at(4, 200) } }));
        const until = 4 + 200 / 300;
        expect(kinds(prepared).slice(0, 4)).toEqual([
            ['setup', 2, 4],
            ['signal', 4, until],
            ['wait', until, 5],
            ['entry', 5, 6]
        ]);
        const signal = prepared.chapters[1]!;
        const cursor = prepared.source.cursor(signal.to);
        expect(cursor.view.cursorTime).toBe(at(4, 200));
        expect(cursor.view.closedBars).toBe(4);
        // The caption is told at the decision, not before.
        expect(chapterCaption(signal, until - 0.01)).toBe(signal.lead!);
        expect(chapterCaption(signal, until)).toBe('Range breakout: Opening range, Volume surge.');
    });

    test('a signal on the entry bar plays before the fill with a decision time, and is told with the entry without one', () => {
        const cut = prepareStory(story({ signal: { time: at(5), decidedAt: at(5, 30) } }));
        expect(kinds(cut).slice(0, 3)).toEqual([
            ['setup', 3, 5],
            ['signal', 5, 5.1],
            ['entry', 5.1, 6]
        ]);
        // The entry chapter starts inside bar 5, which has not closed: its badge stands on bar 4.
        expect(cut.chapters[2]!.badge?.index).toBe(4);
        const whole = prepareStory(story({ signal: { time: at(5) } }));
        expect(kinds(whole).slice(0, 2)).toEqual([
            ['setup', 3, 5],
            ['entry', 5, 6]
        ]);
        expect(whole.chapters[1]!.title).toBe('Signal and entry');
        expect(whole.chapters[1]!.caption).toBe('Range breakout: Opening range, Volume surge. Long at 101.90, stop 100.90.');
        expect(whole.chapters[1]!.card).toBe('range');
    });

    test('with no signal recorded there is no signal chapter, and the chapters still follow on and number from one', () => {
        const prepared = prepareStory(story({ signal: null }));
        expect(kinds(prepared)).toEqual([
            ['setup', 3, 5],
            ['entry', 5, 6],
            ['holding', 6, 8],
            ['exit', 8, 9],
            ['after', 9, 12]
        ]);
        expect(prepared.chapters.some((chapter) => chapter.card !== undefined)).toBe(false);
        expect(prepared.timeline.chapterStart(1)).toBe(STORYBOARD_SETUP_TOTAL);
    });

    test("the host's captions and cards replace the default ones by kind, and a card joins its chapter's spotlight", () => {
        const checklist = {
            id: 'checklist',
            type: 'custom',
            name: 'checklist',
            role: 'context',
            label: 'Checklist',
            detail: '3 of 4 checks passed.',
            lines: ['Passed: Trend up', 'Failed: Gap too wide'],
            time: at(4),
            knownFrom: at(5)
        };
        const prepared = prepareStory(
            story({
                evidence: [...(document().evidence as unknown[]), checklist],
                defaultChapters: {
                    signal: { caption: 'Decided on this bar’s close.' },
                    entry: { card: 'checklist' },
                    exit: { caption: 'Out at 103.50, on the exit rule.' }
                }
            })
        );
        const [, signal, entry, holding, exit] = prepared.chapters;
        expect(signal!.caption).toBe('Decided on this bar’s close.');
        // The signal's own card skips the evidence the host cards at the entry.
        expect(signal!.card).toBe('range');
        expect(entry!.card).toBe('checklist');
        expect(entry!.spotlight).toEqual(['execution-0', 'initial-stop', 'checklist']);
        expect(entry!.caption).toBe('Long at 101.90, stop 100.90.');
        expect(holding!.caption).toBe('The position is held while each bar forms.');
        expect(exit!.caption).toBe('Out at 103.50, on the exit rule.');
        expect(prepared.story.evidence!.at(-1)!.lines).toEqual(['Passed: Trend up', 'Failed: Gap too wide']);
    });

    test('an exit caption on a trade that exits on its entry bar is told with the entry', () => {
        const executions = [
            { kind: 'entry', time: at(5, 60), price: 101.9 },
            { kind: 'exit', time: at(5, 240), price: 102.3 }
        ];
        const prepared = prepareStory(
            story({ executions, outcome: {}, defaultChapters: { exit: { caption: 'The time rule closed it.' } } })
        );
        const entry = prepared.chapters.find((chapter) => chapter.kind === 'entry')!;
        expect(entry.title).toBe('Entry and exit');
        expect(entry.caption).toBe('Long at 101.90. The time rule closed it.');
    });

    test('refuses a signal or chapter text it cannot tell, naming the field', () => {
        refused({ signal: { time: at(6) } }, `story.signal.time is ${at(6)}, in bar 6, after the entry's bar 5`);
        refused({ signal: { time: at(4), decidedAt: at(4) } }, `story.signal.decidedAt is ${at(4)}, outside the signal's bar`);
        refused({ signal: { time: at(4), decidedAt: at(5, 10) } }, `story.signal.decidedAt is ${at(5, 10)}, outside the signal's bar`);
        refused(
            { signal: { time: at(5), decidedAt: at(5, 90) } },
            `story.signal.decidedAt is ${at(5, 90)}, after the entry at ${at(5, 60)}`
        );
        refused({ signal: { bar: 4 } }, 'story.signal.time must be a finite number, got nothing');
        refused(
            { defaultChapters: { entry: { card: 'nothing' } } },
            'story.defaultChapters.entry.card is "nothing", which no evidence has'
        );
        refused({ defaultChapters: { finale: { caption: 'x' } } }, 'story.defaultChapters.finale is not a field of a trade story here');
        refused({ defaultChapters: { exit: { caption: '' } } }, 'story.defaultChapters.exit.caption must be a non-empty string');
        refused(
            {
                storyboard: { chapters: [{ title: 'All', caption: 'All of it.', from: at(1), to: at(12), durationMs: 1000 }] },
                defaultChapters: { exit: { caption: 'Out.' } }
            },
            'story.defaultChapters must be left out of a story with its own storyboard'
        );
        const evidence = document().evidence as Record<string, unknown>[];
        refused(
            { evidence: [{ ...evidence[0], lines: Array.from({ length: 7 }, (_, i) => `Line ${i}`) }] },
            'story.evidence[0].lines must hold 1 to 6 lines, got 7'
        );
        refused({ evidence: [{ ...evidence[0], lines: ['One', ' '] }] }, 'story.evidence[0].lines[1] must be a non-empty string');
        // A kind the storyboard does not tell is refused when the story is prepared, so nothing the host wrote is dropped.
        expect(() => prepareStory(story({ signal: null, defaultChapters: { signal: { caption: 'Decided.' } } }))).toThrow(
            "story.defaultChapters.signal is given, but this trade's default storyboard tells no signal chapter; it tells setup, entry, holding, exit, after"
        );
        const open = (document().executions as Record<string, unknown>[]).slice(0, 3);
        expect(() => prepareStory(story({ executions: open, outcome: {}, defaultChapters: { exit: { caption: 'Out.' } } }))).toThrow(
            TradeStoryError
        );
    });
});

describe('the time a default chapter holds', () => {
    const rule = (changes: Record<string, unknown> = {}) => ({
        id: 'why',
        type: 'custom',
        name: 'why',
        role: 'rule',
        label: 'Entry conditions',
        detail: 'All four comparisons the strategy made were true at the decision.',
        lines: ['Close above the opening range', 'Volume twice its average', 'RSI under 70', 'Spread under a cent'],
        time: at(4),
        ...changes
    });
    const hold = (changes: Record<string, unknown>, kind: string): { hold: number; up: number } => {
        const { timeline, chapters } = prepareStory(story(changes));
        const index = chapters.findIndex((chapter) => chapter.kind === kind);
        return { hold: timeline.holdMs[index]!, up: timeline.playMs[index]! + timeline.holdMs[index]! };
    };
    const { cardReadMs, captionReadMs, signalMs, signalPauseMs, entryMs, entryPauseMs, setupPauseMs } = STORYBOARD;

    test('a card known only at the signal bar’s close, or at a decision inside the bar, is up as long as a card takes to read', () => {
        expect(hold({ evidence: [rule()] }, 'signal').hold).toBe(cardReadMs);
        const decidedAt = at(4, 90);
        const inside = { evidence: [rule({ time: decidedAt, knownFrom: decidedAt })], signal: { time: at(4), decidedAt } };
        expect(hold(inside, 'signal').hold).toBe(cardReadMs);
    });

    test('the time a card is already up while the chapter plays counts', () => {
        const entry = { defaultChapters: { entry: { card: 'why' } }, signal: null, evidence: [rule({ time: at(3) })] };
        expect(hold(entry, 'entry')).toEqual({ hold: cardReadMs - entryMs, up: cardReadMs });
        // Known half way through the signal bar.
        expect(hold({ evidence: [rule({ knownFrom: at(4, 150) })] }, 'signal').hold).toBe(cardReadMs - signalMs / 2);
    });

    test('a card not known by the chapter’s end, or superseded by then, never shows in the hold and adds nothing', () => {
        const signal = (changes: Record<string, unknown>) => ({
            evidence: [rule(changes)],
            defaultChapters: { signal: { card: 'why', caption: 'Go.' } }
        });
        expect(hold(signal({ knownFrom: at(6) }), 'signal').hold).toBe(signalPauseMs);
        expect(hold(signal({ time: at(2), supersededAt: at(4, 60) }), 'signal').hold).toBe(signalPauseMs);
    });

    test('a caption holds by its length, up to its most; one its lead already showed, and the setup, hold as ever', () => {
        const entry = (caption: string) => ({ evidence: [], defaultChapters: { entry: { caption } } });
        expect(hold(entry('In.'), 'entry').hold).toBe(entryPauseMs);
        expect(hold(entry('x'.repeat(40)), 'entry').hold).toBe(40 * STORYBOARD.readMsPerCharacter);
        expect(hold(entry('x'.repeat(400)), 'entry').hold).toBe(captionReadMs);
        expect(hold({}, 'holding').hold).toBe(STORYBOARD.holdingPauseMs);
        expect(hold({ defaultChapters: { setup: { caption: 'x'.repeat(400) } } }, 'setup').hold).toBe(setupPauseMs);
    });
});

describe('the replay guide', () => {
    test('its example story parses and plays the default storyboard (exit on the bar after the entry: no holding chapter)', async () => {
        const guide = await Bun.file(new URL('../../../docs/replay.md', import.meta.url)).text();
        const section = guide.slice(guide.indexOf('## The story document'));
        const json = section.slice(section.indexOf('```json') + 7, section.indexOf('```', section.indexOf('```json') + 7));
        const parsed = parseTradeStory(JSON.parse(json));
        const prepared = prepareStory(parsed);
        expect(prepared.chapters.map((chapter) => chapter.kind)).toEqual(['setup', 'signal', 'entry', 'exit', 'after']);
        expect(prepared.outcome.resultMoney).toBe(160);
        expect(prepared.outcome.resultPercent).toBeCloseTo((1.6 / 101.9) * 100, 12);
    });
});
