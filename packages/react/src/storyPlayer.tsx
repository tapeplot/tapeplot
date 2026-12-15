import {
    chapterCaption,
    prepareStory,
    ReplayClock,
    restoreReplaySession,
    storyCallText,
    storyDecision,
    type ReplaySession,
    type StoryCall,
    type StoryDecision,
    type LiveResult,
    type PlayMs,
    type PreparedStory,
    type ReplayTimeline,
    type TradeStory
} from '@tapeplot/core';
import { STORY_CALLS, deepFreeze, formatDuration, sameBox, sameBoxes } from '@tapeplot/core/internal';
import {
    AXIS_FONT_FAMILY,
    BlindStoryChart,
    decisionCardFits,
    decisionCardPlacement,
    ReplayDriver,
    STORY_CHROME,
    STORY_FONT_FAMILY,
    STORY_CARD,
    StoryChart,
    type BlindFrame,
    type CanvasViewportHandle,
    type CanvasViewportOptions,
    type CardBox,
    type ChartTheme,
    type StoryFrame
} from '@tapeplot/web';
import {
    VISUALLY_HIDDEN,
    replayBehavior,
    resultHeadline,
    STORY_LAYOUT_SIZES,
    storyCardAvoid,
    storyHeaderText,
    storyKeepClearBoxes,
    storyPreviewText
} from '@tapeplot/web/internal';
import {
    Fragment,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type FocusEvent,
    type KeyboardEvent,
    type ReactNode,
    type RefObject
} from 'react';
import { ValueChip } from './chrome';
import { Chart, MainPane } from './components';
import { usePaneBoxes, useStackPoint, useViewport } from './hooks';
import { LinkedCharts } from './link';
import { useViewportChart } from './replayChart';
import { useSessionReports } from './storySession';
import { companionArrangement, companionRegionHeight, STORY_COMPANIONS, StoryCompanions, useElementSize } from './storyCompanions';

/** How a `StoryPlayer` is laid out: `full`, `embedded` or `preview` (see `StoryPlayerProps.layout`). */
export type StoryLayout = 'full' | 'embedded' | 'preview';

/** The props of `StoryPlayer`: the story, its theme and layout, and the clock it plays on. */
export interface StoryPlayerProps {
    /** A parsed story (`parseTradeStory`), or one made ready already (`prepareStory`). Compared by identity. */
    story: TradeStory | PreparedStory;
    theme: ChartTheme;
    /**
     * `full` (the default): result, chart, caption and the chapter strip with its controls. `embedded`, 800 by 500: the
     * same without the chapter chips. `preview`, 1200 by 630: a still picture for sharing, with the host's `attribution`.
     */
    layout?: StoryLayout;
    /** Starts playing on mount, on the player's own clock (not a shared `driver` or a controlled `time`). Defaults to false. */
    autoPlay?: boolean;
    /**
     * A clock shared by every player given it, so they play, pause, seek and change speed together. The host makes it as
     * long as the longest storyboard, starts it (`driver.play()`) and disposes of it; `autoPlay` and `reducedMotion` do
     * nothing with it.
     */
    driver?: ReplayDriver;
    /**
     * Controls the player: it draws this play time and plays nothing by itself, and its controls call `onSeek` and
     * `onPlayingChange` for the host to act on. Give `playing` with it to show the play button's state.
     */
    time?: PlayMs;
    playing?: boolean;
    /** Told the play time a control moves to: the slider, a step, a chapter or a key. */
    onSeek?: (playMs: PlayMs) => void;
    onPlayingChange?: (playing: boolean) => void;
    /**
     * Milliseconds of play for each millisecond passed, 1 being the storyboard's own pace. Without it the player keeps
     * its own speed, which its control steps through `STORY_SPEEDS`; with it the control and keys only call
     * `onSpeedChange`.
     */
    speed?: number;
    /** The speed the viewer chose with the speed control or its keys. */
    onSpeedChange?: (speed: number) => void;
    /**
     * Where the player opens: paused at the session's time and speed, ignoring `autoPlay` (with a controlled `speed` the
     * session's speed goes to `onSpeedChange`). Read on mount and for another story. Throws for a session that does not
     * apply to the story (check one with `restoreReplaySession`), and with a shared `driver`, a controlled `time` or a
     * preview, whose clock the host restores itself.
     */
    initialSession?: ReplaySession;
    /**
     * Hears where the replay stands, for the host to keep (the player stores nothing): when it comes to rest or is
     * changed by anything but time passing, at most every `SESSION_REPORT_MS` while it plays, and on unmount and
     * `pagehide`. Not called for the session it opens on, or in a preview.
     */
    onSession?: (session: ReplaySession) => void;
    /** Every frame drawn, for a host reading the position, the chapter or the result. Not called while a story plays blind. */
    onFrame?: (frame: StoryFrame) => void;
    /**
     * Plays the story as a quiz: up to the moment the trade was decided (`storyDecision`) with nothing of the trade shown,
     * then asks the viewer's call (long, short or pass) and plays on with the call beside the result. While blind it opens
     * at the start and calls neither `onSession` nor `onFrame`. It needs the player's own clock, so it throws with a
     * shared `driver`, a controlled `time` or a preview. See docs/sharing.md, "Playing a story blind".
     */
    blind?: boolean;
    /**
     * What a blind player does with a story that cannot be played blind (`storyDecision` is null): `refuse` (the
     * default) says so and shows nothing else; `play` plays it as usual.
     */
    blindFallback?: 'refuse' | 'play';
    /** Hears the viewer's call in a blind replay, and null when they play it blind again, which forgets the call. */
    onCall?: (call: StoryCall | null) => void;
    /**
     * Whether the story's companions show under its chart where the layout has room (`companionArrangement`). Without it
     * the player keeps its own state, shown at first; with it the transport row's control only calls
     * `onCompanionsShownChange`.
     */
    companionsShown?: boolean;
    onCompanionsShownChange?: (shown: boolean) => void;
    /** Bar slots in view in each companion, the forming bar's slot the last. Defaults to `COMPANION_BARS` (40). */
    companionBars?: number;
    /**
     * Overrides the page's `prefers-reduced-motion`; null (the default) follows the page. With reduced motion play moves
     * from chapter end to chapter end. A shared `driver` has its own setting (`driver.setReducedMotion`).
     */
    reducedMotion?: boolean | null;
    /** The host's name or mark, shown in the preview layout's corner. */
    attribution?: ReactNode;
    /** Makes the chart's viewport; tests pass a fake. */
    createViewport?: (options: CanvasViewportOptions) => CanvasViewportHandle;
    className?: string;
    style?: CSSProperties;
}

