import {
    LABEL_GAP,
    MARKER_GAP,
    TEXT_FONT_SIZES,
    labelHeight,
    labelLeft,
    labelTop,
    labelWidth,
    signedPercent,
    storyValueText
} from '@tapeplot/core/internal';
import {
    spotlitSeries,
    type BarRange,
    type LiveResult,
    type MarkerItem,
    type PaneIndex,
    type PreparedStory,
    type ReplayChapter,
    type ReplayView,
    type RibbonItem,
    type SceneItem,
    type SceneLabel,
    type SceneLayer,
    type StoryEvidence,
    type StoryExecution,
    type StoryItem,
    type TextItem,
    type TradeStory
} from '@tapeplot/core';
import { RIBBON_FLAG_SIZES } from '../scene/drawRibbons';
import { tradeRibbonStyle, withAlpha, type ChartTheme } from '../theme/tokens';

/*
 * The scene of a trade story at a replay's cursor, drawn from the view so that nothing still to come is drawn: an item
 * appears when it becomes known, and the trade's ribbon grows with the bars until its exit lands. Rules are drawn in
 * the accent with solid lines, context in the muted color with dashed lines. Each pane has its own scene
 * (`storyPaneScenes`).
 *
 * Labels are laid out together (`SceneLabels`), in the order of `STORY_LABEL_PRIORITY`: the ribbon's flags, the
 * executions, the evidence, the chapter's badge, then series names. A label with no free place is left out, and labels
 * avoid only what the frame draws, so where a label goes tells nothing of what is to come.
 */

/** How strongly the story's fills and veils are drawn. */
export const STORY_LOOK = {
    /** The veil over the bars after the exit, in the background color. */
    afterExitVeil: 0.62,
    /** The veil over everything but the spotlit items while a chapter has a spotlight. */
    spotlightVeil: 0.58,
    /** The fill of a range box. */
    rangeFill: 0.1,
    /** The fill of a regime's band. */
    regimeFill: 0.07,
    /** A shape that is not in the spotlight, under the veil. */
    dimmed: 0.5,
    /** The columns of a series drawn as a histogram, in its role's color. */
    histogramFill: 0.55,
    ruleLine: 1.5,
    contextLine: 1,
    contextDash: [4, 3] as readonly number[],
    stopDash: [2, 3] as readonly number[],
    /** The radius of the mark of an add or a trim, of a point of evidence, and of a fill on a companion. */
    markRadius: 3.5
} as const;

/**
 * Which of the story's labels is kept first when two would collide: higher first. The ribbon's flags come before all. A
 * level in a lower pane is named at its line's right end (`lowerLevel`), after a reading there and before a line's name.
 */
export const STORY_LABEL_PRIORITY = { execution: 30, evidence: 20, lowerLevel: 18, series: 15, badge: 10, seriesAtRest: 5 } as const;

const MARK_RADIUS = STORY_LOOK.markRadius;

interface StorySceneInput {
    readonly prepared: PreparedStory;
    readonly view: ReplayView<StoryItem>;
    /** The chapter playing and its number, from 1, which its badge shows. */
    readonly chapter: ReplayChapter;
    readonly chapterNumber: number;
    readonly result: LiveResult;
    readonly theme: ChartTheme;
    /** The bars in view, so the veils cover them. */
    readonly range: BarRange;
}

const roleWord = (role: 'rule' | 'context'): string => (role === 'rule' ? 'rule' : 'context');

/**
 * A box a decision card keeps clear of: a lit mark or label of a frame, from `left` to `right` and `top` to `bottom` in
 * CSS pixels around the point at bar `index` and `price` of viewport pane `pane`.
 */
export interface StoryClearance {
    readonly pane: PaneIndex;
    readonly index: number;
    readonly price: number;
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    /**
     * The trade's own: a flag of its ribbon, or an execution's mark or label. A card keeps off these before anything
     * else and covers them last. Absent for the rest.
     */
    readonly trade?: true;
    /**
     * A ribbon's flag, which reaches the other way from its mast where its box would cross the pane's left or right
     * edge (`RibbonFlags`): mirror the box about the point there. Absent for the rest.
     */
    readonly flips?: true;
}

