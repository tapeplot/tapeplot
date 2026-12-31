import type { StoryCall, TradeStory } from '@tapeplot/core';
import { BLIND_WORDS, STORY_CALLS } from '@tapeplot/core/internal';
import type { ChartTheme } from '@tapeplot/web';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ControlButton, ControlText } from './controls';
import { useChartTheme, type ThemeChoice } from './look';
import { ChartPageError } from './bridge';
import type { BlindReport, ReplayReport, StoryDecisionReport, StoryMark, StoryReading } from './protocol';
import type { TapeplotSession } from './session';
import { StoryControls } from './storyControls';
import { TapeplotCanvas, type TapeplotCanvasProps } from './tapeplotCanvas';
import { useOwnSession, useTapeplotSnapshot } from './useSession';

/** The props of `StoryPlayer`. */
export interface StoryPlayerProps extends Omit<TapeplotCanvasProps, 'session' | 'insets' | 'style'> {
    /** The trade story to replay; another one, by identity, replaces it. */
    story: TradeStory;
    /** The session to open it in, for driving the replay from outside and taking its picture. The player's own when absent. */
    session?: TapeplotSession;
    /** Whether it plays as soon as it is open. */
    autoPlay?: boolean;
    /** Overrides the device's setting for less motion, which has play go from chapter to chapter. */
    reducedMotion?: boolean;
    /**
     * Plays the story as a quiz: up to the moment the trade was decided with nothing of the trade shown or read out, then asks
     * the viewer's call (long, short or pass) and plays on with the call beside the result.
     */
    blind?: boolean;
    /**
     * What a blind player does with a story that cannot be played blind: says so and shows nothing else (`refuse`, the
     * default), or plays it as usual.
     */
    blindFallback?: 'refuse' | 'play';
    /** Called with the viewer's call in a blind replay, and with null when they play it blind again, which forgets the call. */
    onCall?: (call: StoryCall | null) => void;
    /**
     * Whether the story's companions are drawn under its chart where they fit. Without it the player keeps its own state, shown at
     * first; with it the button only calls `onCompanionsShownChange`.
     */
    companionsShown?: boolean;
    onCompanionsShownChange?: (shown: boolean) => void;
    /** Bar slots in view in each companion, the forming bar's the last; `COMPANION_BARS` (40) when absent. */
    companionBars?: number;
    /** Called as the finger carries the scrubber over the start of a chapter: play a haptic tick here. */
    onMark?: (mark: StoryMark) => void;
    /** Called with each error of the session (`TapeplotSession.onError`), and when the story cannot be opened. */
    onError?: (error: Error) => void;
    /** More of the app's own controls, under the player's. */
    children?: ReactNode;
    /** The player's own size: it fills it, and the chart takes what the words and the controls leave. */
    style?: StyleProp<ViewStyle>;
}

/** Tall enough for the usual caption, so that the chart keeps its height from chapter to chapter. */
const CAPTION_HEIGHT = 96;

/** Whether the device asks for less motion; null until it has said. */
function useSystemReducedMotion(): boolean | null {
    const [reduced, setReduced] = useState<boolean | null>(null);
    useEffect(() => {
        let gone = false;
        AccessibilityInfo.isReduceMotionEnabled().then(
            (enabled) => {
                if (!gone) setReduced(enabled);
            },
            () => {
                // A device that cannot say is taken to want the usual motion.
                if (!gone) setReduced(false);
            }
        );
        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
        return () => {
            gone = true;
            subscription.remove();
        };
    }, []);
    return reduced;
}

/**
 * A trade story's player: the live result above the chart, the chapter's caption and its decision under it, and the controls.
 * The words are the app's own text, so they follow the device's font size and are read by a screen reader. Its parts are there on
 * their own too (`StoryResult`, `StoryCaption`, `StoryControls`), for a screen around a canvas that stays mounted.
 */
