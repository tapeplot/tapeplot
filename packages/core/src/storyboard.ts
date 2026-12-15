import type { ReplayCamera, ReplayChapter } from './replayTimeline';
import { deepFreeze } from './deepFreeze';

/**
 * The timings of the storyboard a trade plays to when its host gives none (`defaultStoryboard`). With `S` the setup's
 * first bar, `s` the signal bar, `e` the entry bar and `x` the exit bar, the replay opens with every bar before `S`
 * closed, and its time 0 is at `S`. Then up to seven chapters play, each holding for its `…PauseMs` at the end:
 *
 * 1. `setup`, `S` to `s`, in `setupMs`. `S` is the host's setup range, else `setupBars` before the signal bar, but at
 *    least `contextShare` of the bars before the signal bar stay closed as context.
 * 2. `signal`, bar `s`, in `signalMs`, stopping at `StoryboardSignal.until` when the decision was made inside the bar.
 * 3. `wait`, from the signal's end to `e`, `waitMsPerBar` within `waitMinMs` and `waitMaxMs`.
 * 4. `entry`, bar `e`, in `entryMs`. A signal or an exit on the entry bar is told in this chapter.
 * 5. `holding`, `e + 1` to `x`, `holdingMsPerBar` within `holdingMinMs` and `holdingMaxMs`.
 * 6. `exit`, bar `x`, in `exitMs`.
 * 7. `after`, up to `afterBars` faded bars after `x`, `afterMsPerBar` within `afterMinMs` and `afterMaxMs`.
 *
 * In a story, a chapter holds longer when it ends on something new to read (`readingPauseMs`): `readMsPerCharacter` for
 * each character of a caption told only at its end and of its decision card, up to `captionReadMs`, or `cardReadMs` with
 * a card, less the time the card was already up. The setup always holds for `setupPauseMs`: a blind replay plays it with
 * its caption hidden, and a hold that followed the caption would tell of it.
 *
 * A chapter with no bars is left out, and an open trade has no `exit` or `after`. The camera keeps `contextBars` before
 * the setup and `room` empty slots after the cursor in view, showing `span` to `maxSpan` bars.
 */
export const STORYBOARD = /* @__PURE__ */ deepFreeze({
    setupBars: 20,
    contextShare: 0.5,
    contextBars: 8,
    afterBars: 20,
    setupMs: 4500,
    setupPauseMs: 1500,
    signalMs: 1800,
    signalPauseMs: 600,
    waitMsPerBar: 300,
    waitMinMs: 1200,
    waitMaxMs: 3000,
    waitPauseMs: 400,
    entryMs: 2000,
    entryPauseMs: 800,
    holdingMsPerBar: 450,
    holdingMinMs: 2500,
    holdingMaxMs: 7000,
    holdingPauseMs: 500,
    exitMs: 2000,
    exitPauseMs: 1200,
    afterMsPerBar: 80,
    afterMinMs: 800,
    afterMaxMs: 1600,
    readMsPerCharacter: 45,
    captionReadMs: 2500,
    cardReadMs: 5000,
    span: 60,
    room: 10,
    maxSpan: 400
} as const);

/** The kinds of chapter the default storyboard makes, in the order they play. */
export type StoryboardChapterKind = 'setup' | 'signal' | 'wait' | 'entry' | 'holding' | 'exit' | 'after';

/** Every kind of chapter, in the order they play. */
export const STORYBOARD_CHAPTER_KINDS: readonly StoryboardChapterKind[] = ['setup', 'signal', 'wait', 'entry', 'holding', 'exit', 'after'];

/**
 * The bar a trade was decided on: `bar`, at or before the entry bar, and `until`, the position the signal chapter stops
 * at, after `bar` and no later than its close (`bar + 1`, the default). An `until` inside the bar is the moment the
 * decision was made while the bar was still forming.
 */
export interface StoryboardSignal {
    readonly bar: number;
    readonly until?: number;
}

/**
 * What `defaultStoryboard` needs of a trade to lay out its chapters: its bar count and highs, and the bars of its setup,
 * signal, entry and exit.
 */