/** What the controls do, whoever owns the clock. */
interface Playback {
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

/** The speeds the speed control steps through. */
export const STORY_SPEEDS: readonly number[] = /* @__PURE__ */ deepFreeze([0.5, 1, 2, 4]);

/** "0.5×", "2×": a speed as the control writes it. */
function speedLabel(speed: number): string {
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

/** Where a time goes when one of the player's keys is pressed; null for a key the player does not use. */
export function keyTarget(key: string, shift: boolean, time: number, timeline: ReplayTimeline): number | 'toggle' | null {
    const chapter = timeline.chapterAt(time);
    switch (key) {
        case ' ':
        case 'k':
            return 'toggle';
        case 'ArrowLeft':
            if (!shift) return timeline.stepTime(time, -1);
            // Back to this chapter's start, or the one before when already near it.
            return timeline.chapterStart(
                time - timeline.chapterStart(chapter) > CHAPTER_RESTART_MS || chapter === 0 ? chapter : chapter - 1
            );
        case 'ArrowRight':
            if (!shift) return timeline.stepTime(time, 1);
            return chapter + 1 < timeline.chapters.length ? timeline.chapterStart(chapter + 1) : timeline.duration;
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

/** Shift and the left arrow go to the chapter before once this far into a chapter or less. */
const CHAPTER_RESTART_MS = 800;

/**
 * Where a clock the player makes opens: at `time`, at the session's `speed` when one was restored, and playing or
 * paused. A blind replay opens its storyboard again from the start, and the ordinary one at the decision once the
 * viewer has called.
 */
interface Opening {
    readonly time: number;
    readonly speed?: number;
    readonly play: boolean;
}

/**
 * The play time a player draws through `timeline`, and its controls: its own clock, a shared one, or the host's. Its own
 * clock opens at `blindOpening` when the story plays blind (null: at the start, playing with `autoPlay`), where the
 * session given opens it otherwise (undefined), and is made again when `timeline` changes.
 */
function usePlayback(
    props: StoryPlayerProps,
    prepared: PreparedStory,
    timeline: ReplayTimeline,
    blindOpening: Opening | null | undefined
): Playback {
    const { driver: shared, time: controlled, playing: controlledPlaying = false, onSeek, onPlayingChange, autoPlay = false } = props;
    const { speed: hostSpeed, onSpeedChange, initialSession } = props;
    const isControlled = controlled !== undefined;
    const still = props.layout === 'preview';
    const owner = shared ? 'driver' : isControlled ? 'time' : still ? 'preview' : null;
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
    const [frame, setFrame] = useState<{
        time: number;
        playing: boolean;
        reducedMotion: boolean;
        speed: number;
        from: ReplayDriver | null;
    }>(() => ({ time: opening?.time ?? 0, playing: false, reducedMotion: false, speed: opening?.speed ?? 1, from: null }));
    // The speed the player keeps itself with a controlled time and no controlled speed.
    const [kept, setKept] = useState(1);
    // Read when the clock is made: whether it starts playing, the motion it starts with (changes follow below), and the
    // speed it plays at, which carries over to the clock made for another story.
    const start = useRef({ autoPlay, reducedMotion: props.reducedMotion ?? null, speed: 1, opening, hostSpeed, onSpeedChange });
    start.current = {
        autoPlay,
        reducedMotion: props.reducedMotion ?? null,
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
        const opening = start.current.opening;
        if (opening) {
            // Where the session was, at its speed: the host's speed is the host's to change, asked once for a session
            // (StrictMode makes the clock twice).
            made.seek(opening.time);
            const speed = opening.speed;
            if (speed !== undefined) {
                if (start.current.hostSpeed === undefined) made.setSpeed(speed);
                else if (speed !== start.current.hostSpeed && askedSpeedFor.current !== opening) {
                    askedSpeedFor.current = opening;
                    start.current.onSpeedChange?.(speed);
                }
            }
        }
        setOwn({ driver: made, timeline });
        if (opening ? opening.play : start.current.autoPlay) made.play();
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
            playing: controlledPlaying,
            reducedMotion: props.reducedMotion ?? false,
            speed: hostSpeed ?? kept,
            clock: null,
            ready: true,
            seek: (time) => onSeek?.(time),
            setPlaying: (playing) => onPlayingChange?.(playing),
            setSpeed
        };
    }
    // Until the clock is read, where it opens: never a time left from another storyboard's clock.
    const ready = driver !== null && frame.from === driver;
    return {
        time: ready || shared ? frame.time : (opening?.time ?? 0),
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
        },
        setSpeed
    };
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
                ? "a shared driver, whose clock is the host's: restore it with restoreReplaySession, then driver.seek and driver.setSpeed"
                : owner === 'time'
                  ? "a controlled time, which is the host's: restore it with restoreReplaySession"
                  : 'a preview, which is a still picture';
        throw new Error(`StoryPlayer: initialSession cannot be used with ${whose}`);
    }
    const restored = restoreReplaySession(prepared, session);
    if (!restored.applies) {
        throw new Error(
            `StoryPlayer: initialSession at ${session.time} does not apply to this story, being ${restored.reason} what it plays (${restored.first} to ${restored.last}); check a stored session with restoreReplaySession first`
        );
    }
    return { time: restored.time, speed: restored.speed };
}

const noControl = (): void => {
    throw new Error('A preview is a still picture and has no controls');
};

/**
 * A trade story's player: the replay on a chart, the live result above it, the chapter's numbered caption under it,
 * and a strip of controls. It plays on its own clock, on a clock shared with other players (`driver`), or at a time the
 * host gives (`time`). See docs/story-player.md, "The player".
 */
export function StoryPlayer(props: StoryPlayerProps): ReactNode {
    const { story, theme, layout = 'full', blind = false, blindFallback = 'refuse' } = props;
    const prepared = useMemo(() => ('timeline' in story ? story : prepareStory(story)), [story]);
    const decision = useMemo(() => (blind ? storyDecision(prepared) : null), [prepared, blind]);
    if (blind) {
        const whose = props.driver
            ? 'a shared driver'
            : props.time !== undefined
              ? 'a controlled time'
              : layout === 'preview'
                ? 'the preview layout, a still picture of the end'
                : null;
        if (whose !== null) throw new Error(`StoryPlayer: a blind replay plays on the player's own clock, not with ${whose}`);
        if (decision === null && blindFallback === 'refuse') {
            return <BlindUnavailable prepared={prepared} theme={theme} layout={layout} className={props.className} style={props.style} />;
        }
    }
    return <Player props={props} prepared={prepared} decision={decision} />;
}

/** Where a blind replay stands: before the call (`call` null) or after it, and where the clock made for it opens. */
interface BlindPhase {
    readonly decision: StoryDecision;
    readonly call: StoryCall | null;
    readonly opening: Opening | null;
}

function Player({
    props,
    prepared,
    decision
}: {
    props: StoryPlayerProps;
    prepared: PreparedStory;
    decision: StoryDecision | null;
}): ReactNode {
    const { theme, layout = 'full', className, style, createViewport, attribution, onFrame, onCall } = props;
    const { companionsShown, onCompanionsShownChange, companionBars } = props;
    const basisId = useId();
    // A blind replay starts blind, for each decision: a call made on another story's is not this one's.
    const [kept, setPhase] = useState<BlindPhase | null>(null);
    const phase: BlindPhase | null =
        decision === null ? null : kept?.decision === decision ? kept : { decision, call: null, opening: null };
    const hidden = phase !== null && phase.call === null ? phase.decision : null;
    const timeline = hidden ? hidden.timeline : prepared.timeline;
    const playback = usePlayback(props, prepared, timeline, phase === null ? undefined : phase.opening);
    useSessionReports(
        prepared,
        playback,
        playback.clock,
        layout === 'preview' || !playback.ready || hidden !== null ? undefined : props.onSession
    );
    const [frame, setFrame] = useState<StoryFrame | null>(null);
    const [blindFrame, setBlindFrame] = useState<BlindFrame | null>(null);
    const chapterIndex = timeline.chapterAt(playback.time);
    const chapter = timeline.chapters[chapterIndex]!;
    const instrument = prepared.story.instrument.label;
    // The replay chart's description opens with the interval, which nothing else the player reads out says. Its
    // instrument is left out: the chart's name ("DEMO price chart, replayed") and the player's both say it already, and a
    // screen reader reads the name just before the description. The player's own description is only the price basis.
    const chartAccess = useMemo(() => ({ interval: prepared.story.interval.label }), [prepared]);

    // The caption under the chart, by the rule the chart's own frame follows, so it is right before the first frame too.
    const position = timeline.positionAt(playback.time, playback.reducedMotion && playback.playing);
    const caption = chapterCaption(chapter, position);
    // The question shows once the blind replay stands at the decision.
    const asking = hidden !== null && position >= hidden.position;
    const result = frame?.result ?? { state: 'flat' as const };
    const callText =
        phase?.call != null
            ? storyCallText(phase.call, prepared.story.side, result.state === 'closed' ? resultHeadline(result, theme).text : null)
            : null;
    const [announce, say] = useState('');
    useChapterAnnouncement(chapterIndex, caption, timeline, layout !== 'preview', say);
    useChangeAnnouncement(playback.speed, layout !== 'preview', say, (speed) => `Speed ${speedLabel(speed)}`);

    // The companions under the chart, where the layout has room for them.
    const { companions } = prepared;
    const [keptShown, setKeptShown] = useState(true);
    const shown = companionsShown ?? keptShown;
    const stage = useRef<HTMLDivElement>(null);
    const area = useElementSize(stage);

    // What is drawn over the chart, which the story's labels keep off: the lower panes' title chips and a floating card;
    // and a card that does not fit over the chart, docked under it, the chart giving up the height.
    const [chips, setChips] = useState<readonly CardBox[]>([]);
    const [cardShown, setCardShown] = useState<CardShown | null>(null);
    const [dockHeight, setDockHeight] = useState(0);
    const chartBox = useRef<HTMLDivElement>(null);
    const chartSize = useElementSize(chartBox);
    const keepClear = useMemo(() => (cardShown?.kind === 'float' ? [...chips, cardShown.box] : chips), [chips, cardShown]);
    const cardOn = hidden === null && frame?.card != null && layout !== 'preview';
    const docked = cardOn && cardShown?.kind === 'dock';
    const dockRoom = dockHeight > 0 ? dockHeight + STORY_COMPANIONS.gap : 0;
    const chartHeight = chartSize?.height ?? 0;
    const arrangement = companionArrangement(layout, companions.length, area);
    const showing = shown && arrangement !== 'hidden' && layout !== 'preview';
    const setShown = (next: boolean): void => {
        onCompanionsShownChange?.(next);
        if (companionsShown === undefined) setKeptShown(next);
    };
    useChangeAnnouncement(shown, arrangement !== 'hidden', say, (next) => `Companion charts ${next ? 'shown' : 'hidden'}`);
    useChangeAnnouncement(asking, hidden !== null, say, (now) => (now ? BLIND_QUESTION_ANNOUNCEMENT : ''));
    useChangeAnnouncement(callText, phase !== null, say, (text) => text ?? 'Playing blind from the start.');

    const call = (next: StoryCall): void => {
        if (!hidden) throw new Error('StoryPlayer: a call is made only while the replay is blind');
        // The ordinary replay carries on from the decision: its storyboard stands there at the blind one's end.
        setPhase({ decision: hidden, call: next, opening: { time: hidden.timeline.duration, play: true } });
        setFrame(null);
        onCall?.(next);
    };
    const replayBlind = (): void => {
        if (!phase) throw new Error('StoryPlayer: only a blind replay is replayed blind');
        setPhase({ decision: phase.decision, call: null, opening: { time: 0, play: true } });
        setBlindFrame(null);
        onCall?.(null);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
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
    };

    const root = playerRoot(
        layout,
        theme,
        style,
        showing && layout === 'full' ? companionRegionHeight(arrangement, companions.length, 'full') : 0
    );
    const priceFormat = hidden ? hidden.priceFormat : prepared.priceFormat;
    const priceBasis = hidden ? hidden.priceBasis : prepared.priceBasis;
    return (
        <section
            className={className}
            style={root}
            aria-label={`${instrument} trade replay`}
            aria-roledescription="trade replay"
            {...(priceBasis === null ? {} : { 'aria-describedby': basisId })}
            tabIndex={layout === 'preview' ? undefined : 0}
            onKeyDown={onKeyDown}
            data-tapeplot-story={layout}
            {...(phase === null ? {} : { 'data-tapeplot-blind': phase.call ?? (asking ? 'asking' : 'playing') })}
        >
            <StoryHeader
                prepared={prepared}
                result={result}
                theme={theme}
                layout={layout}
                illustrative={(hidden ? blindFrame?.illustrative : frame?.illustrative) ?? false}
                blind={hidden !== null}
                callText={callText}
                basis={priceBasis === null ? null : { text: priceBasis, id: basisId }}
            />
            <Linked linked={companions.length > 0}>
                <div
                    ref={stage}
                    style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, gap: STORY_COMPANIONS.gap }}
                >
                    <div ref={chartBox} style={{ position: 'relative', flex: '1 1 auto', minHeight: 0 }} data-tapeplot-story-chart="">
                        <Chart
                            theme={theme}
                            barIntervalSeconds={prepared.story.interval.seconds}
                            timeZone={prepared.story.timeZone}
                            priceDecimals={prepared.story.instrument.decimals ?? 2}
                            fontFamily={AXIS_FONT_FAMILY}
                            label={`${instrument} price chart, replayed`}
                            access={chartAccess}
                            behavior={replayBehavior(prepared.prices)}
                            style={{ position: 'absolute', inset: 0 }}
                            {...(createViewport ? { createViewport } : {})}
                        >
                            <MainPane {...(priceFormat ? { scale: { format: priceFormat } } : {})}>
                                {hidden ? (
                                    <BlindLayer
                                        prepared={prepared}
                                        decision={hidden}
                                        theme={theme}
                                        time={playback.time}
                                        chapterSteps={playback.reducedMotion && playback.playing}
                                        onFrame={setBlindFrame}
                                    />
                                ) : (
                                    <StoryLayer
                                        prepared={prepared}
                                        theme={theme}
                                        time={playback.time}
                                        chapterSteps={playback.reducedMotion && playback.playing}
                                        keepClear={keepClear}
                                        onFrame={(next) => {
                                            setFrame(next);
                                            onFrame?.(next);
                                        }}
                                    />
                                )}
                                {hidden === null && frame && frame.panes.length > 0 && (
                                    <StoryPaneTitles
                                        panes={frame.panes}
                                        onBoxes={(next) => setChips((previous) => (sameBoxes(previous, next) ? previous : next))}
                                    />
                                )}
                                {cardOn && frame && (
                                    <DecisionCard
                                        frame={frame}
                                        theme={theme}
                                        chips={chips}
                                        stage={area?.height ?? 0}
                                        docked={docked ? { chart: chartHeight, dock: dockRoom } : null}
                                        onShown={(next) => setCardShown((previous) => (sameShown(previous, next) ? previous : next))}
                                    />
                                )}
                            </MainPane>
                        </Chart>
                    </div>
                    {docked && frame && (
                        <DockedCard
                            frame={frame}
                            theme={theme}
                            maxHeight={STORY_CHROME.dockMaxShare * (area?.height ?? 0)}
                            onHeight={(height) => setDockHeight((previous) => (previous === height ? previous : height))}
                        />
                    )}
                    {showing && (
                        <StoryCompanions
                            companions={companions}
                            arrangement={arrangement}
                            layout={layout}
                            theme={theme}
                            timeZone={prepared.story.timeZone}
                            cursorTime={(hidden ? blindFrame?.cursorTime : frame?.cursorTime) ?? null}
                            {...(hidden ? { trade: false, priceFormats: hidden.companionFormats } : {})}
                            {...(companionBars === undefined ? {} : { bars: companionBars })}
                            {...(createViewport ? { createViewport } : {})}
                        />
                    )}
                </div>
            </Linked>
            {layout === 'preview' ? (
                <PreviewFooter prepared={prepared} theme={theme} attribution={attribution} />
            ) : (
                <>
                    {asking ? (
                        <CallQuestion theme={theme} onCall={call} />
                    ) : (
                        <Caption number={chapterIndex + 1} title={chapter.title} caption={caption} theme={theme} />
                    )}
                    <ChapterStrip playback={playback} timeline={timeline} chapter={chapterIndex} theme={theme} chips={layout === 'full'}>
                        {arrangement !== 'hidden' && (
                            <ControlButton
                                label="Companion charts"
                                pressed={shown}
                                theme={theme}
                                onClick={() => setShown(!shown)}
                                style={{ width: STORY_CHROME.buttonSize, height: STORY_CHROME.buttonSize, flex: 'none' }}
                            >
                                <CompanionsIcon color={shown ? theme.text : theme.label} />
                            </ControlButton>
                        )}
                        {phase?.call != null && (
                            <ControlButton
                                label="Replay blind from the start"
                                theme={theme}
                                onClick={replayBlind}
                                style={{ height: STORY_CHROME.buttonSize, padding: '0 12px', flex: 'none' }}
                            >
                                Replay blind
                            </ControlButton>
                        )}
                    </ChapterStrip>
                    <div aria-live="polite" role="status" style={VISUALLY_HIDDEN} data-tapeplot-story-announcer="">
                        {announce}
                    </div>
                </>
            )}
        </section>
    );
}

