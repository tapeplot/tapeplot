import type { DrawContext } from '../scene/renderScene';

/**
 * Text set on a canvas as the story player sets it in a page: a type style's size, line height, weight, tracking and
 * case, placed by its line box as CSS places it, wrapped between words or items, and cut with an ellipsis where a
 * line or a block has no more room. Nothing here ever draws past the width it is given.
 */

/** A type style: the font, its size and line height in CSS pixels, and its tracking in em. */
export interface TypeStyle {
    family: string;
    size: number;
    line: number;
    weight: number;
    /** Letter spacing in em, as CSS writes it ("0.08em", "-0.03em", "0"). */
    tracking: string;
    /** Set in capitals, as `text-transform: uppercase`. */
    caps?: boolean;
}

/** What text is measured with: a 2D context's font, its measure, and its letter spacing where the browser has one. */
type TextContext = Pick<DrawContext, 'font' | 'measureText' | 'fillText' | 'fillStyle' | 'textBaseline' | 'textAlign'> & {
    letterSpacing?: string;
};

/** Splits text into what a reader sees as characters, so a cut or a tracked letter never splits an accent or emoji. */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The characters of a text as a reader sees them (grapheme clusters). */
export function characters(text: string): string[] {
    return Array.from(GRAPHEMES.segment(text), (part) => part.segment);
}

/** The ellipsis that ends a cut line. */
export const ELLIPSIS = '…';

/** The tracking of a style in CSS pixels. */
function trackingPixels(style: TypeStyle): number {
    const match = /^(-?\d*\.?\d+)(em)?$/.exec(style.tracking.trim());
    if (!match) throw new Error(`A type style's tracking is a length in em, such as "0.08em", not "${style.tracking}"`);
    return Number(match[1]) * style.size;
}

/** The CSS font of a style. */
const fontOf = (style: TypeStyle): string => `${style.weight} ${style.size}px ${style.family}`;

/** The text as it is set in a style: in capitals for a style that sets them. */
const casedText = (text: string, style: TypeStyle): string => (style.caps ? text.toUpperCase() : text);

/** The letter spacing a context is left with: none, as the chart's own text is drawn and measured. */
const NO_SPACING = '0px';

/**
 * Measures or draws in a style: sets the context's font and, where the context has letter spacing (Chrome, Firefox 115
 * and later), the style's tracking, which is put back to none after, so the chart's own text drawn and measured on the
 * same context is never spaced. `native` says whether the context spaced the text; elsewhere `textWidth` and
 * `drawText` add the tracking after each character themselves.
 */
function inStyle<T>(ctx: TextContext, style: TypeStyle, run: (native: boolean) => T): T {
    const font = fontOf(style);
    if (ctx.font !== font) ctx.font = font;
    if (!('letterSpacing' in ctx)) return run(false);
    const spacing = `${trackingPixels(style)}px`;
    if (spacing === NO_SPACING) return run(true);
    ctx.letterSpacing = spacing;
    try {
        return run(true);
    } finally {
        ctx.letterSpacing = NO_SPACING;
    }
}

/** The width a text takes in a style, its tracking included, as a page lays it out. */
export function textWidth(ctx: TextContext, text: string, style: TypeStyle): number {
    const shown = casedText(text, style);
    if (shown === '') return 0;
    return inStyle(ctx, style, (native) => {
        const width = ctx.measureText(shown).width;
        return native ? width : width + trackingPixels(style) * characters(shown).length;
    });
}

/** Where a line's alphabetic baseline sits below the top of its line box, as CSS puts it with half the leading above. */
export function baselineOffset(ctx: TextContext, style: TypeStyle): number {
    const metrics = inStyle(ctx, style, () => ctx.measureText('Hg')) as { fontBoundingBoxAscent?: number; fontBoundingBoxDescent?: number };
    // A context that does not report the font's ascent and descent (none of the browsers Tapeplot supports) is given
    // the common proportions of a Latin face.
    const ascent = metrics.fontBoundingBoxAscent ?? style.size * 0.8;
    const descent = metrics.fontBoundingBoxDescent ?? style.size * 0.2;
    return (style.line - (ascent + descent)) / 2 + ascent;
}

/**
 * Draws one line of text in a style with its line box's top at `top`, from `x` on the left (`align` left) or ending at
 * `x` (`right`). The text is drawn as given: cut it to its room first (`fitLine`).
 */
export function drawText(
    ctx: TextContext,
    text: string,
    x: number,
    top: number,
    style: TypeStyle,
    color: string,
    align: 'left' | 'right' = 'left'
): void {
    const shown = casedText(text, style);
    if (shown === '') return;
    const baseline = top + baselineOffset(ctx, style);
    const left = align === 'left' ? x : x - textWidth(ctx, text, style);
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    inStyle(ctx, style, (native) => {
        if (native) {
            ctx.fillText(shown, left, baseline);
            return;
        }
        // Without letter spacing each character goes where the text before it ends, its tracking added, so the face's
        // own kerning between characters is kept.
        const tracking = trackingPixels(style);
        let before = '';
        for (const [k, character] of characters(shown).entries()) {
            ctx.fillText(character, left + ctx.measureText(before).width + tracking * k, baseline);
            before += character;
        }
    });
}

