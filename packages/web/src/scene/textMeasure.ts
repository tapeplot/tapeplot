import { TEXT_FONT_SIZES } from '@tapeplot/core/internal';
import type { MeasureText, TextSize, TextWeight } from '@tapeplot/core';
import { onFontsLoaded } from '../theme/fontLoads';

/**
 * Widths of label text, measured once per string and font and then remembered. Measuring is the slow part
 * of drawing text, and a chart shows the same few strings ("Long", "Short", pattern names) on many bars.
 */

/** The parts of a 2D context that measuring needs. */
export interface MeasureContext {
    font: string;
    measureText(text: string): { width: number };
}

/** Beyond this many remembered widths the cache starts again, so a host that keeps making new strings cannot grow it without end. */
const MAX_WIDTHS = 20_000;

/** Characters among the widest of a Latin font. The widest of them stands for any character's width. */
const WIDE_CHARACTERS = ['W', 'M', '@', '%'];

const widthsByFont = new Map<string, Map<string, number>>();
const advanceByFont = new Map<string, number>();
let remembered = 0;
let measuredTotal = 0;
let watchingFonts = false;

/** The CSS font of a label: the chart's family at one of the label sizes and weights. */
export const labelFont = (size: TextSize, weight: TextWeight, fontFamily: string): string =>
    `${weight === 'medium' ? '500 ' : ''}${TEXT_FONT_SIZES[size]}px ${fontFamily}`;

/** How many strings have been measured since the page loaded, for tests and benchmarks. */
export const measuredTextCount = (): number => measuredTotal;

/** Forgets every width, for when the fonts have changed. */
export function forgetTextWidths(): void {
    widthsByFont.clear();
    advanceByFont.clear();
    remembered = 0;
}

/**
 * Widths measured with a fallback font are wrong once the real one arrives, so they are forgotten when the
 * page, or in a worker the worker's own font set, finishes loading fonts. The cache lives as long as the page
 * or the worker, and so does this one listener.
 */
function watchFonts(): void {
    if (watchingFonts) return;
    watchingFonts = true;
    onFontsLoaded(forgetTextWidths);
}

/**
 * Text widths for the scene's label layout, read from the cache and measured with `ctx` only on a miss. It
 * sets `ctx.font` when it measures, so use it where the context's font may change.
 */
export function sceneTextMeasure(ctx: MeasureContext, fontFamily: string): MeasureText {
    watchFonts();
    const measure = (font: string, text: string): number => {
        // A drawing keeps this measure across frames. The axes can change the shared context's font in between.
        if (ctx.font !== font) ctx.font = font;
        measuredTotal++;
        return ctx.measureText(text).width;
    };
    return {
        advance: (size, weight) => {
            const font = labelFont(size, weight, fontFamily);
            let advance = advanceByFont.get(font);
            if (advance === undefined) {
                advance = 0;
                for (const character of WIDE_CHARACTERS) advance = Math.max(advance, measure(font, character));
                advanceByFont.set(font, advance);
            }
            return advance;
        },
        width: (text, size, weight) => rememberedWidth(labelFont(size, weight, fontFamily), text, measure)
    };
}

/** The remembered width of `text` in `font`, measured with `measure` and remembered on a miss. */
function rememberedWidth(font: string, text: string, measure: (font: string, text: string) => number): number {
    let widths = widthsByFont.get(font);
    const known = widths?.get(text);
    if (known !== undefined) return known;
    if (remembered >= MAX_WIDTHS) {
        widthsByFont.clear();
        remembered = 0;
        widths = undefined;
    }
    if (!widths) {
        widths = new Map();
        widthsByFont.set(font, widths);
    }
    const width = measure(font, text);
    widths.set(text, width);
    remembered++;
    return width;
}

/** The width of a text in a CSS font, from the cache the scene's labels use, measured with a context on a miss. */
export type FontTextWidth = (font: string, text: string) => number;

/**
 * Text widths in any CSS font for the chart's own texts, such as level labels and trade flags, from the same cache as
 * the scene's labels. It sets `ctx.font` when it measures, so use it where the context's font may change.
 */
export function chromeTextMeasure(ctx: MeasureContext): FontTextWidth {
    watchFonts();
    const measure = (font: string, text: string): number => {
        ctx.font = font;
        measuredTotal++;
        return ctx.measureText(text).width;
    };
    return (font, text) => rememberedWidth(font, text, measure);
}