/** What the live region says when a blind replay stops at the decision. */
const BLIND_QUESTION_ANNOUNCEMENT = 'The replay has stopped where the trade was decided. Your call: long, short or pass?';

/** The player's outer box in a layout: its size, padding and colors, with `companions` the height their region adds. */
function playerRoot(layout: StoryLayout, theme: ChartTheme, style: CSSProperties | undefined, companions: number): CSSProperties {
    const sizes = layout === 'full' ? null : STORY_LAYOUT_SIZES[layout];
    return {
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        gap: layout === 'preview' ? 20 : 12,
        padding: STORY_CHROME.padding[layout],
        background: theme.bg,
        color: theme.text,
        fontFamily: STORY_FONT_FAMILY,
        position: 'relative',
        outline: 'none',
        // Its caption and header change height from chapter to chapter; the page must not scroll to keep up with them.
        overflowAnchor: 'none',
        ...(sizes ? { width: sizes.width, height: sizes.height } : { width: '100%', height: FULL_HEIGHT + companions }),
        ...style
    };
}

/** What a blind player shows for a story that cannot be played blind (`storyDecision` is null): that, and nothing of the trade. */
function BlindUnavailable(props: {
    prepared: PreparedStory;
    theme: ChartTheme;
    layout: StoryLayout;
    className: string | undefined;
    style: CSSProperties | undefined;
}): ReactNode {
    const { prepared, theme, layout, className, style } = props;
    const { instrument, interval } = prepared.story;
    return (
        <section
            className={className}
            style={{ ...playerRoot(layout, theme, style, 0), justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}
            aria-label={`${instrument.label} trade replay`}
            aria-roledescription="trade replay"
            data-tapeplot-story={layout}
            data-tapeplot-blind="unavailable"
        >
            <Label color={theme.muted}>
                <Items items={[instrument.label, interval.label ?? formatDuration(interval.seconds)]} label />
            </Label>
            <p
                style={{
                    margin: 0,
                    maxWidth: 520,
                    fontSize: STORY_CHROME.captionText.size,
                    lineHeight: `${STORY_CHROME.captionText.line}px`
                }}
            >
                This trade cannot be played blind: its replay shows nothing before the trade was decided.
            </p>
        </section>
    );
}

/**
 * The question a blind replay asks at the decision, in the caption's place under the chart, so it covers no bar in any
 * layout: "Your call", then long, short and pass, each a button, in a group named by the question.
 */
function CallQuestion({ theme, onCall }: { theme: ChartTheme; onCall: (call: StoryCall) => void }): ReactNode {
    const heading = useId();
    return (
        <div
            role="group"
            aria-labelledby={heading}
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 16,
                rowGap: 8,
                minHeight: STORY_CHROME.captionTitle.line + STORY_CHROME.captionText.line
            }}
            data-tapeplot-question=""
        >
            <span
                id={heading}
                style={{
                    fontSize: STORY_CHROME.captionTitle.size,
                    lineHeight: `${STORY_CHROME.captionTitle.line}px`,
                    fontWeight: STORY_CHROME.captionTitle.weight,
                    letterSpacing: STORY_CHROME.captionTitle.tracking,
                    color: theme.text
                }}
            >
                Your call
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
                {STORY_CALLS.map((answer) => (
                    <ControlButton
                        key={answer}
                        label={CALL_WORDS[answer]}
                        theme={theme}
                        onClick={() => onCall(answer)}
                        style={{ height: STORY_CHROME.buttonSize, padding: '0 14px', flex: 'none' }}
                    >
                        {CALL_WORDS[answer]}
                    </ControlButton>
                ))}
            </div>
        </div>
    );
}

