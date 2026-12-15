import {
    prepareStory,
    ReplayClock,
    shareStory,
    type PreparedStory,
    type StoryCall,
    type StoryShare,
    type TradeStory
} from '@tapeplot/core';
import { STORY_CALLS } from '@tapeplot/core/internal';
import { StoryPlayer, type StoryLayout } from '@tapeplot/react';
import { blueOrangeDark, blueOrangeLight, darkTheme, lightTheme, ReplayDriver, type ChartTheme, type StoryFrame } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { changedAfter, STORY_NAMES, tradeStory, type StoryName } from '../fixtures/tradeStories';
import { chartElement, markFailed, markReady } from './ready';

// A trade story in the story player.
//   ?story=breakout                           which fixture story, by its name in STORY_NAMES (breakout by default)
//   ?layout=full|embedded|preview             the player's layout (full by default)
//   ?theme=light, ?palette=blueOrange         the theme and the color-blind preset
//   ?pos=50.4                                 a still at a bar position: whole bars closed, and a fraction forming
//   ?chapter=2                                a still in the hold at the end of a chapter, counted from 1
//   ?at=end                                   a still at the end of the replay
//   ?changed=1                                the story with everything after the still's time changed, which must
//                                             draw the same picture
//   ?tall=1                                   the player between two screens of page, so the page can scroll
//   ?strategy=Name                            the strategy's name, as long as a host's may be
//   ?width=375                                the player this many pixels wide, as a narrow page makes it
//   ?height=720                               the player this many pixels tall, as a host may make the embedded one
//   ?hide=strategy,rules                      the story shared (shareStory) with these hidden
//   ?prices=indexed                           the story shared with its prices indexed to the entry
//   ?blind=1                                  the story played blind, stopped at the decision with its question
//   ?blind=1&call=long|short|pass             and that call made, at the end of the replay
// With hide or prices the story is shared, with what neither names shown and real prices.
// The full layout is 720 pixels tall, and taller by its companions for a story with them.
// With none of pos, chapter and at, the player runs on its own clock, which window.tapeplotStory drives.

/** What the browser tests read and change on the page. */
export interface StoryPageControls {
    /** The last frame drawn. */
    frame(): StoryFrame | null;
    /** The play times at which each chapter starts, and the end. */
    chapterStarts: number[];
    duration: number;
    seek(time: number): void;
    play(): void;
    pause(): void;
    playing(): boolean;
    /** Removes the player, as a host leaving the page would. */
    unmount(): void;
}

declare global {
    interface Window {
        tapeplotStory?: StoryPageControls;
    }
}

const query = new URLSearchParams(location.search);

function storyName(): StoryName {
    const name = query.get('story') ?? 'breakout';
    const known = STORY_NAMES.find((entry) => entry === name);
    if (!known) throw new Error(`No story named ${name}; the stories are ${STORY_NAMES.join(', ')}`);
    return known;
}

function layoutOf(): StoryLayout {
    const layout = query.get('layout') ?? 'full';
    if (layout !== 'full' && layout !== 'embedded' && layout !== 'preview') throw new Error(`No layout named ${layout}`);
    return layout;
}

function themeOf(): ChartTheme {
    const light = query.get('theme') === 'light';
    const base = light ? lightTheme : darkTheme;
    return query.get('palette') === 'blueOrange' ? { ...base, ...(light ? blueOrangeLight : blueOrangeDark) } : base;
}

/** The play time of the still the query asks for, or null to play. */
function stillTime(prepared: PreparedStory): number | null {
    const { timeline } = prepared;
    const pos = query.get('pos');
    if (pos !== null) return timeline.timeOf(Number(pos));
    const chapter = query.get('chapter');
    if (chapter !== null) {
        const index = Number(chapter) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= timeline.chapters.length)
            throw new Error(`The story has chapters 1 to ${timeline.chapters.length}, not ${chapter}`);
        // Half way through the hold that ends the chapter, when its badge, card and spotlight are all shown.
        return timeline.starts[index]! + timeline.playMs[index]! + timeline.holdMs[index]! / 2;
    }
    if (query.get('at') === 'end') return timeline.duration;
    return null;
}

const FULL_SIZE = { width: 1200, height: 720 };

