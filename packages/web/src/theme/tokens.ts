import type { TradeFlagStyle, TradeRibbonStyle } from '@tapeplot/core';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * The colors a chart needs. Every color is six-digit hex (`#RRGGBB`): the chart mixes opacities into them, as for
 * the period bands and the fade of the last-price line, and works out which text color reads on a filled tag (see
 * `inkOn`).
 */
export interface ChartTheme {
    /** The chart's background, also the text color of the inverted crosshair chips. */
    bg: string;
    /** The background of raised surfaces over the chart: title chips, the readout tape, a story's cards. */
    panel: string;
    /** The horizontal dotted grid lines. */
    line: string;
    /** The grid lines at the boundaries of the time axis's major periods. */
    grid: string;
    /** The main text color: prices, values and the major labels of the time axis. */
    text: string;
    /** Secondary text, such as the price axis's labels, and the crosshair's lines unless `crosshairLine` is set. */
    muted: string;
    /** Rising bars and the last-price line and tag after a rise. */
    up: string;
    /** Falling bars and the last-price line and tag after a fall. */
    down: string;
    /** The selected drawing's handles, the focus ring, trade ribbons with their entry flag, and a story's rules. */
    accent: string;
    /** Text on a fill of `accent`. */
    onAccent: string;
    /**
     * Gains, where `up` is rising price: a profitable exit's flag, a positive result or change. Often the same as `up`,
     * but it may be darker to read as text.
     */
    pos: string;
    /** Losses, where `down` is falling price: a losing exit's flag, a negative result or change. */
    neg: string;
    /**
     * Titles set in small capitals over the chart: a level's title inside the pane and a pane's title chip. Between
     * `muted` and `text`, so a title reads as a name beside the value written after it in `text`.
     */
    label: string;
    /** The outline of a legend chip, a step lighter (or darker, on a light background) than `line`. */
    chipLine: string;
    /**
     * The crosshair's lines. Omit to draw them in `muted`, so a theme can give the lines their own color
     * without changing the secondary text that `muted` also colors. Drawn at `CHROME.crosshairOpacity`.
     */
    crosshairLine?: string;
}

/**
 * The dark theme. The grid is `line` (horizontal dotted lines) and `grid` (the lines at period boundaries); the
 * crosshair's chips are inverted, `text` on `bg`; tags filled with a bar color take whichever text color reads on it (see
 * `inkOn`). Every text the chart draws is at least 4.5:1 against what is behind it in both themes.
 */
export const darkTheme: Readonly<ChartTheme> = /* @__PURE__ */ deepFreeze({
    bg: '#0A0D12',
    panel: '#11161E',
    line: '#222A36',
    grid: '#141A23',
    text: '#EEF1F5',
    muted: '#8A94A3',
    up: '#22C7A0',
    down: '#F2695C',
    accent: '#F4B740',
    onAccent: '#1A1200',
    pos: '#22C7A0',
    neg: '#F2695C',
    label: '#B4BDC9',
    chipLine: '#2C3644'
});

/** The light theme, on a white background, by the same rules as the dark theme: the same roles, each at 4.5:1 or more. */
export const lightTheme: Readonly<ChartTheme> = /* @__PURE__ */ deepFreeze({
    bg: '#FFFFFF',
    panel: '#F3F5F8',
    line: '#D8DDE5',
    grid: '#EEF1F5',
    text: '#0E1218',
    muted: '#56606E',
    up: '#0E9F82',
    down: '#D9463A',
    accent: '#8A5A00',
    onAccent: '#FFFFFF',
    pos: '#0A7D66',
    neg: '#C2362B',
    label: '#3A434F',
    chipLine: '#C5CCD6'
});

/**
 * The sizes, opacities and dash patterns of the chart's chrome, in CSS pixels. Colors come from
 * the theme; these are the same in every theme.
 */
export const CHROME = /* @__PURE__ */ deepFreeze({
    /** Height of a chip on the price axis: a series' value, a quiet level tag, the crosshair's price; and of the time chip. */
    chipHeight: 18,
    /** Space between the pane's right edge and a chip, and between a chip and the chart's right edge. */
    chipInset: 4,
    /** Corner radius of a chip. */
    chipRadius: 2,
    /** Radius of the color dot in a series chip, and how far its center is from the chip's left edge. */
    chipDotRadius: 2.5,
    chipDotInset: 8.5,
    /** Where a chip's text starts, from the chip's left edge: after the dot, or with no dot. */
    chipTextInset: 16,
    plainChipTextInset: 8,
    /** Space either side of the text of the crosshair's time chip. */
    timeChipPadding: 7,
    /** The last-price tag: how far its point reaches into the axis, and where its text starts, from the pane's edge. */
    tagNotch: 8,
    tagTextInset: 16,
    /** The last-price tag's height with one line, and with the change line under the price. */
    tagHeight: 19,
    tagHeightWithChange: 33,
    /** The last-price tag's price and change, in font size and weight. */
    tagFontSize: 12,
    tagChangeFontSize: 9,
    /** The last-price line and series' last-value lines: a dot this long every this many pixels. */
    lastPriceDot: 1,
    lastPricePeriod: 4,
    /** The last-price line is clear across the left of the pane, up to this fraction of its width, then comes in to full. */
    lastPriceFadeStart: 0.35,
    /** Horizontal grid lines: a dot this long every this many pixels. */
    gridDot: 1,
    gridPeriod: 4,
    /** The fill of alternate major periods, as an opacity of the theme's `text`. */
    periodBandOpacity: 0.022,
    /** The crosshair's lines, as an opacity of `crosshairLine` (or `muted`). */
    crosshairOpacity: 0.6,
    /** The gap of background color between two panes. */
    paneGap: 8,
    /** A level's label inside the pane: its title's size, the price's size, the space between them, and its inset from the line's end. */
    levelTitleFontSize: 10,
    levelPriceFontSize: 11,
    levelLabelGap: 6,
    levelLabelInset: 8,
    /** The space between a level's line and the glyphs of its label, and the height of the box the glyphs fill. */
    levelLabelOffset: 3,
    levelLabelHeight: 10,
    /** Trade ribbons: the tint's opacity of the accent, and the flags on their masts. */
    ribbonTintOpacity: 0.1,
    flagHeight: 18,
    flagNotch: 6,
    flagPadding: 5,
    /** How far a flag's near edge is from its price's line. */
    flagOffset: 14,
    flagFontSize: 11
} as const);

