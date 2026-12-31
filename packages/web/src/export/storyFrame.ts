import type { PlayMs, PreparedStory, StoryEvidence } from '@tapeplot/core';
import { FrameViewport } from '../renderer/frameViewport';
import { decisionCardFits, decisionCardPlacement, type CardBox } from '../replay/decisionCard';
import { storyCardAvoid, storyKeepClearBoxes, storyStackPoint } from '../replay/storyCard';
import { replayBehavior, StoryChart, type StoryFrame } from '../replay/storyChart';
import { STORY_CARD, STORY_CHROME, storyHeaderText, storyPreviewText } from '../replay/storyChrome';
import type { DrawContext } from '../scene/renderScene';
import { AXIS_FONT_FAMILY, contrastRatio, MIN_TEXT_CONTRAST, STORY_FONT_FAMILY, type ChartTheme } from '../theme/tokens';
import { baselineOffset, drawText, fitLine, itemLines, textWidth, wrapItems, wrapText, type TypeStyle } from './canvasText';
import { STORY_FORMATS, storyFormatSize, type StoryFormat, type StoryFormatName } from './storyFormats';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * A story's whole frame drawn on a 2D context, with no page: the chart as the player draws it (the same scene, the same
 * renderer and the same cursor-limited view, so nothing past the cursor can be read from it), and around it everything
 * the player shows as page elements: the header (the name line with the price basis, the result and its facts), the
 * lower panes' title chips, the decision card, the numbered caption, a chapter progress strip and the attribution. It
 * draws on a canvas element's context or an OffscreenCanvas's, in a page or a worker.
 *
 * Every frame is a function of the play time alone: drawn at a time, it is the same picture however the times before
 * were drawn, or whether they were.
 */

export interface StoryFrameOptions {
    format: StoryFormatName;
    theme: ChartTheme;
    /** Device pixels per CSS pixel of the design. Defaults to the format's export ratio (`StoryFormat.pixelRatio`). */
    pixelRatio?: number;
    /** The host's name or mark, written in small capitals; none when absent. */
    attribution?: string;
}

/** How a frame's decision card was shown: none, floating over the chart, or docked under it. */
export type StoryCardShown = 'none' | 'float' | 'dock';