/** The call `?call` makes in a blind replay, or null for none. */
function callOf(): StoryCall | null {
    const call = query.get('call');
    if (call === null) return null;
    const known = STORY_CALLS.find((entry) => entry === call);
    if (!known) throw new Error(`?call is one of ${STORY_CALLS.join(', ')}, not ${call}`);
    return known;
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** Presses a key on the player, as a viewer would. */
function press(key: string): void {
    const player = document.querySelector('[data-tapeplot-story]');
    if (!player) throw new Error('No player on the page');
    player.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/**
 * A blind replay at its decision, where it asks the viewer's call: then, with `call`, that call made and the replay at
 * its end. A blind replay plays on its own clock, which only the player's own keys and buttons move.
 */
async function playBlind(call: StoryCall | null): Promise<void> {
    await nextFrame();
    press('End');
    await nextFrame();
    if (document.querySelector('[data-tapeplot-question]') === null) throw new Error('The blind replay did not stop at its question');
    if (call === null) return;
    const answer = document.querySelector<HTMLButtonElement>(
        `[data-tapeplot-question] button[aria-label="${call[0]!.toUpperCase()}${call.slice(1)}"]`
    );
    if (!answer) throw new Error(`No ${call} answer`);
    answer.click();
    // The ordinary replay's clock is made after the call; then to its end.
    await nextFrame();
    await nextFrame();
    press('End');
    await nextFrame();
    if (document.querySelector('[data-tapeplot-call]') === null) throw new Error('The call is not stated');
}

/** The story shared as `?hide` and `?prices` say, or as it is when they say nothing. */
function sharedAsAsked(story: TradeStory): TradeStory {
    const hide = query.get('hide');
    const prices = query.get('prices');
    if (hide === null && prices === null) return story;
    const hidden = new Set(hide === null ? [] : hide.split(','));
    for (const name of hidden) if (name !== 'strategy' && name !== 'rules') throw new Error(`?hide takes strategy and rules, not ${name}`);
    if (prices !== null && prices !== 'real' && prices !== 'indexed') throw new Error(`?prices is real or indexed, not ${prices}`);
    const share: StoryShare = {
        strategy: hidden.has('strategy') ? 'hidden' : 'shown',
        rules: hidden.has('rules') ? 'hidden' : 'shown',
        prices: prices === 'indexed' ? 'indexed' : 'real'
    };
    return shareStory(story, share);
}

try {
    const layout = layoutOf();
    const theme = themeOf();
    const named = tradeStory(storyName());
    const strategyName = query.get('strategy');
    const story = sharedAsAsked(strategyName === null ? named : { ...named, strategy: { ...named.strategy, name: strategyName } });
    const width = query.get('width');
    const height = query.get('height');
    // A story with companions grows the full layout by their height; the page leaves that to the player.
    const fullHeight = layout === 'full' && !story.companions?.length ? { height: FULL_SIZE.height } : {};
    const style =
        width !== null || height !== null || layout === 'full'
            ? {
                  ...(width !== null ? { width: Number(width) } : layout === 'full' ? { width: FULL_SIZE.width } : {}),
                  ...(height !== null ? { height: Number(height) } : fullHeight)
              }
            : null;
    const original = prepareStory(story);
    const blind = query.get('blind') === '1';
    const call = callOf();
    if (call !== null && !blind) throw new Error('?call needs ?blind=1');
    const still = blind ? null : stillTime(original);
    if (blind && stillTime(original) !== null) throw new Error('A blind replay is shown at its decision or, with ?call, at its end');
    if (query.get('changed') === '1' && still === null) throw new Error('?changed=1 needs a still time');
    // The changed story, at the cursor's own time: anything the picture holds that it should not know differs in it.
    const prepared =
        still !== null && query.get('changed') === '1'
            ? prepareStory(changedAfter(story, original.source.cursor(original.timeline.positionAt(still, false)).view.cursorTime))
            : original;
    const driver = still === null && !blind ? new ReplayDriver(new ReplayClock(prepared.timeline.duration)) : null;
    let last: StoryFrame | null = null;
    const onFrame = (frame: StoryFrame): void => {
        last = frame;
        const data = document.documentElement.dataset;
        data.storyTime = String(frame.time);
        data.storyPosition = String(frame.position);
        data.storyChapter = String(frame.chapter);
        data.storyResult = frame.result.state;
    };
    if (query.get('tall') === '1') {
        const chart = chartElement();
        chart.style.margin = '1500px 0';
    }
    const root = createRoot(chartElement());
    let setShown: ((shown: boolean) => void) | null = null;
    function Page(): ReactNode {
        const [shown, show] = useState(true);
        setShown = show;
        if (!shown) return null;
        return (
            <StoryPlayer
                story={prepared}
                theme={theme}
                layout={layout}
                {...(blind ? { blind } : driver ? { driver } : { time: still ?? 0 })}
                onFrame={onFrame}
                attribution={<span style={{ fontSize: 14, letterSpacing: '0.08em', textTransform: 'uppercase' }}>Shared from a host</span>}
                {...(style ? { style } : {})}
            />
        );
    }
    flushSync(() => root.render(<Page />));
    if (blind) await playBlind(call);
    if (driver) {
        window.tapeplotStory = {
            frame: () => last,
            chapterStarts: prepared.timeline.chapters.map((_, i) => prepared.timeline.chapterStart(i)),
            duration: prepared.timeline.duration,
            seek: (time) => driver.seek(time),
            play: () => driver.play(),
            pause: () => driver.pause(),
            playing: () => driver.current().playing,
            unmount: () => {
                if (!setShown) throw new Error('The page has not rendered');
                const hide = setShown;
                flushSync(() => hide(false));
                driver.dispose();
            }
        };
    }
    await markReady();
} catch (error) {
    markFailed(error);
}
