import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    ReplayClock,
    replaySession,
    restoreReplaySession,
    type PreparedStory,
    type ReplaySession,
    type StoryBar
} from '@tapeplot/core';
import { darkTheme, ReplayDriver, type ReplayDriverHost } from '@tapeplot/web';
import { act, StrictMode, type ReactNode } from 'react';
import { StoryPlayer, type StoryPlayerProps } from '../../src/index';
import { SESSION_REPORT_MS } from '../../src/storySession';
import { Boundary, boundaryMessage, fakeFactory, mount, outside } from './harness';

const START = 1_704_205_800;
const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

function story(start = START): PreparedStory {
    const at = (bar: number, seconds = 0): number => start + bar * 300 + seconds;
    const bars: StoryBar[] = Array.from({ length: 30 }, (_, i) => {
        const base = i < 15 ? 100 + (i % 3) * 0.2 : 100 + (i - 14) * 0.3;
        return [at(i), base, base + 0.4, base - 0.3, base + 0.1, 1000 + i];
    });
    return prepareStory(
        parseTradeStory({
            version: 1,
            instrument: { label: 'DEMO' },
            interval: { seconds: 300, label: '5m' },
            timeZone: 'UTC',
            side: 'long',
            origin: 'system',
            bars,
            executions: [
                { kind: 'entry', time: at(16, 60), price: 100.6 },
                { kind: 'exit', time: at(22, 120), price: 102.5 }
            ],
            privacy: 'shared'
        })
    );
}

const prepared = story();
const { timeline } = prepared;

/** A driver on a page whose clock and frames the test moves by hand. */
function handDriver(): { driver: ReplayDriver; advance: (ms: number) => void } {
    let now = 0;
    let pending: (() => void)[] = [];
    const host: Partial<ReplayDriverHost> = {
        now: () => now,
        requestFrame: (callback) => {
            pending.push(callback);
            return pending.length;
        },
        cancelFrame: () => {
            pending = [];
        },
        document: null,
        reducedMotionQuery: null
    };
    const driver = new ReplayDriver(new ReplayClock(timeline.duration), { host });
    return {
        driver,
        advance: (ms) => {
            now += ms;
            setSystemTime(new Date(Date.UTC(2026, 0, 1) + now));
            const frames = pending;
            pending = [];
            for (const frame of frames) frame();
        }
    };
}

afterEach(() => setSystemTime());

function key(region: HTMLElement, name: string): void {
    act(() => {
        region.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    });
}

const section = (container: HTMLElement): HTMLElement => container.querySelector<HTMLElement>('section')!;

