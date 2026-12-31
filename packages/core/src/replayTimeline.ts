import { upperBound } from './search';
import type { PlayMs } from './types';
import type { BarRange } from './viewport';

/**
 * A replay's storyboard as a pure function of play time: chapters, each playing a stretch of bars at its own pace and
 * holding at its end, and the camera that frames them. The same timeline gives the same position and camera at the same
 * time, so "the frame at time t" is one call, which is what a video export needs.
 */

/** How fast a chapter plays: a number of bars each second, or a fixed duration for the whole stretch. */
export type ReplayPace = { readonly barsPerSecond: number } | { readonly durationMs: number };

/**
 * What a chapter frames. The view's right edge is `room` empty slots after the cursor (`cameraRange`), and its left edge
 * is `span` slots before that, or further left to keep bar `anchor` in view, but never more than `maxSpan` slots before
 * the right edge, and never before the first bar's left edge while a slot of it is left: with fewer bars before the
 * cursor than the span holds, the view narrows to the bars and the room, and the bars widen to fill it (up to the
 * viewport's widest slot width, past which the empty slots come back on the left). The camera follows the cursor and
 * nothing else, and its anchor must be a bar at or before the chapter's start, so where it looks never depends on a bar
 * still to come.
 */
export interface ReplayCamera {
    /** Fewest bar slots in view. */
    readonly span: number;
    /** Empty slots between the right edge of the last closed bar and the right edge of the view; the forming bar grows into them. */
    readonly room: number;
    /** A bar kept whole at the left of the view while `maxSpan` allows. */
    readonly anchor?: number;
    /** Most bar slots in view. Defaults to no limit. */
    readonly maxSpan?: number;
}

/**
 * Where a chapter's numbered badge stands: on a bar that had closed when the chapter started, at a price, so the badge
 * says nothing of what is still to come.
 */
export interface ReplayBadge {
    readonly index: number;
    readonly price: number;
}

/**
 * One chapter of a replay's storyboard: the bars it plays, how fast, how long it holds, its camera and its words.
 */
export interface ReplayChapter {
    /**
     * A tag for the host, such as `entry`; the default storyboard sets one of `setup`, `signal`, `wait`, `entry`,
     * `holding`, `exit`, `after` (`STORYBOARD_CHAPTER_KINDS`).
     */
    readonly kind?: string;
    readonly title: string;
    /**
     * One sentence under the chart, told once the chapter's last bar has closed (`chapterCaption`): a caption may say
     * what only the chapter's end shows, such as a range's high or a fill's price, and must not say it sooner.
     */
    readonly caption: string;
    /** What shows under the chart while the chapter plays, before its caption is told; it must tell nothing of what is to come. */
    readonly lead?: string;
    /** The position the chapter starts at and the one it ends at, in bars (see `ReplayView.position`). */
    readonly from: number;
    readonly to: number;
    readonly pace: ReplayPace;
    /** How long it holds at its end before the next chapter starts. Defaults to 0. */
    readonly pauseMs?: number;
    readonly camera: ReplayCamera;
    /** The ids of the items the chapter is about; everything else is dimmed while it plays. None: nothing is dimmed. */
    readonly spotlight?: readonly string[];
    /** The id of the item whose decision card is shown while the chapter plays. */
    readonly card?: string;
    /** Where the chapter's number is shown on the chart: on a bar closed before the chapter starts. */
    readonly badge?: ReplayBadge;
}

/** Options of a `ReplayTimeline`. */
export interface ReplayTimelineOptions {
    /** How long the camera takes to move from one chapter's framing to the next's, in milliseconds. Defaults to 600. */
    readonly transitionMs?: number;
}

/** The default camera move between chapters. */
const CAMERA_TRANSITION_MS = 600;

/** A position this close to a whole bar is that bar, so a time worked back from a position lands on it exactly. */
const WHOLE_BAR = 1e-9;

const snap = (position: number): number => {
    const whole = Math.round(position);
    return Math.abs(position - whole) <= WHOLE_BAR ? whole : position;
};

/** The left edge of the first bar's slot, before which a camera shows no empty slots. */
const FIRST_SLOT_EDGE = -0.5;

/** The view a camera gives at `position`: see `ReplayCamera`. */
export function cameraRange(camera: ReplayCamera, position: number): BarRange {
    const to = position - 0.5 + camera.room;
    let from = to - camera.span;
    if (camera.anchor !== undefined) from = Math.min(from, camera.anchor - 0.5);
    if (camera.maxSpan !== undefined) from = Math.max(from, to - camera.maxSpan);
    // No empty slots before the first bar, while the view keeps at least one slot.
    if (from < FIRST_SLOT_EDGE) from = Math.min(FIRST_SLOT_EDGE, to - 1);
    return { from, to };
}

