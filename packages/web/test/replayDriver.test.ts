import { describe, expect, test } from 'bun:test';
import { ReplayClock, ReplayTimeline, type ReplayChapter } from '@tapeplot/core';
import { ReplayDriver, type ReplayDriverHost, type ReplayFrameTime } from '../src/index';

/** A page with a clock that moves only when told, frames that run only when flushed, and a visibility and motion preference to set. */
class FakePage {
    now = 0;
    private next = 1;
    readonly frames = new Map<number, () => void>();
    visibilityState: DocumentVisibilityState = 'visible';
    readonly listeners = new Map<string, Set<() => void>>();
    readonly query = { matches: false, listeners: new Set<() => void>() };

    host(): ReplayDriverHost {
        const listeners = this.listeners;
        const query = this.query;
        const add = (type: string, listener: () => void) => {
            const set = listeners.get(type) ?? new Set();
            set.add(listener);
            listeners.set(type, set);
        };
        // Read through the page itself, so a test that changes them is seen at once.
        const visible = (): DocumentVisibilityState => this.visibilityState;
        return {
            now: () => this.now,
            requestFrame: (callback) => {
                const handle = this.next++;
                this.frames.set(handle, callback);
                return handle;
            },
            cancelFrame: (handle) => {
                this.frames.delete(handle);
            },
            document: {
                get visibilityState() {
                    return visible();
                },
                addEventListener: (type, listener) => add(type, listener),
                removeEventListener: (type, listener) => {
                    listeners.get(type)?.delete(listener);
                }
            },
            reducedMotionQuery: {
                get matches() {
                    return query.matches;
                },
                addEventListener: (_type, listener) => {
                    query.listeners.add(listener);
                },
                removeEventListener: (_type, listener) => {
                    query.listeners.delete(listener);
                }
            }
        };
    }

    /** Moves the time on and runs the frames that were asked for, as a browser does at its next paint. */
    advance(ms: number): void {
        this.now += ms;
        const due = [...this.frames.values()];
        this.frames.clear();
        for (const callback of due) callback();
    }

    setHidden(hidden: boolean): void {
        this.visibilityState = hidden ? 'hidden' : 'visible';
        for (const listener of this.listeners.get('visibilitychange') ?? []) listener();
    }

    listening(): number {
        return [...this.listeners.values()].reduce((count, set) => count + set.size, 0) + this.query.listeners.size;
    }
}

let page: FakePage;

const chapters: ReplayChapter[] = [
    { title: 'One', caption: '', from: 0, to: 10, pace: { durationMs: 1000 }, pauseMs: 500, camera: { span: 20, room: 2 } },
    { title: 'Two', caption: '', from: 10, to: 20, pace: { durationMs: 2000 }, camera: { span: 20, room: 2 } }
];
const timeline = new ReplayTimeline(chapters);

function driver(options: { reducedMotion?: boolean | null } = {}): { driver: ReplayDriver; frames: ReplayFrameTime[] } {
    page = new FakePage();
    const made = new ReplayDriver(new ReplayClock(timeline.duration), {
        host: page.host(),
        chapterEnd: (time) => timeline.timeOf(timeline.positionAt(time, true)),
        ...options
    });
    const frames: ReplayFrameTime[] = [];
    made.subscribe((frame) => frames.push(frame));
    return { driver: made, frames };
}

describe('the replay driver', () => {
    test('asks for animation frames only while playing, and plays to the end in the storyboard time', () => {
        const { driver: playback, frames } = driver();
        expect(playback.scheduled).toBe(false);
        playback.play();
        expect(playback.scheduled).toBe(true);
        let ticks = 0;
        while (playback.clock.playing && ticks < 1000) {
            page.advance(16);
            ticks++;
        }
        // 3.5 seconds of storyboard at 16 ms a frame: the end is reached on the frame after 3,500 ms.
        expect(page.now).toBe(3504);
        expect(playback.scheduled).toBe(false);
        expect(frames[frames.length - 1]).toEqual({ time: 3500, playing: false, reducedMotion: false });
        const drawn = frames.filter((frame) => frame.playing).length;
        expect(drawn).toBe(ticks);
    });

    test('pause holds the frame, and a hidden page pauses play until it is shown again', () => {
        const { driver: playback, frames } = driver();
        playback.play();
        page.advance(100);
        playback.pause();
        expect(playback.scheduled).toBe(false);
        page.advance(1000);
        expect(playback.current().time).toBe(100);
        playback.play();
        page.advance(100);
        page.setHidden(true);
        expect(playback.clock.playing).toBe(false);
        expect(playback.scheduled).toBe(false);
        page.advance(5000);
        expect(playback.current().time).toBe(200);
        page.setHidden(false);
        expect(playback.clock.playing).toBe(true);
        expect(playback.scheduled).toBe(true);
        page.advance(50);
        expect(frames[frames.length - 1]!.time).toBe(250);
    });

    test('with reduced motion, play goes from one chapter end to the next and pausing keeps that frame', () => {
        const { driver: playback, frames } = driver();
        page.query.matches = true;
        for (const listener of page.query.listeners) listener();
        expect(playback.reducedMotion).toBe(true);
        playback.play();
        page.advance(16);
        // Chapter one ends at 1,000 ms: its end is shown from the moment play starts.
        expect(frames[frames.length - 1]).toEqual({ time: 1000, playing: true, reducedMotion: true });
        page.advance(1600);
        expect(frames[frames.length - 1]!.time).toBe(3500);
        playback.pause();
        expect(playback.current()).toEqual({ time: 3500, playing: false, reducedMotion: true });
        // The host's override wins over the page.
        playback.setReducedMotion(false);
        expect(playback.reducedMotion).toBe(false);
    });

    test('dispose leaves no frame scheduled and nothing listened to, and every call after it throws', () => {
        const { driver: playback } = driver();
        expect(page.listening()).toBe(2);
        playback.play();
        expect(page.frames.size).toBe(1);
        playback.dispose();
        expect(page.frames.size).toBe(0);
        expect(playback.scheduled).toBe(false);
        expect(page.listening()).toBe(0);
        page.advance(16);
        expect(page.frames.size).toBe(0);
        expect(() => playback.play()).toThrow('This replay driver has been disposed');
        // The clock it drove goes on being usable by anything else, and wakes nothing of the disposed driver.
        playback.clock.seek(10, page.now);
        expect(page.frames.size).toBe(0);
    });
});