/**
 * The width of a character of the chart's font as a share of its size: JetBrains Mono's, a monospaced font, so a label's
 * width is known from its length (`AXIS_FONT_FAMILY`). Where another font stands in, the boxes are near enough: the
 * labels themselves keep off the card exactly (`Scene.keepClear`).
 */
const STORY_LABEL_ADVANCE = 0.6;

/**
 * What a decision card keeps clear of in the scenes of a frame (`storyPaneScenes`): every lit mark with its label, and
 * every label, each at the first place it takes when free; and the flags of the trade's ribbon on their mast, over and
 * under its line, since a flag takes either side. The flags and the executions' marks and labels are the trade's own
 * (`StoryClearance.trade`). A mark is lit when no spotlight is on or the spotlight holds it (`lit`); the scenes give
 * labels only to what is lit. A mark above a bar stands on the bar's high as drawn. `paneOf` gives the viewport's pane
 * of each scene, by its place in `scenes`.
 */
function markerClearance(pane: PaneIndex, item: MarkerItem, view: ReplayView<unknown>): StoryClearance {
    const r = item.radius;
    const { at } = item;
    const away = (at.gap ?? MARKER_GAP) + r;
    let price: number;
    let side: 'above' | 'below' | null;
    if ('bar' in at) {
        const bar = view.bar(Math.min(at.index, view.length - 1));
        side = at.bar === 'inside' ? null : at.bar;
        price = side === 'above' ? bar.high : side === 'below' ? bar.low : (bar.high + bar.low) / 2;
    } else {
        side = at.side ?? null;
        price = at.price;
    }
    const center = side === 'above' ? -away : side === 'below' ? away : 0;
    let box = { left: -r, top: center - r, right: r, bottom: center + r };
    if (item.label) {
        const placement = item.label.placement ?? side ?? 'right';
        const size = item.label.size ?? 'medium';
        const gap = r > 0 ? LABEL_GAP : 0;
        const width = labelWidth(item.label.text.length * TEXT_FONT_SIZES[size] * STORY_LABEL_ADVANCE);
        const height = labelHeight(size);
        const left = labelLeft(placement, r, gap, width);
        const top = center + labelTop(placement, r, gap, height);
        box = {
            left: Math.min(box.left, left),
            top: Math.min(box.top, top),
            right: Math.max(box.right, left + width),
            bottom: Math.max(box.bottom, top + height)
        };
    }
    return { pane, index: at.index, price, ...box, ...tradeOf(item.priority) };
}

function addItemClearances(
    pane: PaneIndex,
    item: SceneItem,
    view: ReplayView<unknown>,
    lit: (id: string) => boolean,
    boxes: StoryClearance[]
): void {
    if (item.kind === 'ribbon') {
        if (item.entryFlag) boxes.push(flagClearance(pane, 'entry', item.entry, item.entryFlag.text));
        if (item.exitFlag && item.exit) boxes.push(flagClearance(pane, 'exit', item.exit, item.exitFlag.text));
        return;
    }
    if (item.kind === 'text') {
        const placement = item.placement ?? 'right';
        const gap = placement === 'center' ? 0 : (item.gap ?? LABEL_GAP);
        const size = item.size ?? 'medium';
        const width = labelWidth(item.text.length * TEXT_FONT_SIZES[size] * STORY_LABEL_ADVANCE);
        const height = labelHeight(size);
        const left = labelLeft(placement, 0, gap, width);
        const top = labelTop(placement, 0, gap, height);
        boxes.push({ pane, ...item.at, left, top, right: left + width, bottom: top + height, ...tradeOf(item.priority) });
        return;
    }
    if (item.kind === 'marker' && item.id !== undefined && lit(item.id)) {
        boxes.push(markerClearance(pane, item, view));
    }
}

export function storyClearances(
    scenes: readonly (readonly SceneItem[])[],
    view: ReplayView<unknown>,
    lit: (id: string) => boolean,
    paneOf: (scene: number) => PaneIndex
): StoryClearance[] {
    const boxes: StoryClearance[] = [];
    for (const [order, items] of scenes.entries()) {
        const pane = paneOf(order);
        for (const item of items) addItemClearances(pane, item, view, lit, boxes);
    }
    return boxes;
}