describe('a replay session in the story player', () => {
    test('opens paused where the session was, at its speed, ignoring autoPlay, and reports nothing until it changes', async () => {
        const session = replaySession(prepared, timeline.timeOf(20.5), 2);
        const restored = restoreReplaySession(prepared, session);
        if (!restored.applies) throw new Error('The session does not apply');
        const reported: ReplaySession[] = [];
        const frames: number[] = [];
        const view = await mount(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                autoPlay
                initialSession={session}
                onSession={(next) => reported.push(next)}
                onFrame={(frame) => frames.push(frame.time)}
                createViewport={fakeFactory().create}
            />
        );
        const region = section(view.container);
        // Every frame drawn is at the session: none at the start before the clock was made.
        expect(new Set(frames)).toEqual(new Set([restored.time]));
        expect(region.querySelector('button[aria-label="Play"]')).not.toBeNull();
        expect(region.querySelector('button[aria-label^="Speed"]')!.textContent).toBe('2×');
        expect(reported).toEqual([]);
        // A step is a change: reported at once.
        key(region, 'ArrowRight');
        expect(reported).toEqual([replaySession(prepared, timeline.stepTime(restored.time, 1), 2)]);
        // So is a speed change, paused or not.
        key(region, '>');
        expect(reported.at(-1)).toEqual({ ...reported[0]!, speed: 4 });
        expect(reported).toHaveLength(2);
        await view.unmount();
        // Nothing changed since the last report: nothing more on leaving.
        expect(reported).toHaveLength(2);
    });

    test('with a controlled speed, the session’s speed goes to the host', async () => {
        const asked: number[] = [];
        const view = await mount(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                speed={1}
                onSpeedChange={(speed) => asked.push(speed)}
                initialSession={replaySession(prepared, timeline.timeOf(10), 0.5)}
                createViewport={fakeFactory().create}
            />
        );
        expect(asked).toEqual([0.5]);
        await view.unmount();
    });

    test('under StrictMode, a controlled speed is asked once for the session the player opens on', async () => {
        const asked: number[] = [];
        const view = await mount(
            <StrictMode>
                <StoryPlayer
                    story={prepared}
                    theme={darkTheme}
                    speed={1}
                    onSpeedChange={(speed) => asked.push(speed)}
                    initialSession={replaySession(prepared, timeline.timeOf(10), 0.5)}
                    createViewport={fakeFactory().create}
                />
            </StrictMode>
        );
        expect(asked).toEqual([0.5]);
        await view.unmount();
    });

    test("a story's sessions go only to the onSession given with it, when the host switches both in one render", async () => {
        setSystemTime(new Date(Date.UTC(2026, 0, 1)));
        const other = story(START + 7 * 86_400);
        const saved: [string, ReplaySession][] = [];
        const save = (id: string) => (session: ReplaySession) => saved.push([id, session]);
        const factory = fakeFactory();
        const controlled = (shown: PreparedStory, time: number, id: string): ReactNode => (
            <StoryPlayer story={shown} theme={darkTheme} time={time} playing onSession={save(id)} createViewport={factory.create} />
        );
        const view = await mount(controlled(prepared, 0, 'A'));
        // Played on by the host for under two seconds of wall clock: not reported yet.
        await view.render(controlled(prepared, 3000, 'A'));
        expect(saved).toEqual([]);
        // Another story, its callback and its time in one render: A's last session to A's callback, nothing to B's.
        await view.render(controlled(other, 500, 'B'));
        expect(view.caught).toEqual([]);
        expect(saved).toEqual([['A', replaySession(prepared, 3000, 1)]]);
        // B played on, then left: its session to B's callback.
        await view.render(controlled(other, 900, 'B'));
        await view.unmount();
        expect(saved).toEqual([
            ['A', replaySession(prepared, 3000, 1)],
            ['B', replaySession(other, 900, 1)]
        ]);
    });

    test('on its own clock, another story opens at its own place: nothing of the story before reaches its sessions', async () => {
        const other = story(START + 7 * 86_400);
        const saved: [string, ReplaySession][] = [];
        const save = (id: string) => (session: ReplaySession) => saved.push([id, session]);
        const factory = fakeFactory();
        const view = await mount(<StoryPlayer story={prepared} theme={darkTheme} onSession={save('A')} createViewport={factory.create} />);
        key(section(view.container), 'End');
        const end = replaySession(prepared, timeline.duration, 1);
        expect(saved).toEqual([['A', end]]);
        const opening = replaySession(other, other.timeline.timeOf(12), 1);
        await view.render(
            <StoryPlayer story={other} theme={darkTheme} initialSession={opening} onSession={save('B')} createViewport={factory.create} />
        );
        // B opens where its session was, unreported; a step goes from there.
        expect(saved).toEqual([['A', end]]);
        key(section(view.container), 'ArrowRight');
        const restored = restoreReplaySession(other, opening);
        if (!restored.applies) throw new Error('The session does not apply');
        expect(saved).toEqual([
            ['A', end],
            ['B', replaySession(other, other.timeline.stepTime(restored.time, 1), 1)]
        ]);
        await view.unmount();
        expect(saved).toHaveLength(2);
    });

    test('while playing, reports at most every two seconds, at once for a seek, and on pause, pagehide and leaving', async () => {
        const { driver, advance } = handDriver();
        setSystemTime(new Date(Date.UTC(2026, 0, 1)));
        const reported: ReplaySession[] = [];
        const view = await mount(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                driver={driver}
                onSession={(next) => reported.push(next)}
                createViewport={fakeFactory().create}
            />
        );
        await outside(() => driver.play());
        expect(reported).toEqual([]);
        let played = 0;
        while (played < SESSION_REPORT_MS - 200) {
            await outside(() => advance(100));
            played += 100;
        }
        // Time has passed and the session moved, but under two seconds since the player opened.
        expect(replaySession(prepared, driver.current().time, 1)).not.toEqual(replaySession(prepared, 0, 1));
        expect(reported).toEqual([]);
        await outside(() => advance(300));
        expect(reported).toEqual([replaySession(prepared, driver.current().time, 1)]);
        await outside(() => advance(500));
        expect(reported).toHaveLength(1);
        // A seek while playing is reported at once.
        await outside(() => driver.seek(timeline.timeOf(25)));
        expect(reported.at(-1)).toEqual(replaySession(prepared, timeline.timeOf(25), 1));
        // pagehide with the session moved on since: reported.
        await outside(() => advance(400));
        await outside(() => {
            window.dispatchEvent(new window.Event('pagehide'));
        });
        expect(reported.at(-1)).toEqual(replaySession(prepared, driver.current().time, 1));
        const afterPagehide = reported.length;
        // Pausing comes to rest: reported if it moved.
        await outside(() => advance(300));
        await outside(() => driver.pause());
        expect(reported).toHaveLength(afterPagehide + 1);
        // A seek while paused is reported at once, so leaving has nothing more to report.
        await outside(() => driver.seek(timeline.timeOf(28)));
        expect(reported.at(-1)).toEqual(replaySession(prepared, timeline.timeOf(28), 1));
        const beforeLeaving = reported.length;
        await view.unmount();
        expect(reported).toHaveLength(beforeLeaving);
        driver.dispose();
    });

    test('reports on leaving a session not yet reported', async () => {
        const { driver, advance } = handDriver();
        setSystemTime(new Date(Date.UTC(2026, 0, 1)));
        const reported: ReplaySession[] = [];
        const view = await mount(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                driver={driver}
                onSession={(next) => reported.push(next)}
                createViewport={fakeFactory().create}
            />
        );
        await outside(() => driver.play());
        await outside(() => advance(500));
        expect(reported).toEqual([]);
        await view.unmount();
        expect(reported).toEqual([replaySession(prepared, driver.current().time, 1)]);
        driver.dispose();
    });

    test('refuses a session that does not apply, and one where the clock is not the player’s', async () => {
        const cases: [Partial<StoryPlayerProps>, string][] = [
            [
                { initialSession: { version: 1, time: START - 3600, speed: 1 } },
                `StoryPlayer: initialSession at ${START - 3600} does not apply to this story, being before what it plays`
            ],
            [
                { initialSession: { version: 1, time: at(5), speed: 1 }, time: 0 },
                'StoryPlayer: initialSession cannot be used with a controlled time'
            ],
            [
                { initialSession: { version: 1, time: at(5), speed: 1 }, layout: 'preview' },
                'StoryPlayer: initialSession cannot be used with a preview'
            ]
        ];
        const { driver } = handDriver();
        cases.push([
            { initialSession: { version: 1, time: at(5), speed: 1 }, driver },
            'StoryPlayer: initialSession cannot be used with a shared driver'
        ]);
        for (const [props, message] of cases) {
            const view = await mount(
                <Boundary>
                    <StoryPlayer story={prepared} theme={darkTheme} createViewport={fakeFactory().create} {...props} />
                </Boundary>
            );
            expect(boundaryMessage(view.container)).toStartWith(message);
            await view.unmount();
        }
        driver.dispose();
    });
});
