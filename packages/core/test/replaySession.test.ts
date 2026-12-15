import { describe, expect, test } from 'bun:test';
import {
    parseReplaySession,
    parseTradeStory,
    prepareStory,
    REPLAY_SESSION_SPEED,
    ReplaySessionError,
    replaySession,
    restoreReplaySession,
    type PreparedStory,
    type StoryBar,
    type TradeStory
} from '../src/index';

const T = 1_704_205_800;
const at = (bar: number, seconds = 0): number => T + bar * 300 + seconds;

/** A long trade on 40 five-minute bars, each made of five minutes, entered on bar 20 and left on bar 30. */
function document(finer: boolean, changes: Record<string, unknown> = {}): TradeStory {
    const minutes: StoryBar[] = [];
    const bars: StoryBar[] = [];
    let close = 100;
    for (let i = 0; i < 40; i++) {
        const own: StoryBar[] = [];
        for (let k = 0; k < 5; k++) {
            const open = close;
            close = Math.round((open + Math.sin(i * 5 + k) * 0.3 + (i > 20 ? 0.05 : 0)) * 100) / 100;
            own.push([at(i, k * 60), open, Math.max(open, close) + 0.1, Math.min(open, close) - 0.1, close, 100]);
        }
        minutes.push(...own);
        bars.push([at(i), own[0]![1], Math.max(...own.map((bar) => bar[2])), Math.min(...own.map((bar) => bar[3])), close, 500]);
    }
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO' },
        interval: { seconds: 300 },
        timeZone: 'UTC',
        side: 'long',
        origin: 'system',
        bars,
        ...(finer ? { finerBars: { intervalSeconds: 60, bars: minutes } } : {}),
        executions: [
            { kind: 'entry', time: at(20, 90), price: bars[20]![4] },
            { kind: 'exit', time: at(30, 200), price: bars[30]![4] }
        ],
        privacy: 'shared',
        ...changes
    });
}

describe('a stored replay session', () => {
    test('reads back as itself, and refuses anything else, naming the field', () => {
        const session = { version: 1, time: at(12, 30), speed: 2 };
        expect(parseReplaySession(JSON.parse(JSON.stringify(session)))).toEqual(session);
        const refused = (value: unknown, message: string): void => {
            expect(() => parseReplaySession(value)).toThrow(ReplaySessionError);
            expect(() => parseReplaySession(value)).toThrow(message);
        };
        refused(null, 'session must be an object, got null');
        refused({ ...session, version: 2 }, 'session.version must be 1, the only version this library reads, got 2');
        refused({ ...session, playing: true }, 'session.playing is not a field of a replay session here');
        refused({ ...session, time: at(12) + 0.5 }, `session.time must be a whole number of seconds, got ${at(12) + 0.5}`);
        refused({ ...session, time: '12:30' }, 'session.time must be a finite number, got "12:30"');
        refused({ ...session, speed: 0 }, 'session.speed must be from 0.001 to 1000, got 0');
        refused({ ...session, speed: 1e-300 }, 'session.speed must be from 0.001 to 1000, got 1e-300');
        refused({ ...session, speed: 1e308 }, 'session.speed must be from 0.001 to 1000, got 1e+308');
        refused({ ...session, speed: -2 }, 'session.speed must be from 0.001 to 1000, got -2');
        for (const speed of [REPLAY_SESSION_SPEED.min, 0.25, 8, REPLAY_SESSION_SPEED.max]) {
            expect(parseReplaySession({ ...session, speed })).toEqual({ ...session, speed });
        }
        refused({ ...session, speed: Infinity }, 'session.speed must be a finite number, got Infinity');
        refused({ version: 1, time: at(1) }, 'session.speed must be a finite number, got nothing');
    });
});

/** Play times across a story's timeline: every 37 ms, and each chapter's start, end of play and hold. */
function playTimes(prepared: PreparedStory): number[] {
    const { timeline } = prepared;
    const times: number[] = [];
    for (let time = 0; time <= timeline.duration; time += 37) times.push(time);
    for (const [i] of timeline.chapters.entries()) {
        const start = timeline.chapterStart(i);
        times.push(start, start + timeline.playMs[i]!, start + timeline.playMs[i]! + timeline.holdMs[i]! / 2);
    }
    times.push(timeline.duration);
    return times;
}