/** Marks a box as the trade's own where its item has the executions' priority, which the scenes give only to them. */
const tradeOf = (priority: number | undefined): { trade?: true } => (priority === STORY_LABEL_PRIORITY.execution ? { trade: true } : {});

/**
 * The box of a ribbon's flag around its mast, as `RibbonFlags` lays it out: from the mast at the edge of the entry's slot
 * (or the exit's), reaching into the ribbon (right from the entry, left from the exit), over or under the line at the
 * flag's price, whichever the layout takes, so both.
 */
function flagClearance(pane: PaneIndex, end: 'entry' | 'exit', point: { index: number; price: number }, text: string): StoryClearance {
    const { height, notch, padding, offset } = RIBBON_FLAG_SIZES;
    const reach = 1 + notch + text.length * TEXT_FONT_SIZES.medium * STORY_LABEL_ADVANCE + 2 * padding;
    const entry = end === 'entry';
    return {
        pane,
        index: entry ? point.index - 0.5 : point.index + 0.5,
        price: point.price,
        left: entry ? 0 : -reach,
        top: -offset - height,
        right: entry ? reach : 0,
        bottom: offset + height,
        trade: true,
        flips: true
    };
}

/** Which of a story's scenes an item of a pane goes in: 0 for the price pane (no pane named), else 1 and on. */
export function storyPaneOf(story: TradeStory): (pane: string | undefined) => number {
    const order = new Map((story.panes ?? []).map((pane, k) => [pane.id, k + 1]));
    return (pane) => {
        if (pane === undefined) return 0;
        const index = order.get(pane);
        if (index === undefined) throw new Error(`The story has no pane "${pane}"`);
        return index;
    };
}

/**
 * The scene items of a story at its view's cursor, one list for each pane: the price pane's, then each of the story's
 * lower panes in order.
 */
export function storyPaneScenes(input: StorySceneInput): SceneItem[][] {
    const { prepared, view, chapter, theme, range } = input;
    const story = prepared.story;
    const panes: SceneItem[][] = [[], ...(story.panes ?? []).map((): SceneItem[] => [])];
    const items = panes[0]!;
    const visible = view.items();
    const last = view.length - 1;
    if (last < 0) return panes;
    const spotlight = chapter.spotlight ? new Set(chapter.spotlight) : null;
    const lit = (id: string): boolean => spotlight === null || spotlight.has(id);
    const exit = visible.find((item) => item.kind === 'execution' && item.execution.kind === 'exit');
    const paneOf = storyPaneOf(story);

    // Lit regimes, which the veil leaves uncovered.
    const holes: [number, number][] = [];
    if (spotlight !== null) {
        for (const item of visible) {
            if (item.kind !== 'evidence' || item.evidence.type !== 'regime' || !lit(item.id)) continue;
            const regime = item.evidence;
            const to = regime.to === undefined ? last : Math.min(barAt(view, regime.to), last);
            holes.push([Math.min(barAt(view, regime.from), last) - 0.5, to + 0.5]);
        }
        holes.sort((a, b) => a[0] - b[0]);
    }
    for (const paneItems of panes) {
        // Bars after the exit, faded: drawn over the bars and under what is drawn above them.
        if (exit && exit.kind === 'execution' && exit.bar < last) {
            paneItems.push({
                kind: 'band',
                fromIndex: exit.bar + 0.5,
                toIndex: Math.max(range.to, last) + 1,
                fill: withAlpha(theme.bg, STORY_LOOK.afterExitVeil),
                layer: 'above'
            });
        }
        if (spotlight !== null) {
            veil(
                paneItems,
                Math.min(range.from, 0) - 1,
                Math.max(range.to, last) + 1,
                holes,
                withAlpha(theme.bg, STORY_LOOK.spotlightVeil)
            );
        }
    }

    // The bars at which a series carries a labeled reading, which names the line there.
    const readings = new Map<string, Set<number>>();
    for (const item of visible) {
        if (item.kind === 'evidence') evidenceItems(panes, item.evidence, input, last, lit(item.id), paneOf, readings);
    }
    executionItems(items, visible, input, last, lit);

    if (chapter.badge) {
        const { index, price } = chapter.badge;
        items.push(chapterBadge(String(input.chapterNumber), index, price, view.bar(index).low, theme));
    }
    seriesLabels(panes, input, paneOf, readings);
    return panes;
}