export interface StoryboardTrade {
    /** How many bars the story has. */
    readonly barCount: number;
    /** Each bar's high, for where a badge stands. */
    readonly highs: ArrayLike<number>;
    /** The bar the trade is entered on. */
    readonly entry: number;
    /** The bar the trade is closed on; null for a trade still open. */
    readonly exit: number | null;
    /** The bars of the setup the host knows of, such as a range that was broken; both ends included, before the entry. */
    readonly setup?: { readonly from: number; readonly to: number };
    /**
     * The bar the trade was decided on. Left out, it is the bar before the entry (none for an entry on the first bar);
     * null when the host knows of no signal bar, so the storyboard has no signal chapter.
     */
    readonly signal?: StoryboardSignal | null;
}

const TITLES: Readonly<Record<StoryboardChapterKind, string>> = {
    setup: 'Setup',
    signal: 'Signal',
    wait: 'Until entry',
    entry: 'Entry',
    holding: 'Holding',
    exit: 'Exit',
    after: 'After'
};

const CAPTIONS: Readonly<Record<StoryboardChapterKind, string>> = {
    setup: 'The bars before the trade form.',
    signal: 'The bar before the entry forms and closes.',
    wait: 'The market moves on from the decision to the entry bar.',
    entry: 'The entry bar forms, and the trade is entered at its fill.',
    holding: 'The position is held while each bar forms.',
    exit: 'The exit bar forms, and the result locks at the fill.',
    after: 'The bars that came after the exit, shown faded as context.'
};

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);

/**
 * The default storyboard for a trade; see `STORYBOARD`. Throws for an entry or exit outside the bars, a setup after the
 * entry, or a signal after the entry bar or ending outside its own bar.
 */
export function defaultStoryboard(trade: StoryboardTrade): ReplayChapter[] {
    const { barCount: count, entry, exit, setup, highs } = trade;
    if (!(Number.isInteger(count) && count > 0)) throw new Error(`A storyboard needs a whole number of bars above 0, got ${count}`);
    if (!(Number.isInteger(entry) && entry >= 0 && entry < count))
        throw new Error(`The entry is on bar ${entry}, outside the ${count} bars`);
    if (exit !== null && !(Number.isInteger(exit) && exit >= entry && exit < count)) {
        throw new Error(`The exit is on bar ${exit}; it must be a bar from the entry's (${entry}) to the last (${count - 1})`);
    }
    if (
        setup &&
        !(Number.isInteger(setup.from) && Number.isInteger(setup.to) && setup.from >= 0 && setup.from <= setup.to && setup.to < entry)
    ) {
        throw new Error(
            `The setup runs from bar ${setup.from} to ${setup.to}; it must be whole bars, in order, before the entry on bar ${entry}`
        );
    }
    const signal = signalOf(trade);
    // The bar the chapters after the setup start on: the signal bar, else the entry bar.
    const first = signal ? signal.bar : entry;
    // At least `contextShare` of the bars before it stay closed as context, however the setup is chosen.
    const context = Math.ceil(first * STORYBOARD.contextShare);
    const start = Math.min(first, Math.max(setup ? setup.from : first - STORYBOARD.setupBars, context, 0));
    const camera: ReplayCamera = {
        span: STORYBOARD.span,
        room: STORYBOARD.room,
        anchor: Math.max(0, start - STORYBOARD.contextBars),
        maxSpan: STORYBOARD.maxSpan
    };
    const chapters: ReplayChapter[] = [];
    const add = (
        kind: StoryboardChapterKind,
        from: number,
        to: number,
        durationMs: number,
        pauseMs: number,
        title = TITLES[kind]
    ): void => {
        // The last bar closed when the chapter starts.
        const badgeBar = Math.floor(from) - 1;
        chapters.push({
            kind,
            title,
            // A caption that describes the chapter and tells nothing of the trade may show while the chapter plays too.
            caption: CAPTIONS[kind],
            lead: CAPTIONS[kind],
            from,
            to,
            pace: { durationMs },
            pauseMs,
            camera,
            ...(badgeBar >= 0 ? { badge: { index: badgeBar, price: highOf(highs, badgeBar) } } : {})
        });
    };
    if (first > start) add('setup', start, first, STORYBOARD.setupMs, STORYBOARD.setupPauseMs);
    // A signal on the entry bar that runs to its close is told with the entry.
    const signalWithEntry = signal !== null && signal.bar === entry && signal.until === entry + 1;
    if (signal && !signalWithEntry) add('signal', signal.bar, signal.until, STORYBOARD.signalMs, STORYBOARD.signalPauseMs);
    if (signal && !signalWithEntry && signal.until < entry) {
        const duration = clamp((entry - signal.until) * STORYBOARD.waitMsPerBar, STORYBOARD.waitMinMs, STORYBOARD.waitMaxMs);
        add('wait', signal.until, entry, duration, STORYBOARD.waitPauseMs);
    }
    const sameBar = exit === entry;
    add(
        'entry',
        signal && !signalWithEntry ? Math.max(signal.until, entry) : entry,
        entry + 1,
        STORYBOARD.entryMs,
        sameBar ? STORYBOARD.exitPauseMs : STORYBOARD.entryPauseMs,
        entryTitle(signalWithEntry, sameBar)
    );
    const holdingEnd = exit ?? count;
    const holdingBars = holdingEnd - (entry + 1);
    if (holdingBars > 0) {
        const duration = clamp(holdingBars * STORYBOARD.holdingMsPerBar, STORYBOARD.holdingMinMs, STORYBOARD.holdingMaxMs);
        add('holding', entry + 1, holdingEnd, duration, STORYBOARD.holdingPauseMs);
    }
    if (exit !== null && exit > entry) add('exit', exit, exit + 1, STORYBOARD.exitMs, STORYBOARD.exitPauseMs);
    if (exit !== null && exit + 1 < count) {
        const end = Math.min(count, exit + 1 + STORYBOARD.afterBars);
        const duration = clamp((end - exit - 1) * STORYBOARD.afterMsPerBar, STORYBOARD.afterMinMs, STORYBOARD.afterMaxMs);
        add('after', exit + 1, end, duration, 0);
    }
    return chapters;
}

