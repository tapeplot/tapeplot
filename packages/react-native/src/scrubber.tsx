import type { ChartTheme } from '@tapeplot/web';
import { useRef, useState, type ReactNode } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import { useScrubberEnds, type ViewRef } from './backGesture';
import { TOUCH_TARGET } from './controls';
import type { StoryMark } from './protocol';

/** The props of `StoryScrubber`. */
export interface StoryScrubberProps {
    /** How long the replay plays, in milliseconds. */
    duration: number;
    /** Where it is. */
    time: number;
    /** The places marked on the track, in order of time (`StoryReport.marks`). */
    marks: readonly StoryMark[];
    theme: ChartTheme;
    /** Called with each time the finger moves it to. */
    onSeek: (time: number) => void;
    /** Called when a finger takes hold of it, and when it lets go. */
    onScrub?: (scrubbing: boolean) => void;
    /** Called as the finger carries it over a mark, the last one passed when it passes several at once: play a haptic tick here. */
    onMark?: (mark: StoryMark) => void;
    /** What a screen reader says of where it is, such as the chapter's title. */
    valueText?: string;
}

const TRACK = 4;
const THUMB = 18;

/** The last mark between two times, whichever way time went: the one a finger moving between them has just passed. */
export function markPassed(marks: readonly StoryMark[], from: number, to: number): StoryMark | null {
    if (from === to) return null;
    const passed =
        to > from ? marks.filter(({ time }) => time > from && time <= to) : marks.filter(({ time }) => time < from && time >= to);
    return (to > from ? passed.at(-1) : passed[0]) ?? null;
}

/**
 * The replay's scrubber: a track with a mark where each chapter starts, moved by a finger anywhere on it. To a screen reader it
 * is one adjustable control that goes from chapter to chapter.
 *
 * On Android the track ends short of the screen's edges, so that a drag from the thumb at either end is the scrubber's and not the
 * system's back gesture (`useScrubberEnds`).
 */
export function StoryScrubber(props: StoryScrubberProps): ReactNode {
    const { duration, time, marks, theme, valueText } = props;
    const [width, setWidth] = useState(0);
    // Where the finger has it, so that it stays under the finger however late the page answers.
    const [held, setHeld] = useState<number | null>(null);
    const last = useRef(time);
    const view = useRef<ViewRef>(null);
    const { left, right } = useScrubberEnds(view, THUMB / 2);
    /** From the middle of the thumb at the start to its middle at the end. */
    const span = Math.max(1, width - left.thumb - right.thumb);
    const shown = Math.min(Math.max(held ?? time, 0), duration);
    const share = (at: number): number => (duration > 0 ? at / duration : 0);

    const seek = (next: number): void => {
        const mark = markPassed(marks, last.current, next);
        last.current = next;
        props.onSeek(next);
        if (mark) props.onMark?.(mark);
    };
    /** Moves it to where the finger is, `x` points from the left edge of what takes touches. */
    const move = (x: number): void => {
        const next = Math.min(Math.max((x + left.clear - left.thumb) / span, 0), 1) * duration;
        setHeld(next);
        if (next !== last.current) seek(next);
    };
    // Where the left edge of what takes touches is on the screen, found as the finger comes down:
    // later moves are measured from the screen's.
    const edge = useRef(0);
    const grant = ({ nativeEvent: { locationX, pageX } }: GestureResponderEvent): void => {
        edge.current = pageX - locationX;
        // From where the replay is, so that a tap beyond a mark ticks as a drag to there does.
        last.current = shown;
        props.onScrub?.(true);
        move(locationX);
    };
    const follow = ({ nativeEvent: { pageX } }: GestureResponderEvent): void => move(pageX - edge.current);
    const letGo = (): void => {
        setHeld(null);
        props.onScrub?.(false);
    };

    const step = (direction: 1 | -1): void => {
        const next = direction === 1 ? marks.find((mark) => mark.time > time) : [...marks].reverse().find((mark) => mark.time < time);
        last.current = time;
        seek(next?.time ?? (direction === 1 ? duration : 0));
    };

    const start = left.thumb - left.clear;
    return (
        <View
            ref={view}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            // On its own, so that it can be measured.
            collapsable={false}
            style={{ flex: 1, height: TOUCH_TARGET }}
        >
            <View
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                // A list around it may not take the finger back once it has hold of the thumb.
                onResponderTerminationRequest={() => false}
                onResponderGrant={grant}
                onResponderMove={follow}
                onResponderRelease={(event) => {
                    // A busy device may report no move between a place on the way and where the finger lifts.
                    follow(event);
                    letGo();
                }}
                onResponderTerminate={letGo}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="Replay position"
                accessibilityValue={{ text: valueText ?? `${Math.round(share(shown) * 100)} percent` }}
                accessibilityActions={[
                    { name: 'increment', label: 'Next chapter' },
                    { name: 'decrement', label: 'Previous chapter' }
                ]}
                onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
                style={{ position: 'absolute', top: 0, bottom: 0, left: left.clear, right: right.clear, justifyContent: 'center' }}
                testID="tapeplot-scrubber"
            >
                {/* Not touched itself, so a touch is always measured from the scrubber's own left edge. */}
                <View pointerEvents="none" style={{ height: THUMB, justifyContent: 'center' }}>
                    <View
                        style={{
                            position: 'absolute',
                            left: start,
                            right: right.thumb - right.clear,
                            height: TRACK,
                            borderRadius: TRACK / 2,
                            backgroundColor: theme.line
                        }}
                    />
                    <View
                        style={{
                            position: 'absolute',
                            left: start,
                            width: share(shown) * span,
                            height: TRACK,
                            borderRadius: TRACK / 2,
                            backgroundColor: theme.accent
                        }}
                    />
                    {marks.map((mark, i) => (
                        <View
                            key={i}
                            style={{
                                position: 'absolute',
                                left: start + share(mark.time) * span - 1,
                                width: 2,
                                height: 10,
                                borderRadius: 1,
                                backgroundColor: mark.time <= shown ? theme.accent : theme.muted
                            }}
                        />
                    ))}
                    <View
                        style={{
                            position: 'absolute',
                            left: start - THUMB / 2 + share(shown) * span,
                            width: THUMB,
                            height: THUMB,
                            borderRadius: THUMB / 2,
                            backgroundColor: theme.text
                        }}
                    />
                </View>
            </View>
        </View>
    );
}
