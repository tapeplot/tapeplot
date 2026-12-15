import type { LevelStyle } from '@tapeplot/core';
import type { DrawContext } from '../scene/renderScene';
import { chromeTextMeasure, type FontTextWidth } from '../scene/textMeasure';
import { CHROME, withAlpha } from '../theme/tokens';
import type { Frame, FrameLevel, FramePane } from './frame';
import { deviceLineWidth } from './paneGeometry';

/**
 * The horizontal lines of one pane, drawn over its series: level lines with their titles, the lines of
 * series showing their last value, and the last-price line. Also the dots series put on the crosshair.
 * Each costs a few rectangles across the pane, so the work follows the number of lines, not of bars.
 */

/** Drawn and skipped lengths of each broken level style, in CSS pixels for a line one pixel wide; wider lines scale them. */
const LEVEL_PATTERNS: Readonly<Record<Exclude<LevelStyle, 'solid'>, readonly [number, number]>> = {
    dashed: [4, 4],
    dotted: [1, 2],
    longDashed: [10, 6]
};

/**
 * Level lines, all of one color in one path, then their labels, then series' last-value lines and the last-price
 * line. A level with no width is one device pixel tall. The last-value lines are dotted
 * hairlines; the last-price line fades in from clear at the left of the pane to its full color at the price axis,
 * where its tag is, so it leads the eye to the tag without striking through the history on the left.
 */
export function drawPriceLines(ctx: DrawContext, frame: Frame, pane: FramePane, toY: (price: number) => number): void {
    const { pixelRatio: ratio, paneWidth, theme } = frame;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    if (pane.levels.length > 0) {
        const paths = new Map<string, Path2D>();
        for (const level of pane.levels) {
            let path = paths.get(level.color);
            if (!path) {
                path = new Path2D();
                paths.set(level.color, path);
            }
            addLevel(path, level, snap(toY(level.price)), paneWidth, ratio);
        }
        for (const [color, path] of paths) {
            ctx.fillStyle = color;
            ctx.fill(path);
        }
        const labels = placeLevelLabels(frame, pane, toY, chromeTextMeasure(ctx));
        drawLevelLabels(ctx, frame, labels);
        if (pane.levelLabels) pane.levelLabels.splice(0, pane.levelLabels.length, ...labels);
    }
    for (const tag of pane.seriesTags) {
        if (!tag.line) continue;
        ctx.fillStyle = tag.color;
        ctx.fill(dottedLine(snap(tag.y), 0, paneWidth, ratio));
    }
    if (pane.lastPrice?.line) {
        const color = pane.lastPrice.rising ? theme.up : theme.down;
        const fadeStart = snap(paneWidth * CHROME.lastPriceFadeStart);
        const fade = ctx.createLinearGradient(0, 0, paneWidth, 0);
        fade.addColorStop(0, withAlpha(color, 0));
        fade.addColorStop(CHROME.lastPriceFadeStart, withAlpha(color, 0));
        fade.addColorStop(1, color);
        ctx.fillStyle = fade;
        ctx.fill(dottedLine(snap(toY(pane.lastPrice.price)), fadeStart, paneWidth, ratio));
    }
}

/**
 * A dotted hairline at `y` from `from` to `to`: a dot one device pixel tall and `CHROME.lastPriceDot` long every
 * `CHROME.lastPricePeriod` CSS pixels, counted from the pane's left edge so the dots stay put as the line's ends move.
 */
function dottedLine(y: number, from: number, to: number, ratio: number): Path2D {
    const path = new Path2D();
    const period = CHROME.lastPricePeriod;
    const dot = Math.max(1, Math.round(CHROME.lastPriceDot * ratio)) / ratio;
    for (let x = Math.ceil(from / period) * period; x < to; x += period) path.rect(x, y, dot, 1 / ratio);
    return path;
}

/** The thickness of a level in device pixels, and how far above its snapped y its top lies in CSS pixels. */
function levelThickness(level: FrameLevel, ratio: number): { thickness: number; lift: number } {
    const thickness = level.width === null ? 1 : deviceLineWidth(level.width, ratio);
    return { thickness, lift: Math.floor((thickness - 1) / 2) / ratio };
}

/** Where a level line is drawn in its pane, in CSS pixels: from `start` to `end` across, from `top` down `height`. */
interface LevelBox {
    start: number;
    end: number;
    top: number;
    height: number;
}