/** Eases a move in and out, so the camera starts and stops gently. */
const smoothStep = (t: number): number => t * t * (3 - 2 * t);

/** The chapters of a storyboard laid out on one clock. Throws for a storyboard it cannot play. */
export class ReplayTimeline {
    readonly chapters: readonly ReplayChapter[];
    /** When each chapter starts, in milliseconds of play. */
    readonly starts: readonly PlayMs[];
    /** How long each chapter plays its bars, and then holds. */
    readonly playMs: readonly number[];
    readonly holdMs: readonly number[];
    /** The whole storyboard's length in milliseconds: the play time it ends at. */
    readonly duration: PlayMs;
    readonly transitionMs: number;

    constructor(chapters: readonly ReplayChapter[], options: ReplayTimelineOptions = {}) {
        if (chapters.length === 0) throw new Error('A replay timeline needs at least one chapter');
        const transitionMs = options.transitionMs ?? CAMERA_TRANSITION_MS;
        if (!(transitionMs >= 0 && transitionMs < Infinity))
            throw new Error(`A camera transition must be 0 ms or more, got ${transitionMs}`);
        const starts: number[] = [];
        const playMs: number[] = [];
        const holdMs: number[] = [];
        let clock = 0;
        for (const [i, chapter] of chapters.entries()) {
            assertChapter(chapter, i, chapters[i - 1]);
            starts.push(clock);
            const play =
                'durationMs' in chapter.pace ? chapter.pace.durationMs : ((chapter.to - chapter.from) / chapter.pace.barsPerSecond) * 1000;
            playMs.push(play);
            holdMs.push(chapter.pauseMs ?? 0);
            clock += play + (chapter.pauseMs ?? 0);
        }
        this.chapters = chapters.slice();
        this.starts = starts;
        this.playMs = playMs;
        this.holdMs = holdMs;
        this.duration = clock;
        this.transitionMs = transitionMs;
    }

    /** The position the replay starts at. */
    get start(): number {
        return this.chapters[0]!.from;
    }

    /** The position it ends at. */
    get end(): number {
        return this.chapters[this.chapters.length - 1]!.to;
    }

    /** The chapter playing at `playMs` (clamped to the timeline): the last whose start is at or before it. */
    chapterAt(playMs: PlayMs): number {
        return Math.max(0, upperBound(this.starts, this.clamp(playMs)) - 1);
    }

    /**
     * The position at `playMs`. With `chapterSteps`, as while playing with reduced motion, it is the end of the chapter
     * playing, so the replay moves from one chapter's end to the next instead of animating the bars between.
     */
    positionAt(playMs: PlayMs, chapterSteps = false): number {
        const at = this.clamp(playMs);
        const index = this.chapterAt(at);
        const chapter = this.chapters[index]!;
        if (chapterSteps) return chapter.to;
        const into = at - this.starts[index]!;
        const play = this.playMs[index]!;
        if (into >= play || play === 0) return chapter.to;
        return snap(chapter.from + ((chapter.to - chapter.from) * into) / play);
    }

    /** The earliest time at which the replay stands at `position` (clamped to the timeline's start and end). */
    timeOf(position: number): PlayMs {
        if (Number.isNaN(position)) throw new Error('A position must be a number, got NaN');
        const at = Math.min(Math.max(position, this.start), this.end);
        for (const [index, chapter] of this.chapters.entries()) {
            if (chapter.to < at) continue;
            if (chapter.to === chapter.from) return this.starts[index]!;
            return this.starts[index]! + ((at - chapter.from) / (chapter.to - chapter.from)) * this.playMs[index]!;
        }
        return this.duration;
    }

    /** When chapter `index` starts. */
    chapterStart(index: number): PlayMs {
        const start = this.starts[index];
        if (start === undefined) throw new Error(`The timeline has no chapter ${index}; it has ${this.chapters.length}`);
        return start;
    }

    /**
     * The view at `playMs`: the chapter's camera at the position then, moving smoothly from the previous chapter's framing
     * over the first `transitionMs` of a chapter. With `chapterSteps` there is no move: each chapter's framing at its end.
     */
    cameraAt(playMs: PlayMs, chapterSteps = false): BarRange {
        const at = this.clamp(playMs);
        const index = this.chapterAt(at);
        const chapter = this.chapters[index]!;
        const position = this.positionAt(at, chapterSteps);
        const range = cameraRange(chapter.camera, position);
        const into = at - this.starts[index]!;
        if (chapterSteps || index === 0 || into >= this.transitionMs) return range;
        const before = cameraRange(this.chapters[index - 1]!.camera, position);
        const t = smoothStep(into / this.transitionMs);
        return { from: before.from + (range.from - before.from) * t, to: before.to + (range.to - before.to) * t };
    }

