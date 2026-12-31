import {
    ReplayClock,
    restoreReplaySession,
    type PlayMs,
    type PreparedStory,
    type ReplaySession,
    type ReplayTimeline
} from '@tapeplot/core';
import { deepFreeze } from '@tapeplot/core/internal';
import { ReplayDriver } from '@tapeplot/web';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';

/** How a `StoryPlayer` is laid out: `full`, `embedded` or `preview` (see `StoryPlayerProps.layout`). */
export type StoryLayout = 'full' | 'embedded' | 'preview';

/** The subset of `StoryPlayerProps` read by `usePlayback`. */
export interface PlaybackProps {
    layout?: StoryLayout;
    autoPlay?: boolean;
    driver?: ReplayDriver;
    time?: PlayMs;
    playing?: boolean;
    onSeek?: (playMs: PlayMs) => void;
    onPlayingChange?: (playing: boolean) => void;
    speed?: number;
    onSpeedChange?: (speed: number) => void;
    initialSession?: ReplaySession;
    reducedMotion?: boolean | null;
}

/** What the controls do, whoever owns the clock. */
export interface Playback {
    time: number;
    playing: boolean;
    reducedMotion: boolean;
    speed: number;
    /** The clock played on, the player's own or the shared driver's; null with a controlled time and in a preview. */
    clock: ReplayClock | null;
    /** Whether the time is the clock's (or the host's) yet, rather than the one the player opens with while its clock is made. */
    ready: boolean;
    seek(time: number): void;
    setPlaying(playing: boolean): void;
    setSpeed(speed: number): void;
}

/**
 * Where a clock the player makes opens: at `time`, at the session's `speed` when one was restored, and playing or
 * paused. A blind replay opens its storyboard again from the start, and the ordinary one at the decision once the
 * viewer has called.
 */
export interface Opening {
    readonly time: number;
    readonly speed?: number;
    readonly play: boolean;
}

/** The speeds the speed control steps through. */
export const STORY_SPEEDS: readonly number[] = /* @__PURE__ */ deepFreeze([0.5, 1, 2, 4]);

/** "0.5×", "2×": a speed as the control writes it. */
export function speedLabel(speed: number): string {
    return `${speed}×`;
}

/**
 * The speed one step from `speed` through `STORY_SPEEDS`, up (1) or down (-1): the next listed speed beyond it, which
 * for a speed between two listed ones is the nearer listed speed that way. At either end it stays, unless `wrap`, when it
 * goes round to the other end, as the speed control does.
 */
export function stepSpeed(speed: number, direction: 1 | -1, wrap = false): number {
    if (!(speed > 0 && speed < Infinity)) throw new Error(`A replay's speed must be a positive number, got ${speed}`);
    const next =
        direction > 0 ? STORY_SPEEDS.find((listed) => listed > speed) : [...STORY_SPEEDS].reverse().find((listed) => listed < speed);
    if (next !== undefined) return next;
    if (!wrap) return speed;
    return direction > 0 ? STORY_SPEEDS[0]! : STORY_SPEEDS.at(-1)!;
}

/** The step a key changes the speed by: `>` faster and `<` slower; null for any other key. */
export function speedKey(key: string): 1 | -1 | null {
    return key === '>' ? 1 : key === '<' ? -1 : null;
}