/**
 * The box a level line fills, dashes and gaps alike, with its center snapped to `y`: across the pane from its
 * left edge, or between its ends when it has them. Drawing and hit testing both read it.
 */
export function levelBox(level: FrameLevel, y: number, paneWidth: number, ratio: number): LevelBox {
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const { thickness, lift } = levelThickness(level, ratio);
    return {
        start: level.left === null ? 0 : Math.max(0, snap(level.left)),
        end: level.right === null ? paneWidth : Math.min(paneWidth, snap(level.right)),
        top: y - lift,
        height: thickness / ratio
    };
}

/** One level line as rectangles: across the pane from its left edge, or between its ends when it has them. */
function addLevel(path: Path2D, level: FrameLevel, y: number, paneWidth: number, ratio: number): void {
    const { start, end, top, height } = levelBox(level, y, paneWidth, ratio);
    if (level.style === 'solid') {
        // A bounded level on one slot still shows, as a mark one pixel wide.
        path.rect(start, top, Math.max(end - start, 1 / ratio), height);
        return;
    }
    const scale = level.width === null ? 1 : Math.max(1, level.width);
    const [on, off] = LEVEL_PATTERNS[level.style];
    const drawn = on * scale;
    const period = drawn + off * scale;
    // A line across the whole pane runs its last dash past the edge, where the pane's clip cuts it.
    const bounded = level.right !== null;
    for (let x = start; x < end; x += period) path.rect(x, top, bounded ? Math.min(drawn, end - x) : drawn, height);
}

/** Where a level's title is drawn across the pane: the x it is aligned to, and whether it runs right from there or ends there. */
interface TitlePlace {
    x: number;
    align: 'left' | 'right';
}

/**
 * Where a label `width` CSS pixels wide goes on a line drawn from `start` to `end` in a pane `paneWidth` wide: just
 * inside the line's end on `side`, or inside its other end when it would run past the pane's edge on `side` and
 * fits at the other. When it fits at neither, it stays on `side`.
 */
export function levelTitlePlace(side: 'left' | 'right', start: number, end: number, width: number, paneWidth: number): TitlePlace {
    const inset = CHROME.levelLabelInset;
    const left: TitlePlace = { x: start + inset, align: 'left' };
    const right: TitlePlace = { x: end - inset, align: 'right' };
    const leftFits = left.x + width <= paneWidth;
    const rightFits = right.x - width >= 0;
    if (side === 'left') return leftFits || !rightFits ? left : right;
    return rightFits || !leftFits ? right : left;
}

/** A level's label as placed inside its pane: its texts, and its box in CSS pixels from the pane's top-left corner. */
export interface PlacedLevelLabel {
    /** The level's place in its pane's levels. */
    level: number;
    /** The title in small capitals, and the price after it, or null. */
    title: string;
    price: string | null;
    /** The width of the title alone. */
    titleWidth: number;
    left: number;
    right: number;
    /** The text's baseline, and the top and bottom of the box its glyphs fill. */
    baseline: number;
    top: number;
    bottom: number;
}

/** The fonts of a level's label: the title, in small capitals, and the price after it. */
const levelTitleFont = (fontFamily: string): string => `600 ${CHROME.levelTitleFontSize}px ${fontFamily}`;
const levelPriceFont = (fontFamily: string): string => `${CHROME.levelPriceFontSize}px ${fontFamily}`;

/**
 * Where each titled level's label goes inside its pane: at the end of its line its frame level names, or at the other
 * end when it does not fit inside the pane there (see `levelTitlePlace`). Labels are placed in the order the levels
 * were added, each trying the two sides of its line in turn: first the side asked for (`titleSide`), or the other side
 * when the pane's edge cuts the asked side off; then the remaining side. A side is taken when the label stays inside
 * the pane, covers no label already placed, and no other level's line crosses its text. When neither side is free of
 * other lines, the first side in that order that is inside the pane and covers no placed label is taken, struck through
 * as it is; when both sides cover a placed label or leave the pane, the label is left out. So of two levels close
 * together, the earlier keeps its label where it asked for it, and the later moves to where neither line crosses it.
 * Drawing and hit testing both place labels here, so a label is found where it is drawn.
 */
