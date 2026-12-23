import {
    buildScene,
    chapterCaption,
    spotlitSeries,
    type AreaStyle,
    type Bar,
    type EvidenceRole,
    type HistogramStyle,
    type LineSeriesStyle,
    type StoryPrices,
    type LiveResult,
    type PaneIndex,
    type PreparedStory,
    type SceneBox,
    type SceneItem,
    type ReplayChapter,
    type ReplayCursor,
    type ReplayView,
    type StoryEvidence,
    type StoryItem,
    type ViewportBehavior,
    type PlayMs
} from '@tapeplot/core';
import { evidenceTimes, sameBoxes, storyResultInView, deepFreeze } from '@tapeplot/core/internal';
import type { CanvasViewportHandle } from '../renderer/viewportOptions';
import { withAlpha, type ChartTheme } from '../theme/tokens';
import { MirroredBars, MirroredSeries } from './mirror';
import {
    barAt,
    evidencePrice,
    seriesEnd,
    seriesValueAt,
    STORY_LOOK,
    storyClearances,
    storyPaneOf,
    storyPaneScenes,
    type StoryClearance
} from './storyScene';

/** The parts of a viewport any replay chart drives: its bars, its scene, its view and its theme. */
export type ReplayViewport = Pick<
    CanvasViewportHandle,
    'setBehavior' | 'setBars' | 'updateBar' | 'setScene' | 'measurePriceAxis' | 'setVisibleRange' | 'setTheme' | 'isDestroyed'
>;

/** The parts of a viewport a story chart drives: a replay's, series for the story's values and its result, and its panes. */
export type StoryViewport = ReplayViewport &
    Pick<CanvasViewportHandle, 'addArea' | 'addLine' | 'addHistogram' | 'addPane' | 'removePane' | 'paneWeights' | 'setPriceScale'>;

/**
 * How much of the chart's height a story's lower panes take between them, by how many there are: the price pane keeps
 * the rest. Each lower pane gets an equal part.
 */
export const STORY_PANES = /* @__PURE__ */ deepFreeze({ share: [0, 0.24, 0.38] as readonly number[] } as const);

/** The weight each of `count` lower panes gets beside a price pane of weight 1, for them to take `STORY_PANES.share`. */
export function storyPaneWeight(count: number): number {
    const share = STORY_PANES.share[count];
    if (share === undefined || count < 1)
        throw new Error(`A story chart lays out 1 to ${STORY_PANES.share.length - 1} lower panes, not ${count}`);
    return share / (count * (1 - share));
}

/** A story's lower pane as a frame shows it: its title, and its first series' value at the cursor, for its title chip. */
export interface StoryPaneFrame {
    /** The pane's id in the story. */
    id: string;
    /** Where it is in the viewport. */
    pane: PaneIndex;
    title: string;
    /**
     * The value of the pane's first series on the newest bar it has one, written as a reading's label in the pane writes it
     * (`storyReadingText`); null for none.
     */
    value: string | null;
    /** The color that series is drawn in; null with no value. */
    color: string | null;
}

/**
 * A box of a viewport pane, in CSS pixels from the pane's top-left corner, that a story's labels keep off: what the
 * player draws over the pane, as its decision card or a lower pane's title chip (`StoryChart.keepClear`).
 */
export interface StoryKeepClear extends SceneBox {
    readonly pane: PaneIndex;
}

/** What a replay viewport lets the user do: nothing that moves the view, which the storyboard's camera owns. */
export const REPLAY_BEHAVIOR: Readonly<Partial<ViewportBehavior>> = /* @__PURE__ */ deepFreeze({
    wheel: false,
    pinch: false,
    dragPan: false,
    priceAxisDrag: false,
    separatorDrag: false,
    keyboard: false
});

/**
 * A replay of indexed prices (`PreparedStory.prices`) shows its last price alone on the tag: as a percent from the
 * entry, a change from the bar before beside it would be a second percent near the same figure, read as the same.
 */
const INDEXED_REPLAY_BEHAVIOR: Partial<ViewportBehavior> = { ...REPLAY_BEHAVIOR, lastPriceChange: 'none' };

/** The behavior of a replay's viewport whose prices are written as `prices` says. */
export function replayBehavior(prices: StoryPrices): Partial<ViewportBehavior> {
    return prices === 'indexed' ? INDEXED_REPLAY_BEHAVIOR : REPLAY_BEHAVIOR;
}