/** The veil from `from` to `to`, leaving out the spans of `holes` (sorted by their starts). */
function veil(items: SceneItem[], from: number, to: number, holes: readonly [number, number][], fill: string): void {
    let start = from;
    for (const [left, right] of holes) {
        if (right <= start) continue;
        if (left >= to) break;
        if (left > start) items.push({ kind: 'band', fromIndex: start, toIndex: left, fill, layer: 'above' });
        start = Math.max(start, right);
    }
    if (start < to) items.push({ kind: 'band', fromIndex: start, toIndex: to, fill, layer: 'above' });
}

/**
 * The value of a story's series drawn on bar `index`: a closed bar's value, or the forming bar's forming value; null for
 * a gap, a bar not shown, or a series not current at the cursor. Reads only the view.
 */
export function seriesValueAt(view: ReplayView<unknown>, id: string, index: number): number | null {
    if (!view.seriesCurrent(id)) return null;
    if (index < view.seriesLength(id)) {
        const value = view.seriesValue(id, index);
        return Number.isNaN(value) ? null : value;
    }
    return index === view.closedBars ? view.seriesForming(id) : null;
}

/**
 * Where a series' line ends at the cursor: its forming value, else its last closed value, searched no further back than
 * bar `floor` so a frame costs no more for a longer series. Null when it has none there.
 */
export function seriesEnd(view: ReplayView<unknown>, id: string, floor: number): { index: number; value: number } | null {
    if (!view.seriesCurrent(id)) return null;
    const forming = view.seriesForming(id);
    if (forming !== null) return { index: view.closedBars, value: forming };
    for (let i = view.seriesLength(id) - 1; i >= Math.max(0, floor); i--) {
        const value = view.seriesValue(id, i);
        if (!Number.isNaN(value)) return { index: i, value };
    }
    return null;
}

/**
 * Each series' name at its line's end, in its role's color: every series at rest, only the lit ones under a spotlight.
 * A line whose end carries a labeled reading (`readings`, the bars of each series' readings) is named by the reading.
 */
function seriesLabels(
    panes: SceneItem[][],
    input: StorySceneInput,
    paneOf: (pane: string | undefined) => number,
    readings: ReadonlyMap<string, ReadonlySet<number>>
): void {
    const { prepared, view, chapter, theme, range } = input;
    const spotlight = chapter.spotlight !== undefined;
    const lit = spotlitSeries(prepared.story, chapter.spotlight);
    for (const entry of prepared.story.series ?? []) {
        if (spotlight && !lit.has(entry.id)) continue;
        const end = seriesEnd(view, entry.id, Math.floor(range.from));
        if (!end || readings.get(entry.id)?.has(end.index)) continue;
        const at = { index: end.index, price: end.value };
        panes[paneOf(entry.pane)]!.push({
            kind: 'text',
            id: entry.id,
            at,
            text: `${entry.label} · ${roleWord(entry.role)}`,
            color: entry.role === 'rule' ? theme.accent : theme.muted,
            size: 'small',
            weight: 'medium',
            background: theme.bg,
            placement: 'right',
            gap: LABEL_GAP + STORY_LOOK.markRadius,
            fallbacks: [
                { at: { index: end.index + 1, price: end.value }, placement: 'right' },
                { placement: 'above' },
                { placement: 'below' }
            ],
            clearOfBars: true,
            priority: spotlight ? STORY_LABEL_PRIORITY.series : STORY_LABEL_PRIORITY.seriesAtRest
        });
    }
}

/**
 * The chapter's number, in a box of the accent near the bar it stands on, as the caption under the chart is numbered.
 * It goes to the first of these places that covers no flag, no label and no bar drawn: above the bar (at `high`, the
 * storyboard's price), below it (at its `low`), to the left of the bar at its high, to the left at its low. With none
 * free it is left out; the caption under the chart still carries the number. The bar has closed when the chapter
 * starts, so its low is known.
 */
export function chapterBadge(text: string, index: number, high: number, low: number, theme: ChartTheme): TextItem {
    return {
        kind: 'text',
        id: 'chapter-badge',
        at: { index, price: high },
        text,
        color: theme.onAccent,
        background: theme.accent,
        size: 'large',
        weight: 'medium',
        placement: 'above',
        fallbacks: [
            { at: { index, price: low }, placement: 'below' },
            { at: { index: index - 0.5, price: high }, placement: 'left' },
            { at: { index: index - 0.5, price: low }, placement: 'left' }
        ],
        clearOfBars: true,
        priority: STORY_LABEL_PRIORITY.badge
    };
}