const CALL_WORDS: Readonly<Record<StoryCall, string>> = { long: 'Long', short: 'Short', pass: 'Pass' };

/** The full layout's height without companions. */
const FULL_HEIGHT = 720;

/** Its children inside one `<LinkedCharts>` when `linked`, so the crosshair follows the time across them; else as they are. */
function Linked({ linked, children }: { linked: boolean; children: ReactNode }): ReactNode {
    return linked ? <LinkedCharts>{children}</LinkedCharts> : children;
}

/** Two small charts side by side under a wide one: the companions under the story's chart. */
function CompanionsIcon({ color }: { color: string }): ReactNode {
    return (
        <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden focusable="false">
            <path d="M1.5 1.5h13v6h-13zM1.5 9.5h5.5v3H1.5zM9 9.5h5.5v3H9z" fill="none" stroke={color} strokeWidth="1" />
        </svg>
    );
}

/**
 * What the live region says: the chapter and what shows under the chart, each time the chapter changes, and its
 * caption when it is told; nothing for each bar.
 */
function useChapterAnnouncement(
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
function useChangeAnnouncement<T>(value: T, active: boolean, setText: (text: string) => void, words: (value: T) => string): void {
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

/**
 * Draws the story on the chart it is in, at the time given, and reports each frame. Its labels keep off `keepClear`,
 * what the player draws over the chart (the floating card, the lower panes' title chips), given as boxes from the main
 * pane's top-left corner across every pane.
 */
function StoryLayer(props: {
    prepared: PreparedStory;
    theme: ChartTheme;
    time: number;
    chapterSteps: boolean;
    keepClear: readonly CardBox[];
    onFrame: (frame: StoryFrame) => void;
}): null {
    const { prepared, theme, time, chapterSteps, keepClear, onFrame } = props;
    const live = useViewportChart(theme, (viewport, initial) => new StoryChart(viewport, prepared, initial), [prepared]);
    const report = useRef(onFrame);
    report.current = onFrame;
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) live.chart.keepClear(storyKeepClearBoxes(live.viewport, keepClear));
    }, [live?.chart, live?.viewport, keepClear]);
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) report.current(live.chart.show(time, chapterSteps));
    }, [live?.chart, live?.viewport, time, chapterSteps, theme]);
    return null;
}

