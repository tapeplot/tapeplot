import {
    chapterCaption,
    prepareStory,
    storyCallText,
    storyDecision,
    type LiveResult,
    type PlayMs,
    type PreparedStory,
    type ReplaySession,
    type ReplayTimeline,
    type StoryCall,
    type StoryDecision,
    type TradeStory
} from '@tapeplot/core';
import { BLIND_WORDS } from '@tapeplot/core/internal';
import {
    ReplayDriver,
    type BlindFrame,
    type CanvasViewportHandle,
    type CanvasViewportOptions,
    type ChartTheme,
    type StoryFrame
} from '@tapeplot/web';
import { companionArrangement, companionRegionHeight, resultHeadline } from '@tapeplot/web/internal';
import { useId, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { BlindUnavailable, playerRoot, StoryHeader } from './storyChromeParts';
import { useElementSize } from './storyCompanions';
import { PlayerFooter } from './storyControls';
import {
    handleStoryKeyDown,
    speedLabel,
    useChangeAnnouncement,
    useChapterAnnouncement,
    usePlayback,
    type Opening,
    type Playback,
    type StoryLayout
} from './storyPlayback';
import { useSessionReports } from './storySession';
import { StoryStage, type VisibleCompanions } from './storyStage';

export { formatClock, keyTarget, speedKey, stepSpeed, STORY_SPEEDS, type StoryLayout } from './storyPlayback';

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

/** Where a blind replay stands: before the call (`call` null) or after it, and where the clock made for it opens. */
interface BlindPhase {
    readonly decision: StoryDecision;
    readonly call: StoryCall | null;
    readonly opening: Opening | null;
}

function assertBlindSupported(props: StoryPlayerProps, layout: StoryLayout): void {
    const whose = props.driver
        ? 'a shared driver'
        : props.time !== undefined
          ? 'a controlled time'
          : layout === 'preview'
            ? 'the preview layout, a still picture of the end'
            : null;
    if (whose !== null) throw new Error(`StoryPlayer: a blind replay plays on the player's own clock, not with ${whose}`);
}

/**
 * A trade story's player: the replay on a chart, the live result above it, the chapter's numbered caption under it,
 * and a strip of controls. It plays on its own clock, on a clock shared with other players (`driver`), or at a time the
 * host gives (`time`). See docs/story-player.md, "The player".
 */
export function StoryPlayer(props: StoryPlayerProps): ReactNode {
    const { story, theme } = props;
    const layout = props.layout ?? 'full';
    const blind = Boolean(props.blind);
    const blindFallback = props.blindFallback ?? 'refuse';
    const prepared = useMemo(() => ('timeline' in story ? story : prepareStory(story)), [story]);
    const decision = useMemo(() => (blind ? storyDecision(prepared) : null), [prepared, blind]);
    if (blind) {
        assertBlindSupported(props, layout);
        if (decision === null && blindFallback === 'refuse') {
            return <BlindUnavailable prepared={prepared} theme={theme} layout={layout} className={props.className} style={props.style} />;
        }
    }
    return <Player props={props} prepared={prepared} decision={decision} />;
}

interface DerivedPlayerView {
    chapterIndex: number;
    chapterTitle: string;
    caption: string;
    asking: boolean;
    result: LiveResult;
    callText: string | null;
    illustrative: boolean;
    priceFormat: PreparedStory['priceFormat'];
    priceBasis: string | null;
    blindAttr: string | null;
    hasCall: boolean;
    cursorTime: number | null;
}

function resolveBlindView(params: {
    prepared: PreparedStory;
    phase: BlindPhase | null;
    hidden: StoryDecision | null;
    result: LiveResult;
    asking: boolean;
    theme: ChartTheme;
}): Pick<DerivedPlayerView, 'callText' | 'priceFormat' | 'priceBasis' | 'blindAttr' | 'hasCall'> {
    const { prepared, phase, hidden, result, asking, theme } = params;
    const closedHeadline = result.state === 'closed' ? resultHeadline(result, theme).text : null;
    const hasCall = phase !== null && phase.call !== null;
    const callText = hasCall ? storyCallText(phase.call!, prepared.story.side, closedHeadline) : null;
    const blindAttr = phase === null ? null : (phase.call ?? (asking ? 'asking' : 'playing'));
    return {
        callText,
        priceFormat: hidden ? hidden.priceFormat : prepared.priceFormat,
        priceBasis: hidden ? hidden.priceBasis : prepared.priceBasis,
        blindAttr,
        hasCall
    };
}

function derivePlayerView(params: {
    prepared: PreparedStory;
    timeline: ReplayTimeline;
    playback: Playback;
    phase: BlindPhase | null;
    hidden: StoryDecision | null;
    frame: StoryFrame | null;
    blindFrame: BlindFrame | null;
    theme: ChartTheme;
}): DerivedPlayerView {
    const { prepared, timeline, playback, phase, hidden, frame, blindFrame, theme } = params;
    const chapterIndex = timeline.chapterAt(playback.time);
    const chapter = timeline.chapters[chapterIndex]!;
    // The caption under the chart, by the rule the chart's own frame follows, so it is right before the first frame too.
    const position = timeline.positionAt(playback.time, playback.reducedMotion && playback.playing);
    const caption = chapterCaption(chapter, position);
    // The question shows once the blind replay stands at the decision.
    const asking = hidden !== null && position >= hidden.position;
    const result: LiveResult = frame ? frame.result : { state: 'flat' };
    const activeFrame = hidden ? blindFrame : frame;
    return {
        chapterIndex,
        chapterTitle: chapter.title,
        caption,
        asking,
        result,
        illustrative: Boolean(activeFrame?.illustrative),
        cursorTime: activeFrame ? activeFrame.cursorTime : null,
        ...resolveBlindView({ prepared, phase, hidden, result, asking, theme })
    };
}

function activeSessionCallback(
    layout: StoryLayout,
    ready: boolean,
    hidden: StoryDecision | null,
    onSession: StoryPlayerProps['onSession']
): StoryPlayerProps['onSession'] {
    if (layout === 'preview' || !ready || hidden !== null) return undefined;
    return onSession;
}

function useBlindPhase(
    decision: StoryDecision | null,
    onCall: StoryPlayerProps['onCall'],
    clearFrame: () => void,
    clearBlindFrame: () => void
): {
    phase: BlindPhase | null;
    hidden: StoryDecision | null;
    call: (next: StoryCall) => void;
    replayBlind: () => void;
} {
    // A blind replay starts blind, for each decision: a call made on another story's is not this one's.
    const [kept, setPhase] = useState<BlindPhase | null>(null);
    const phase: BlindPhase | null =
        decision === null ? null : kept?.decision === decision ? kept : { decision, call: null, opening: null };
    const hidden = phase !== null && phase.call === null ? phase.decision : null;
    const call = (next: StoryCall): void => {
        if (!hidden) throw new Error('StoryPlayer: a call is made only while the replay is blind');
        // The ordinary replay carries on from the decision: its storyboard stands there at the blind one's end.
        setPhase({ decision: hidden, call: next, opening: { time: hidden.timeline.duration, play: true } });
        clearFrame();
        onCall?.(next);
    };
    const replayBlind = (): void => {
        if (!phase) throw new Error('StoryPlayer: only a blind replay is replayed blind');
        setPhase({ decision: phase.decision, call: null, opening: { time: 0, play: true } });
        clearBlindFrame();
        onCall?.(null);
    };
    return { phase, hidden, call, replayBlind };
}

function useCompanionRegion(
    layout: StoryLayout,
    companionsCount: number,
    companionsShown: boolean | undefined,
    onCompanionsShownChange: ((shown: boolean) => void) | undefined,
    stage: RefObject<HTMLDivElement | null>
): {
    stageHeight: number;
    arrangement: ReturnType<typeof companionArrangement>;
    shown: boolean;
    visibleCompanions: VisibleCompanions | null;
    companionsHeight: number;
    toggleShown: () => void;
} {
    const [keptShown, setKeptShown] = useState(true);
    const shown = companionsShown ?? keptShown;
    const area = useElementSize(stage);
    const arrangement = companionArrangement(layout, companionsCount, area);
    const visibleCompanions: VisibleCompanions | null =
        shown && arrangement !== 'hidden' && layout !== 'preview' ? { arrangement, layout } : null;
    const companionsHeight =
        visibleCompanions && visibleCompanions.layout === 'full'
            ? companionRegionHeight(visibleCompanions.arrangement, companionsCount, 'full')
            : 0;
    const toggleShown = (): void => {
        const next = !shown;
        onCompanionsShownChange?.(next);
        if (companionsShown === undefined) setKeptShown(next);
    };
    return { stageHeight: area ? area.height : 0, arrangement, shown, visibleCompanions, companionsHeight, toggleShown };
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
    const { theme, className, style, createViewport, attribution, onFrame, onCall } = props;
    const { companionsShown, onCompanionsShownChange, companionBars } = props;
    const layout = props.layout ?? 'full';
    const basisId = useId();
    const [frame, setFrame] = useState<StoryFrame | null>(null);
    const [blindFrame, setBlindFrame] = useState<BlindFrame | null>(null);
    const { phase, hidden, call, replayBlind } = useBlindPhase(
        decision,
        onCall,
        () => setFrame(null),
        () => setBlindFrame(null)
    );
    const timeline = hidden ? hidden.timeline : prepared.timeline;
    const playback = usePlayback(props, prepared, timeline, phase === null ? undefined : phase.opening);
    useSessionReports(prepared, playback, playback.clock, activeSessionCallback(layout, playback.ready, hidden, props.onSession));
    const view = derivePlayerView({ prepared, timeline, playback, phase, hidden, frame, blindFrame, theme });
    const [announce, say] = useState('');
    useChapterAnnouncement(view.chapterIndex, view.caption, timeline, layout !== 'preview', say);
    useChangeAnnouncement(playback.speed, layout !== 'preview', say, (speed) => `Speed ${speedLabel(speed)}`);

    const stage = useRef<HTMLDivElement>(null);
    const companions = useCompanionRegion(layout, prepared.companions.length, companionsShown, onCompanionsShownChange, stage);
    useChangeAnnouncement(
        companions.shown,
        companions.arrangement !== 'hidden',
        say,
        (next) => `Companion charts ${next ? 'shown' : 'hidden'}`
    );
    useChangeAnnouncement(view.asking, hidden !== null, say, (now) => (now ? BLIND_WORDS.asked : ''));
    useChangeAnnouncement(view.callText, phase !== null, say, (text) => text ?? BLIND_WORDS.restarted);

    const root = playerRoot(layout, theme, style, companions.companionsHeight);
    const basis = view.priceBasis === null ? null : { text: view.priceBasis, id: basisId };
    return (
        <section
            className={className}
            style={root}
            aria-label={`${prepared.story.instrument.label} trade replay`}
            aria-roledescription="trade replay"
            {...(basis === null ? {} : { 'aria-describedby': basis.id })}
            tabIndex={layout === 'preview' ? undefined : 0}
            onKeyDown={(event) => handleStoryKeyDown(event, layout, playback, timeline)}
            data-tapeplot-story={layout}
            {...(view.blindAttr === null ? {} : { 'data-tapeplot-blind': view.blindAttr })}
        >
            <StoryHeader
                prepared={prepared}
                result={view.result}
                theme={theme}
                layout={layout}
                illustrative={view.illustrative}
                blind={hidden !== null}
                callText={view.callText}
                basis={basis}
            />
            <StoryStage
                stageRef={stage}
                stageHeight={companions.stageHeight}
                prepared={prepared}
                theme={theme}
                layout={layout}
                hidden={hidden}
                playback={playback}
                frame={frame}
                priceFormat={view.priceFormat}
                cursorTime={view.cursorTime}
                visibleCompanions={companions.visibleCompanions}
                companionBars={companionBars}
                createViewport={createViewport}
                onBlindFrame={setBlindFrame}
                onFrame={(next) => {
                    setFrame(next);
                    onFrame?.(next);
                }}
            />
            <PlayerFooter
                layout={layout}
                prepared={prepared}
                theme={theme}
                attribution={attribution}
                asking={view.asking}
                onCall={call}
                chapterIndex={view.chapterIndex}
                chapterTitle={view.chapterTitle}
                caption={view.caption}
                playback={playback}
                timeline={timeline}
                showCompanionsToggle={companions.arrangement !== 'hidden'}
                companionsShown={companions.shown}
                onToggleCompanions={companions.toggleShown}
                showReplayBlind={view.hasCall}
                onReplayBlind={replayBlind}
                announce={announce}
            />
        </section>
    );
}