describe('a replay session in a story', () => {
    for (const finer of [false, true]) {
        test(`restores to the earliest time at its cursor, and reads back the same (${finer ? 'finer bars' : 'path'})`, () => {
            const prepared = prepareStory(document(finer));
            const { timeline } = prepared;
            for (const time of playTimes(prepared)) {
                const session = replaySession(prepared, time, 2);
                const restored = restoreReplaySession(prepared, session);
                if (!restored.applies) throw new Error(`The session at ${time} does not apply`);
                expect(restored.speed).toBe(2);
                expect(restored.time).toBeLessThanOrEqual(time + 1e-6);
                expect(replaySession(prepared, restored.time, restored.speed)).toEqual(session);
                // Restored again, it stays.
                expect(restoreReplaySession(prepared, replaySession(prepared, restored.time, 2))).toEqual(restored);
                expect(timeline.positionAt(restored.time)).toBeLessThanOrEqual(timeline.positionAt(time) + 1e-9);
            }
        });
    }

    test("a chapter's hold restores to the moment the chapter reached its end", () => {
        const prepared = prepareStory(document(true));
        const { timeline } = prepared;
        const index = timeline.chapters.findIndex((chapter) => chapter.kind === 'entry');
        const reached = timeline.chapterStart(index) + timeline.playMs[index]!;
        const holding = reached + timeline.holdMs[index]! * 0.75;
        expect(timeline.positionAt(holding)).toBe(timeline.positionAt(reached));
        const restored = restoreReplaySession(prepared, replaySession(prepared, holding, 1));
        expect(restored).toEqual({ applies: true, time: timeline.timeOf(timeline.positionAt(reached)), speed: 1 });
        expect(restored.applies && restored.time).toBeLessThanOrEqual(reached);
    });

    test('a time no cursor stands at goes to the latest one before it', () => {
        const prepared = prepareStory(document(true));
        // Ninety seconds into bar 25: its first minute has closed and its second has not.
        const restored = restoreReplaySession(prepared, { version: 1, time: at(25, 90), speed: 1 });
        if (!restored.applies) throw new Error('The session does not apply');
        expect(replaySession(prepared, restored.time, 1)).toEqual({ version: 1, time: at(25, 60), speed: 1 });
    });

    test('survives the story made again with another storyboard over the same market', () => {
        const prepared = prepareStory(document(true));
        const own = prepareStory(
            document(true, {
                storyboard: {
                    chapters: [
                        { title: 'Before', caption: 'Before.', from: at(4), to: at(20), durationMs: 2500, pauseMs: 300 },
                        { title: 'Trade', caption: 'The trade.', from: at(20), to: at(31), barsPerSecond: 2 },
                        { title: 'After', caption: 'After.', from: at(31), to: at(40), durationMs: 900 }
                    ]
                }
            })
        );
        expect(own.timeline.duration).not.toBe(prepared.timeline.duration);
        let compared = 0;
        for (const time of playTimes(prepared)) {
            const session = replaySession(prepared, time, 0.5);
            const restored = restoreReplaySession(own, session);
            if (!restored.applies) continue;
            expect(replaySession(own, restored.time, 0.5)).toEqual(session);
            compared++;
        }
        expect(compared).toBeGreaterThan(100);
    });

    test('a time outside what the story plays does not apply, and says which side', () => {
        const prepared = prepareStory(document(false));
        const first = replaySession(prepared, 0, 1).time;
        const last = replaySession(prepared, prepared.timeline.duration, 1).time;
        expect(restoreReplaySession(prepared, { version: 1, time: first - 1, speed: 1 })).toEqual({
            applies: false,
            reason: 'before',
            first,
            last
        });
        expect(restoreReplaySession(prepared, { version: 1, time: last + 1, speed: 1 })).toEqual({
            applies: false,
            reason: 'after',
            first,
            last
        });
        expect(restoreReplaySession(prepared, { version: 1, time: first, speed: 1 })).toEqual({ applies: true, time: 0, speed: 1 });
        expect(() => replaySession(prepared, 0, 0)).toThrow("A replay session's speed must be from 0.001 to 1000, got 0");
        expect(() => replaySession(prepared, 0, 1001)).toThrow("A replay session's speed must be from 0.001 to 1000, got 1001");
    });

    for (const finer of [false, true]) {
        test(`a session at the open of a bar after a gap restores to that bar's start (${finer ? 'finer bars' : 'path'})`, () => {
            // Bar 25 opens an hour after bar 24 closes (a halt, or the next session).
            const gapped = document(finer);
            const shift = (row: StoryBar): StoryBar => (row[0] >= at(25) ? ([row[0] + 3600, ...row.slice(1)] as StoryBar) : row);
            const prepared = prepareStory(
                parseTradeStory({
                    ...gapped,
                    bars: gapped.bars.map(shift),
                    executions: gapped.executions.map((execution) =>
                        execution.time >= at(25) ? { ...execution, time: execution.time + 3600 } : execution
                    ),
                    ...(gapped.finerBars ? { finerBars: { ...gapped.finerBars, bars: gapped.finerBars.bars.map(shift) } } : {})
                })
            );
            const { timeline } = prepared;
            // Half a second into bar 25: along its path the cursor stands just past its open; from minutes, at bar 24's close.
            const playTime = timeline.timeOf(25 + 0.5 / 300);
            const saved = replaySession(prepared, playTime, 1);
            expect(saved.time).toBe(finer ? at(25) : at(25) + 3600);
            const restored = restoreReplaySession(prepared, saved);
            if (!restored.applies) throw new Error('The session does not apply');
            expect(replaySession(prepared, restored.time, 1)).toEqual(saved);
            expect(restored.time).toBeLessThanOrEqual(playTime);
            // At the bar's start: nothing of it played before, and so little of it that the bar has barely begun.
            expect(timeline.positionAt(restored.time)).toBeGreaterThanOrEqual(finer ? 24 : 25);
            expect(timeline.positionAt(restored.time)).toBeLessThan(25 + 1e-6);
        });
    }
});
