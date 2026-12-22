import type { DrawingColor } from '@tapeplot/core';
import { drawingHex, type DrawingLook } from '@tapeplot/core/internal';
import { contrastRatio, MIN_TEXT_CONTRAST, withAlpha, type ChartTheme } from '../theme/tokens';

/** A drawing color as a theme draws it, as six-digit hex. */
export function drawingColor(color: DrawingColor, theme: ChartTheme): string {
    return drawingHex(color, theme);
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
