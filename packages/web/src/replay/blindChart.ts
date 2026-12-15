import {
    buildScene,
    chapterCaption,
    type ReplayCursor,
    type ReplaySource,
    type SceneItem,
    type StoryDecision,
    type UnixSeconds,
    type PlayMs
} from '@tapeplot/core';
import type { ChartTheme } from '../theme/tokens';
import { MirroredBars } from './mirror';
import { replayBehavior, type ReplayViewport } from './storyChart';
import { chapterBadge } from './storyScene';

/** What a frame of a blind replay shows, for the player's own text. */
export interface BlindFrame {
    /** The play time the frame is drawn at. */
    time: PlayMs;
    position: number;
    /** The chapter playing, from 0, in the blind storyboard. */
    chapter: number;
    /** The chapter's lead (`StoryDecision.timeline`'s captions are its leads). */
    caption: string;
    /** The time on the market's clock at the cursor. */
    cursorTime: UnixSeconds;
    /** Whether the forming bar is drawn along an illustrative path rather than from finer bars. */
    illustrative: boolean;
}

/**
 * Draws a story played blind (see `StoryDecision`) on a viewport at any play time of its blind storyboard: the market
 * and nothing of the trade. `show(playMs)` moves a cursor on the story's bars to the blind timeline's position at that
 * time, never past the decision, and makes the viewport show the bars closed and the one forming there, the chapter's
 * numbered badge and the chapter's camera: no fill, stop, evidence, series, result or spotlight, and nothing colored by
 * the trade's side. It is given the story's bars only (`ReplaySource`), never the story, so nothing else can reach the
 * viewport.
 *
 * Moving forward costs O(log n) a bar, as a `StoryChart` does, and a frame depends on the time shown and never on the
 * way to it.
 */
export class BlindStoryChart {
    readonly decision: StoryDecision;
    readonly #viewport: ReplayViewport;
    readonly #cursor: ReplayCursor<unknown>;
    readonly #bars: MirroredBars;
    #theme: ChartTheme;
    #disposed = false;

    constructor(viewport: ReplayViewport, bars: ReplaySource<unknown>, decision: StoryDecision, theme: ChartTheme) {
        this.decision = decision;
        this.#viewport = viewport;
        this.#theme = theme;
        this.#cursor = bars.cursor(decision.timeline.start);
        viewport.setBehavior(replayBehavior(decision.prices));
        viewport.setBars([]);
        this.#bars = new MirroredBars(viewport);
    }

    /** Draws the blind replay at play time `playMs`; with `chapterSteps`, at the end of the chapter playing (reduced motion). */
    show(playMs: PlayMs, chapterSteps = false): BlindFrame {
        if (this.#disposed) throw new Error('This blind story chart has been disposed');
        const { timeline } = this.decision;
        const position = timeline.positionAt(playMs, chapterSteps);
        if (position > this.decision.position) {
            throw new Error(`A blind replay stands at ${position}, past its decision at ${this.decision.position}`);
        }
        const chapterIndex = timeline.chapterAt(playMs);
        const chapter = timeline.chapters[chapterIndex]!;
        this.#cursor.seek(position);
        const view = this.#cursor.view;
        this.#bars.sync(view);
        const items: SceneItem[] = [];
        if (chapter.badge && view.length > chapter.badge.index) {
            const { index, price } = chapter.badge;
            items.push(chapterBadge(String(chapterIndex + 1), index, price, view.bar(index).low, this.#theme));
        }
        this.#viewport.setScene(0, buildScene(items));
        this.#viewport.measurePriceAxis();
        if (view.length > 0) this.#viewport.setVisibleRange(timeline.cameraAt(playMs, chapterSteps));
        return {
            time: playMs,
            position,
            chapter: chapterIndex,
            caption: chapterCaption(chapter, position),
            cursorTime: view.cursorTime,
            illustrative: view.illustrative
        };
    }

    setTheme(theme: ChartTheme): void {
        this.#theme = theme;
        this.#viewport.setTheme(theme);
    }

    /** Leaves the viewport to its owner, with its scene taken off it. */
    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        if (this.#viewport.isDestroyed()) return;
        this.#viewport.setScene(0, null);
    }
}