/** Draws a story played blind on the chart it is in, at the time given, and reports each frame. */
function BlindLayer(props: {
    prepared: PreparedStory;
    decision: StoryDecision;
    theme: ChartTheme;
    time: number;
    chapterSteps: boolean;
    onFrame: (frame: BlindFrame) => void;
}): null {
    const { prepared, decision, theme, time, chapterSteps, onFrame } = props;
    // Given the story's bars only, never the story.
    const live = useViewportChart(theme, (viewport, initial) => new BlindStoryChart(viewport, prepared.source, decision, initial), [
        prepared.source,
        decision
    ]);
    const report = useRef(onFrame);
    report.current = onFrame;
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) report.current(live.chart.show(time, chapterSteps));
    }, [live?.chart, live?.viewport, time, chapterSteps, theme]);
    return null;
}

/** Boxes from the main pane's top-left corner across every pane, as each pane's part of them in its own pixels. */
function Label({ children, color, style }: { children: ReactNode; color: string; style?: CSSProperties }): ReactNode {
    const type = STORY_CHROME.label;
    return (
        <span
            style={{
                fontSize: type.size,
                lineHeight: `${type.line}px`,
                fontWeight: type.weight,
                letterSpacing: type.tracking,
                textTransform: 'uppercase',
                color: color,
                ...style
            }}
        >
            {children}
        </span>
    );
}

const dataText = (color: string): CSSProperties => ({
    fontFamily: AXIS_FONT_FAMILY,
    fontSize: STORY_CHROME.data.size,
    lineHeight: `${STORY_CHROME.data.line}px`,
    color: color,
    fontVariantNumeric: 'tabular-nums'
});

function StoryHeader(props: {
    prepared: PreparedStory;
    result: LiveResult;
    theme: ChartTheme;
    layout: StoryLayout;
    illustrative: boolean;
    /** Whether the story plays blind and the viewer has not called yet: nothing of the trade shows. */
    blind: boolean;
    /** The viewer's call and how the trade went (`storyCallText`), after a blind replay's call; else null. */
    callText: string | null;
    /**
     * What indexed prices are measured from (`PreparedStory.priceBasis`), said once after the name, with the id the
     * player's region is described by; null for real prices.
     */
    basis: { text: string; id: string } | null;
}): ReactNode {
    const { prepared, result, theme, layout, illustrative, blind, callText, basis } = props;
    const { name, headline, facts } = storyHeaderText({
        prepared,
        result,
        theme,
        illustrative,
        blind,
        basis: basis === null ? null : basis.text
    });
    const type = layout === 'embedded' ? STORY_CHROME.resultEmbedded : STORY_CHROME.result;
    const facted = (
        <span style={{ ...dataText(theme.muted), textAlign: 'right', marginLeft: 'auto', maxWidth: '100%' }} data-tapeplot-facts="">
            <Items items={facts} label={false} />
        </span>
    );
    return (
        <header
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                columnGap: 24,
                rowGap: 6
            }}
        >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                <Label color={theme.muted}>
                    <Items items={name} label />
                    {basis && (
                        <>
                            {' · '}
                            <span id={basis.id} style={{ whiteSpace: 'nowrap' }} data-tapeplot-price-basis="">
                                {basis.text}
                            </span>
                        </>
                    )}
                </Label>
                <span
                    aria-label={
                        blind
                            ? 'Result hidden until your call'
                            : result.state === 'flat'
                              ? 'Result: flat, no position'
                              : `Result ${headline.text}${result.state === 'closed' ? ', final' : ', so far'}`
                    }
                    style={{
                        fontSize: type.size,
                        lineHeight: `${type.line}px`,
                        fontWeight: type.weight,
                        letterSpacing: type.tracking,
                        color: headline.color,
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap'
                    }}
                    data-tapeplot-result={blind ? 'hidden' : result.state}
                >
                    {headline.text}
                </span>
            </div>
            {callText === null ? (
                facted
            ) : (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: 4,
                        marginLeft: 'auto',
                        maxWidth: '100%'
                    }}
                >
                    <span style={{ ...dataText(theme.text), textAlign: 'right' }} data-tapeplot-call="">
                        {callText}
                    </span>
                    {facted}
                </div>
            )}
        </header>
    );
}

/**
 * A line of items with a dot between them, which wraps only between items: each item stays whole on one line, and one
 * too long for the line (a long strategy name, say) is cut with an ellipsis rather than broken.
 */
function Items({ items, label }: { items: readonly string[]; label: boolean }): ReactNode {
    return items.map((item, i) => (
        <Fragment key={i}>
            {i > 0 && ' · '}
            <span
                style={{
                    display: 'inline-block',
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    verticalAlign: 'bottom'
                }}
                // A name cut short is still there in full for the pointer.
                {...(label ? { 'data-tapeplot-name-part': '', title: item } : { 'data-tapeplot-fact': '' })}
            >
                {item}
            </span>
        </Fragment>
    ));
}

function Caption(props: { number: number; title: string; caption: string; theme: ChartTheme }): ReactNode {
    const { number, title, caption, theme } = props;
    return (
        <div
            style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                minHeight: STORY_CHROME.captionTitle.line + STORY_CHROME.captionText.line
            }}
        >
            <Badge number={number} theme={theme} />
            <p style={{ margin: 0, minWidth: 0 }}>
                <span
                    style={{
                        display: 'block',
                        fontSize: STORY_CHROME.captionTitle.size,
                        lineHeight: `${STORY_CHROME.captionTitle.line}px`,
                        fontWeight: STORY_CHROME.captionTitle.weight,
                        letterSpacing: STORY_CHROME.captionTitle.tracking,
                        color: theme.text
                    }}
                >
                    {title}
                </span>
                <span
                    style={{
                        display: 'block',
                        fontSize: STORY_CHROME.captionText.size,
                        lineHeight: `${STORY_CHROME.captionText.line}px`,
                        fontWeight: STORY_CHROME.captionText.weight,
                        color: theme.label
                    }}
                >
                    {caption}
                </span>
            </p>
        </div>
    );
}

