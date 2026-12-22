import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Bar, ControlButton, ControlText, Triangle } from './controls';
import { useChartTheme, type ThemeChoice } from './look';
import type { StoryMark } from './protocol';
import { StoryScrubber } from './scrubber';
import type { TapeplotSession } from './session';
import { useTapeplotSnapshot } from './useSession';

/** The speeds the replay's speed button goes through. */
export const REPLAY_SPEEDS: readonly number[] = Object.freeze([0.5, 1, 2, 4]);

/** The listed speed after `speed`, the first again after the last. */
export const nextSpeed = (speed: number): number => REPLAY_SPEEDS.find((listed) => listed > speed) ?? REPLAY_SPEEDS[0]!;

/** The props of `StoryControls`. */
export interface StoryControlsProps {
    session: TapeplotSession;
    theme?: ThemeChoice;
    /** Called as the finger carries the scrubber over the start of a chapter: play a haptic tick here. */
    onMark?: (mark: StoryMark) => void;
}

/** A replay's controls: play and pause, a bar back and forward, the speed, and the scrubber. Disabled until a story is open. */
export function StoryControls({ session, theme: choice, onMark }: StoryControlsProps): ReactNode {
    const theme = useChartTheme(choice);
    const { story, replay } = useTapeplotSnapshot(session);
    const disabled = !story || !replay;
    const { duration, marks } = story ?? { duration: 0, marks: [] };
    const { time, playing, speed, chapter } = replay ?? { time: 0, playing: false, speed: 1, chapter: 0 };
    const chapterTitle = marks[chapter]?.title;
    const step = (direction: 1 | -1): ReactNode => (
        <ControlButton
            label={direction === 1 ? 'One bar forward' : 'One bar back'}
            theme={theme}
            disabled={disabled || (direction === 1 ? time >= duration : time <= 0)}
            onPress={() => session.watch(session.step(direction))}
        >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                {direction === -1 ? <Bar color={theme.text} height={12} /> : null}
                <Triangle color={theme.text} direction={direction} size={12} />
                {direction === 1 ? <Bar color={theme.text} height={12} /> : null}
            </View>
        </ControlButton>
    );
    return (
        <View style={{ backgroundColor: theme.bg, paddingHorizontal: 12, paddingVertical: 4 }}>
            <View style={{ flexDirection: 'row' }}>
                <StoryScrubber
                    duration={duration}
                    time={time}
                    marks={marks}
                    theme={theme}
                    onSeek={(next) => {
                        if (!disabled) session.watch(session.seek(next));
                    }}
                    {...(onMark ? { onMark } : {})}
                    {...(chapterTitle === undefined ? {} : { valueText: `Chapter ${chapter + 1} of ${marks.length}, ${chapterTitle}` })}
                />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    {step(-1)}
                    <ControlButton
                        label={playing ? 'Pause' : 'Play'}
                        theme={theme}
                        primary
                        disabled={disabled}
                        onPress={() => session.watch(playing ? session.pause() : session.play())}
                    >
                        {playing ? (
                            <View style={{ flexDirection: 'row', gap: 4 }}>
                                <Bar color={theme.onAccent} height={16} />
                                <Bar color={theme.onAccent} height={16} />
                            </View>
                        ) : (
                            <Triangle color={theme.onAccent} direction={1} size={16} />
                        )}
                    </ControlButton>
                    {step(1)}
                </View>
                <ControlButton
                    label={`Speed ${speed} times`}
                    accessibilityHint={`Changes to ${nextSpeed(speed)} times`}
                    theme={theme}
                    disabled={disabled}
                    onPress={() => session.watch(session.setSpeed(nextSpeed(speed)))}
                >
                    <ControlText color={theme.text}>{`${speed}×`}</ControlText>
                </ControlButton>
            </View>
        </View>
    );
}