    /**
     * The time one bar on from `playMs`: the earliest time the replay stands at the next whole bar after its position
     * then, or one bar back with `direction` -1. Clamped to the timeline.
     */
    stepTime(playMs: PlayMs, direction: 1 | -1): PlayMs {
        const position = this.positionAt(playMs);
        const target = direction === 1 ? Math.floor(position + WHOLE_BAR) + 1 : Math.ceil(position - WHOLE_BAR) - 1;
        return this.timeOf(target);
    }

    private clamp(ms: PlayMs): PlayMs {
        if (Number.isNaN(ms)) throw new Error('A replay time must be a number of milliseconds, got NaN');
        return Math.min(Math.max(ms, 0), this.duration);
    }
}

function assertChapterPace(chapter: ReplayChapter, where: string): void {
    const { pace, from, to } = chapter;
    if ('durationMs' in pace) {
        if (!(pace.durationMs >= 0 && pace.durationMs < Infinity)) throw new Error(`${where} lasts ${pace.durationMs} ms; give 0 or more`);
    } else if (!(pace.barsPerSecond > 0 && pace.barsPerSecond < Infinity)) {
        throw new Error(`${where} plays ${pace.barsPerSecond} bars a second; give a positive number`);
    } else if (to === from) {
        throw new Error(`${where} plays no bars, so its pace must be a duration, not bars a second`);
    }
    const pause = chapter.pauseMs ?? 0;
    if (!(pause >= 0 && pause < Infinity)) throw new Error(`${where} pauses for ${pause} ms; give 0 or more`);
}

function assertChapterCamera(chapter: ReplayChapter, where: string): void {
    const { camera, from } = chapter;
    if (!(camera.span > 0 && camera.span < Infinity))
        throw new Error(`${where} has a camera span of ${camera.span}; give a positive number of bars`);
    if (!(camera.room >= 0 && camera.room < Infinity)) throw new Error(`${where} has camera room of ${camera.room}; give 0 or more bars`);
    if (camera.maxSpan !== undefined && !(camera.maxSpan >= camera.span)) {
        throw new Error(`${where} has a camera maxSpan of ${camera.maxSpan}, below its span of ${camera.span}`);
    }
    if (camera.anchor !== undefined && !(Number.isFinite(camera.anchor) && camera.anchor <= from)) {
        throw new Error(`${where} anchors its camera at bar ${camera.anchor}, after its start at ${from}; a camera may only look back`);
    }
}

function assertChapterMeta(chapter: ReplayChapter, where: string): void {
    if (chapter.card !== undefined && (typeof chapter.card !== 'string' || chapter.card === ''))
        throw new Error(`${where} has an empty card id`);
    if (chapter.spotlight !== undefined && !chapter.spotlight.every((id) => typeof id === 'string' && id !== '')) {
        throw new Error(`${where} has an empty id in its spotlight`);
    }
    const { badge, from } = chapter;
    if (badge === undefined) return;
    if (!(Number.isInteger(badge.index) && Number.isFinite(badge.price))) {
        throw new Error(`${where} has a badge at bar ${badge.index}, price ${badge.price}; give a whole bar index and a finite price`);
    }
    if (!(badge.index >= 0 && badge.index + 1 <= from)) {
        throw new Error(`${where} puts its badge on bar ${badge.index}, which has not closed when the chapter starts at ${from}`);
    }
}

function assertChapter(chapter: ReplayChapter, i: number, previous: ReplayChapter | undefined): void {
    const where = `Chapter ${i + 1} ("${chapter.title}")`;
    if (typeof chapter.title !== 'string' || chapter.title.trim() === '') throw new Error(`Chapter ${i + 1} has no title`);
    if (typeof chapter.caption !== 'string') throw new Error(`${where} has no caption`);
    if (chapter.lead !== undefined && typeof chapter.lead !== 'string') throw new Error(`${where} has a lead that is not text`);
    const { from, to } = chapter;
    if (!(Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to >= from)) {
        throw new Error(`${where} plays from ${from} to ${to}; it needs finite positions, 0 or more, the end at or after the start`);
    }
    if (previous && from !== previous.to) throw new Error(`${where} starts at ${from}, not where chapter ${i} ends (${previous.to})`);
    assertChapterPace(chapter, where);
    assertChapterCamera(chapter, where);
    assertChapterMeta(chapter, where);
}

/**
 * What a chapter shows under the chart at a position: its lead (or nothing) while it plays, and its caption once the
 * position reaches the chapter's end, when every bar it tells of has closed.
 */
export function chapterCaption(chapter: ReplayChapter, position: number): string {
    return position >= chapter.to ? chapter.caption : (chapter.lead ?? '');
}