/** The opacity of the shaded profit or loss between the entry price and the price now. */
const RESULT_AREA_OPACITY = 0.16;

/**
 * The newest bars a decision card keeps off however short the chapter playing is, so a one-bar chapter's card does not
 * hide the bars that led to it.
 */
export const CARD_CLEAR_BARS = 12;

/** A bar as drawn in a frame: its index and its high and low, the forming bar's as far as it has formed. */
export interface FrameBar {
    index: number;
    high: number;
    low: number;
}

/** What a frame of a story shows, for the player's own text. */
export interface StoryFrame {
    /** The play time the frame is drawn at. */
    time: PlayMs;
    position: number;
    /** The chapter playing, from 0. */
    chapter: number;
    /** What shows under the chart: the chapter's lead while it plays, its caption once its bars have closed (`chapterCaption`). */
    caption: string;
    /** The time on the market's clock at the cursor. */
    cursorTime: number;
    result: LiveResult;
    /** Whether the forming bar is drawn along an illustrative path rather than from finer bars. */
    illustrative: boolean;
    /**
     * The evidence whose decision card shows, with where it is anchored, and the bars the card keeps off where there is
     * room (`decisionCardPlacement`): those of the chapter playing that are drawn, the forming bar as far as it has
     * formed, and at least the newest `CARD_CLEAR_BARS`. Null for none.
     */
    card: {
        evidence: StoryEvidence<string>;
        index: number;
        price: number;
        pane: PaneIndex;
        avoid: readonly FrameBar[];
        /** The lit marks and labels of the frame, in every pane, which the card keeps clear of too (`storyClearances`). */
        clear: readonly StoryClearance[];
    } | null;
    /** The story's lower panes, top to bottom; empty for a story without. */
    panes: readonly StoryPaneFrame[];
}

interface ChartSeries {
    id: string;
    mirror: MirroredSeries<LineSeriesStyle> | MirroredSeries<HistogramStyle>;
    /** Gives the series its style, lit or not, in the chart's theme now. */
    restyle: (lit: boolean) => void;
    /** Whether it is drawn lit, over the veil: the style it was given last. */
    lit: boolean;
}

/**
 * Draws a trade story on a viewport at any play time. `show(playMs)` moves the replay's cursor there and makes the
 * viewport show what the cursor's view holds and nothing else: the bars, the series as far as they are known, the
 * profit or loss so far, the scene of what is known (`storyPaneScenes`) and the chapter's camera. The story's lower
 * panes are added below the viewport's when the chart is made, and taken off by `dispose`. Moving forward adds only
 * what is new; moving back gives the viewport the view's bars again; either way a frame depends only on the time shown.
 */
export class StoryChart {
    readonly prepared: PreparedStory;
    readonly #viewport: StoryViewport;
    readonly #cursor: ReplayCursor<StoryItem>;
    readonly #series: ChartSeries[];
    /** The viewport's index of each of the story's lower panes, in order. */
    readonly #panes: PaneIndex[];
    readonly #result: MirroredSeries<AreaStyle>;
    readonly #bars: MirroredBars;
    readonly #scratch: Bar = { time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 };
    #theme: ChartTheme;
    /** The result the area is styled for, and its state and basis, which its style and values depend on. */
    #resultShown: LiveResult = { state: 'flat' };
    #resultKey = 'flat';
    #disposed = false;
    /** The first bar below 0, or -1; and the floor the price axis has now (`#syncFloor`). */
    readonly #firstBelowZero: number;
    #floor: number | undefined = undefined;
    /** The scene items of each pane drawn last, the price pane's first, so a change of what is kept clear lays them out again. */
    #scenes: readonly (readonly SceneItem[])[] = [];
    /** The boxes the labels keep off, by viewport pane. */
    #keepClear = new Map<PaneIndex, readonly SceneBox[]>();