export function StoryPlayer(props: StoryPlayerProps): ReactNode {
    const {
        story,
        session: given,
        autoPlay = false,
        reducedMotion: asked,
        blind = false,
        blindFallback = 'refuse',
        onCall,
        companionsShown,
        onCompanionsShownChange,
        companionBars,
        onMark,
        onError,
        children,
        style,
        theme: choice,
        ...canvas
    } = props;
    const session = useOwnSession(given);
    const theme = useChartTheme(choice);
    const system = useSystemReducedMotion();
    const reducedMotion = asked ?? system;
    const { story: opened } = useTapeplotSnapshot(session);
    /** The story that turned out not to play blind. */
    const [refused, setRefused] = useState<TradeStory | null>(null);

    const failed = useEffectEvent((error: Error) => onError?.(error));
    const listens = onError !== undefined;
    useEffect(() => (listens ? session.onError((error) => failed(error)) : undefined), [session, listens]);

    const known = reducedMotion !== null;
    const open = useEffectEvent(() => {
        setRefused(null);
        const opening = session.openStory(story, {
            autoPlay,
            reducedMotion: reducedMotion ?? false,
            blind,
            blindFallback,
            ...(companionsShown === undefined ? {} : { companionsShown }),
            ...(companionBars === undefined ? {} : { companionBars })
        });
        session.watch(
            opening.catch((error: unknown) => {
                if (!(error instanceof ChartPageError && error.name === 'StoryBlindError')) throw error;
                setRefused(story);
            })
        );
    });
    useEffect(() => {
        if (known) open();
    }, [session, story, known, blind, blindFallback, companionBars]);
    useEffect(() => {
        if (companionsShown !== undefined && session.snapshot().showing === 'story')
            session.watch(session.setCompanionsShown(companionsShown));
    }, [session, companionsShown]);
    useEffect(() => {
        if (reducedMotion !== null) session.watch(session.setReducedMotion(reducedMotion));
    }, [session, reducedMotion]);

    if (refused === story && blind) return <BlindUnavailable story={story} theme={theme} style={style} />;
    const showCompanions = (shown: boolean): void => {
        onCompanionsShownChange?.(shown);
        if (companionsShown === undefined) session.watch(session.setCompanionsShown(shown));
    };
    return (
        <View style={[{ backgroundColor: theme.bg }, style]}>
            <StoryResult session={session} theme={theme} />
            <TapeplotCanvas
                {...canvas}
                session={session}
                theme={theme}
                accessibilityLabel={canvas.accessibilityLabel ?? opened?.label ?? 'Trade replay'}
                style={{ flex: 1, minHeight: 160 }}
            />
            <StoryCaption session={session} theme={theme} {...(onCall ? { onCall } : {})} />
            <StoryControls
                session={session}
                theme={theme}
                onCompanionsShown={showCompanions}
                {...(onMark ? { onMark } : {})}
                {...(onCall ? { onCall } : {})}
            />
            {children}
        </View>
    );
}

/** What a blind player shows for a story that cannot be played blind: that, and nothing of the trade. */
function BlindUnavailable({ story, theme, style }: { story: TradeStory; theme: ChartTheme; style: StyleProp<ViewStyle> }): ReactNode {
    const { instrument, interval } = story;
    return (
        <View style={[{ backgroundColor: theme.bg, padding: 24, gap: 12, justifyContent: 'center' }, style]}>
            <Text style={{ color: theme.muted, fontSize: 13, textAlign: 'center' }}>
                {[instrument.label, interval.label].filter((part) => part !== undefined).join(' · ')}
            </Text>
            <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{BLIND_WORDS.unavailable}</Text>
        </View>
    );
}

/** The props of the words around a replay. */
export interface StoryWordsProps {
    session: TapeplotSession;
    theme?: ThemeChoice;
}

function storyResultSummary(replay: ReplayReport | null, theme: ChartTheme) {
    if (!replay) {
        return {
            name: ' ',
            hidden: false,
            called: null,
            headlineText: ' ',
            headlineColor: theme.text,
            factsText: '',
            readings: [] as readonly StoryReading[]
        };
    }
    const nameParts = replay.basis === null ? replay.name : [...replay.name, replay.basis];
    return {
        name: nameParts.join(' · '),
        hidden: replay.blind !== null && replay.blind.call === null,
        called: replay.blind?.text ?? null,
        headlineText: replay.headline.text,
        headlineColor: replay.headline.color,
        factsText: replay.facts.join('   '),
        readings: replay.readings
    };
}

function StoryReadings({ readings, theme }: { readings: readonly StoryReading[]; theme: ChartTheme }): ReactNode {
    return readings.map((reading, i) => (
        <Text key={i} style={{ color: theme.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
            {reading.title} <Text style={{ color: reading.color ?? theme.text }}>{reading.value ?? '–'}</Text>
        </Text>
    ));
}

/**
 * A replay's live result in large type, what the trade is, the facts beside it, and the values of the panes. Nothing of the trade while
 * it plays blind; after the viewer's call, the call too.
 */
export function StoryResult({ session, theme: choice }: StoryWordsProps): ReactNode {
    const theme = useChartTheme(choice);
    const { replay } = useTapeplotSnapshot(session);
    const { name, hidden, called, headlineText, headlineColor, factsText, readings } = storyResultSummary(replay, theme);
    return (
        <View
            accessible
            accessibilityRole="summary"
            {...(hidden ? { accessibilityLabel: `${name}. ${BLIND_WORDS.hiddenResult}` } : {})}
            style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 2 }}
        >
            <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>
                {name}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12 }}>
                <Text style={{ color: headlineColor, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{headlineText}</Text>
                <Text style={{ color: theme.label, fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 1 }}>{factsText}</Text>
            </View>
            {called === null ? null : <Text style={{ color: theme.text, fontSize: 13, lineHeight: 18 }}>{called}</Text>}
            <StoryReadings readings={readings} theme={theme} />
        </View>
    );
}