/** The darkest and lightest text colors, for a fill against which neither the theme's `bg` nor its `text` reads at 4.5:1. */
const INK_DARK = '#000000';
const INK_LIGHT = '#FFFFFF';
/** The least contrast of any text the chart draws against what is behind it (WCAG AA for normal text). */
export const MIN_TEXT_CONTRAST = 4.5;

/** The relative luminance of a six-digit hex color, as WCAG defines it. */
export function relativeLuminance(hex: string): number {
    const [red, green, blue] = hexChannels(hex).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The WCAG contrast ratio of two six-digit hex colors, from 1 to 21. */
export function contrastRatio(first: string, second: string): number {
    const a = relativeLuminance(first);
    const b = relativeLuminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const inks = new Map<string, string>();

/**
 * The text color for a solid `fill`: whichever of the theme's `bg` and `text` contrasts more with it, or, when that
 * is below `MIN_TEXT_CONTRAST`, black or white, whichever contrasts more. So a tag in a bar color reads in any theme
 * and with the blue-orange preset, whose light rising blue needs white where the teal needs dark text. Remembered
 * per fill and theme, so a frame works it out once.
 */
export function inkOn(fill: string, theme: Pick<ChartTheme, 'bg' | 'text'>): string {
    const key = `${fill}|${theme.bg}|${theme.text}`;
    let ink = inks.get(key);
    if (ink === undefined) {
        const best = (candidates: readonly string[]): string =>
            candidates.reduce((chosen, next) => (contrastRatio(next, fill) > contrastRatio(chosen, fill) ? next : chosen));
        ink = best([theme.bg, theme.text]);
        if (contrastRatio(ink, fill) < MIN_TEXT_CONTRAST) ink = best([INK_DARK, INK_LIGHT]);
        inks.set(key, ink);
    }
    return ink;
}

function hexChannels(hex: string): [number, number, number] {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!match) throw new Error(`Expected a six-digit hex color, got "${hex}"`);
    return [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)];
}

/** Replaces the four direction colors for people with red-green color blindness. */
export type DirectionPreset = Pick<ChartTheme, 'up' | 'down' | 'pos' | 'neg'>;

/**
 * Blue and orange for rises and falls on a dark theme, in place of green and red: `{ ...darkTheme, ...blueOrangeDark }`. Frozen.
 */
export const blueOrangeDark: Readonly<DirectionPreset> = /* @__PURE__ */ deepFreeze({
    up: '#56B4E9',
    down: '#D55E00',
    pos: '#56B4E9',
    neg: '#D55E00'
});
/**
 * Blue and orange for rises and falls on a light theme, in place of green and red: `{ ...lightTheme, ...blueOrangeLight }`. Frozen.
 */
export const blueOrangeLight: Readonly<DirectionPreset> = /* @__PURE__ */ deepFreeze({
    up: '#005A9C',
    down: '#D55E00',
    pos: '#005A9C',
    neg: '#B34700'
});

/** A six-digit hex color as `rgba()` at the given opacity. */
export function withAlpha(hex: string, alpha: number): string {
    const [red, green, blue] = hexChannels(hex);
    if (!(alpha >= 0 && alpha <= 1)) throw new Error(`Opacity must be between 0 and 1, got ${alpha}`);
    return `rgba(${red},${green},${blue},${alpha})`;
}

/** The font stack for axis labels and price tags. The host page loads JetBrains Mono; the rest are fallbacks. */
export const AXIS_FONT_FAMILY = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

/**
 * The font stack for a story's own text: its result, captions and labels. The host page loads Space Grotesk, as it
 * loads JetBrains Mono for the axis; without it the system's sans-serif stands in, at the same sizes.
 */
export const STORY_FONT_FAMILY = "'Space Grotesk', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/**
 * The style of trade ribbons in a theme (see `tradeRibbonItems`): the span tinted with the accent, hairlines in the
 * accent, the entry flag in the accent, and the exit flag in `pos` for a profit and `neg` for a loss, each flag's
 * text in the color that reads on it.
 */
export function tradeRibbonStyle(theme: ChartTheme): TradeRibbonStyle {
    const flag = (fill: string): TradeFlagStyle => ({ fill, ink: inkOn(fill, theme) });
    return {
        fill: withAlpha(theme.accent, CHROME.ribbonTintOpacity),
        line: theme.accent,
        entryFlag: flag(theme.accent),
        profit: flag(theme.pos),
        loss: flag(theme.neg)
    };
}