/** The chapter's number in a box of the accent, as the badge on the chart shows it. */
function Badge({ number, theme }: { number: number; theme: ChartTheme }): ReactNode {
    return (
        <span
            aria-hidden
            style={{
                flex: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: STORY_CHROME.badge,
                height: STORY_CHROME.badge,
                marginTop: 1,
                borderRadius: STORY_CHROME.radius,
                background: theme.accent,
                color: theme.onAccent,
                fontSize: STORY_CHROME.label.size,
                fontWeight: 700
            }}
        >
            {number}
        </span>
    );
}

/** A focus ring drawn only when the browser would show one for the keyboard (`:focus-visible`). */
function useFocusRing(theme: ChartTheme): { ring: CSSProperties; onFocus: (event: FocusEvent<HTMLElement>) => void; onBlur: () => void } {
    const [visible, setVisible] = useState(false);
    return {
        ring: visible ? { outline: `${STORY_CHROME.focusRing}px solid ${theme.accent}`, outlineOffset: 2 } : { outline: 'none' },
        onFocus: (event) => setVisible(event.currentTarget.matches(':focus-visible')),
        onBlur: () => setVisible(false)
    };
}

function ControlButton(props: {
    label: string;
    pressed?: boolean;
    current?: boolean;
    theme: ChartTheme;
    onClick: () => void;
    style?: CSSProperties;
    children: ReactNode;
}): ReactNode {
    const { label, pressed, current, theme, onClick, style, children } = props;
    const focus = useFocusRing(theme);
    return (
        <button
            type="button"
            aria-label={label}
            {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
            {...(current ? { 'aria-current': 'step' as const } : {})}
            onClick={onClick}
            onFocus={focus.onFocus}
            onBlur={focus.onBlur}
            style={{
                boxSizing: 'border-box',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                border: `1px solid ${theme.chipLine}`,
                borderRadius: STORY_CHROME.radius,
                background: theme.panel,
                color: theme.text,
                fontFamily: STORY_FONT_FAMILY,
                fontSize: STORY_CHROME.label.size,
                fontWeight: STORY_CHROME.label.weight,
                cursor: 'pointer',
                padding: 0,
                ...style,
                ...focus.ring
            }}
        >
            {children}
        </button>
    );
}

function ChapterStrip(props: {
    playback: Playback;
    timeline: ReplayTimeline;
    chapter: number;
    theme: ChartTheme;
    chips: boolean;
    /** Controls after the speed control. */
    children?: ReactNode;
}): ReactNode {
    const { playback, timeline, chapter, theme, chips, children } = props;
    const sliderId = useId();
    const focus = useFocusRing(theme);
    const playing = playback.playing;
    const elapsed = formatClock(playback.time);
    const length = formatClock(timeline.duration);
    const fullClock = `${elapsed} / ${length}`;
    const compact = useCompactTransport(chips, fullClock, children !== undefined && children !== false && children !== null);
    return (
        // On a narrow player the controls wrap to a second line rather than run out of it; without the chapter chips the
        // row first goes compact (`useCompactTransport`).
        <div
            ref={compact.strip}
            role="group"
            aria-label="Replay controls"
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: STRIP_GAP }}
        >
            <ControlButton
                label={playing ? 'Pause' : 'Play'}
                theme={theme}
                onClick={() => playback.setPlaying(!playing)}
                style={{ width: STORY_CHROME.buttonSize, height: STORY_CHROME.buttonSize, flex: 'none' }}
            >
                <PlayIcon playing={playing} color={theme.text} />
            </ControlButton>
            {chips && (
                <div style={{ display: 'flex', gap: 6, flex: 'none' }}>
                    {timeline.chapters.map((entry, i) => {
                        const active = i === chapter;
                        return (
                            <ControlButton
                                key={i}
                                label={`Chapter ${i + 1}: ${entry.title}`}
                                current={active}
                                theme={theme}
                                onClick={() => {
                                    if (playback.playing) playback.setPlaying(false);
                                    playback.seek(timeline.chapterStart(i));
                                }}
                                style={{
                                    height: STORY_CHROME.chipHeight,
                                    padding: '0 10px',
                                    background: active ? theme.accent : theme.panel,
                                    color: active ? theme.onAccent : i < chapter ? theme.text : theme.label,
                                    borderColor: active ? theme.accent : theme.chipLine
                                }}
                            >
                                <span aria-hidden>{i + 1}</span>
                                <span>{entry.title}</span>
                            </ControlButton>
                        );
                    })}
                </div>
            )}
            <label htmlFor={sliderId} style={VISUALLY_HIDDEN}>
                Replay position
            </label>
            <input
                id={sliderId}
                type="range"
                min={0}
                max={Math.round(timeline.duration)}
                step={1}
                value={Math.round(playback.time)}
                aria-valuetext={`${formatClock(playback.time)} of ${formatClock(timeline.duration)}, chapter ${chapter + 1}: ${timeline.chapters[chapter]!.title}`}
                onChange={(event) => {
                    if (playback.playing) playback.setPlaying(false);
                    playback.seek(Number(event.currentTarget.value));
                }}
                onFocus={focus.onFocus}
                onBlur={focus.onBlur}
                data-tapeplot-slider=""
                style={{
                    flex: `1 1 ${sliderMin(compact.on)}px`,
                    minWidth: sliderMin(compact.on),
                    accentColor: theme.accent,
                    margin: 0,
                    ...focus.ring
                }}
            />
            <span style={{ ...dataText(theme.muted), flex: 'none' }} data-tapeplot-clock="">
                {/* As three runs of text, as it has always been drawn. */}
                {compact.on ? (
                    elapsed
                ) : (
                    <>
                        {elapsed} / {length}
                    </>
                )}
            </span>
            {/* The whole clock, unseen, for the row to measure whether it fits. */}
            <span
                ref={compact.measure}
                aria-hidden
                style={{ ...dataText(theme.muted), position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', left: 0, top: 0 }}
            >
                {elapsed} / {length}
            </span>
            <ControlButton
                label={`Speed ${speedLabel(playback.speed)}`}
                theme={theme}
                onClick={() => playback.setSpeed(stepSpeed(playback.speed, 1, true))}
                style={{
                    width: STORY_CHROME.speedWidth,
                    height: STORY_CHROME.buttonSize,
                    flex: 'none',
                    fontFamily: AXIS_FONT_FAMILY,
                    fontVariantNumeric: 'tabular-nums'
                }}
            >
                <span aria-hidden data-tapeplot-speed="">
                    {speedLabel(playback.speed)}
                </span>
            </ControlButton>
            {children}
        </div>
    );
}

/** The space between the transport row's controls. */
const STRIP_GAP = 12;

const sliderMin = (compact: boolean): number => (compact ? STORY_CHROME.sliderMinWidth.compact : STORY_CHROME.sliderMinWidth.full);

/**
 * Whether the transport row is compact: a row without the chapter chips (the embedded layout) too narrow for its
 * controls with the slider at `STORY_CHROME.sliderMinWidth.full` and the whole clock (`fullClock`). Compact, the slider
 * may shrink to its compact width and the clock shows the time played alone, so play, slider, clock and speed stay on one
 * line down to a phone's width; only a row too narrow even for that wraps. A row with chips wraps as it always has.
 * `extra` says whether controls follow the speed control. Measured before paint, again when the row's width or the
 * clock's text changes.
 */
function useCompactTransport(
    chips: boolean,
    fullClock: string,
    extra: boolean
): { on: boolean; strip: RefObject<HTMLDivElement | null>; measure: RefObject<HTMLSpanElement | null> } {
    const strip = useRef<HTMLDivElement>(null);
    const measure = useRef<HTMLSpanElement>(null);
    const width = useElementSize(strip)?.width ?? null;
    const [on, setOn] = useState(false);
    useLayoutEffect(() => {
        const row = strip.current;
        const whole = measure.current;
        if (chips || width === null || !row || !whole) {
            setOn(false);
            return;
        }
        // The controls laid out in the row, but for the slider and the clock, which are counted at their widest.
        let needed = STORY_CHROME.sliderMinWidth.full + whole.offsetWidth;
        let count = 2;
        for (const child of row.children) {
            if (!(child instanceof HTMLElement)) continue;
            if (child.dataset.tapeplotSlider !== undefined || child.dataset.tapeplotClock !== undefined) continue;
            if (getComputedStyle(child).position === 'absolute') continue;
            needed += child.offsetWidth;
            count++;
        }
        needed += STRIP_GAP * (count - 1);
        setOn(width < needed);
    }, [chips, width, fullClock, extra]);
    return { on, strip, measure };
}

function PlayIcon({ playing, color }: { playing: boolean; color: string }): ReactNode {
    return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden focusable="false">
            {playing ? <path d="M3 2h3v10H3zM8 2h3v10H8z" fill={color} /> : <path d="M3 1.5v11l9.5-5.5z" fill={color} />}
        </svg>
    );
}