/** What a chapter ends on that takes time to read (`readingPauseMs`). */
export interface ChapterReading {
    /** The characters of a caption told only once the chapter's bars have closed; 0 for one that showed while it played. */
    readonly caption: number;
    /** The chapter's decision card: its characters, and how long it is up before the hold. Null for none. */
    readonly card: { readonly characters: number; readonly shownMs: number } | null;
}

/** How long a chapter holds so what it ends on can be read: `pauseMs`, or longer by the rule on `STORYBOARD`. */
export function readingPauseMs(pauseMs: number, { caption, card }: ChapterReading): number {
    const needed = (caption + (card?.characters ?? 0)) * STORYBOARD.readMsPerCharacter;
    const most = card ? STORYBOARD.cardReadMs : STORYBOARD.captionReadMs;
    return Math.max(pauseMs, Math.round(Math.min(needed, most) - (card?.shownMs ?? 0)));
}

/** The entry chapter's title, naming the signal and the exit when they are told in it too. */
function entryTitle(withSignal: boolean, withExit: boolean): string {
    if (withSignal) return withExit ? 'Signal, entry and exit' : 'Signal and entry';
    return withExit ? 'Entry and exit' : TITLES.entry;
}

/** The trade's signal with its end worked out, or null without one; throws for a signal the storyboard cannot play. */
function signalOf(trade: StoryboardTrade): { bar: number; until: number } | null {
    const { entry } = trade;
    if (trade.signal === null) return null;
    if (trade.signal === undefined) return entry >= 1 ? { bar: entry - 1, until: entry } : null;
    const { bar } = trade.signal;
    if (!(Number.isInteger(bar) && bar >= 0 && bar <= entry)) {
        throw new Error(`The signal is on bar ${bar}; it must be a bar from the first to the entry's (${entry})`);
    }
    const until = trade.signal.until ?? bar + 1;
    if (!(Number.isFinite(until) && until > bar && until <= bar + 1)) {
        throw new Error(
            `The signal on bar ${bar} ends at ${until}; it must end after the bar opens and no later than its close (${bar + 1})`
        );
    }
    return { bar, until };
}

function highOf(highs: ArrayLike<number>, index: number): number {
    const high = highs[index];
    if (high === undefined || !Number.isFinite(high)) throw new Error(`Bar ${index} has no finite high for a badge to stand on`);
    return high;
}
