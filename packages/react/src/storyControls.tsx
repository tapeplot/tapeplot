import type { PreparedStory, ReplayTimeline, StoryCall } from '@tapeplot/core';
import { BLIND_WORDS, STORY_CALLS } from '@tapeplot/core/internal';
import { AXIS_FONT_FAMILY, STORY_CHROME, STORY_FONT_FAMILY, type ChartTheme } from '@tapeplot/web';
import { VISUALLY_HIDDEN } from '@tapeplot/web/internal';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type ReactNode, type RefObject } from 'react';
import { Caption, dataText, PreviewFooter } from './storyChromeParts';
import { useElementSize } from './storyCompanions';
import { formatClock, speedLabel, stepSpeed, type Playback, type StoryLayout } from './storyPlayback';

/** The space between the transport row's controls. */
const STRIP_GAP = 12;

const sliderMin = (compact: boolean): number => (compact ? STORY_CHROME.sliderMinWidth.compact : STORY_CHROME.sliderMinWidth.full);

/** A focus ring drawn only when the browser would show one for the keyboard (`:focus-visible`). */
function useFocusRing(theme: ChartTheme): { ring: CSSProperties; onFocus: (event: FocusEvent<HTMLElement>) => void; onBlur: () => void } {
    const [visible, setVisible] = useState(false);
    return {
        ring: visible ? { outline: `${STORY_CHROME.focusRing}px solid ${theme.accent}`, outlineOffset: 2 } : { outline: 'none' },
        onFocus: (event) => setVisible(event.currentTarget.matches(':focus-visible')),
        onBlur: () => setVisible(false)
    };
}

export function ControlButton(props: {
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

/**
 * The question a blind replay asks at the decision, in the caption's place under the chart, so it covers no bar in any
 * layout: "Your call", then long, short and pass, each a button, in a group named by the question.
 */
export function CallQuestion({ theme, onCall }: { theme: ChartTheme; onCall: (call: StoryCall) => void }): ReactNode {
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
                {BLIND_WORDS.question}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
                {STORY_CALLS.map((answer) => (
                    <ControlButton
                        key={answer}
                        label={BLIND_WORDS.calls[answer]}
                        theme={theme}
                        onClick={() => onCall(answer)}
                        style={{ height: STORY_CHROME.buttonSize, padding: '0 14px', flex: 'none' }}
                    >
                        {BLIND_WORDS.calls[answer]}
                    </ControlButton>
                ))}
            </div>
        </div>
    );
}

/** Two small charts side by side under a wide one: the companions under the story's chart. */
export function CompanionsIcon({ color }: { color: string }): ReactNode {
    return (
        <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden focusable="false">
            <path d="M1.5 1.5h13v6h-13zM1.5 9.5h5.5v3H1.5zM9 9.5h5.5v3H9z" fill="none" stroke={color} strokeWidth="1" />
        </svg>
    );
}

function PlayIcon({ playing, color }: { playing: boolean; color: string }): ReactNode {
    return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden focusable="false">
            {playing ? <path d="M3 2h3v10H3zM8 2h3v10H8z" fill={color} /> : <path d="M3 1.5v11l9.5-5.5z" fill={color} />}
        </svg>
    );
}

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

export function ChapterStrip(props: {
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
    const valueText = `${elapsed} of ${length}, chapter ${chapter + 1}: ${timeline.chapters[chapter]!.title}`;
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
                aria-valuetext={valueText}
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

/** The bottom region of `Player`: either the preview footer or the caption/question, transport strip, and live announcer. */
export function PlayerFooter(props: {
    layout: StoryLayout;
    prepared: PreparedStory;
    theme: ChartTheme;
    attribution: ReactNode;
    asking: boolean;
    onCall: (call: StoryCall) => void;
    chapterIndex: number;
    chapterTitle: string;
    caption: string;
    playback: Playback;
    timeline: ReplayTimeline;
    showCompanionsToggle: boolean;
    companionsShown: boolean;
    onToggleCompanions: () => void;
    showReplayBlind: boolean;
    onReplayBlind: () => void;
    announce: string;
}): ReactNode {
    const {
        layout,
        prepared,
        theme,
        attribution,
        asking,
        onCall,
        chapterIndex,
        chapterTitle,
        caption,
        playback,
        timeline,
        showCompanionsToggle,
        companionsShown,
        onToggleCompanions,
        showReplayBlind,
        onReplayBlind,
        announce
    } = props;
    if (layout === 'preview') return <PreviewFooter prepared={prepared} theme={theme} attribution={attribution} />;
    return (
        <>
            {asking ? (
                <CallQuestion theme={theme} onCall={onCall} />
            ) : (
                <Caption number={chapterIndex + 1} title={chapterTitle} caption={caption} theme={theme} />
            )}
            <ChapterStrip playback={playback} timeline={timeline} chapter={chapterIndex} theme={theme} chips={layout === 'full'}>
                {showCompanionsToggle && (
                    <ControlButton
                        label="Companion charts"
                        pressed={companionsShown}
                        theme={theme}
                        onClick={onToggleCompanions}
                        style={{ width: STORY_CHROME.buttonSize, height: STORY_CHROME.buttonSize, flex: 'none' }}
                    >
                        <CompanionsIcon color={companionsShown ? theme.text : theme.label} />
                    </ControlButton>
                )}
                {showReplayBlind && (
                    <ControlButton
                        label={BLIND_WORDS.againName}
                        theme={theme}
                        onClick={onReplayBlind}
                        style={{ height: STORY_CHROME.buttonSize, padding: '0 12px', flex: 'none' }}
                    >
                        {BLIND_WORDS.again}
                    </ControlButton>
                )}
            </ChapterStrip>
            <div aria-live="polite" role="status" style={VISUALLY_HIDDEN} data-tapeplot-story-announcer="">
                {announce}
            </div>
        </>
    );
}
