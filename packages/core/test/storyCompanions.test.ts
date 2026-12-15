import { describe, expect, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    replaySession,
    restoreReplaySession,
    shareStory,
    TradeStoryError,
    type Bar,
    type PreparedCompanion,
    type ReplayView,
    type StoryBar,
    type TradeStory
} from '../src/index';
import { companionsRewrittenAfter } from './companionFuture';
import { mulberry32 } from './seededRandom';

const T = 1_704_205_800;
const DAY = 86_400;
const at = (bar: number, seconds = 0): number => T + bar * 300 + seconds;

/** 24 five-minute bars of a rise with dips, and the day's bar made of them. */
function storyBars(): StoryBar[] {
    return Array.from({ length: 24 }, (_, i): StoryBar => {
        const open = 100 + i * 0.25 + (i % 4 === 3 ? -0.4 : 0);
        const close = open + (i % 2 === 0 ? 0.3 : -0.1);
        return [at(i), open, Math.max(open, close) + 0.2, Math.min(open, close) - 0.15, close, 1000 + i * 10];
    });
}

function aggregate(bars: readonly StoryBar[], time: number): StoryBar {
    return [
        time,
        bars[0]![1],
        Math.max(...bars.map((bar) => bar[2])),
        Math.min(...bars.map((bar) => bar[3])),
        bars.at(-1)![4],
        bars.reduce((sum, bar) => sum + bar[5], 0)
    ];
}

/** Three days before the story's, and the story's day as its bars make it. */
function dailyBars(bars: readonly StoryBar[] = storyBars()): StoryBar[] {
    return [
        [T - 3 * DAY, 96, 97.5, 95.5, 97, 50_000],
        [T - 2 * DAY, 97, 99, 96.8, 98.6, 60_000],
        [T - DAY, 98.6, 100.4, 98.2, 100.1, 55_000],
        aggregate(bars, T)
    ];
}

/** An index on fifteen-minute bars over the story's two hours, made of five-minute bars of its own. */
function indexBars(): { bars: StoryBar[]; finer: StoryBar[] } {
    const finer = Array.from({ length: 24 }, (_, i): StoryBar => {
        const open = 4700 + i * 1.5 - (i % 5) * 0.8;
        const close = open + (i % 3 === 0 ? -0.6 : 1.1);
        return [at(i), open, Math.max(open, close) + 0.9, Math.min(open, close) - 0.7, close, 0];
    });
    const bars = Array.from({ length: 8 }, (_, k) => aggregate(finer.slice(k * 3, k * 3 + 3), T + k * 900));
    return { bars, finer };
}

function document(changes: Record<string, unknown> = {}): Record<string, unknown> {
    const index = indexBars();
    return {
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars: storyBars(),
        executions: [
            { kind: 'entry', time: at(10, 60), price: 102.6, quantity: 100 },
            { kind: 'stop', time: at(10, 60), price: 101.8 },
            { kind: 'scaleIn', time: at(13, 120), price: 103.3, quantity: 50 },
            { kind: 'exit', time: at(18, 240), price: 104.6, quantity: 150 }
        ],
        companions: [
            {
                id: 'daily',
                instrument: { label: 'DEMO', decimals: 2 },
                interval: { seconds: DAY, label: '1D' },
                relation: 'own',
                bars: dailyBars(),
                finerBars: 'story'
            },
            {
                id: 'index',
                instrument: { label: 'INDEX', decimals: 1 },
                interval: { seconds: 900, label: '15m' },
                relation: 'other',
                bars: index.bars,
                finerBars: { intervalSeconds: 300, bars: index.finer }
            }
        ],
        privacy: 'private',
        ...changes
    };
}

const story = (changes: Record<string, unknown> = {}): TradeStory => parseTradeStory(document(changes));

/** The document's companion `i` with `changes`, the rest of the document as it is. */
function withCompanion(i: number, changes: Record<string, unknown>): Record<string, unknown> {
    const companions = (document().companions as Record<string, unknown>[]).map((entry, k) => (k === i ? { ...entry, ...changes } : entry));
    return { companions };
}

function refused(changes: Record<string, unknown>, message: string): void {
    expect(() => story(changes)).toThrow(TradeStoryError);
    expect(() => story(changes)).toThrow(message);
}