interface EvidenceDrawContext {
    panes: SceneItem[][];
    input: StorySceneInput;
    last: number;
    lit: boolean;
    color: string;
    width: number;
    dash: typeof STORY_LOOK.contextDash | undefined;
    strokeAlpha: number;
    priority: number;
    line: (alpha?: number) => string;
    shapeLayer: (normal: SceneLayer) => SceneLayer;
    label: (text: string) => SceneLabel | undefined;
    bar: (time: number) => number;
    paneOf: (pane: string | undefined) => number;
    readings: Map<string, Set<number>>;
}

function addLevelEvidenceItems(evidence: Extract<StoryEvidence<string>, { type: 'level' }>, ctx: EvidenceDrawContext): void {
    const from = ctx.bar(evidence.time);
    const to = evidence.until === undefined ? ctx.last : ctx.bar(evidence.until);
    const pane = ctx.paneOf(evidence.pane);
    const items = ctx.panes[pane]!;
    items.push({
        kind: 'segment',
        id: evidence.id,
        from: { index: from - 0.5, price: evidence.price },
        to: { index: to + 0.5, price: evidence.price },
        stroke: ctx.line(ctx.strokeAlpha),
        width: ctx.width,
        ...(ctx.dash ? { dash: ctx.dash } : {}),
        layer: ctx.shapeLayer('above')
    });
    const text = ctx.label(evidence.label);
    if (!text) return;
    const start = { index: from - 0.5, price: evidence.price };
    if (pane === 0) {
        const middle = { index: (from + to) / 2, price: evidence.price };
        items.push({
            kind: 'text',
            id: evidence.id,
            at: start,
            ...text,
            placement: 'right',
            fallbacks: [{ placement: 'left' }, { at: middle, placement: 'above' }, { at: middle, placement: 'below' }],
            priority: ctx.priority
        });
        return;
    }
    const along = from - 0.5;
    items.push({
        kind: 'text',
        id: evidence.id,
        at: { index: to, price: evidence.price },
        ...text,
        placement: 'right',
        gap: LABEL_GAP + MARK_RADIUS,
        fallbacks: [
            { placement: 'above' },
            { placement: 'below' },
            { at: start, placement: 'right' },
            { placement: 'left' },
            { placement: 'above', slideTo: along },
            { placement: 'below', slideTo: along },
            { placement: 'center', slideTo: along }
        ],
        priority: STORY_LABEL_PRIORITY.lowerLevel
    });
}

function addRangeEvidenceItems(evidence: Extract<StoryEvidence<string>, { type: 'range' }>, ctx: EvidenceDrawContext): void {
    const items = ctx.panes[0]!;
    const from = ctx.bar(evidence.from) - 0.5;
    const to = ctx.bar(evidence.to) + 0.5;
    items.push({
        kind: 'polygon',
        id: evidence.id,
        points: [
            { index: from, price: evidence.high },
            { index: to, price: evidence.high },
            { index: to, price: evidence.low },
            { index: from, price: evidence.low }
        ],
        fill: withAlpha(ctx.color, STORY_LOOK.rangeFill * (ctx.lit ? 1 : STORY_LOOK.dimmed)),
        stroke: ctx.line(ctx.strokeAlpha),
        width: ctx.width,
        ...(ctx.dash ? { dash: ctx.dash } : {}),
        layer: ctx.shapeLayer('below')
    });
    const text = ctx.label(evidence.label);
    if (!text) return;
    items.push({
        kind: 'text',
        id: evidence.id,
        at: { index: (from + to) / 2, price: evidence.high },
        ...text,
        placement: 'above',
        fallbacks: [{ at: { index: (from + to) / 2, price: evidence.low }, placement: 'below' }],
        priority: ctx.priority
    });
}