/**
 * Each of the story's lower panes' title chip at its top-left corner, as a lower pane's title is in every chart: its
 * title, and its first series' value at the cursor in that series' color. Reports where the chips are (`onBoxes`, from
 * the main pane's top-left corner), for the story's labels and the card to keep off them.
 */
function StoryPaneTitles({ panes, onBoxes }: { panes: StoryFrame['panes']; onBoxes: (boxes: readonly CardBox[]) => void }): ReactNode {
    const boxes = usePaneBoxes();
    const holders = useRef(new Map<string, HTMLDivElement>());
    const report = useRef(onBoxes);
    report.current = onBoxes;
    useLayoutEffect(() => {
        const found: CardBox[] = [];
        for (const holder of holders.current.values()) {
            const chip = holder.querySelector('[data-tapeplot-chip]');
            if (!chip) continue;
            const outer = holder.getBoundingClientRect();
            const inner = chip.getBoundingClientRect();
            if (inner.width === 0 || inner.height === 0) continue;
            // The holder stands at the pane's top-left corner, `offsetTop` below the main pane's.
            const left = inner.left - outer.left + holder.offsetLeft;
            const top = inner.top - outer.top + holder.offsetTop;
            found.push({ left, top, right: left + inner.width, bottom: top + inner.height });
        }
        report.current(found);
    });
    useEffect(() => () => report.current([]), []);
    if (!boxes) return null;
    const top = boxes[0]?.top ?? 0;
    return panes.map((pane) => {
        const box = boxes[pane.pane];
        if (!box) return null;
        return (
            <div
                key={pane.id}
                ref={(element) => {
                    if (element) holders.current.set(pane.id, element);
                    else holders.current.delete(pane.id);
                }}
                style={{ position: 'absolute', left: 0, top: box.top - top, width: box.width, height: box.height, pointerEvents: 'none' }}
                data-tapeplot-story-pane={pane.id}
            >
                <ValueChip variant="title" label={pane.title} value={pane.value} {...(pane.color === null ? {} : { color: pane.color })} />
            </div>
        );
    });
}

/** How the chapter's decision card shows: floating over the chart at a box from the main pane's top-left corner, or docked under it. */
type CardShown = { kind: 'float'; box: CardBox } | { kind: 'dock' };

const sameShown = (a: CardShown | null, b: CardShown | null): boolean =>
    a === b || (a !== null && b !== null && (a.kind === 'dock' ? b.kind === 'dock' : b.kind === 'float' && sameBox(a.box, b.box)));

/**
 * The chapter's decision card, beside the bar and value its evidence is anchored at, off the chapter's bars, the
 * frame's lit marks and labels in every pane (`StoryFrame.card.clear`) and the lower panes' title chips where there is
 * room; covering the least of them where there is none. Anchored in the price pane it stays inside that pane; anchored
 * in a lower pane it may use the height of every pane, from the price pane's top to the last pane's bottom.
 *
 * It floats over the chart only when it fits inside it and takes at most `STORY_CHROME.cardMaxShare` of the pane's area;
 * else it is docked under the chart (`DockedCard`) and drawn here only, unseen, to be measured. While it is docked the
 * chart is shorter by the dock, so the card is judged against the pane's height before it docked, kept for as long as
 * the stage (`stage`, the height of the chart with the dock) keeps its height: the dock never decides itself away.
 * Should the stage change while docked, the pane's height without the dock is told from `docked`, the chart's height
 * and the room the dock takes.
 */