/** What a drawn frame shows. */
export interface StoryFrameDrawn {
    /** The chart's frame: the time, position, chapter, caption, result and card (`StoryChart.show`). */
    frame: StoryFrame;
    card: StoryCardShown;
    /** The parts of a shown card left out for want of room: its detail, its lines. */
    cardCut: readonly ('detail' | 'lines')[];
    /** Whether the caption's text was cut with an ellipsis. */
    captionCut: boolean;
    /** Every text drawn around the chart, top to bottom, as drawn (cut texts end in an ellipsis). */
    texts: readonly string[];
    /** Where the chart is on the picture, in design pixels, its lower panes included. */
    chart: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

const story = STORY_FONT_FAMILY;
const axis = AXIS_FONT_FAMILY;
const label: TypeStyle = { family: story, ...STORY_CHROME.label, caps: true };
const data: TypeStyle = { family: axis, ...STORY_CHROME.data };
const captionTitle: TypeStyle = { family: story, ...STORY_CHROME.captionTitle };
const captionText: TypeStyle = { family: story, ...STORY_CHROME.captionText };
const badge: TypeStyle = { family: story, size: STORY_CHROME.label.size, line: STORY_CHROME.badge, weight: 700, tracking: '0' };
const sized = (family: string, [size, line]: readonly [number, number], weight: number, caps = false): TypeStyle => ({
    family,
    size,
    line,
    weight,
    tracking: caps ? STORY_CHROME.label.tracking : '0',
    caps
});
const FLOAT = STORY_CARD.float;
const DOCK = STORY_CARD.dock;
const floatKind = sized(story, FLOAT.kind, STORY_CHROME.label.weight, true);
const floatLabel = sized(story, FLOAT.label, 700);
const floatDetail = sized(story, FLOAT.detail, 400);
const floatLines = sized(story, FLOAT.lines, 400);
const dockKind = sized(story, DOCK.kind, STORY_CHROME.label.weight, true);
const dockLabel = sized(story, DOCK.label, 700);
const dockDetail = sized(story, DOCK.detail, 400);
const dockLines = sized(story, DOCK.lines, 400);

/**
 * A lower pane's title chip, as the player's `ValueChip` sets it (`HTML_CHROME` in @tapeplot/react, whose numbers a test
 * holds these to): its height, padding, gap, radius, inset from the pane's corner, and the title's and value's type.
 */
export const STORY_TITLE_CHIP = /* @__PURE__ */ deepFreeze({
    height: 20,
    paddingX: 6,
    gap: 6,
    radius: 3,
    insetTop: 6,
    insetLeft: 8,
    title: { family: axis, size: 10, line: 20, weight: 600, tracking: '0.08em', caps: true } satisfies TypeStyle,
    value: { family: axis, size: 11, line: 20, weight: 400, tracking: '0' } satisfies TypeStyle
} as const);

/** The chapter progress strip: its height, the gap between chapters, and the row it stands in with the attribution. */
const STORY_STRIP = { height: 4, gap: 4, row: STORY_CHROME.label.line, attributionGap: 16 } as const;

/** Between the name line and the result, and between the result and facts set under it. */
const HEADER_GAP = 6;
const FACTS_GAP = 4;
/** Between the result's column and the facts beside it, as the player's header sets them. */
const FACTS_BESIDE_GAP = 24;
/** Between the caption's badge and its text. */
const BADGE_GAP = 12;
/** Between the footer's fills and summary. */
const FOOTER_GAP = 4;
/** The most lines a floating card's label, detail and each of its lines wrap to: as many as it needs. */
const CARD_TEXT_LINES = 99;

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A floating card's text, wrapped to its width, and its height. */
interface FloatCard {
    rule: boolean;
    label: string[];
    detail: string[];
    lines: string[][];
    height: number;
}

/** The header's lines at a frame's time, and its height. */
interface HeaderLayout {
    height: number;
    name: string[];
    headline: { text: string; color: string };
    facts: string[];
    factsBeside: boolean;
}

/** A lower pane's title chip: its box from the main pane's top-left corner, its title as it fits, and its value. */
interface TitleChip {
    box: CardBox;
    title: string;
    value: string | null;
    color: string | null;
}

/** A docked card's text, with what fits, and its height. */
interface DockedCard {
    rule: boolean;
    label: string;
    detail: string[];
    lines: string[];
    cut: ('detail' | 'lines')[];
    height: number;
}

/**
 * Draws one story at any play time in a fixed format. It keeps the story's chart between frames, so drawing the times
 * of a clip in order costs a step of the chart each, as the player's does.
 */
export class StoryFrameRenderer {
    readonly prepared: PreparedStory;
    readonly format: StoryFormat;
    /** The picture's size in device pixels. */
    readonly width: number;
    readonly height: number;
    readonly pixelRatio: number;
    readonly #ctx: DrawContext;
    readonly #theme: ChartTheme;
    readonly #attribution: string | null;
    readonly #viewport: FrameViewport;
    readonly #chart: StoryChart;
    /** The content's box: the design size less the format's margins. */
    readonly #content: Box;
    #disposed = false;

    constructor(ctx: DrawContext, prepared: PreparedStory, options: StoryFrameOptions) {
        this.#ctx = ctx;
        this.prepared = prepared;
        this.format = STORY_FORMATS[options.format];
        this.pixelRatio = options.pixelRatio ?? this.format.pixelRatio;
        const size = storyFormatSize(options.format, this.pixelRatio);
        this.width = size.width;
        this.height = size.height;
        this.#theme = options.theme;
        if (options.attribution !== undefined && options.attribution.trim() === '')
            throw new Error('An attribution is a name or mark to write; leave it out for none');
        this.#attribution = options.attribution ?? null;
        const { margin } = this.format;
        this.#content = {
            x: margin.left,
            y: margin.top,
            width: this.format.width - margin.left - margin.right,
            height: this.format.height - margin.top - margin.bottom
        };
        const { story: document } = prepared;
        this.#viewport = new FrameViewport({
            measure: ctx,
            width: this.#content.width,
            height: Math.max(1, Math.floor(this.#content.height / 2)),
            pixelRatio: this.pixelRatio,
            theme: options.theme,
            barIntervalSeconds: document.interval.seconds,
            timeZone: document.timeZone,
            fontFamily: AXIS_FONT_FAMILY,
            priceDecimals: document.instrument.decimals ?? 2
        });
        this.#viewport.setBehavior(replayBehavior(prepared.prices));
        if (prepared.priceFormat) this.#viewport.setPriceScale(0, { format: prepared.priceFormat });
        this.#chart = new StoryChart(this.#viewport, prepared, options.theme);
    }

