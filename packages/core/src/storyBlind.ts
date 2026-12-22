import type { PriceFormat } from './priceFormat';
import { ReplayTimeline, type ReplayChapter } from './replayTimeline';
import { STORY_PRICE_BASIS, storyPosition, type PreparedStory, type StoryPrices } from './storyReplay';
import { signedPercent } from './storyText';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * A story played blind: the viewer sees the market up to the moment the trade was decided, with nothing of the trade,
 * makes their own call, and only then sees what happened. Blind is a way of playing a story, not a kind of document:
 * the document is the same, and the whole of it is on the viewer's device; hiding the outcome is a courtesy to the
 * viewer, not a secret kept from them.
 */

/** A viewer's call at the decision: the side they would have taken, or none. */
export type StoryCall = 'long' | 'short' | 'pass';

/** Every call, in the order the player offers them. */
export const STORY_CALLS: readonly StoryCall[] = /* @__PURE__ */ deepFreeze(['long', 'short', 'pass']);

/** What a player of a blind replay says beside its chart, one source for every player. */
export const BLIND_WORDS = /* @__PURE__ */ deepFreeze({
    /** Over the calls, in the caption's place, once the replay stands at the decision. */
    question: 'Your call',
    calls: { long: 'Long', short: 'Short', pass: 'Pass' },
    /** To a screen reader, when the replay stops there. */
    asked: 'The replay has stopped where the trade was decided. Your call: long, short or pass?',
    /** The result's name while it is hidden. */
    hiddenResult: 'Result hidden until your call',
    /** The control that plays it blind again after a call: its words, and its name. */
    again: 'Replay blind',
    againName: 'Replay blind from the start',
    /** To a screen reader, once it does. */
    restarted: 'Playing blind from the start.',
    /** In place of a story that cannot be played blind (`storyDecision` is null). */
    unavailable: 'This trade cannot be played blind: its replay shows nothing before the trade was decided.'
} as const satisfies { calls: Readonly<Record<StoryCall, string>> } & Readonly<Record<string, unknown>>);

/** Where a story is decided, and the part of its storyboard that plays blind up to there. */
export interface StoryDecision {
    /**
     * The replay position of the decision (see `storyDecisionPosition`): every bar the blind replay draws formed at or
     * before it. The decision can fall inside the entry bar, never after the first fill.
     */
    readonly position: number;
    /** The market time at the decision: the cursor's time there (`ReplayView.cursorTime`). */
    readonly time: UnixSeconds;
    /**
     * The storyboard played blind: the story's chapters that start before the decision, the one the decision falls
     * inside cut there, each with its title and its lead as its caption (a chapter's caption may tell what its end
     * shows, the lead tells nothing of what is to come), no spotlight or card, and no hold at the decision. It is the story's own timeline up to
     * the decision: at every play time up to its `duration` it stands at the same position, with the same camera, so the
     * ordinary replay carries on from `duration` where the blind one stopped.
     */
    readonly timeline: ReplayTimeline;
    /** The last price shown at the decision: the forming bar's close there, else the last closed bar's. */
    readonly price: number;
    /** How the story's prices are written, as `PreparedStory.prices`. */
    readonly prices: StoryPrices;
    /**
     * The format the blind replay's price axis, tags and crosshair take for indexed prices: a percent from `price`, the
     * price at the decision. An indexed price is a percent from the entry's fill, which comes after the decision, so
     * written that way the axis would show where the trade was entered. Null for real prices, written as they are.
     */
    readonly priceFormat: PriceFormat | null;
    /** What the blind replay's indexed prices are measured from, as the player says it (`STORY_PRICE_BASIS.decision`); null for real prices. */
    readonly priceBasis: string | null;
    /**
     * The same for each of the story's companions, in their order: indexed, a percent from the companion's last price
     * shown at the decision (its first bar's open while none is shown, when nothing on its axis is written); null for
     * real prices.
     */
    readonly companionFormats: readonly (PriceFormat | null)[];
}

/**
 * The replay position at which a story's trade was decided, from what its document says, whatever its storyboard:
 *
 * - with a signal decided while its bar formed (`StorySignal.decidedAt`), that moment;
 * - with a signal bar before the entry's bar, that bar's close (the default signal, the bar before the entry, closes
 *   where the entry's bar opens);
 * - otherwise (no signal, or the signal on the entry's own bar) the entry bar's open.
 *
 * It is never after the entry (the parser holds `decidedAt` to the entry), so every
 * fill comes at or after it. With the default storyboard it is where the signal chapter stops, or, with no signal
 * chapter, where the entry chapter starts.
 */
