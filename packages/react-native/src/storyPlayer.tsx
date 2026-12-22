import type { TradeStory } from '@tapeplot/core';
import type { ChartTheme } from '@tapeplot/web';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useChartTheme, type ThemeChoice } from './look';
import type { StoryDecisionReport, StoryMark } from './protocol';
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
    /** Called as the finger carries the scrubber over the start of a chapter: play a haptic tick here. */
    onMark?: (mark: StoryMark) => void;
    /** Called with each error of the session (`TapeplotSession.onError`), and when the story cannot be opened. */
    onError?: (error: Error) => void;
    /** More of the app's own controls, under the player's. */
    children?: ReactNode;
    /** The player's own size: it fills it, and the chart takes what the words and the controls leave. */
    style?: StyleProp<ViewStyle>;
}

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

    const failed = useEffectEvent((error: Error) => onError?.(error));
    const listens = onError !== undefined;
    useEffect(() => (listens ? session.onError((error) => failed(error)) : undefined), [session, listens]);

    const known = reducedMotion !== null;
    const open = useEffectEvent(() => session.watch(session.openStory(story, { autoPlay, reducedMotion: reducedMotion ?? false })));
    useEffect(() => {
        if (known) open();
    }, [session, story, known]);
    useEffect(() => {
        if (reducedMotion !== null) session.watch(session.setReducedMotion(reducedMotion));
    }, [session, reducedMotion]);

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
            <StoryCaption session={session} theme={theme} />
            <StoryControls session={session} theme={theme} {...(onMark ? { onMark } : {})} />
            {children}
        </View>
    );
}

/** The props of the words around a replay. */
export interface StoryWordsProps {
    session: TapeplotSession;
    theme?: ThemeChoice;
}

/** A replay's live result in large type, what the trade is, the facts beside it, and the values of the panes. */
export function StoryResult({ session, theme: choice }: StoryWordsProps): ReactNode {
    const theme = useChartTheme(choice);
    const { replay } = useTapeplotSnapshot(session);
    const name = replay ? [...replay.name, ...(replay.basis === null ? [] : [replay.basis])].join(' · ') : ' ';
    return (
        <View accessible accessibilityRole="summary" style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 2 }}>
            <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>
                {name}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12 }}>
                <Text
                    style={{ color: replay?.headline.color ?? theme.text, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}
                >
                    {replay?.headline.text ?? ' '}
                </Text>
                <Text style={{ color: theme.label, fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 1 }}>
                    {replay?.facts.join('   ') ?? ''}
                </Text>
            </View>
            {replay?.readings.map((reading, i) => (
                <Text key={i} style={{ color: theme.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                    {reading.title} <Text style={{ color: reading.color ?? theme.text }}>{reading.value ?? '–'}</Text>
                </Text>
            ))}
        </View>
    );
}

/** The number, title and caption of a replay's chapter, and the decision it is about. */
export function StoryCaption({ session, theme: choice }: StoryWordsProps): ReactNode {
    const theme = useChartTheme(choice);
    const { story, replay } = useTapeplotSnapshot(session);
    const title = replay ? story?.marks[replay.chapter]?.title : undefined;
    return (
        // Tall enough for the usual caption, so that the chart keeps its height from chapter to chapter.
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, minHeight: 96, gap: 6 }}>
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
