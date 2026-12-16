import type { DrawingColor, DrawingColorName } from '@tapeplot/core';
import type { DrawingLook } from '@tapeplot/core/internal';
import { contrastRatio, MIN_TEXT_CONTRAST, relativeLuminance, withAlpha, type ChartTheme } from '../theme/tokens';

/**
 * The colors drawings are drawn in. A drawing starts in `neutral`, the theme's quiet pencil gray (`muted`), so it
 * never reads as a data series; `ink` is the theme's text color; and three hues are there for telling drawings apart,
 * each in a shade for a dark background and one for a light background. None is near the accent (amber), which marks the
 * selection's handles, or the bar colors. Every one is at least 3:1 against its background, as lines and shapes need;
 * text is drawn in a drawing's color only where that color reaches 4.5:1, else in the theme's text color.
 */
export const DRAWING_HUES: Readonly<Record<'dark' | 'light', Readonly<Record<'blue' | 'violet' | 'pink', string>>>> = {
    dark: { blue: '#6AA2F8', violet: '#B08CF5', pink: '#EE7FC4' },
    light: { blue: '#1E5BC6', violet: '#6B3FC9', pink: '#B4307F' }
};

/** Whether a theme's background is dark, which picks the shade of each hue. */
export const isDarkTheme = (theme: Pick<ChartTheme, 'bg'>): boolean => relativeLuminance(theme.bg) < 0.5;

/** A drawing color as a theme draws it, as six-digit hex. */
export function drawingColor(color: DrawingColor, theme: ChartTheme): string {
    if (color.startsWith('#')) return color;
    const name = color as DrawingColorName;
    if (name === 'neutral') return theme.muted;
    if (name === 'ink') return theme.text;
    return DRAWING_HUES[isDarkTheme(theme) ? 'dark' : 'light'][name];
}

/** The look a frame's drawings take in a theme. */
export function drawingLook(theme: ChartTheme): DrawingLook {
    return {
        stroke: (color) => drawingColor(color, theme),
        ink: (color) => {
            const stroke = drawingColor(color, theme);
            return contrastRatio(stroke, theme.bg) >= MIN_TEXT_CONTRAST ? stroke : theme.text;
        },
        tint: (hex, opacity) => withAlpha(hex, opacity),
        text: theme.text,
        label: theme.label,
        muted: theme.muted,
        bg: theme.bg,
        accent: theme.accent,
        pos: theme.pos,
        neg: theme.neg,
        chipLine: theme.chipLine
    };
}