describe('companions in the story document', () => {
    test('a story with companions comes back as itself, survives JSON, and is shared whole', () => {
        const parsed = story();
        expect(JSON.parse(JSON.stringify(parsed))).toEqual(document());
        expect(parseTradeStory(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
        // Sharing drops money and size; a companion holds neither, and the story's bars it forms from stay.
        const shared = shareStory(parsed, { strategy: 'shown', rules: 'shown', prices: 'real' });
        expect(shared.companions).toEqual(parsed.companions);
        expect(parseTradeStory(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
        expect(prepareStory(shared).companions.map((entry) => entry.companion.id)).toEqual(['daily', 'index']);
    });

    test('refuses bars out of order, bars under half an interval apart, and bars that do not hold the story', () => {
        const daily = dailyBars();
        refused(
            withCompanion(0, { bars: [daily[1], daily[0]] }),
            `story.companions[0].bars[1][0] must be after the bar before it at ${T - 2 * DAY}`
        );
        const early = T - 3 * DAY + DAY / 2 - 1;
        refused(
            withCompanion(0, { bars: [daily[0], [early, 96, 97, 95, 96, 1], ...daily.slice(1)] }),
            `story.companions[0].bars[1][0] is ${early}, ${DAY / 2 - 1} s after the bar before it at ${T - 3 * DAY}; a companion's bars open ` +
                'at least half their interval (43200 s of 86400 s) apart: a bar ends where the next opens, so a shorter bar is accepted, but not one under half the interval'
        );
        refused(
            withCompanion(0, { bars: daily.slice(0, 3), finerBars: undefined }),
            `story.companions[0].bars run from ${T - 3 * DAY} to ${T}, which does not hold the story's first bar's open at ${T}`
        );
        refused(withCompanion(0, { bars: [] }), 'story.companions[0].bars must be an array of at least one bar');
    });

    test('refuses an interval shorter than the story’s, and the story’s own interval for its own instrument', () => {
        const index = indexBars();
        refused(
            withCompanion(1, { interval: { seconds: 60 }, bars: index.finer, finerBars: undefined }),
            "story.companions[1].interval.seconds is 60, shorter than the story's bars (300 s); a companion's bars are at least as long"
        );
        refused(
            withCompanion(0, { interval: { seconds: 300 }, bars: storyBars(), finerBars: undefined }),
            "story.companions[0].interval.seconds is 300, not longer than the story's own bars (300 s); a companion of the story's instrument shows a longer interval"
        );
        refused(
            withCompanion(0, { interval: { seconds: 3600.5 } }),
            'story.companions[0].interval.seconds must be a whole number of seconds'
        );
        // Another instrument may share the story's interval.
        expect(
            story(withCompanion(1, { interval: { seconds: 300 }, bars: index.finer, finerBars: undefined })).companions![1]!.interval
        ).toEqual({
            seconds: 300
        });
    });

    test('refuses finer bars that are not finer, that overlap, or that lie outside its bars', () => {
        const index = indexBars();
        refused(
            withCompanion(1, { finerBars: { intervalSeconds: 900, bars: index.finer } }),
            'story.companions[1].finerBars.intervalSeconds must be shorter than a chart bar (900 s), got 900'
        );
        refused(
            withCompanion(1, { finerBars: { intervalSeconds: 600, bars: index.finer } }),
            `story.companions[1].finerBars.bars[1][0] is ${at(1)}, before the bar before it closes at ${at(2)}; bars of 600 s must not overlap`
        );
        const late: StoryBar[] = [...index.finer, [at(24), 4800, 4801, 4799, 4800, 0]];
        refused(
            withCompanion(1, { finerBars: { intervalSeconds: 300, bars: late } }),
            `story.companions[1].finerBars.bars[24][0] is ${at(24)}, a finer bar that lies in none of this companion's bars`
        );
        refused(
            withCompanion(1, { finerBars: { intervalSeconds: 300, bars: index.finer, tolerance: 1 } }),
            'story.companions[1].finerBars.tolerance is not a field of a trade story here'
        );
        refused(
            withCompanion(1, { finerBars: 'minutes' }),
            'story.companions[1].finerBars must be "story" or { intervalSeconds, bars }, got "minutes"'
        );
    });

    test('accepts bars from half their interval apart; finer bars and story bars must end by a bar that ends early', () => {
        const daily = dailyBars();
        // Half a day after the first day: that day ends where this one opens, at noon, and this one runs to midnight.
        const half: StoryBar = [T - 3 * DAY + DAY / 2, 96.5, 97, 96, 96.8, 1];
        expect(story(withCompanion(0, { bars: [daily[0], half, ...daily.slice(1)] })).companions![0]!.bars[1]).toEqual(half);
        // The index's second bar opens ten minutes in: the first ends there, and the second at 25 minutes, so the
        // five-minute bar at 25 minutes lies in neither (the third opens at 30).
        const index = indexBars();
        const early = index.bars.map((bar, k): StoryBar => (k === 1 ? [T + 600, bar[1], bar[2], bar[3], bar[4], bar[5]] : bar));
        refused(
            withCompanion(1, { bars: early }),
            `story.companions[1].finerBars.bars[5][0] is ${at(5)}, a finer bar that lies in none of this companion's bars`
        );
        // The story's day opens two and a half minutes into its first five-minute bar: the day before ends there.
        const late = daily.map((bar, k): StoryBar => (k === 3 ? [T + 150, bar[1], bar[2], bar[3], bar[4], bar[5]] : bar));
        refused(
            withCompanion(0, { bars: late }),
            `story.companions[0].finerBars is "story", but story bar 0 at ${T} lies in none of this companion's bars`
        );
    });

    test("forms from the story's bars only for its own instrument, and only when they lie inside its bars", () => {
        refused(
            withCompanion(1, { finerBars: 'story' }),
            'story.companions[1].finerBars is "story", but this companion is another instrument'
        );
        // Hourly bars of the story's first hour only: its second hour lies in none of them.
        const hourly = [aggregate(storyBars().slice(0, 12), T)];
        refused(
            withCompanion(0, { interval: { seconds: 3600 }, bars: hourly }),
            `story.companions[0].finerBars is "story", but story bar 12 at ${at(12)} lies in none of this companion's bars`
        );
    });

    test('refuses ids another item has, and a spotlight naming a companion', () => {
        refused(
            withCompanion(1, { id: 'daily' }),
            'story.companions[1].id is "daily", which another execution, evidence, series, companion or pane already has'
        );
        refused(
            {
                ...withCompanion(0, { id: 'execution-0' })
            },
            'story.companions[0].id is "execution-0", which another execution, evidence, series, companion or pane already has'
        );
        refused(
            {
                storyboard: {
                    chapters: [{ title: 'All', caption: 'All.', from: at(1), to: at(24), durationMs: 1000, spotlight: ['daily'] }]
                }
            },
            'story.storyboard.chapters[0].spotlight[0] is "daily", which no execution, evidence or series has'
        );
        refused(withCompanion(0, { relation: 'same' }), 'story.companions[0].relation must be one of own, other, got "same"');
        refused(withCompanion(0, { color: 'red' }), 'story.companions[0].color is not a field of a trade story here');
        refused(withCompanion(0, { instrument: { decimals: 2 } }), 'story.companions[0].instrument.label must be a non-empty string');
    });
});

/** Everything a companion's view answers at its cursor. */
function snapshot(view: ReplayView<unknown>): unknown {
    const length = view.length;
    const extent = { min: 0, max: 0 };
    return {
        length,
        closed: view.closedBars,
        cursorTime: view.cursorTime,
        position: view.position,
        formingOpen: view.formingOpen,
        formingSource: view.formingSource,
        forming: view.forming ? { ...view.forming } : null,
        bars: Array.from({ length }, (_, i) => view.bar(i)),
        extent: view.extent(Math.max(0, length - 40), length, extent) ? { ...extent } : null,
        lastClose: view.lastClose(),
        items: [...view.items()]
    };
}

const companionOf = (prepared: ReturnType<typeof prepareStory>, id: string): PreparedCompanion => {
    const found = prepared.companions.find((entry) => entry.companion.id === id);
    if (!found) throw new Error(`No companion ${id}`);
    return found;
};

describe('a companion as the story plays', () => {
    test("a daily companion's forming bar is the story's bars closed by the cursor, never a path", () => {
        const prepared = prepareStory(story());
        const daily = companionOf(prepared, 'daily');
        const cursor = daily.source.cursor(0);
        const bars = storyBars();
        for (const closed of [1, 5, 13, 24]) {
            // Part way into the next five-minute bar: only those closed count.
            cursor.seekTime(closed === 24 ? at(24) : at(closed, 100));
            const { view } = cursor;
            expect(view.closedBars).toBe(3);
            expect(view.formingSource).toBe('finer');
            const toBar = (bar: StoryBar): Bar => ({
                time: bar[0],
                open: bar[1],
                high: bar[2],
                low: bar[3],
                close: bar[4],
                volume: bar[5]
            });
            expect(view.forming).toEqual(toBar(aggregate(bars.slice(0, closed), T)));
        }
        // Before the first story bar closes, the day has opened and nothing of it shows.
        cursor.seekTime(at(0, 299));
        expect(cursor.view.length).toBe(3);
        expect(cursor.view.formingOpen).toBe(T);
        expect(cursor.view.illustrative).toBe(false);
    });

    test('a day whose first finer bar does not open at its open is absent until it closes; one without finer bars, too', () => {
        // The exchange's day opened at an auction price 1% under the first five-minute bar's open: the bars start
        // elsewhere than the day, which is known when the day opens.
        const official = dailyBars();
        const day = official[3]!;
        const auction = Math.round(day[1] * 0.99 * 100) / 100;
        const disagreeing: StoryBar[] = [...official.slice(0, 3), [day[0], auction, day[2], Math.min(day[3], auction), day[4], day[5]]];
        for (const companion of [{ bars: disagreeing }, { finerBars: undefined }]) {
            const prepared = prepareStory(story(withCompanion(0, companion)));
            const cursor = companionOf(prepared, 'daily').source.cursor(0);
            cursor.seekTime(at(12, 150));
            expect(cursor.view.length).toBe(3);
            expect(cursor.view.forming).toBeNull();
            expect(cursor.view.formingOpen).toBe(T);
            expect(() => cursor.view.bar(3)).toThrow("Bar 3 is after the replay's cursor, which shows 3");
        }
    });

    test('whether the day forms is decided at its open: its high, low and close, which come later, do not decide it', () => {
        // The official day's high is above every five-minute bar's by more than the tolerance (an auction print), and its
        // close away from the last bar's: it still forms from the bars closed, as its first bar opens at its open.
        const official = dailyBars();
        const day = official[3]!;
        const later: StoryBar[] = [...official.slice(0, 3), [day[0], day[1], day[2] * 1.01, day[3], day[4] * 1.005, day[5] * 2]];
        const views = [official, later].map((bars) => {
            const cursor = companionOf(prepareStory(story(withCompanion(0, { bars }))), 'daily').source.cursor(0);
            cursor.seekTime(at(12, 150));
            return snapshot(cursor.view);
        });
        expect(views[1]).toEqual(views[0]!);
        expect(views[0]).toMatchObject({ length: 4, formingSource: 'finer' });
        // When the day closes it is the exchange's own bar: the step from the bars' aggregate is the host's data.
        const closed = companionOf(prepareStory(story(withCompanion(0, { bars: later }))), 'daily').source.cursor(0);
        closed.seekTime(T + DAY);
        expect(closed.view.bar(3)).toMatchObject({ high: day[2] * 1.01, close: day[4] * 1.005 });
    });

    test('a story ending before its day closes: the forming day does not tell how the rest of the day went', () => {
        // The story holds the morning; the day's official bar is the whole session's, quiet or breaking out after the
        // story ends. At every time the story reaches, the companion is the same.
        const bars = storyBars();
        const morning = aggregate(bars, T);
        const breakout: StoryBar = [T, morning[1], morning[2] * 1.03, morning[3], morning[4] * 1.025, morning[5] * 2];
        const stories = [morning, breakout].map((day) =>
            prepareStory(story(withCompanion(0, { bars: [...dailyBars().slice(0, 3), day] })))
        );
        for (let time = at(0); time <= at(24); time += 37) {
            const [quiet, broke] = stories.map((prepared) => {
                const cursor = companionOf(prepared, 'daily').source.cursor(0);
                cursor.seekTime(time);
                return snapshot(cursor.view);
            });
            expect(broke).toEqual(quiet!);
        }
    });

    test('marks: every fill at its price on its own instrument, the entry and exit times alone on another', () => {
        const prepared = prepareStory(story());
        const daily = companionOf(prepared, 'daily').source.cursor(0);
        const index = companionOf(prepared, 'index').source.cursor(0);
        daily.seekTime(at(10, 59));
        expect(daily.view.items()).toEqual([]);
        daily.seekTime(at(14));
        expect(daily.view.items()).toEqual([
            { id: 'execution-0', kind: 'entry', time: at(10, 60), price: 102.6, outcome: null },
            { id: 'execution-2', kind: 'scaleIn', time: at(13, 120), price: 103.3, outcome: null }
        ]);
        daily.seekTime(at(20));
        expect(daily.view.items().at(-1)).toEqual({ id: 'execution-3', kind: 'exit', time: at(18, 240), price: 104.6, outcome: 'profit' });
        index.seekTime(at(20));
        expect(index.view.items()).toEqual([
            { id: 'execution-0', kind: 'entry', time: at(10, 60), price: null, outcome: null },
            { id: 'execution-3', kind: 'exit', time: at(18, 240), price: null, outcome: 'profit' }
        ]);
        // A losing exit says so.
        const executions = (document().executions as Record<string, unknown>[]).map((execution, i) =>
            i === 3 ? { ...execution, price: 101 } : execution
        );
        const losing = companionOf(prepareStory(story({ executions })), 'index').source.cursor(0);
        losing.seekTime(at(20));
        expect(losing.view.items().at(-1)).toMatchObject({ kind: 'exit', outcome: 'loss' });
    });

    test('nothing after the cursor reaches a companion: every later bar, finer bar and fill changed, the same view', () => {
        const base = story();
        const prepared = prepareStory(base);
        const { timeline } = prepared;
        let compared = 0;
        for (let time = 0; time <= timeline.duration; time += 211) {
            const cursorTime = prepared.source.cursor(timeline.positionAt(time)).view.cursorTime;
            const changed = prepareStory(changedAfter(base, cursorTime, time));
            for (const id of ['daily', 'index']) {
                const original = companionOf(prepared, id).source.cursor(0);
                original.seekTime(cursorTime);
                const other = companionOf(changed, id).source.cursor(0);
                other.seekTime(cursorTime);
                expect(snapshot(other.view)).toEqual(snapshot(original.view));
                compared++;
            }
        }
        expect(compared).toBe(2 * (Math.floor(timeline.duration / 211) + 1));
    });
});

const HOUR = 3600;
const WEEK = 168 * HOUR;
/**
 * Weeks dated at their Monday in a zone with a change of the clocks: one of 169 hours (a gap of an hour after its
 * nominal week), one of 167 that ends where the next opens at the story's twelfth bar, one of 168, then another.
 */
const W2 = at(12);
const W1 = W2 - 167 * HOUR;
const W0 = W1 - 169 * HOUR;
const W3 = W2 + WEEK;

/** The story with a weekly companion of its own instrument whose second week ends at `next`, the story's bars forming it. */
function weekly(next = W2): TradeStory {
    const bars = storyBars();
    const split = (next - T) / 300;
    return story({
        companions: [
            {
                id: 'weekly',
                instrument: { label: 'DEMO', decimals: 2 },
                interval: { seconds: WEEK, label: '1W' },
                relation: 'own',
                bars: [
                    [W0, 90, 96, 89, 95, 1],
                    aggregate(bars.slice(0, split), W1),
                    split < bars.length ? aggregate(bars.slice(split), next) : [next, 105, 106, 104, 105, 1],
                    [W3, 104, 106, 103, 105, 1]
                ],
                finerBars: 'story'
            }
        ]
    });
}

describe('companion bars of varying length: a bar closes when the next opens', () => {
    const weeklyAt = (time: number, document = weekly()): ReplayView<unknown> => {
        const cursor = companionOf(prepareStory(document), 'weekly').source.cursor(0);
        cursor.seekTime(time);
        return cursor.view;
    };

    test('a week of 167 hours is closed at the instant the next opens, which forms once its first finer bar closes', () => {
        const source = companionOf(prepareStory(weekly()), 'weekly').source;
        const bars = storyBars();
        // A second before the next week opens: the 167-hour week forms from the story's bars closed by then.
        let view = weeklyAt(W2 - 1);
        expect([view.closedBars, view.formingOpen, view.formingSource]).toEqual([1, W1, 'finer']);
        expect(view.forming!.close).toBe(bars[10]![4]);
        // At the next open, an hour before its open plus the interval: shown closed, as the host gave it, and the next
        // week opened but not yet forming.
        view = weeklyAt(W2);
        expect([view.closedBars, view.length, view.formingOpen, view.forming]).toEqual([2, 2, null, null]);
        expect(view.bar(1)).toMatchObject({ time: W1, close: bars[11]![4] });
        view = weeklyAt(W2 + 1);
        expect([view.closedBars, view.length, view.formingOpen, view.forming]).toEqual([2, 2, W2, null]);
        view = weeklyAt(at(13));
        expect([view.closedBars, view.length, view.formingOpen, view.formingSource]).toEqual([2, 3, W2, 'finer']);
        expect(view.forming).toMatchObject({ time: W2, open: bars[12]![1], close: bars[12]![4] });
        // Moved by position the same way: the week's close is where the next opens; the 168-hour week's is both. A second
        // before the next open, eleven of the week's twelve story bars have closed.
        expect([source.closeBefore(1), source.closeBefore(2), source.closeBefore(3), source.closeBefore(4)]).toEqual([
            W0 + WEEK,
            W2,
            W3,
            W3 + WEEK
        ]);
        expect([source.positionOf(W2 - 1), source.positionOf(W2), source.positionOf(W3)]).toEqual([1 + 11 / 12, 2, 3]);
    });

    test('a week of 169 hours closes at its open plus the interval, and the hour before the next opens is a gap', () => {
        let view = weeklyAt(W0 + WEEK - 1);
        expect([view.closedBars, view.formingOpen, view.length]).toEqual([0, W0, 0]);
        for (const time of [W0 + WEEK, W0 + WEEK + 1800, W1]) {
            view = weeklyAt(time);
            expect([view.closedBars, view.formingOpen, view.length]).toEqual([1, null, 1]);
        }
        view = weeklyAt(W1 + 1);
        expect([view.closedBars, view.formingOpen]).toEqual([1, W1]);
    });

    test('when the next week opens does not reach the week before it until it has opened', () => {
        // The second week ends at the next open anywhere from the twelfth bar to its full 168 hours (the 24th).
        const nexts = [W2, at(13), at(20), W1 + WEEK];
        for (const time of [W1 + 1, T, at(5, 17), at(11, 299), W2 - 1]) {
            const views = nexts.map((next) => snapshot(weeklyAt(time, weekly(next))));
            for (const view of views.slice(1)) expect(view).toEqual(views[0]);
        }
        // Once it has opened, it has: at the twelfth bar the second week is closed where the next opened there.
        expect(weeklyAt(W2, weekly(W2)).closedBars).toBe(2);
        expect(weeklyAt(W2, weekly(at(13))).closedBars).toBe(1);
    });

    test('a session saved over irregular weeks restores to the same weeks', () => {
        const prepared = prepareStory(weekly());
        const { timeline } = prepared;
        const weeks = companionOf(prepared, 'weekly').source;
        const shown = (playTime: number): unknown => {
            const cursor = weeks.cursor(0);
            cursor.seekTime(prepared.source.cursor(timeline.positionAt(playTime)).view.cursorTime);
            const { view } = cursor;
            return { closed: view.closedBars, forming: view.forming, bars: Array.from({ length: view.length }, (_, i) => view.bar(i)) };
        };
        const times: number[] = [];
        for (let time = 0; time <= timeline.duration; time += 7) times.push(time);
        for (let bar = Math.ceil(timeline.start); bar < timeline.end; bar++) {
            for (const into of [1e-7, 1e-3, 0.5]) times.push(timeline.timeOf(bar + into));
        }
        for (const time of times) {
            const session = replaySession(prepared, time, 2);
            const restored = restoreReplaySession(prepared, session);
            if (!restored.applies) throw new Error(`The session at ${time} does not apply`);
            expect(replaySession(prepared, restored.time, 2).time).toBe(session.time);
            expect(shown(restored.time)).toEqual(shown(time));
        }
        // The sweep passed the early close: before it the second week forms, after it the third.
        expect(new Set(times.map((time) => (shown(time) as { closed: number }).closed))).toEqual(new Set([1, 2]));
    });
});

/**
 * The story with everything after `time` changed: story bars not closed by then (each bar made again from changed
 * prices, as a whole bar along its path is not drawn on a companion), every companion bar and finer bar after it
 * rewritten with no agreement kept (`companionsRewrittenAfter`), and later fills.
 */
function changedAfter(story: TradeStory, time: number, seed = 1): TradeStory {
    const scale = (price: number): number => Math.round((price * 1.37 + 3) * 100) / 100;
    const scaled = (bar: StoryBar): StoryBar => [bar[0], scale(bar[1]), scale(bar[2]), scale(bar[3]), scale(bar[4]), bar[5] * 5 + 11];
    return parseTradeStory({
        ...story,
        bars: story.bars.map((bar) => (bar[0] + story.interval.seconds <= time ? bar : scaled(bar))),
        companions: companionsRewrittenAfter(story.companions, time, mulberry32(seed)),
        executions: story.executions.map((execution) =>
            execution.time > time ? { ...execution, price: scale(execution.price) } : execution
        )
    });
}