/** "0:07" from milliseconds. */
export function formatClock(ms: number): string {
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Shift and the left arrow go to the chapter before once this far into a chapter or less. */
const CHAPTER_RESTART_MS = 800;

function arrowTarget(direction: -1 | 1, shift: boolean, time: number, timeline: ReplayTimeline): number {
    if (!shift) return timeline.stepTime(time, direction);
    const chapter = timeline.chapterAt(time);
    if (direction < 0) {
        // Back to this chapter's start, or the one before when already near it.
        const target = time - timeline.chapterStart(chapter) > CHAPTER_RESTART_MS || chapter === 0 ? chapter : chapter - 1;
        return timeline.chapterStart(target);
    }
    return chapter + 1 < timeline.chapters.length ? timeline.chapterStart(chapter + 1) : timeline.duration;
}

/** Where a time goes when one of the player's keys is pressed; null for a key the player does not use. */
export function keyTarget(key: string, shift: boolean, time: number, timeline: ReplayTimeline): number | 'toggle' | null {
    switch (key) {
        case ' ':
        case 'k':
            return 'toggle';
        case 'ArrowLeft':
            return arrowTarget(-1, shift, time, timeline);
        case 'ArrowRight':
            return arrowTarget(1, shift, time, timeline);
        case 'Home':
            return 0;
        case 'End':
            return timeline.duration;
        default: {
            const digit = /^[1-9]$/.test(key) ? Number(key) - 1 : -1;
            return digit >= 0 && digit < timeline.chapters.length ? timeline.chapterStart(digit) : null;
        }
    }
}

/** Handles keyboard transport and speed shortcuts on the player section. */
export function handleStoryKeyDown(
    event: KeyboardEvent<HTMLElement>,
    layout: StoryLayout,
    playback: Playback,
    timeline: ReplayTimeline
): void {
    if (layout === 'preview' || event.altKey || event.ctrlKey || event.metaKey) return;
    // A focused button already answers Space and Enter itself.
    if ((event.key === ' ' || event.key === 'Enter') && event.target instanceof Element && event.target.tagName === 'BUTTON') return;
    const step = speedKey(event.key);
    if (step !== null) {
        event.preventDefault();
        const next = stepSpeed(playback.speed, step);
        if (next !== playback.speed) playback.setSpeed(next);
        return;
    }
    const target = keyTarget(event.key, event.shiftKey, playback.time, timeline);
    if (target === null) return;
    event.preventDefault();
    if (target === 'toggle') {
        playback.setPlaying(!playback.playing);
        return;
    }
    if (playback.playing) playback.setPlaying(false);
    playback.seek(target);
}

interface DriverFrame {
    time: number;
    playing: boolean;
    reducedMotion: boolean;
    speed: number;
    from: ReplayDriver | null;
}

interface StartConfig {
    autoPlay: boolean;
    reducedMotion: boolean | null;
    speed: number;
    opening: Opening | null;
    hostSpeed: number | undefined;
    onSpeedChange: ((speed: number) => void) | undefined;
}

function clockOwner(shared: ReplayDriver | undefined, isControlled: boolean, still: boolean): 'driver' | 'time' | 'preview' | null {
    if (shared) return 'driver';
    if (isControlled) return 'time';
    if (still) return 'preview';
    return null;
}

function applyOpening(made: ReplayDriver, start: StartConfig, askedSpeedFor: MutableRefObject<Opening | null>): void {
    const { opening } = start;
    if (!opening) return;
    // Where the session was, at its speed: the host's speed is the host's to change, asked once for a session
    // (StrictMode makes the clock twice).
    made.seek(opening.time);
    const { speed } = opening;
    if (speed === undefined) return;
    if (start.hostSpeed === undefined) {
        made.setSpeed(speed);
        return;
    }
    if (speed !== start.hostSpeed && askedSpeedFor.current !== opening) {
        askedSpeedFor.current = opening;
        start.onSpeedChange?.(speed);
    }
}

function buildDriverPlayback(
    driver: ReplayDriver | null,
    shared: ReplayDriver | undefined,
    frame: DriverFrame,
    opening: Opening | null,
    hostSpeed: number | undefined
): Omit<Playback, 'setSpeed'> {
    // Until the clock is read, where it opens: never a time left from another storyboard's clock.
    const ready = driver !== null && frame.from === driver;
    const openTime = opening ? opening.time : 0;
    return {
        time: ready || shared ? frame.time : openTime,
        playing: ready && frame.playing,
        reducedMotion: frame.reducedMotion,
        speed: hostSpeed ?? frame.speed,
        clock: driver ? driver.clock : null,
        ready,
        seek: (time) => driver?.seek(time),
        setPlaying: (playing) => {
            if (!driver) return;
            if (playing) driver.play();
            else driver.pause();
        }
    };
}

/**
 * The play time a player draws through `timeline`, and its controls: its own clock, a shared one, or the host's. Its own
 * clock opens at `blindOpening` when the story plays blind (null: at the start, playing with `autoPlay`), where the
 * session given opens it otherwise (undefined), and is made again when `timeline` changes.
 */
export function usePlayback(
    props: PlaybackProps,
    prepared: PreparedStory,
    timeline: ReplayTimeline,
    blindOpening: Opening | null | undefined
): Playback {
    const { driver: shared, time: controlled, onSeek, onPlayingChange, speed: hostSpeed, onSpeedChange, initialSession } = props;
    const isControlled = controlled !== undefined;
    const still = props.layout === 'preview';
    const owner = clockOwner(shared, isControlled, still);
    const blind = blindOpening !== undefined;
    // A blind replay neither restores a session nor reports one before the call (see `StoryPlayerProps.blind`).
    const restored = useMemo(
        () => (blind ? null : restoreSession(prepared, initialSession, owner)),
        [prepared, initialSession, owner, blind]
    );
    const sessionOpening = useMemo((): Opening | null => (restored ? { ...restored, play: false } : null), [restored]);
    const opening = blind ? blindOpening : sessionOpening;
    // The player's own clock and the storyboard it was made for: one left from the story before is not this story's.
    const [ownClock, setOwn] = useState<{ driver: ReplayDriver; timeline: ReplayTimeline } | null>(null);
    const own = ownClock && ownClock.timeline === timeline ? ownClock.driver : null;
    const driver = shared ?? own;
    // The frame last read from a clock, and the clock it was read from; until then, where the player opens.
    const [frame, setFrame] = useState<DriverFrame>(() => ({
        time: opening?.time ?? 0,
        playing: false,
        reducedMotion: false,
        speed: opening?.speed ?? 1,
        from: null
    }));
    // The speed the player keeps itself with a controlled time and no controlled speed.
    const [kept, setKept] = useState(1);
    const reducedMotionSetting = props.reducedMotion ?? null;
    // Read when the clock is made: whether it starts playing, the motion it starts with (changes follow below), and the
    // speed it plays at, which carries over to the clock made for another story.
    const start = useRef<StartConfig>({
        autoPlay: Boolean(props.autoPlay),
        reducedMotion: reducedMotionSetting,
        speed: 1,
        opening,
        hostSpeed,
        onSpeedChange
    });
    start.current = {
        autoPlay: Boolean(props.autoPlay),
        reducedMotion: reducedMotionSetting,
        speed: hostSpeed ?? (own ? own.clock.speed : start.current.speed),
        opening,
        hostSpeed,
        onSpeedChange
    };

    // The opening whose speed was asked of the host.
    const askedSpeedFor = useRef<Opening | null>(null);
    // The player's own clock, made when nothing else gives the time, again only for another storyboard, and disposed
    // with the player.
    useEffect(() => {
        if (shared || isControlled || still) return;
        const made = new ReplayDriver(new ReplayClock(timeline.duration), {
            chapterEnd: (time) => timeline.timeOf(timeline.positionAt(time, true)),
            reducedMotion: start.current.reducedMotion
        });
        made.setSpeed(start.current.speed);
        applyOpening(made, start.current, askedSpeedFor);
        setOwn({ driver: made, timeline });
        if (start.current.opening ? start.current.opening.play : start.current.autoPlay) made.play();
        return () => {
            made.dispose();
            setOwn(null);
        };
    }, [timeline, shared, isControlled, still]);

    useEffect(() => {
        if (own && props.reducedMotion !== undefined) own.setReducedMotion(props.reducedMotion);
    }, [own, props.reducedMotion]);

    // A speed the host controls is the clock's, the shared one's too.
    useEffect(() => {
        if (driver && hostSpeed !== undefined && driver.clock.speed !== hostSpeed) driver.setSpeed(hostSpeed);
    }, [driver, hostSpeed]);

    useEffect(() => {
        if (!driver) return;
        const read = (): void => setFrame({ ...driver.current(), speed: driver.clock.speed, from: driver });
        read();
        return driver.subscribe(read);
    }, [driver]);

    const setSpeed = (next: number): void => {
        onSpeedChange?.(next);
        if (hostSpeed !== undefined) return;
        if (isControlled) setKept(next);
        else driver?.setSpeed(next);
    };
    if (still) {
        return {
            time: timeline.duration,
            playing: false,
            reducedMotion: false,
            speed: 1,
            clock: null,
            ready: true,
            seek: noControl,
            setPlaying: noControl,
            setSpeed: noControl
        };
    }
    if (isControlled) {
        return {
            time: controlled,
            playing: Boolean(props.playing),
            reducedMotion: Boolean(props.reducedMotion),
            speed: hostSpeed ?? kept,
            clock: null,
            ready: true,
            seek: (time) => onSeek?.(time),
            setPlaying: (playing) => onPlayingChange?.(playing),
            setSpeed
        };
    }
    return { ...buildDriverPlayback(driver, shared, frame, opening, hostSpeed), setSpeed };
}

/**
 * The opening a session gives a story's own clock; null without one. Throws for a session where the clock is not the
 * player's (`owner` says whose it is), and for one that does not apply to the story.
 */
function restoreSession(
    prepared: PreparedStory,
    session: ReplaySession | undefined,
    owner: 'driver' | 'time' | 'preview' | null
): { time: number; speed: number } | null {
    if (session === undefined) return null;
    if (owner !== null) {
        const whose =
            owner === 'driver'
                ? "a shared driver, whose clock is the host's: restore it with restoreReplaySession, " +
                  'then driver.seek and driver.setSpeed'
                : owner === 'time'
                  ? "a controlled time, which is the host's: restore it with restoreReplaySession"
                  : 'a preview, which is a still picture';
        throw new Error(`StoryPlayer: initialSession cannot be used with ${whose}`);
    }
    const restored = restoreReplaySession(prepared, session);
    if (!restored.applies) {
        throw new Error(
            `StoryPlayer: initialSession at ${session.time} does not apply to this story, ` +
                `being ${restored.reason} what it plays (${restored.first} to ${restored.last}); ` +
                'check a stored session with restoreReplaySession first'
        );
    }
    return { time: restored.time, speed: restored.speed };
}

const noControl = (): void => {
    throw new Error('A preview is a still picture and has no controls');
};

/**
 * What the live region says: the chapter and what shows under the chart, each time the chapter changes, and its
 * caption when it is told; nothing for each bar.
 */
export function useChapterAnnouncement(
    chapter: number,
    caption: string,
    timeline: ReplayTimeline,
    active: boolean,
    setText: (text: string) => void
): void {
    const said = useRef<number | null>(null);
    useEffect(() => {
        if (!active) return;
        const previous = said.current;
        said.current = chapter;
        // The chapter the player opens on is on screen already; only changes are announced.
        if (previous === null) return;
        const entry = timeline.chapters[chapter]!;
        const heading = `Chapter ${chapter + 1} of ${timeline.chapters.length}: ${entry.title}.`;
        if (previous !== chapter) setText(caption === '' ? heading : `${heading} ${caption}`);
        else if (caption === entry.caption && caption !== '') setText(caption);
    }, [chapter, caption, timeline, active, setText]);
}

/** Has the live region say `words(value)` each time `value` changes; the value the player opens with is on screen already. */
export function useChangeAnnouncement<T>(value: T, active: boolean, setText: (text: string) => void, words: (value: T) => string): void {
    const said = useRef<{ value: T } | null>(null);
    const describe = useRef(words);
    describe.current = words;
    useEffect(() => {
        if (!active) return;
        const previous = said.current;
        said.current = { value };
        if (previous !== null && !Object.is(previous.value, value)) setText(describe.current(value));
    }, [value, active, setText]);
}