export function placeLevelLabels(
    frame: Frame,
    pane: FramePane,
    toY: (price: number) => number,
    measure: FontTextWidth
): PlacedLevelLabel[] {
    const { pixelRatio: ratio, paneWidth, fontFamily } = frame;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const placed: PlacedLevelLabel[] = [];
    const glyphs = CHROME.levelLabelHeight;
    const offset = CHROME.levelLabelOffset;
    const titleFont = levelTitleFont(fontFamily);
    const priceFont = levelPriceFont(fontFamily);
    // Every level's line, titled or not, so a label can keep off the lines of its neighbors.
    const lines = pane.levels.map((level) => levelBox(level, snap(toY(level.price)), paneWidth, ratio));
    for (const [index, level] of pane.levels.entries()) {
        if (level.title === null) continue;
        const title = level.title.toUpperCase();
        const titleWidth = measure(titleFont, title);
        const width = level.titlePrice === null ? titleWidth : titleWidth + CHROME.levelLabelGap + measure(priceFont, level.titlePrice);
        const { thickness, lift } = levelThickness(level, ratio);
        const lineTop = snap(toY(level.price)) - lift;
        const lineBottom = lineTop + thickness / ratio;
        const { start, end } = levelBox(level, lineTop, paneWidth, ratio);
        const place = levelTitlePlace(level.titleEnd, start, end, width, paneWidth);
        const left = place.align === 'left' ? place.x : place.x - width;
        const right = left + width;
        /** The label's box on one side of its line. */
        const onSide = (side: 'above' | 'below'): PlacedLevelLabel => {
            const bottom = side === 'above' ? lineTop - offset : lineBottom + offset + glyphs;
            return {
                level: index,
                title,
                price: level.titlePrice,
                titleWidth,
                left,
                right,
                baseline: bottom - 1,
                top: bottom - glyphs,
                bottom
            };
        };
        const inside = (label: PlacedLevelLabel): boolean => label.top >= 0 && label.bottom <= pane.height;
        const clear = (label: PlacedLevelLabel): boolean =>
            placed.every(
                (other) => other.right <= label.left || other.left >= label.right || other.bottom <= label.top || other.top >= label.bottom
            );
        /** Whether another level's line runs through the label's text. */
        const struck = (label: PlacedLevelLabel): boolean =>
            lines.some(
                (line, other) =>
                    other !== index &&
                    line.start < label.right &&
                    line.end > label.left &&
                    line.top < label.bottom &&
                    line.top + line.height > label.top
            );
        const asked = onSide(level.titleSide);
        const other = onSide(level.titleSide === 'above' ? 'below' : 'above');
        // The side asked for unless the pane's edge cuts it off there and the other side is inside it.
        const first = inside(asked) || !inside(other) ? asked : other;
        const sides = [first, first === asked ? other : asked];
        const fits = (label: PlacedLevelLabel): boolean => inside(label) && clear(label);
        const chosen = sides.find((label) => fits(label) && !struck(label)) ?? sides.find(fits);
        if (chosen) placed.push(chosen);
    }
    return placed;
}

/** Each placed level label: its title in the theme's label color, then the price in its text color. */
function drawLevelLabels(ctx: DrawContext, frame: Frame, labels: readonly PlacedLevelLabel[]): void {
    if (labels.length === 0) return;
    const { theme, fontFamily } = frame;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const label of labels) {
        ctx.font = levelTitleFont(fontFamily);
        ctx.fillStyle = theme.label;
        ctx.fillText(label.title, label.left, label.baseline);
        if (label.price === null) continue;
        ctx.font = levelPriceFont(fontFamily);
        ctx.fillStyle = theme.text;
        ctx.fillText(label.price, label.left + label.titleWidth + CHROME.levelLabelGap, label.baseline);
    }
}

/**
 * The dots series put on the crosshair's bar: each in its series' color, `radius` across from its center,
 * on a ring of the background one CSS pixel wide outside it, so it reads over lines and fills alike.
 */
export function drawCrosshairDots(ctx: DrawContext, frame: Frame, pane: FramePane, x: number): void {
    // Centered on the crosshair's line, which is one device pixel wide from `x`.
    const center = x + 0.5 / frame.pixelRatio;
    for (const dot of pane.crosshairDots) {
        ctx.beginPath();
        ctx.arc(center, dot.y, dot.radius + 1, 0, Math.PI * 2);
        ctx.fillStyle = frame.theme.bg;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(center, dot.y, dot.radius, 0, Math.PI * 2);
        ctx.fillStyle = dot.color;
        ctx.fill();
    }
}