function DecisionCard(props: {
    frame: StoryFrame;
    theme: ChartTheme;
    chips: readonly CardBox[];
    stage: number;
    docked: { chart: number; dock: number } | null;
    onShown: (shown: CardShown | null) => void;
}): ReactNode {
    const { frame, theme, chips, stage, docked, onShown } = props;
    const card = frame.card!;
    const viewport = useViewport();
    const point = useStackPoint(card.pane, card.index, card.price);
    const box = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState(120);
    useLayoutEffect(() => {
        const measured = box.current?.offsetHeight ?? 0;
        if (measured > 0 && measured !== height) setHeight(measured);
    });
    const report = useRef(onShown);
    report.current = onShown;
    const pane = viewport?.paneSizes()[0];
    const undocked = useRef<{ stage: number; width: number; room: number } | null>(null);
    const shown = ((): { shown: CardShown; left: number; top: number; side: string } | null => {
        if (!point || !pane || !viewport) return null;
        const width = STORY_CHROME.cardWidth;
        const paneHeight = card.pane === 0 ? pane.height : point.stackHeight;
        let room = paneHeight;
        if (docked === null) undocked.current = { stage, width: pane.width, room };
        else {
            const kept = undocked.current;
            if (kept && kept.stage === stage && kept.width === pane.width) room = kept.room;
            else {
                // The dock takes its height from every pane alike.
                room = docked.chart > 0 ? (paneHeight * (docked.chart + docked.dock)) / docked.chart : paneHeight;
                undocked.current = { stage, width: pane.width, room };
            }
        }
        const margin = STORY_CARD.margin;
        const fits = decisionCardFits({
            width,
            height,
            paneWidth: pane.width,
            paneHeight: room,
            maxShare: STORY_CHROME.cardMaxShare,
            margin
        });
        if (!fits) return { shown: { kind: 'dock' }, left: 0, top: 0, side: 'docked' };
        const found = storyCardAvoid(viewport, card, point, chips);
        if (found === null) return null;
        // Only what lies in the height the card may take: a lower pane's chip or label is no reason to move a card above it.
        const within = (entry: CardBox): boolean => entry.bottom > 0 && entry.top < paneHeight;
        const avoid = found.avoid.filter(within);
        const keepOff = found.keepOff.filter(within);
        const protect = found.protect.filter(within);
        const placement = decisionCardPlacement({
            x: point.x,
            y: point.y,
            width,
            height,
            paneWidth: pane.width,
            paneHeight,
            avoid,
            keepOff,
            protect,
            margin
        });
        const { left, top } = placement;
        return { shown: { kind: 'float', box: { left, top, right: left + width, bottom: top + height } }, left, top, side: placement.side };
    })();
    const next = shown?.shown ?? null;
    useLayoutEffect(() => report.current(next));
    useEffect(() => () => report.current(null), []);
    const { evidence } = card;
    const rule = evidence.role === 'rule';
    const visible = shown !== null && shown.shown.kind === 'float' && docked === null;
    return (
        <div
            ref={box}
            role={visible ? 'note' : undefined}
            aria-label={visible ? `Decision: ${evidence.label}` : undefined}
            aria-hidden={visible ? undefined : true}
            style={{
                position: 'absolute',
                left: visible ? shown.left : 0,
                top: visible ? shown.top : 0,
                width: STORY_CHROME.cardWidth,
                boxSizing: 'border-box',
                padding: FLOAT.padding,
                borderRadius: STORY_CHROME.radius,
                background: theme.panel,
                border: `1px solid ${rule ? theme.accent : theme.chipLine}`,
                fontFamily: STORY_FONT_FAMILY,
                pointerEvents: 'none',
                ...(visible ? {} : { visibility: 'hidden' })
            }}
            data-tapeplot-card={visible ? shown.side : 'measure'}
        >
            <Label color={rule ? theme.accent : theme.muted} style={sized(FLOAT.kind)}>
                {rule ? 'Rule' : 'Context'}
            </Label>
            <div style={{ ...sized(FLOAT.label), fontWeight: 700, color: theme.text, marginTop: FLOAT.gap }}>{evidence.label}</div>
            {evidence.detail && <div style={{ ...sized(FLOAT.detail), color: theme.label, marginTop: FLOAT.gap }}>{evidence.detail}</div>}
            {evidence.lines && (
                <ul style={{ listStyle: 'none', margin: `${FLOAT.linesGap}px 0 0`, padding: 0, ...sized(FLOAT.lines), color: theme.label }}>
                    {evidence.lines.map((line, i) => (
                        <li key={i} style={{ marginTop: i === 0 ? 0 : FLOAT.lineGap }}>
                            {line}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * A decision card docked between the chart and the caption, where it does not fit over the chart: its kind and label on
 * one line, then its detail and its lines while the dock stays within `maxHeight`, the detail first. What does not fit
 * is still read out: it stays in the note, hidden from sight only.
 */
function DockedCard(props: { frame: StoryFrame; theme: ChartTheme; maxHeight: number; onHeight: (height: number) => void }): ReactNode {
    const { frame, theme, maxHeight, onHeight } = props;
    const dock = useRef<HTMLDivElement>(null);
    const report = useRef(onHeight);
    report.current = onHeight;
    useLayoutEffect(() => report.current(dock.current?.offsetHeight ?? 0));
    useEffect(() => () => report.current(0), []);
    const { evidence } = frame.card!;
    const rule = evidence.role === 'rule';
    const measure = useRef<HTMLDivElement>(null);
    const [fit, setFit] = useState({ detail: true, lines: true });
    useLayoutEffect(() => {
        const element = measure.current;
        if (!element) return;
        const part = (name: string): number => element.querySelector<HTMLElement>(`[data-part="${name}"]`)?.offsetHeight ?? 0;
        // The frame of the dock (its padding and border) and the header always show.
        let used = DOCK.paddingY * 2 + 2 + part('header');
        const detail = evidence.detail !== undefined && used + DOCK.gap + part('detail') <= maxHeight;
        if (detail) used += DOCK.gap + part('detail');
        const lines = detail && evidence.lines !== undefined && used + DOCK.gap + part('lines') <= maxHeight;
        setFit((previous) => (previous.detail === detail && previous.lines === lines ? previous : { detail, lines }));
    });
    const parts = (shown: { detail: boolean; lines: boolean } | null): ReactNode => (
        <>
            <div data-part="header" style={{ display: 'flex', alignItems: 'baseline', gap: DOCK.kindGap, minWidth: 0 }}>
                <Label color={rule ? theme.accent : theme.muted} style={{ ...sized(DOCK.kind), flex: 'none' }}>
                    {rule ? 'Rule' : 'Context'}
                </Label>
                <span style={{ ...sized(DOCK.label), fontWeight: 700, color: theme.text, minWidth: 0 }}>{evidence.label}</span>
            </div>
            {evidence.detail && (
                <div
                    data-part="detail"
                    style={{
                        ...sized(DOCK.detail),
                        color: theme.label,
                        ...(shown && !shown.detail ? VISUALLY_HIDDEN : { marginTop: DOCK.gap })
                    }}
                >
                    {evidence.detail}
                </div>
            )}
            {evidence.lines && (
                <ul
                    data-part="lines"
                    style={{
                        listStyle: 'none',
                        margin: `${DOCK.gap}px 0 0`,
                        padding: 0,
                        ...sized(DOCK.lines),
                        color: theme.label,
                        ...(shown && !shown.lines ? VISUALLY_HIDDEN : {})
                    }}
                >
                    {evidence.lines.map((line, i) => (
                        <li key={i}>{line}</li>
                    ))}
                </ul>
            )}
        </>
    );
    const frameStyle: CSSProperties = {
        boxSizing: 'border-box',
        padding: `${DOCK.paddingY}px ${DOCK.paddingX}px`,
        borderRadius: STORY_CHROME.radius,
        background: theme.panel,
        border: `1px solid ${rule ? theme.accent : theme.chipLine}`,
        fontFamily: STORY_FONT_FAMILY
    };
    return (
        <div ref={dock} style={{ position: 'relative', flex: 'none' }} data-tapeplot-card="docked">
            <div role="note" aria-label={`Decision: ${evidence.label}`} style={frameStyle}>
                {parts(fit)}
            </div>
            {/* Every part at full size, unseen, to tell what fits. */}
            <div
                ref={measure}
                aria-hidden
                style={{ ...frameStyle, position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' }}
            >
                {parts(null)}
            </div>
        </div>
    );
}

const FLOAT = STORY_CARD.float;
const DOCK = STORY_CARD.dock;

/** A card's text at a size and line height of `STORY_CARD`. */
const sized = ([size, line]: readonly [number, number]): CSSProperties => ({ fontSize: size, lineHeight: `${line}px` });

function PreviewFooter(props: { prepared: PreparedStory; theme: ChartTheme; attribution: ReactNode }): ReactNode {
    const { prepared, theme, attribution } = props;
    const { fills, summary } = storyPreviewText(prepared);
    return (
        <footer style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={dataText(theme.text)}>{fills}</span>
                {summary !== null && (
                    <span
                        style={{
                            fontSize: STORY_CHROME.captionText.size,
                            lineHeight: `${STORY_CHROME.captionText.line}px`,
                            color: theme.label,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                        }}
                    >
                        {summary}
                    </span>
                )}
            </div>
            {attribution !== undefined && <div style={{ flex: 'none', color: theme.muted }}>{attribution}</div>}
        </footer>
    );
}