function addPatternEvidenceItems(evidence: Extract<StoryEvidence<string>, { type: 'pattern' }>, ctx: EvidenceDrawContext): void {
    const items = ctx.panes[0]!;
    for (let k = 1; k < evidence.points.length; k++) {
        const a = evidence.points[k - 1]!;
        const b = evidence.points[k]!;
        items.push({
            kind: 'segment',
            id: evidence.id,
            from: { index: ctx.bar(a.time), price: a.price },
            to: { index: ctx.bar(b.time), price: b.price },
            stroke: ctx.line(ctx.strokeAlpha),
            width: ctx.width,
            ...(ctx.dash ? { dash: ctx.dash } : {}),
            layer: ctx.shapeLayer('above')
        });
    }
    const end = evidence.points[evidence.points.length - 1]!;
    const text = ctx.label(evidence.label);
    if (text) {
        items.push({
            kind: 'text',
            id: evidence.id,
            at: { index: ctx.bar(end.time), price: end.price },
            ...text,
            placement: 'right',
            priority: ctx.priority
        });
    }
}

function addIndicatorEvidenceItems(evidence: Extract<StoryEvidence<string>, { type: 'indicator' }>, ctx: EvidenceDrawContext): void {
    const { input, panes, paneOf, readings, lit, color, priority } = ctx;
    const index = ctx.bar(evidence.time);
    const series =
        evidence.seriesId === undefined ? undefined : (input.prepared.story.series ?? []).find((entry) => entry.id === evidence.seriesId);
    const pane = paneOf(series ? series.pane : evidence.pane);
    const onSeries = series ? seriesValueAt(input.view, series.id, index) : null;
    const at: MarkerItem['at'] =
        onSeries !== null
            ? { index, price: onSeries }
            : pane !== 0
              ? { index, price: evidence.value }
              : evidence.price === undefined
                ? { index, bar: 'above' }
                : { index, price: evidence.price, side: 'above' };
    const fill = lit ? color : withAlpha(color, STORY_LOOK.dimmed);
    const text = ctx.label(`${evidence.label} ${input.prepared.reading(evidence)}`);
    if (!('price' in at) || at.side !== undefined) {
        addMark(panes[pane]!, { id: evidence.id, at, radius: MARK_RADIUS, fill, label: text, priority });
        return;
    }
    addMark(panes[pane]!, { id: evidence.id, at, radius: MARK_RADIUS, fill, label: undefined, priority });
    if (!text) return;
    panes[pane]!.push({
        kind: 'text',
        id: evidence.id,
        at,
        ...text,
        placement: 'right',
        gap: LABEL_GAP + MARK_RADIUS,
        fallbacks: [{ placement: 'above' }, { placement: 'below' }, { placement: 'left' }],
        priority
    });
    if (series) {
        const bars = readings.get(series.id) ?? new Set<number>();
        bars.add(index);
        readings.set(series.id, bars);
    }
}

function addPointEvidenceItems(
    evidence: Extract<StoryEvidence<string>, { type: 'confluence' | 'score' | 'custom' }>,
    ctx: EvidenceDrawContext
): void {
    const index = ctx.bar(evidence.time);
    const price = evidence.type === 'score' ? undefined : evidence.price;
    const words =
        evidence.type === 'score'
            ? `${evidence.label} ${storyValueText(evidence.value)}${evidence.max === undefined ? '' : `/${storyValueText(evidence.max)}`}`
            : evidence.label;
    const shape = evidence.type === 'confluence' ? 'square' : 'circle';
    const fill = ctx.lit ? ctx.color : withAlpha(ctx.color, STORY_LOOK.dimmed);
    const at = price === undefined ? { index, bar: 'above' as const } : { index, price, side: 'above' as const };
    addMark(ctx.panes[0]!, {
        id: evidence.id,
        at,
        radius: evidence.type === 'score' ? 0 : MARK_RADIUS,
        fill,
        label: ctx.label(words),
        priority: ctx.priority,
        shape
    });
}

