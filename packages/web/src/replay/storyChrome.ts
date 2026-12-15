import type { LiveResult, PreparedStory } from '@tapeplot/core';
import { deepFreeze, formatDuration, signedPercent } from '@tapeplot/core/internal';
import type { ChartTheme } from '../theme/tokens';

/**
 * What a story's player shows around its chart, as text, and the sizes it is set at: the one source of both the
 * player's page elements (`StoryPlayer` in @tapeplot/react) and an exported picture of a story (`StoryFrameRenderer`),
 * so the two cannot say different things.
 */

/** The sizes of a story player's own text and parts, in CSS pixels, from the type styles of the look. */
export const STORY_CHROME = /* @__PURE__ */ deepFreeze({
    result: { size: 68, line: 68, weight: 700, tracking: '-0.03em' },
    /** The result in the embedded layout, which has less room above the chart. */
    resultEmbedded: { size: 40, line: 44, weight: 700, tracking: '-0.03em' },
    captionTitle: { size: 22, line: 28, weight: 700, tracking: '-0.01em' },
    captionText: { size: 16, line: 22, weight: 400, tracking: '0' },
    label: { size: 14, line: 16, weight: 500, tracking: '0.08em' },
    data: { size: 13, line: 16, weight: 400, tracking: '0' },
    badge: 26,
    chipHeight: 30,
    buttonSize: 36,
    /** The width of the speed control, which holds "0.5×" at the label size; as tall as the other buttons. */
    speedWidth: 52,
    /**
     * The narrowest the position slider gets: `full`, and `compact` in a transport row too narrow for every control at
     * that width, which also leaves the story's length out of the clock before anything wraps.
     */
    sliderMinWidth: { full: 80, compact: 40 },
    radius: 4,
    focusRing: 2,
    cardWidth: 260,
    /**
     * How far a card stands in a lower pane keeps off its reading: this far to each side of it and `cardReadingRoom.y`
     * above and below, room for the reading's mark and its label, which a pane that short leaves no other place for.
     */
    cardReadingRoom: { x: 96, y: 12 },
    /**
     * The most of a pane's area a card floating over the chart may take: a card that would take more, or that does not
     * fit inside the chart, is docked under the chart instead.
     */
    cardMaxShare: 0.4,
    /**
     * The most of the height under the header a docked card takes, the chart's with the dock: its detail and lines show
     * only while they fit in it.
     */
    dockMaxShare: 0.4,
    /** Padding around the player in each layout. */
    padding: { full: 24, embedded: 16, preview: 40 }
} as const);

/** The size of the player's fixed layouts. */
export const STORY_LAYOUT_SIZES = /* @__PURE__ */ deepFreeze({
    embedded: { width: 800, height: 500 },
    preview: { width: 1200, height: 630 }
} as const);

/**
 * The parts of a decision card, in CSS pixels: floating over the chart (`float`) and docked under it (`dock`). Each
 * text is `[size, line height]`; `kind` is the small capitals naming the evidence's role.
 */
export const STORY_CARD = /* @__PURE__ */ deepFreeze({
    /** Between a floating card and the edges of the pane it stays in. */
    margin: 8,
    float: { padding: 12, kind: [11, 14], label: [16, 22], detail: [14, 20], lines: [13, 18], gap: 4, linesGap: 6, lineGap: 2 },
    dock: { paddingX: 12, paddingY: 8, kind: [11, 14], label: [14, 18], detail: [13, 18], lines: [12, 16], gap: 4, kindGap: 8 }
} as const);

/** The headline result: "Flat" before the entry, the percent after, with its color. */
export function resultHeadline(result: LiveResult, theme: ChartTheme): { text: string; color: string } {
    if (result.state === 'flat') return { text: 'Flat', color: theme.text };
    const rounded = Math.round(result.percent * 100) / 100;
    return { text: signedPercent(result.percent), color: rounded > 0 ? theme.pos : rounded < 0 ? theme.neg : theme.text };
}

/** What a story's header says at a moment of its replay. */
export interface StoryHeaderText {
    /** The name line's items, in order: instrument, interval, side and the strategy's name; blind, the first two only. */
    name: readonly string[];
    /** What indexed prices are measured from, said once after the name; null for real prices. */
    basis: string | null;
    /** The result in large type, with its color. */
    headline: { text: string; color: string };
    /** The facts beside it: P&L (private stories only), R, MAE, MFE and Held once closed; the entry and price while open. */
    facts: readonly string[];
}

/** What a story's header shows given the live result: blind (`blind`), with nothing of the trade. */
export function storyHeaderText(input: {
    prepared: PreparedStory;
    result: LiveResult;
    theme: ChartTheme;
    /** Whether the forming bar is drawn along an illustrative path (`StoryFrame.illustrative`). */
    illustrative: boolean;
    blind: boolean;
    /** What indexed prices are measured from: the story's, or a blind replay's (`StoryDecision.priceBasis`). */
    basis: string | null;
}): StoryHeaderText {
    const { prepared, result, theme, illustrative, blind, basis } = input;
    const { story, outcome } = prepared;
    const headline = blind ? { text: 'Blind', color: theme.muted } : resultHeadline(result, theme);
    const facts: string[] = [];
    if (blind) {
        facts.push('Hidden until your call');
    } else if (result.state === 'closed') {
        if (result.money !== null) facts.push(`P&L ${result.money >= 0 ? '+' : '−'}${Math.abs(result.money).toFixed(2)}`);
        if (outcome.rMultiple !== null) facts.push(`R ${outcome.rMultiple >= 0 ? '+' : '−'}${Math.abs(outcome.rMultiple).toFixed(2)}`);
        facts.push(
            `MAE ${signedPercent(outcome.maePercent)}`,
            `MFE ${signedPercent(outcome.mfePercent)}`,
            `Held ${formatDuration(outcome.holdingSeconds)}`
        );
    } else if (result.state === 'open') {
        facts.push(`Open from ${prepared.price(result.basis)}`, `Now ${prepared.price(result.price)}`);
    } else {
        facts.push('No position');
    }
    if (illustrative) facts.push('Forming bar illustrative');
    // Blind, neither the side nor the strategy's name, which may say the side.
    const name = (
        blind
            ? [story.instrument.label, story.interval.label]
            : [story.instrument.label, story.interval.label, story.side === 'long' ? 'Long' : 'Short', story.strategy?.name]
    ).filter((part): part is string => part !== undefined && part !== '');
    return { name, basis, headline, facts };
}

/**
 * What the preview's footer says: the side and the fills ("Long 100.60 → 102.50", "Long 100.60 · open"), and the
 * summary. With `known`, only what is known at the cursor's time: the fills made by then, and the summary, which may
 * tell how the trade went, only at the end of the replay. Without it, the whole story, as the preview shows its end.
 */
export function storyPreviewText(
    prepared: PreparedStory,
    known?: { cursorTime: number; end: boolean }
): { fills: string; summary: string | null } {
    const { story } = prepared;
    const made = (time: number): boolean => known === undefined || time <= known.cursorTime;
    const entry = story.executions.find((execution) => execution.kind === 'entry');
    if (!entry) throw new Error('A story has an entry');
    const exit = story.executions.find((execution) => execution.kind === 'exit' && made(execution.time));
    const side = story.side === 'long' ? 'Long' : 'Short';
    const summary = known === undefined || known.end ? (story.summary ?? null) : null;
    if (!made(entry.time)) return { fills: side, summary };
    return { fills: `${side} ${prepared.price(entry.price)}${exit ? ` → ${prepared.price(exit.price)}` : ' · open'}`, summary };
}