    constructor(viewport: StoryViewport, prepared: PreparedStory, theme: ChartTheme) {
        this.#viewport = viewport;
        this.prepared = prepared;
        this.#theme = theme;
        this.#cursor = prepared.source.cursor(prepared.timeline.start);
        this.#firstBelowZero = prepared.bars.findIndex((bar) => bar.low < 0);
        viewport.setBehavior(replayBehavior(prepared.prices));
        viewport.setBars([]);
        this.#bars = new MirroredBars(viewport);
        this.#result = new MirroredSeries(viewport.addArea(0, this.#resultStyle({ state: 'flat' })));
        const lower = prepared.story.panes ?? [];
        this.#panes = lower.map((pane) => {
            viewport.addPane(storyPaneWeight(lower.length));
            const index = viewport.paneWeights().length - 1;
            viewport.setPriceScale(index, {
                format: { kind: 'custom', format: prepared.valueText(pane.unit, 'axis') },
                ...(pane.range ? { range: { min: pane.range.min, max: pane.range.max } } : {})
            });
            return index;
        });
        const paneOf = storyPaneOf(prepared.story);
        this.#series = (prepared.story.series ?? []).map((entry): ChartSeries => {
            const order = paneOf(entry.pane);
            const pane = order === 0 ? 0 : this.#panes[order - 1]!;
            // The series' label names it to the chart's description; a share has already removed or renamed what it hides.
            const { role, label: name } = entry;
            if (entry.kind === 'histogram') {
                const handle = viewport.addHistogram(pane, { ...this.#histogramStyle(role, false), name });
                return {
                    id: entry.id,
                    mirror: new MirroredSeries(handle),
                    restyle: (lit) => handle.setStyle({ ...this.#histogramStyle(role, lit), name }),
                    lit: false
                };
            }
            const handle = viewport.addLine(pane, { ...this.#lineStyle(role, false), name });
            return {
                id: entry.id,
                mirror: new MirroredSeries(handle),
                restyle: (lit) => handle.setStyle({ ...this.#lineStyle(role, lit), name }),
                lit: false
            };
        });
    }

    /** Draws the story at play time `playMs`; with `chapterSteps`, at the end of the chapter playing (reduced motion). */
    show(playMs: PlayMs, chapterSteps = false): StoryFrame {
        if (this.#disposed) throw new Error('This story chart has been disposed');
        const { timeline } = this.prepared;
        const position = timeline.positionAt(playMs, chapterSteps);
        const chapterIndex = timeline.chapterAt(playMs);
        const chapter = timeline.chapters[chapterIndex]!;
        this.#cursor.seek(position);
        const view = this.#cursor.view;
        this.#bars.sync(view);
        this.#syncFloor(view.length);
        this.#syncSeries(chapter);
        const result = storyResultInView(this.prepared, view);
        this.#syncResult(result);
        const range = timeline.cameraAt(playMs, chapterSteps);
        const scenes = storyPaneScenes({
            prepared: this.prepared,
            view,
            chapter,
            chapterNumber: chapterIndex + 1,
            result,
            theme: this.#theme,
            range
        });
        this.#scenes = scenes;
        for (const [k, items] of scenes.entries()) this.#setScene(k, items);
        this.#viewport.measurePriceAxis();
        if (view.length > 0) this.#viewport.setVisibleRange(range);
        return {
            time: playMs,
            position,
            chapter: chapterIndex,
            caption: chapterCaption(chapter, position),
            cursorTime: view.cursorTime,
            result,
            illustrative: view.illustrative,
            card: this.#card(chapter, scenes),
            panes: this.#paneFrames(view, Math.floor(range.from))
        };
    }

    /**
     * Keeps the story's labels off `boxes`: what the player draws over the panes, as its decision card and the lower
     * panes' title chips. A label whose places all touch one is left out. The scenes drawn last are laid out again when
     * the boxes change; the next frames keep them until they are given again. None at first.
     */
    keepClear(boxes: readonly StoryKeepClear[]): void {
        if (this.#disposed) throw new Error('This story chart has been disposed');
        const next = new Map<PaneIndex, SceneBox[]>();
        for (const { pane, left, top, right, bottom } of boxes) {
            const list = next.get(pane) ?? [];
            list.push({ left, top, right, bottom });
            next.set(pane, list);
        }
        const panes = [0, ...this.#panes];
        const changed = panes.filter((pane) => !sameBoxes(this.#keepClear.get(pane) ?? [], next.get(pane) ?? []));
        this.#keepClear = next;
        for (const pane of changed) {
            const k = panes.indexOf(pane);
            const items = this.#scenes[k];
            if (items) this.#setScene(k, items);
        }
    }

    /**
     * Keeps the price axis from labeling prices below 0, which a trade that exits at 0 leaves room for under it. A story
     * with a bar below 0, as some futures' are, has no floor from that bar on; before it, the axis says nothing of it.
     */
    #syncFloor(shown: number): void {
        const floor = this.#firstBelowZero >= 0 && this.#firstBelowZero < shown ? undefined : 0;
        if (floor === this.#floor) return;
        this.#floor = floor;
        // Set to undefined, not left out: the viewport keeps an option it is not given.
        this.#viewport.setPriceScale(0, { floor });
    }

    /** Gives the viewport the scene of the story's pane `k` (0 the price pane), its labels keeping off what is kept clear. */
    #setScene(k: number, items: readonly SceneItem[]): void {
        const pane = k === 0 ? 0 : this.#panes[k - 1]!;
        this.#viewport.setScene(pane, buildScene(items, { keepClear: this.#keepClear.get(pane) ?? [] }));
    }

    setTheme(theme: ChartTheme): void {
        this.#theme = theme;
        this.#viewport.setTheme(theme);
        for (const entry of this.#series) entry.restyle(entry.lit);
        this.#result.handle.setStyle(this.#resultStyle(this.#resultShown));
    }

    /** Leaves the viewport to its owner, with the story's series taken off it. */
    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        if (this.#viewport.isDestroyed()) return;
        this.#result.handle.remove();
        for (const entry of this.#series) entry.mirror.handle.remove();
        this.#viewport.setScene(0, null);
        if (this.#floor !== undefined) this.#viewport.setPriceScale(0, { floor: undefined });
        for (const pane of [...this.#panes].reverse()) this.#viewport.removePane(pane);
    }

    /** Each series' values as far as the view shows them, styled lit or not for the chapter's spotlight. */
    #syncSeries(chapter: ReplayChapter): void {
        const view = this.#cursor.view;
        const lit = spotlitSeries(this.prepared.story, chapter.spotlight);
        for (const entry of this.#series) {
            if (lit.has(entry.id) !== entry.lit) {
                entry.lit = !entry.lit;
                entry.restyle(entry.lit);
            }
            if (!view.seriesCurrent(entry.id)) {
                entry.mirror.sync(0, 'none', () => Number.NaN);
                continue;
            }
            const closed = view.seriesLength(entry.id);
            const forming = view.seriesForming(entry.id);
            const length = forming === null ? closed : closed + 1;
            entry.mirror.sync(length, 'current', (i) => (i < closed ? view.seriesValue(entry.id, i) : forming!));
        }
    }

    /** The profit or loss so far: closes from the entry bar on, to the exit price on the exit bar, shaded from the basis. */
    #syncResult(result: LiveResult): void {
        const view = this.#cursor.view;
        const { entryBar } = this.prepared;
        if (result.state === 'flat') {
            if (this.#resultKey !== 'flat') this.#result.handle.setStyle(this.#resultStyle(result));
            this.#result.sync(0, 'flat', () => Number.NaN);
            this.#resultKey = 'flat';
            this.#resultShown = result;
            return;
        }
        const exitItem = view.items().find((item) => item.kind === 'execution' && item.execution.kind === 'exit');
        const exitBar = exitItem && exitItem.kind === 'execution' ? exitItem.bar : null;
        const length = exitBar === null ? view.length : exitBar + 1;
        // The style, and so every value, changes when the basis or the state does.
        const key = `${result.state}|${result.basis}`;
        if (key !== this.#resultKey) {
            this.#result.handle.setStyle(this.#resultStyle(result));
            this.#resultKey = key;
        }
        this.#resultShown = result;
        this.#result.sync(length, key, (i) => {
            if (i < entryBar) return Number.NaN;
            if (i === exitBar && result.state === 'closed') return result.price;
            return view.bar(i, this.#scratch).close;
        });
    }

    #resultStyle(result: LiveResult): AreaStyle {
        const theme = this.#theme;
        const long = this.prepared.story.side === 'long';
        const above = long ? theme.pos : theme.neg;
        const below = long ? theme.neg : theme.pos;
        const basis = result.state === 'flat' ? undefined : result.basis;
        return {
            color: withAlpha(above, RESULT_AREA_OPACITY),
            width: 1,
            fill: withAlpha(above, RESULT_AREA_OPACITY),
            ...(basis === undefined
                ? {}
                : {
                      base: basis,
                      belowBase: { color: withAlpha(below, RESULT_AREA_OPACITY), fill: withAlpha(below, RESULT_AREA_OPACITY) }
                  })
        };
    }

    /** A series' line in its role's style; lit, drawn over the spotlight's veil. */
    #lineStyle(role: EvidenceRole, lit: boolean): LineSeriesStyle {
        const style: LineSeriesStyle =
            role === 'rule'
                ? { color: this.#theme.accent, width: STORY_LOOK.ruleLine }
                : { color: this.#theme.muted, width: STORY_LOOK.contextLine, dash: STORY_LOOK.contextDash };
        return lit ? { ...style, overSceneBands: true } : style;
    }

    #histogramStyle(role: EvidenceRole, lit: boolean): HistogramStyle {
        const color = withAlpha(role === 'rule' ? this.#theme.accent : this.#theme.muted, STORY_LOOK.histogramFill);
        return { colors: { by: 'single', color }, ...(lit ? { overSceneBands: true } : {}) };
    }

    /** The title chips' contents: each lower pane's title and its first series' value at the cursor. */
    #paneFrames(view: ReplayView<StoryItem>, floor: number): StoryPaneFrame[] {
        const series = this.prepared.story.series ?? [];
        return (this.prepared.story.panes ?? []).map((pane, k) => {
            const first = series.find((entry) => entry.pane === pane.id);
            const end = first ? seriesEnd(view, first.id, floor) : null;
            return {
                id: pane.id,
                pane: this.#panes[k]!,
                title: pane.title,
                value: end ? this.prepared.valueText(pane.unit, 'reading')(end.value) : null,
                color: end && first ? (first.role === 'rule' ? this.#theme.accent : this.#theme.muted) : null
            };
        });
    }

    /**
     * The chapter's decision card, once its evidence is known: anchored at the evidence's latest bar and its price, with
     * the bars it keeps off. Everything comes from the view, so where the card goes tells nothing of the bars to come.
     */
    #card(chapter: ReplayChapter, scenes: readonly (readonly SceneItem[])[]): StoryFrame['card'] {
        const id = chapter.card;
        if (id === undefined) return null;
        const view = this.#cursor.view;
        const item = view.items().find((entry) => entry.kind === 'evidence' && entry.id === id);
        if (!item || item.kind !== 'evidence') return null;
        const evidence = item.evidence;
        const index = barAt(view, Math.max(...evidenceTimes(evidence)));
        const anchor = this.#anchor(evidence, view, index);
        const last = view.length - 1;
        const avoid: FrameBar[] = [];
        for (let i = Math.max(0, Math.min(Math.floor(chapter.from), last - CARD_CLEAR_BARS + 1)); i <= last; i++) {
            const bar = view.bar(i, this.#scratch);
            avoid.push({ index: i, high: bar.high, low: bar.low });
        }
        return {
            evidence,
            index,
            price: anchor ? anchor.price : view.bar(index, this.#scratch).high,
            pane: anchor ? anchor.pane : 0,
            avoid,
            clear: storyClearances(
                scenes,
                view,
                (id) => chapter.spotlight === undefined || chapter.spotlight.includes(id),
                (order) => (order === 0 ? 0 : this.#panes[order - 1]!)
            )
        };
    }

    /**
     * Where an item of evidence is drawn, in a pane: a reading on its series' value, a reading or level in a lower pane at
     * its value there, anything else at `evidencePrice` on the price pane. Null for evidence with no price of its own.
     */
    #anchor(evidence: StoryEvidence, view: ReplayView<StoryItem>, index: number): { pane: PaneIndex; price: number } | null {
        const paneOf = storyPaneOf(this.prepared.story);
        const paneIndex = (order: number): PaneIndex => (order === 0 ? 0 : this.#panes[order - 1]!);
        if (evidence.type === 'indicator') {
            const series =
                evidence.seriesId === undefined ? undefined : this.prepared.story.series?.find((entry) => entry.id === evidence.seriesId);
            const onSeries = series ? seriesValueAt(view, series.id, index) : null;
            if (series && onSeries !== null) return { pane: paneIndex(paneOf(series.pane)), price: onSeries };
            const order = paneOf(series ? series.pane : evidence.pane);
            if (order !== 0) return { pane: paneIndex(order), price: evidence.value };
        }
        if (evidence.type === 'level' && evidence.pane !== undefined)
            return { pane: paneIndex(paneOf(evidence.pane)), price: evidence.price };
        const price = evidencePrice(evidence);
        return price === null ? null : { pane: 0, price };
    }
}