export function storyDecisionPosition(prepared: PreparedStory): number {
    const { story, entryBar, bars } = prepared;
    const signal = story.signal;
    if (signal === undefined || signal === null) return entryBar;
    const times = Float64Array.from(bars, (bar) => bar.time);
    const interval = story.interval.seconds;
    if (signal.decidedAt !== undefined) return storyPosition(times, interval, signal.decidedAt);
    const bar = Math.floor(storyPosition(times, interval, signal.time));
    return Math.min(bar + 1, entryBar);
}

/**
 * The decision of a story played blind and the storyboard that plays up to it (see `StoryDecision`); null for a story
 * that cannot be played blind, whose replay shows nothing forming before the decision: no signal and the entry on the
 * first bar the replay plays (or the decision before the storyboard starts), or a storyboard of its own that ends
 * before the decision. It also needs at least one observed price by the decision.
 */
export function storyDecision(prepared: PreparedStory): StoryDecision | null {
    const { timeline } = prepared;
    const position = storyDecisionPosition(prepared);
    if (!(position > timeline.start && position <= timeline.end)) return null;
    const chapters: ReplayChapter[] = [];
    for (const chapter of timeline.chapters) {
        if (chapter.from >= position) break;
        const cut = chapter.to > position;
        // A chapter cut at the decision plays its part at the chapter's own pace, so its times are the story's.
        const pace =
            cut && 'durationMs' in chapter.pace
                ? { durationMs: (chapter.pace.durationMs * (position - chapter.from)) / (chapter.to - chapter.from) }
                : chapter.pace;
        const text = chapter.lead ?? '';
        chapters.push({
            ...(chapter.kind === undefined ? {} : { kind: chapter.kind }),
            title: chapter.title,
            caption: text,
            ...(chapter.lead === undefined ? {} : { lead: chapter.lead }),
            from: chapter.from,
            to: cut ? position : chapter.to,
            pace,
            // The hold at the decision is the ordinary replay's: how long it is tells of the caption and card shown in it.
            ...(chapter.to >= position || chapter.pauseMs === undefined ? {} : { pauseMs: chapter.pauseMs }),
            camera: chapter.camera,
            ...(chapter.badge ? { badge: chapter.badge } : {})
        });
        if (cut) break;
    }
    const view = prepared.source.cursor(position).view;
    const price = view.lastClose();
    if (price === null) return null;
    const indexed = prepared.prices === 'indexed';
    return {
        position,
        time: view.cursorTime,
        timeline: new ReplayTimeline(chapters, { transitionMs: timeline.transitionMs }),
        price,
        prices: prepared.prices,
        priceFormat: indexed ? percentFromFormat(price) : null,
        priceBasis: indexed ? STORY_PRICE_BASIS.decision : null,
        companionFormats: prepared.companions.map((companion) => {
            if (!indexed) return null;
            const shown = companion.source.cursor(0);
            shown.seekTime(view.cursorTime);
            const base = shown.view.lastClose() ?? companion.bars[0]?.open;
            if (base === undefined) throw new Error(`Companion "${companion.companion.id}" has no bars`);
            return percentFromFormat(base);
        })
    };
}

/** A price format writing each price as a signed percent from `base`, and a change as percentage points of it. */
function percentFromFormat(base: number): PriceFormat {
    if (!(Number.isFinite(base) && base > 0)) throw new Error(`A percent is written from a positive price, got ${base}`);
    return {
        kind: 'custom',
        format: (value) => signedPercent((value / base - 1) * 100),
        amount: (change) => `${((change / base) * 100).toFixed(2)}%`
    };
}

/**
 * What the viewer is told after their call, beside the result: their call and the trade's side, with the trade's
 * result once it is locked (`result`, as the headline writes it), and nothing made up for the side not taken.
 */
export function storyCallText(call: StoryCall, side: 'long' | 'short', result: string | null): string {
    const chose = call === 'pass' ? 'You passed.' : `You chose ${call}.`;
    return `${chose} The trade was ${side}${result === null ? '' : `: ${result}`}.`;
}
