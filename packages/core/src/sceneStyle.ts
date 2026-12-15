import { deepFreeze } from './deepFreeze';
/**
 * Text and line styles of scene items, and the geometry of a label, shared by everything that lays out,
 * draws or hit-tests the scene so that the three always agree on where a label is.
 *
 * Sizes are in CSS pixels. A label's height depends only on its size, so stacks of markers can be laid
 * out when the scene is built; only its width needs the font, and that is measured by the renderer.
 */

/** The sizes a label may take, small to large. */
export type TextSize = 'small' | 'medium' | 'large';
/** The weights a label may take. */
export type TextWeight = 'regular' | 'medium';
/** Where a label sits relative to the point it belongs to. */
export type TextPlacement = 'above' | 'below' | 'left' | 'right' | 'center';

/** Font size in CSS pixels for each label size. Medium matches the axis labels. */
export const TEXT_FONT_SIZES: Readonly<Record<TextSize, number>> = /* @__PURE__ */ deepFreeze({ small: 10, medium: 11, large: 13 });
/** Space between a label's text and the edge of its box, across and down. */
export const SCENE_LABEL_PAD_X = 3;
/** Space between a label's text and the top and bottom of its box, in CSS pixels. */
export const SCENE_LABEL_PAD_Y = 2;
/** Space between a label's box and the shape or point it belongs to. */
export const LABEL_GAP = 3;
/** Two labels closer than this, in CSS pixels, count as overlapping. */
export const LABEL_SPACING = 2;

const TEXT_SIZES: ReadonlySet<string> = new Set<TextSize>(['small', 'medium', 'large']);
const TEXT_WEIGHTS: ReadonlySet<string> = new Set<TextWeight>(['regular', 'medium']);
const TEXT_PLACEMENTS: ReadonlySet<string> = new Set<TextPlacement>(['above', 'below', 'left', 'right', 'center']);

/** Whether a value names a placement of text. */
export const isTextPlacement = (value: unknown): value is TextPlacement => typeof value === 'string' && TEXT_PLACEMENTS.has(value);

/**
 * A single line of text drawn by the scene. The font family is the chart's; an item chooses only the size
 * and the weight, so every label on a chart reads as one family.
 */
export interface SceneLabel {
    text: string;
    color: string;
    /** Defaults to `medium`. */
    size?: TextSize;
    /** Defaults to `regular`. */
    weight?: TextWeight;
    /** Defaults depend on the item: outward from the bar for a marker, `right` for a text item. */
    placement?: TextPlacement;
    /** A box filled behind the text, so it stays legible over bars. */
    background?: string;
}

/**
 * Text widths in CSS pixels in the chart's font. The renderer supplies them; the core has no fonts.
 *
 * Deciding which labels collide must not wait on measuring every label in view, so it uses `advance`: no
 * character of the font is wider, so no string is wider than its length times it. For the chart's monospaced
 * font that is the exact width. Only the labels that are kept are measured, to be drawn.
 */
export interface MeasureText {
    /** The widest a single character of the font at this size and weight is. */
    advance(size: TextSize, weight: TextWeight): number;
    /** The width of a string. */
    width(text: string, size: TextSize, weight: TextWeight): number;
}

/** The widest a label's text can be, from its length alone, so collisions are decided before anything is measured. */
export const textWidthBound = (text: string, advance: number): number => text.length * advance;

/** Height in CSS pixels of the box of a label of this size. */
export const labelHeight = (size: TextSize): number => TEXT_FONT_SIZES[size] + 2 * SCENE_LABEL_PAD_Y;

/** Width of the box of a label whose text measures `textWidth`. */
export const labelWidth = (textWidth: number): number => textWidth + 2 * SCENE_LABEL_PAD_X;

/**
 * Top of a label's box relative to the center of what it belongs to, which is `radius` from its center to
 * its edge and `gap` from the label. Known without measuring, so stacks can be laid out at build time.
 */
export function labelTop(placement: TextPlacement, radius: number, gap: number, height: number): number {
    switch (placement) {
        case 'above':
            return -radius - gap - height;
        case 'below':
            return radius + gap;
        default:
            return -height / 2;
    }
}

/** Left edge of a label's box relative to the center of what it belongs to. */
export function labelLeft(placement: TextPlacement, radius: number, gap: number, width: number): number {
    switch (placement) {
        case 'left':
            return -radius - gap - width;
        case 'right':
            return radius + gap;
        default:
            return -width / 2;
    }
}

/** Throws unless a label is one the scene can draw: one line of text with known size, weight and placement. */
export function assertLabel(label: SceneLabel, where: string): void {
    if (typeof label.text !== 'string' || label.text.trim() === '') throw new Error(`${where} has empty text`);
    if (/[\r\n]/.test(label.text)) throw new Error(`${where} has a line break in its text; scene text is a single line`);
    if (typeof label.color !== 'string' || label.color === '') throw new Error(`${where} has no text color`);
    if (label.size !== undefined && !TEXT_SIZES.has(label.size)) throw new Error(`${where} has unknown text size "${label.size}"`);
    if (label.weight !== undefined && !TEXT_WEIGHTS.has(label.weight)) {
        throw new Error(`${where} has unknown text weight "${label.weight}"`);
    }
    if (label.placement !== undefined && !TEXT_PLACEMENTS.has(label.placement)) {
        throw new Error(`${where} has unknown text placement "${label.placement}"`);
    }
    if (label.background !== undefined && (typeof label.background !== 'string' || label.background === '')) {
        throw new Error(`${where} has an empty background color`);
    }
}

/** The named dash patterns. `solid` is the same as giving no dash. */
export type DashStyle = 'solid' | 'dashed' | 'dotted' | 'longDashed';

/**
 * Named patterns as on and off lengths for a line one CSS pixel wide. They grow with the line's width so a
 * thick dotted line still reads as dots.
 */
const DASH_PATTERNS: Readonly<Record<Exclude<DashStyle, 'solid'>, readonly number[]>> = {
    dashed: [5, 4],
    dotted: [1, 2],
    longDashed: [10, 5]
};

/**
 * The dash of a line as lengths in CSS pixels, alternately drawn and skipped, or null for a solid line.
 * A pattern given as numbers is taken as it is; a named one is scaled by the line's width.
 */
export function resolveDash(dash: DashStyle | readonly number[] | undefined, width: number, where: string): readonly number[] | null {
    if (dash === undefined || dash === 'solid') return null;
    if (typeof dash === 'string') {
        if (!Object.hasOwn(DASH_PATTERNS, dash)) throw new Error(`${where} has unknown dash "${dash}"`);
        const scale = Math.max(1, width);
        return DASH_PATTERNS[dash].map((length) => length * scale);
    }
    let total = 0;
    for (const length of dash) {
        if (!Number.isFinite(length) || length < 0)
            throw new Error(`${where} has a dash length of ${length}; lengths must be finite and not negative`);
        total += length;
    }
    if (!(total > 0)) throw new Error(`${where} has a dash pattern that adds up to zero`);
    return [...dash];
}