/** The props of `StoryCaption`. */
export interface StoryCaptionProps extends StoryWordsProps {
    /** Called with the viewer's call, once a blind replay has taken it. */
    onCall?: (call: StoryCall) => void;
}

/**
 * The number, title and caption of a replay's chapter, and the decision it is about. In their place, once a blind replay has come to
 * the decision, the question what the viewer's call is.
 */
export function StoryCaption({ session, theme: choice, onCall }: StoryCaptionProps): ReactNode {
    const theme = useChartTheme(choice);
    const { story, replay } = useTapeplotSnapshot(session);
    useBlindAnnouncements(replay?.blind ?? null);
    if (replay?.blind?.asking)
        return <CallQuestion theme={theme} onCall={(call) => session.watch(session.makeCall(call).then(() => onCall?.(call)))} />;
    const title = replay ? story?.marks[replay.chapter]?.title : undefined;
    return (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, minHeight: CAPTION_HEIGHT, gap: 6 }}>
            {replay ? (
                <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21 }}>
                    {title === undefined ? null : <Text style={{ fontWeight: '700' }}>{`${replay.chapter + 1}. ${title}  `}</Text>}
                    {replay.caption}
                </Text>
            ) : null}
            {replay?.decision ? <Decision decision={replay.decision} theme={theme} /> : null}
        </View>
    );
}

/** Has a screen reader say when a blind replay stops for the call, how the trade went after it, and that it plays blind again. */
function useBlindAnnouncements(blind: BlindReport | null): void {
    const { asking = false, call = null, text = null } = blind ?? {};
    const said = useRef<{ asking: boolean; call: StoryCall | null; text: string | null } | null>(null);
    const plays = blind !== null;
    useEffect(() => {
        const before = said.current;
        said.current = plays ? { asking, call, text } : null;
        // What the replay opens with is on screen already.
        if (!plays || before === null) return;
        if (asking && !before.asking) AccessibilityInfo.announceForAccessibility(BLIND_WORDS.asked);
        else if (text !== null && text !== before.text) AccessibilityInfo.announceForAccessibility(text);
        else if (call === null && before.call !== null) AccessibilityInfo.announceForAccessibility(BLIND_WORDS.restarted);
    }, [plays, asking, call, text]);
}

/** The question a blind replay asks at the decision, as tall as a caption so that the chart keeps its height. */
function CallQuestion({ theme, onCall }: { theme: ChartTheme; onCall: (call: StoryCall) => void }): ReactNode {
    return (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, minHeight: CAPTION_HEIGHT, gap: 6 }}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 15, lineHeight: 21, fontWeight: '700' }}>
                {BLIND_WORDS.question}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {STORY_CALLS.map((call) => (
                    <View
                        key={call}
                        style={{ flexGrow: 1, backgroundColor: theme.panel, borderWidth: 1, borderColor: theme.chipLine, borderRadius: 10 }}
                    >
                        <ControlButton label={BLIND_WORDS.calls[call]} theme={theme} onPress={() => onCall(call)}>
                            <ControlText color={theme.text}>{BLIND_WORDS.calls[call]}</ControlText>
                        </ControlButton>
                    </View>
                ))}
            </View>
        </View>
    );
}

function Decision({ decision, theme }: { decision: StoryDecisionReport; theme: ChartTheme }): ReactNode {
    const { role, label, detail, lines } = decision;
    return (
        <View
            accessible
            accessibilityLabel={[`Decision: ${label}`, detail, ...lines].filter((part) => part !== null).join('. ')}
            style={{
                borderLeftWidth: 3,
                borderLeftColor: role === 'rule' ? theme.accent : theme.muted,
                backgroundColor: theme.panel,
                padding: 10,
                borderRadius: 6
            }}
        >
            <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>{label}</Text>
            {detail === null ? null : <Text style={{ color: theme.label, fontSize: 13, lineHeight: 18 }}>{detail}</Text>}
            {lines.map((line, i) => (
                <Text key={i} style={{ color: theme.label, fontSize: 13, lineHeight: 18 }}>
                    {line}
                </Text>
            ))}
        </View>
    );
}