function evidenceItems(
    panes: SceneItem[][],
    evidence: StoryEvidence<string>,
    input: StorySceneInput,
    last: number,
    lit: boolean,
    paneOf: (pane: string | undefined) => number,
    readings: Map<string, Set<number>>
): void {
    const { theme } = input;
    const rule = evidence.role === 'rule';
    const color = rule ? theme.accent : theme.muted;
    const ctx: EvidenceDrawContext = {
        panes,
        input,
        last,
        lit,
        color,
        width: rule ? STORY_LOOK.ruleLine : STORY_LOOK.contextLine,
        dash: rule ? undefined : STORY_LOOK.contextDash,
        strokeAlpha: lit ? 1 : STORY_LOOK.dimmed,
        priority: STORY_LABEL_PRIORITY.evidence,
        line: (alpha = 1): string => (alpha === 1 ? color : withAlpha(color, alpha)),
        shapeLayer: (normal: SceneLayer): SceneLayer => (input.chapter.spotlight ? (lit ? 'above' : 'below') : normal),
        label: (text: string): SceneLabel | undefined =>
            lit
                ? { text: `${text} · ${roleWord(evidence.role)}`, color, size: 'small', weight: 'medium', background: theme.bg }
                : undefined,
        bar: (time: number): number => Math.min(barAt(input.view, time), last),
        paneOf,
        readings
    };

    switch (evidence.type) {
        case 'level':
            addLevelEvidenceItems(evidence, ctx);
            return;
        case 'range':
            addRangeEvidenceItems(evidence, ctx);
            return;
        case 'pattern':
            addPatternEvidenceItems(evidence, ctx);
            return;
        case 'regime': {
            const from = ctx.bar(evidence.from) - 0.5;
            const to = (evidence.to === undefined ? last : ctx.bar(evidence.to)) + 0.5;
            panes[0]!.push({
                kind: 'band',
                id: evidence.id,
                fromIndex: from,
                toIndex: to,
                fill: withAlpha(color, STORY_LOOK.regimeFill * (lit ? 1 : STORY_LOOK.dimmed)),
                layer: 'below'
            });
            addMark(panes[0]!, {
                id: evidence.id,
                at: { index: ctx.bar(evidence.from), bar: 'above' },
                radius: 0,
                fill: color,
                label: ctx.label(`${evidence.label}: ${evidence.state}`),
                priority: ctx.priority
            });
            return;
        }
        case 'indicator':
            addIndicatorEvidenceItems(evidence, ctx);
            return;
        case 'confluence':
        case 'score':
        case 'custom':
            addPointEvidenceItems(evidence, ctx);
            return;
    }
}

interface MarkSpec {
    id: string;
    at: MarkerItem['at'];
    radius: number;
    fill: string;
    label: SceneLabel | undefined;
    priority: number;
    shape?: MarkerItem['shape'];
}

function addMark(items: SceneItem[], spec: MarkSpec): void {
    const { id, at, radius, fill, label, priority, shape = 'circle' } = spec;
    if (radius === 0 && !label) return;
    items.push({ kind: 'marker', id, at, shape, radius, fill, priority, ...(label ? { label: { ...label, placement: 'above' } } : {}) });
}

type ExecutionStoryItem = Extract<StoryItem, { kind: 'execution' }>;

function addStopItems(
    items: SceneItem[],
    stops: readonly ExecutionStoryItem[],
    end: number,
    input: StorySceneInput,
    lit: (id: string) => boolean
): void {
    const { prepared, theme } = input;
    for (const [k, stop] of stops.entries()) {
        const next = stops[k + 1];
        const to = next ? next.bar : end;
        const isLit = lit(stop.id);
        const color = isLit ? theme.neg : withAlpha(theme.neg, STORY_LOOK.dimmed);
        items.push({
            kind: 'segment',
            id: stop.id,
            from: { index: stop.bar - 0.5, price: stop.execution.price },
            to: { index: Math.max(to, stop.bar) + 0.5, price: stop.execution.price },
            stroke: color,
            width: 1,
            dash: STORY_LOOK.stopDash,
            layer: input.chapter.spotlight && isLit ? 'above' : 'below'
        });
        if (isLit && !next) {
            const stopEnd = { index: Math.max(to, stop.bar) + 0.5, price: stop.execution.price };
            items.push({
                kind: 'text',
                id: stop.id,
                at: stopEnd,
                text: `Stop ${prepared.price(stop.execution.price)}`,
                color: theme.neg,
                background: theme.bg,
                size: 'small',
                weight: 'medium',
                placement: 'right',
                fallbacks: [
                    { at: { index: stopEnd.index - 0.5, price: stopEnd.price }, placement: 'above' },
                    { at: { index: stopEnd.index - 0.5, price: stopEnd.price }, placement: 'below' }
                ],
                priority: STORY_LABEL_PRIORITY.execution
            });
        }
    }
}