    #resolveCardLayout(
        frame: StoryFrame,
        at: PlayMs,
        stage: number,
        initialChartHeight: number
    ): {
        frame: StoryFrame;
        chartHeight: number;
        card: StoryCardShown;
        floatBox: CardBox | null;
        floating: FloatCard | null;
        docked: DockedCard | null;
        chips: TitleChip[];
    } {
        const format = this.format;
        let currentFrame = frame;
        let chartHeight = initialChartHeight;
        let card: StoryCardShown = 'none';
        let floatBox: CardBox | null = null;
        let floating: FloatCard | null = null;
        let docked: DockedCard | null = null;
        let chips = this.#chips(currentFrame);
        if (currentFrame.card && format.card !== 'none') {
            const { evidence } = currentFrame.card;
            const rule = evidence.role === 'rule';
            card = 'dock';
            if (format.card === 'dockSlot') {
                docked = this.#dockSlotCard(evidence, rule);
            } else {
                floating = this.#floatCard(evidence, rule);
                floatBox = this.#floatPlace(currentFrame, floating.height, chips);
                if (floatBox) {
                    card = 'float';
                } else {
                    docked = this.#dockedCard(evidence, rule, STORY_CHROME.dockMaxShare * stage);
                    chartHeight = Math.max(1, stage - docked.height - format.gap);
                    if (this.#viewport.resize(this.#content.width, chartHeight, this.pixelRatio)) {
                        currentFrame = this.#chart.show(at);
                        chips = this.#chips(currentFrame);
                    }
                }
            }
        }
        return { frame: currentFrame, chartHeight, card, floatBox, floating, docked, chips };
    }

    /** Draws the frame at play time `playMs` (clamped to the storyboard), filling the whole picture. */
    draw(playMs: PlayMs): StoryFrameDrawn {
        if (this.#disposed) throw new Error('This story frame renderer has been disposed');
        if (!Number.isFinite(playMs)) throw new Error(`A story frame is drawn at a finite play playMs, not ${playMs}`);
        const ctx = this.#ctx;
        const canvas: { width: number; height: number } | undefined = (ctx as Partial<Pick<DrawContext, 'canvas'>>).canvas;
        if (canvas && (canvas.width !== this.width || canvas.height !== this.height))
            throw new Error(
                `A ${this.format.name} frame at ${this.pixelRatio}x is ${this.width} by ${this.height} pixels; the canvas is ${canvas.width} by ${canvas.height}`
            );
        const at = Math.min(Math.max(playMs, 0), this.prepared.timeline.duration);
        const format = this.format;
        const texts: string[] = [];

        let initialFrame = this.#chart.show(at);
        const header = this.#headerLayout(initialFrame);
        const top = this.#content.y + header.height + format.gap;
        const below = this.#belowChart(initialFrame);
        const stage = Math.max(1, below.top - top);
        const baseHeight = format.card === 'dockSlot' ? Math.max(1, stage - this.#dockSlotHeight() - format.gap) : stage;
        if (this.#viewport.resize(this.#content.width, baseHeight, this.pixelRatio)) initialFrame = this.#chart.show(at);

        const { frame, chartHeight, card, floatBox, floating, docked, chips } = this.#resolveCardLayout(
            initialFrame,
            at,
            stage,
            baseHeight
        );
        const clear = chips.map((chip) => chip.box);
        if (floatBox) clear.push(floatBox);
        this.#chart.keepClear(storyKeepClearBoxes(this.#viewport, clear));

        this.#reset();
        ctx.fillStyle = this.#theme.bg;
        ctx.fillRect(0, 0, format.width, format.height);
        const chart: Box = { x: this.#content.x, y: top, width: this.#content.width, height: chartHeight };
        this.#drawHeader(header, texts);
        this.#viewport.draw(ctx, { x: Math.round(chart.x * this.pixelRatio), y: Math.round(chart.y * this.pixelRatio) });
        this.#reset();
        for (const chip of chips) this.#drawChip(chart, chip, texts);
        if (floatBox && floating) this.#drawFloatCard(chart, floatBox, floating, texts);
        if (docked) {
            const slot = format.card === 'dockSlot' ? this.#dockSlotHeight() : docked.height;
            this.#drawDockedCard({ x: chart.x, y: chart.y + chart.height + format.gap, width: chart.width, height: slot }, docked, texts);
        }
        const captionCut = format.caption ? this.#drawCaption(frame, below.caption, texts) : false;
        if (format.strip) this.#drawStrip(at, below.strip, texts);
        if (format.footer) this.#drawFooter(frame, below.footer, texts);
        return { frame, card, cardCut: docked ? docked.cut : [], captionCut, texts, chart };
    }

    /** Lets go of the chart; every other call then throws. */
    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        this.#chart.dispose();
        this.#viewport.destroy();
    }

    /** Sets the context back to drawing in design pixels, at the picture's ratio. */
    #reset(): void {
        this.#ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    }

    /** Where the parts under the chart go, from the content's bottom up, and the top of the first. */
    #belowChart(frame: StoryFrame): { top: number; caption: Box; strip: Box; footer: Box } {
        const format = this.format;
        const { x, width } = this.#content;
        let y = this.#content.y + this.#content.height;
        const take = (height: number): Box => {
            y -= height;
            const box = { x, y, width, height };
            y -= format.gap;
            return box;
        };
        const none = { x, y, width, height: 0 };
        const footer = format.footer ? take(this.#footerHeight(frame)) : none;
        const strip = format.strip ? take(STORY_STRIP.row) : none;
        const caption = format.caption
            ? take(STORY_CHROME.captionTitle.line + format.caption.textLines * STORY_CHROME.captionText.line)
            : none;
        return { top: y + format.gap, caption, strip, footer };
    }

    #footerHeight(frame: StoryFrame): number {
        const { summary } = this.#previewText(frame);
        return STORY_CHROME.data.line + (summary === null ? 0 : FOOTER_GAP + STORY_CHROME.captionText.line);
    }

    /** The preview footer's text, as known at the frame's cursor. */
    #previewText(frame: StoryFrame): { fills: string; summary: string | null } {
        return storyPreviewText(this.prepared, { cursorTime: frame.cursorTime, end: frame.time >= this.prepared.timeline.duration });
    }

    #dockSlotHeight(): number {
        return (
            DOCK.paddingY * 2 +
            2 +
            DOCK.label[1] +
            (this.format.dockDetailLines > 0 ? DOCK.gap + this.format.dockDetailLines * DOCK.detail[1] : 0)
        );
    }

    /** The header's lines and height, from the result at the frame's time. */
    #headerLayout(frame: StoryFrame): HeaderLayout {
        const format = this.format;
        const width = this.#content.width;
        const content = storyHeaderText({
            prepared: this.prepared,
            result: frame.result,
            theme: this.#theme,
            illustrative: frame.illustrative,
            blind: false,
            basis: this.prepared.priceBasis
        });
        const name = this.#nameLines(content.name, content.basis);
        // The name line says the same at every time, so its height is the same in every frame.
        const nameHeight = name.length * label.line;
        const result = this.#resultStyle();
        const resultWidth = textWidth(this.#ctx, content.headline.text, result);
        let facts: string[];
        let factsBeside = format.facts.place === 'beside';
        let height: number;
        if (factsBeside) {
            const column = format.name === 'preview' ? Math.max(resultWidth, this.#widest(name, label)) : resultWidth;
            const room = width - column - FACTS_BESIDE_GAP;
            const oneLine = itemLines(this.#ctx, content.facts, data, Number.POSITIVE_INFINITY).lines[0] ?? '';
            if (format.name === 'preview' && textWidth(this.#ctx, oneLine, data) > room) {
                // As the player's header wraps: the facts go to a row of their own under the result, at the right.
                factsBeside = false;
                facts = wrapItems(this.#ctx, content.facts, data, width, format.facts.lines).lines;
                height = nameHeight + HEADER_GAP + result.line + HEADER_GAP + facts.length * data.line;
            } else {
                facts = wrapItems(this.#ctx, content.facts, data, Math.max(1, room), format.facts.lines).lines;
                height = nameHeight + HEADER_GAP + result.line;
            }
        } else {
            facts = wrapItems(this.#ctx, content.facts, data, width, format.facts.lines).lines;
            height = nameHeight + HEADER_GAP + result.line + FACTS_GAP + format.facts.lines * data.line;
        }
        return { height, name, headline: content.headline, facts, factsBeside };
    }

    #resultStyle(): TypeStyle {
        return { family: story, ...this.format.result };
    }

    #widest(lines: readonly string[], style: TypeStyle): number {
        return lines.reduce((widest, line) => Math.max(widest, textWidth(this.#ctx, line, style)), 0);
    }

    /**
     * The name line: the name's items and the price basis wrapped between items to the format's lines. Where they need
     * more, the strategy's name, the one item of any length, is cut to fit; only a name with no strategy to cut, or too
     * long without it, is cut at its end.
     */
    #nameLines(name: readonly string[], basis: string | null): string[] {
        const ctx = this.#ctx;
        const width = this.#content.width;
        const lines = this.format.nameLines;
        const items = (strategy: string | null): string[] => [
            ...name.slice(0, 3),
            ...(strategy === null ? [] : [strategy]),
            ...(basis === null ? [] : [basis])
        ];
        const strategy = name[3] ?? null;
        const fits = (list: readonly string[]): boolean => itemLines(ctx, list, label, width).lines.length <= lines;
        if (fits(items(strategy))) return itemLines(ctx, items(strategy), label, width).lines;
        if (strategy !== null && fits(items(''))) {
            // The widest cut of the strategy's name that keeps every item on the format's lines.
            let low = 0;
            let high = Math.ceil(textWidth(ctx, strategy, label));
            while (low < high) {
                const middle = Math.ceil((low + high) / 2);
                if (fits(items(fitLine(ctx, strategy, label, middle).text))) low = middle;
                else high = middle - 1;
            }
            const cut = fitLine(ctx, strategy, label, low).text;
            return itemLines(ctx, items(cut === '' ? null : cut), label, width).lines;
        }
        return wrapItems(ctx, items(strategy), label, width, lines).lines;
    }

    #drawHeader(header: HeaderLayout, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const { x, y, width } = this.#content;
        const result = this.#resultStyle();
        let top = y;
        for (const line of header.name) {
            drawText(ctx, line, x, top, label, theme.muted);
            texts.push(line);
            top += label.line;
        }
        top = y + header.name.length * label.line + HEADER_GAP;
        drawText(ctx, header.headline.text, x, top, result, header.headline.color);
        texts.push(header.headline.text);
        const resultBottom = top + result.line;
        if (this.format.facts.place === 'under') {
            let line = resultBottom + FACTS_GAP;
            for (const fact of header.facts) {
                drawText(ctx, fact, x, line, data, theme.muted);
                texts.push(fact);
                line += data.line;
            }
            return;
        }
        // Beside the result, right-aligned and level with its bottom; or, where they did not fit beside it, under it.
        const first = header.factsBeside ? resultBottom - header.facts.length * data.line : resultBottom + HEADER_GAP;
        for (const [k, fact] of header.facts.entries()) {
            drawText(ctx, fact, x + width, first + k * data.line, data, theme.muted, 'right');
            texts.push(fact);
        }
    }

    /** The lower panes' title chips, each in its pane's top-left corner, from the main pane's top-left corner. */
    #chips(frame: StoryFrame): TitleChip[] {
        const ctx = this.#ctx;
        const chip = STORY_TITLE_CHIP;
        const sizes = this.#viewport.paneSizes();
        const top = this.#viewport.paneTop(0);
        return frame.panes.map((pane) => {
            const size = sizes[pane.pane];
            if (!size) throw new Error(`The story's pane ${pane.id} has no place in the chart`);
            const room = size.width - 2 * chip.insetLeft;
            const valueWidth = pane.value === null ? 0 : chip.gap + textWidth(ctx, pane.value, chip.value);
            const title = fitLine(ctx, pane.title, chip.title, Math.max(0, room - 2 * chip.paddingX - valueWidth)).text;
            const width = Math.min(room, 2 * chip.paddingX + textWidth(ctx, title, chip.title) + valueWidth);
            const left = chip.insetLeft;
            const y = this.#viewport.paneTop(pane.pane) - top + chip.insetTop;
            return { box: { left, top: y, right: left + width, bottom: y + chip.height }, title, value: pane.value, color: pane.color };
        });
    }

    #drawChip(chart: Box, chip: TitleChip, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const style = STORY_TITLE_CHIP;
        const left = chart.x + chip.box.left;
        const top = chart.y + chip.box.top;
        fillRounded(ctx, { x: left, y: top, width: chip.box.right - chip.box.left, height: style.height }, style.radius, theme.panel);
        drawText(ctx, chip.title, left + style.paddingX, top, style.title, theme.label);
        texts.push(chip.title);
        if (chip.value === null) return;
        const valueColor = chip.color !== null && contrastRatio(chip.color, theme.panel) >= MIN_TEXT_CONTRAST ? chip.color : theme.text;
        drawText(ctx, chip.value, chart.x + chip.box.right - style.paddingX, top, style.value, valueColor, 'right');
        texts.push(chip.value);
    }

    /** A floating card's text at its width, and its height: everything shows, as the player's floating card shows it. */
    #floatCard(evidence: StoryEvidence<string>, rule: boolean): FloatCard {
        const ctx = this.#ctx;
        const inner = STORY_CHROME.cardWidth - 2 * FLOAT.padding - 2;
        const labelLines = wrapText(ctx, evidence.label, floatLabel, inner, CARD_TEXT_LINES).lines;
        const detail = evidence.detail === undefined ? [] : wrapText(ctx, evidence.detail, floatDetail, inner, CARD_TEXT_LINES).lines;
        const lines = (evidence.lines ?? []).map((line) => wrapText(ctx, line, floatLines, inner, CARD_TEXT_LINES).lines);
        let height = 2 * FLOAT.padding + 2 + FLOAT.kind[1] + FLOAT.gap + labelLines.length * FLOAT.label[1];
        if (detail.length > 0) height += FLOAT.gap + detail.length * FLOAT.detail[1];
        if (lines.length > 0)
            height +=
                FLOAT.linesGap +
                lines.reduce((sum, wrapped) => sum + wrapped.length * FLOAT.lines[1], 0) +
                (lines.length - 1) * FLOAT.lineGap;
        return { rule, label: labelLines, detail, lines, height };
    }

    /**
     * Where a floating card goes, from the main pane's top-left corner, by the player's rule (`decisionCardFits`, then
     * `decisionCardPlacement` off the chapter's bars, the lit marks and labels and the title chips); null where it may
     * not float, or where the only place it has covers any of the chart's lit evidence or the trade's own marks.
     */
    #floatPlace(frame: StoryFrame, height: number, chips: readonly TitleChip[]): CardBox | null {
        const card = frame.card;
        if (!card) return null;
        const viewport = this.#viewport;
        const pane = viewport.paneSizes()[0];
        const point = storyStackPoint(viewport, card.pane, card.index, card.price);
        if (!pane || !point) return null;
        const width = STORY_CHROME.cardWidth;
        const paneHeight = card.pane === 0 ? pane.height : point.stackHeight;
        const margin = STORY_CARD.margin;
        if (!decisionCardFits({ width, height, paneWidth: pane.width, paneHeight, maxShare: STORY_CHROME.cardMaxShare, margin }))
            return null;
        const found = storyCardAvoid(
            viewport,
            card,
            point,
            chips.map((chip) => chip.box)
        );
        if (!found) return null;
        const within = (entry: CardBox): boolean => entry.bottom > 0 && entry.top < paneHeight;
        const keepOff = found.keepOff.filter(within);
        const protect = found.protect.filter(within);
        const placement = decisionCardPlacement({
            x: point.x,
            y: point.y,
            width,
            height,
            paneWidth: pane.width,
            paneHeight,
            avoid: found.avoid.filter(within),
            keepOff,
            protect,
            margin
        });
        const box = { left: placement.left, top: placement.top, right: placement.left + width, bottom: placement.top + height };
        const covers = (entry: CardBox): boolean =>
            Math.min(box.right, entry.right) > Math.max(box.left, entry.left) &&
            Math.min(box.bottom, entry.bottom) > Math.max(box.top, entry.top);
        return [...keepOff, ...protect].some(covers) ? null : box;
    }

    #drawFloatCard(chart: Box, box: CardBox, card: FloatCard, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const left = chart.x + box.left;
        const top = chart.y + box.top;
        this.#cardFrame({ x: left, y: top, width: box.right - box.left, height: box.bottom - box.top }, card.rule);
        const x = left + 1 + FLOAT.padding;
        let y = top + 1 + FLOAT.padding;
        const kind = card.rule ? 'Rule' : 'Context';
        drawText(ctx, kind, x, y, floatKind, card.rule ? theme.accent : theme.muted);
        texts.push(kind);
        y += FLOAT.kind[1] + FLOAT.gap;
        for (const line of card.label) {
            drawText(ctx, line, x, y, floatLabel, theme.text);
            texts.push(line);
            y += FLOAT.label[1];
        }
        if (card.detail.length > 0) y += FLOAT.gap;
        for (const line of card.detail) {
            drawText(ctx, line, x, y, floatDetail, theme.label);
            texts.push(line);
            y += FLOAT.detail[1];
        }
        if (card.lines.length > 0) y += FLOAT.linesGap;
        for (const [k, wrapped] of card.lines.entries()) {
            if (k > 0) y += FLOAT.lineGap;
            for (const line of wrapped) {
                drawText(ctx, line, x, y, floatLines, theme.label);
                texts.push(line);
                y += FLOAT.lines[1];
            }
        }
    }

    /** A card's panel and border, in the accent for a rule. */
    #cardFrame(box: Box, rule: boolean): void {
        const theme = this.#theme;
        fillRounded(this.#ctx, box, STORY_CHROME.radius, rule ? theme.accent : theme.chipLine);
        fillRounded(
            this.#ctx,
            { x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 },
            STORY_CHROME.radius - 1,
            theme.panel
        );
    }

    /** The docked card's header on one line, and its detail and lines while the dock stays within `maxHeight` (the player's rule). */
    #dockedCard(evidence: StoryEvidence<string>, rule: boolean, maxHeight: number): DockedCard {
        const ctx = this.#ctx;
        const inner = this.#content.width - 2 * DOCK.paddingX - 2;
        const kindWidth = textWidth(ctx, rule ? 'Rule' : 'Context', dockKind);
        const labelText = fitLine(ctx, evidence.label, dockLabel, Math.max(0, inner - kindWidth - DOCK.kindGap)).text;
        const detail = evidence.detail === undefined ? [] : wrapText(ctx, evidence.detail, dockDetail, inner, CARD_TEXT_LINES).lines;
        const lines = (evidence.lines ?? []).flatMap((line) => wrapText(ctx, line, dockLines, inner, CARD_TEXT_LINES).lines);
        let height = DOCK.paddingY * 2 + 2 + DOCK.label[1];
        const cut: ('detail' | 'lines')[] = [];
        const detailHeight = DOCK.gap + detail.length * DOCK.detail[1];
        const showDetail = detail.length > 0 && height + detailHeight <= maxHeight;
        if (showDetail) height += detailHeight;
        else if (detail.length > 0) cut.push('detail');
        const linesHeight = DOCK.gap + lines.length * DOCK.lines[1];
        const showLines = showDetail && lines.length > 0 && height + linesHeight <= maxHeight;
        if (showLines) height += linesHeight;
        else if (lines.length > 0) cut.push('lines');
        return { rule, label: labelText, detail: showDetail ? detail : [], lines: showLines ? lines : [], cut, height };
    }

    /** The card in the format's slot: its header on one line and the first lines of its detail; its lines are left out. */
    #dockSlotCard(evidence: StoryEvidence<string>, rule: boolean): DockedCard {
        const ctx = this.#ctx;
        const inner = this.#content.width - 2 * DOCK.paddingX - 2;
        const kindWidth = textWidth(ctx, rule ? 'Rule' : 'Context', dockKind);
        const labelText = fitLine(ctx, evidence.label, dockLabel, Math.max(0, inner - kindWidth - DOCK.kindGap)).text;
        const cut: ('detail' | 'lines')[] = [];
        let detail: string[] = [];
        if (evidence.detail !== undefined) {
            const wrapped = wrapText(ctx, evidence.detail, dockDetail, inner, Math.max(1, this.format.dockDetailLines));
            detail = this.format.dockDetailLines > 0 ? wrapped.lines : [];
            if (wrapped.cut || this.format.dockDetailLines === 0) cut.push('detail');
        }
        if (evidence.lines !== undefined && evidence.lines.length > 0) cut.push('lines');
        return { rule, label: labelText, detail, lines: [], cut, height: this.#dockSlotHeight() };
    }

    #drawDockedCard(box: Box, card: DockedCard, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const height = Math.min(box.height, card.height);
        this.#cardFrame({ x: box.x, y: box.y, width: box.width, height }, card.rule);
        const x = box.x + 1 + DOCK.paddingX;
        let y = box.y + 1 + DOCK.paddingY;
        const kind = card.rule ? 'Rule' : 'Context';
        // The kind and the label share a baseline, as the player's docked header aligns them.
        const kindTop = y + baselineOffset(ctx, dockLabel) - baselineOffset(ctx, dockKind);
        drawText(ctx, kind, x, kindTop, dockKind, card.rule ? theme.accent : theme.muted);
        texts.push(kind);
        drawText(ctx, card.label, x + textWidth(ctx, kind, dockKind) + DOCK.kindGap, y, dockLabel, theme.text);
        texts.push(card.label);
        y += DOCK.label[1];
        if (card.detail.length > 0) y += DOCK.gap;
        for (const line of card.detail) {
            drawText(ctx, line, x, y, dockDetail, theme.label);
            texts.push(line);
            y += DOCK.detail[1];
        }
        if (card.lines.length > 0) y += DOCK.gap;
        for (const line of card.lines) {
            drawText(ctx, line, x, y, dockLines, theme.label);
            texts.push(line);
            y += DOCK.lines[1];
        }
    }

    /** The badge, the chapter's title on one line and its caption on the format's lines. Returns whether the caption was cut. */
    #drawCaption(frame: StoryFrame, box: Box, texts: string[]): boolean {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const chapter = this.prepared.timeline.chapters[frame.chapter];
        const lines = this.format.caption?.textLines;
        if (!chapter || lines === undefined) throw new Error(`The story has no chapter ${frame.chapter + 1} to caption`);
        const number = String(frame.chapter + 1);
        const size = STORY_CHROME.badge;
        fillRounded(ctx, { x: box.x, y: box.y + 1, width: size, height: size }, STORY_CHROME.radius, theme.accent);
        drawText(ctx, number, box.x + (size - textWidth(ctx, number, badge)) / 2, box.y + 1, badge, theme.onAccent);
        texts.push(number);
        const x = box.x + size + BADGE_GAP;
        const width = box.width - size - BADGE_GAP;
        const title = fitLine(ctx, chapter.title, captionTitle, width).text;
        drawText(ctx, title, x, box.y, captionTitle, theme.text);
        texts.push(title);
        const caption = wrapText(ctx, frame.caption, captionText, width, lines);
        for (const [k, line] of caption.lines.entries()) {
            drawText(ctx, line, x, box.y + captionTitle.line + k * captionText.line, captionText, theme.label);
            texts.push(line);
        }
        return caption.cut;
    }

    /**
     * One part for each chapter, of equal width so it tells nothing of the chapters to come but their number: the
     * chapters played filled, the one playing filled as far as it has played, the rest as a track; the attribution at
     * the row's right.
     */
    #drawStrip(time: number, box: Box, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const { timeline } = this.prepared;
        let right = box.x + box.width;
        if (this.#attribution !== null) {
            const attribution = fitLine(ctx, this.#attribution, label, box.width / 2).text;
            drawText(ctx, attribution, right, box.y, label, theme.muted, 'right');
            texts.push(attribution);
            right -= textWidth(ctx, attribution, label) + STORY_STRIP.attributionGap;
        }
        const count = timeline.chapters.length;
        const part = (right - box.x - STORY_STRIP.gap * (count - 1)) / count;
        const y = box.y + (box.height - STORY_STRIP.height) / 2;
        const playing = timeline.chapterAt(time);
        for (let k = 0; k < count; k++) {
            const left = box.x + k * (part + STORY_STRIP.gap);
            const end = k + 1 < count ? timeline.starts[k + 1]! : timeline.duration;
            const span = end - timeline.starts[k]!;
            const played = k < playing ? 1 : k > playing ? 0 : span > 0 ? Math.min(1, Math.max(0, (time - timeline.starts[k]!) / span)) : 1;
            const radius = STORY_STRIP.height / 2;
            fillRounded(ctx, { x: left, y, width: part, height: STORY_STRIP.height }, radius, theme.chipLine);
            if (played > 0) fillRounded(ctx, { x: left, y, width: part * played, height: STORY_STRIP.height }, radius, theme.accent);
        }
    }

    /** The preview's footer: the fills and the summary at the left, the attribution at the right. */
    #drawFooter(frame: StoryFrame, box: Box, texts: string[]): void {
        const ctx = this.#ctx;
        const theme = this.#theme;
        const { fills, summary } = this.#previewText(frame);
        const attribution = this.#attribution === null ? null : fitLine(ctx, this.#attribution, label, box.width / 2).text;
        const width = attribution === null ? box.width : box.width - textWidth(ctx, attribution, label) - FACTS_BESIDE_GAP;
        const fillsLine = fitLine(ctx, fills, data, width).text;
        drawText(ctx, fillsLine, box.x, box.y, data, theme.text);
        texts.push(fillsLine);
        if (summary !== null) {
            const summaryLine = fitLine(ctx, summary, captionText, width).text;
            drawText(ctx, summaryLine, box.x, box.y + data.line + FOOTER_GAP, captionText, theme.label);
            texts.push(summaryLine);
        }
        if (attribution === null) return;
        drawText(ctx, attribution, box.x + box.width, box.y + (box.height - label.line) / 2, label, theme.muted, 'right');
        texts.push(attribution);
    }
}

/** Fills a rectangle with rounded corners, through a path as the chart's renderer fills its shapes. */
function fillRounded(ctx: DrawContext, box: Box, radius: number, color: string): void {
    if (!(box.width > 0 && box.height > 0)) return;
    const path = new Path2D();
    path.roundRect(box.x, box.y, box.width, box.height, Math.min(radius, box.width / 2, box.height / 2));
    ctx.fillStyle = color;
    ctx.fill(path);
}