/**
 * The longest start of `text` that fits `width` with an ellipsis after it, or the text itself when it fits whole. A
 * start is cut back to the end of a word where one ends in its last third, so a word is cut only when it is long.
 */
export function fitLine(ctx: TextContext, text: string, style: TypeStyle, width: number): { text: string; cut: boolean } {
    if (textWidth(ctx, text, style) <= width) return { text, cut: false };
    const parts = characters(text);
    let low = 0;
    let high = parts.length;
    // The most characters whose start, with the ellipsis, fits.
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (textWidth(ctx, parts.slice(0, middle).join('').trimEnd() + ELLIPSIS, style) <= width) low = middle;
        else high = middle - 1;
    }
    let start = parts.slice(0, low).join('');
    const space = start.lastIndexOf(' ');
    if (space > (start.length * 2) / 3) start = start.slice(0, space);
    start = start.trimEnd();
    return { text: start === '' ? (textWidth(ctx, ELLIPSIS, style) <= width ? ELLIPSIS : '') : start + ELLIPSIS, cut: true };
}

/**
 * Text wrapped between words to lines of `width`, at most `maxLines` of them: a word longer than a line is broken
 * between its characters, and text that needs more lines than that ends its last line with an ellipsis (`fitLine`).
 */
export function wrapText(
    ctx: TextContext,
    text: string,
    style: TypeStyle,
    width: number,
    maxLines: number
): { lines: string[]; cut: boolean } {
    if (!(Number.isInteger(maxLines) && maxLines >= 1)) throw new Error(`Text is wrapped to 1 line or more, not ${maxLines}`);
    const words = text.split(/\s+/).filter((word) => word !== '');
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
        const joined = line === '' ? word : `${line} ${word}`;
        if (textWidth(ctx, joined, style) <= width) {
            line = joined;
            continue;
        }
        if (line !== '') lines.push(line);
        line = '';
        // A word wider than a line is broken where the line is full.
        let rest = word;
        while (textWidth(ctx, rest, style) > width) {
            const parts = characters(rest);
            let take = 1;
            while (take < parts.length && textWidth(ctx, parts.slice(0, take + 1).join(''), style) <= width) take++;
            lines.push(parts.slice(0, take).join(''));
            rest = parts.slice(take).join('');
        }
        line = rest;
    }
    if (line !== '') lines.push(line);
    if (lines.length <= maxLines) return { lines, cut: false };
    // The last line kept runs on into the next, so it is cut with an ellipsis where the line is full.
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = fitLine(ctx, `${kept[maxLines - 1]!} ${lines[maxLines]!}`, style, width).text;
    return { lines: kept, cut: true };
}

/** The separator between the items of a line, as the player writes it. */
const ITEM_SEPARATOR = ' · ';

/**
 * Items, such as a story's name parts or its facts, on lines of `width` with `ITEM_SEPARATOR` between them, wrapped
 * only between items as the player wraps them: each item stays whole on its line, and one too long for a line alone is
 * cut with an ellipsis. Items that need more than `maxLines` lines are left out from the end, and the last line kept
 * then ends with an ellipsis item where it has room for one.
 */
export function wrapItems(
    ctx: TextContext,
    items: readonly string[],
    style: TypeStyle,
    width: number,
    maxLines: number
): { lines: string[]; cut: boolean } {
    if (!(Number.isInteger(maxLines) && maxLines >= 1)) throw new Error(`Items are wrapped to 1 line or more, not ${maxLines}`);
    const { lines, cut } = itemLines(ctx, items, style, width);
    if (lines.length <= maxLines) return { lines, cut };
    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1]!;
    const ended = `${last}${ITEM_SEPARATOR}${ELLIPSIS}`;
    kept[maxLines - 1] = textWidth(ctx, ended, style) <= width ? ended : fitLine(ctx, `${last}${ELLIPSIS}`, style, width).text;
    return { lines: kept, cut: true };
}

/** Items on as many lines of `width` as they need, wrapped between items, each too long for a line alone cut (`wrapItems`). */
export function itemLines(ctx: TextContext, items: readonly string[], style: TypeStyle, width: number): { lines: string[]; cut: boolean } {
    const lines: string[] = [];
    let line = '';
    let cut = false;
    for (const item of items) {
        const joined = line === '' ? item : `${line}${ITEM_SEPARATOR}${item}`;
        if (textWidth(ctx, joined, style) <= width) {
            line = joined;
            continue;
        }
        if (line !== '') lines.push(line);
        const alone = fitLine(ctx, item, style, width);
        cut ||= alone.cut;
        line = alone.text;
    }
    if (line !== '') lines.push(line);
    return { lines, cut };
}