function addFillItems(
    items: SceneItem[],
    executions: readonly ExecutionStoryItem[],
    input: StorySceneInput,
    lit: (id: string) => boolean
): void {
    const { prepared, theme } = input;
    for (const fill of executions) {
        const kind = fill.execution.kind;
        if (kind !== 'scaleIn' && kind !== 'partialExit') continue;
        const isLit = lit(fill.id);
        const at = { index: fill.bar, price: fill.execution.price };
        const fillColor = isLit ? theme.accent : withAlpha(theme.accent, STORY_LOOK.dimmed);
        addMark(items, {
            id: fill.id,
            at,
            radius: MARK_RADIUS,
            fill: fillColor,
            label: undefined,
            priority: STORY_LABEL_PRIORITY.execution
        });
        if (!isLit) continue;
        items.push({
            kind: 'text',
            id: fill.id,
            at,
            text: fillText(fill.execution, prepared),
            color: theme.text,
            size: 'small',
            weight: 'medium',
            background: theme.bg,
            placement: 'above',
            gap: MARK_RADIUS + LABEL_GAP,
            fallbacks: [{ placement: 'below' }, { placement: 'right' }, { placement: 'left' }],
            priority: STORY_LABEL_PRIORITY.execution
        });
    }
}

function executionItems(
    items: SceneItem[],
    visible: readonly StoryItem[],
    input: StorySceneInput,
    last: number,
    lit: (id: string) => boolean
): void {
    const { prepared, theme, result } = input;
    const story = prepared.story;
    const executions = visible.flatMap((item) => (item.kind === 'execution' ? [item] : []));
    const entry = executions.find((item) => item.execution.kind === 'entry');
    if (!entry) return;
    const style = tradeRibbonStyle(theme);
    const exit = executions.find((item) => item.execution.kind === 'exit');
    const ribbonLit = lit(entry.id) || (exit !== undefined && lit(exit.id));
    const ribbon: RibbonItem = {
        kind: 'ribbon',
        id: entry.id,
        entry: { index: entry.bar, price: entry.execution.price },
        side: story.side,
        fill: style.fill,
        line: style.line,
        ...(ribbonLit
            ? { entryFlag: { text: `${story.side === 'long' ? 'L' : 'S'} ${prepared.price(entry.execution.price)}`, ...style.entryFlag } }
            : {}),
        ...(exit
            ? {
                  exit: { index: exit.bar, price: exit.execution.price },
                  ...(ribbonLit && result.state === 'closed'
                      ? { exitFlag: { text: signedPercent(result.percent), ...(result.percent >= 0 ? style.profit : style.loss) } }
                      : {})
              }
            : {})
    };
    items.push(ribbon);
    addStopItems(
        items,
        executions.filter((item) => item.execution.kind === 'stop'),
        exit ? exit.bar : last,
        input,
        lit
    );
    addFillItems(items, executions, input, lit);
}

/** "Add 102.50", or "Add 50 @ 102.50" when the story shows size. */
function fillText(execution: StoryExecution, prepared: PreparedStory): string {
    const verb = execution.kind === 'scaleIn' ? 'Add' : 'Trim';
    const size = prepared.story.privacy === 'private' && execution.quantity !== undefined ? `${execution.quantity} @ ` : '';
    return `${verb} ${size}${prepared.price(execution.price)}`;
}

/** The bar shown that holds a time: the last shown bar for a time after it. Reads only the view. */
export function barAt(view: Pick<ReplayView<unknown>, 'length' | 'time'>, time: number): number {
    let low = 0;
    let high = view.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (view.time(middle) <= time) low = middle + 1;
        else high = middle;
    }
    return Math.max(0, low - 1);
}

/** The price an item of evidence points at, where it has one: a range's high, a pattern's last point. */
export function evidencePrice(evidence: StoryEvidence): number | null {
    switch (evidence.type) {
        case 'range':
            return evidence.high;
        case 'pattern':
            return evidence.points[evidence.points.length - 1]!.price;
        case 'level':
            return evidence.price;
        case 'regime':
        case 'score':
            return null;
        default:
            return evidence.price ?? null;
    }
}
