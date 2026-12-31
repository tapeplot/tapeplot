import type { ChartTheme } from '@tapeplot/web';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { DrawingGlyph, type DrawingGlyphName } from './drawingGlyphs';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * What the drawing rail, manager, toolbar and prompt share: their sizes, their buttons, and the few rules inline styles
 * cannot hold (hover and the keyboard's focus ring), written once in a style element scoped by a data attribute.
 * Their colors come from the chart's theme through custom properties, so either theme needs no other style sheet.
 */

/** The sizes of the drawing controls, in CSS pixels. */
export const DRAWING_CHROME = /* @__PURE__ */ deepFreeze({
    /** A button's square side; on a coarse pointer (a finger), `coarseButton`. */
    button: 28,
    coarseButton: 40,
    /** The least side of a button docked along the chart's bottom edge, whatever the pointer. */
    dockedButton: 44,
    /** A chart narrower than this has its toolbar docked, where the layout is `auto`. */
    dockedBelow: 480,
    glyph: 16,
    gap: 2,
    padding: 3,
    radius: 4,
    /** The gap between a group of buttons and the next. */
    groupGap: 6,
    /** The toolbar's distance from what it belongs to and from the chart's edges. */
    toolbarGap: 8,
    fontSize: 11,
    dockedFontSize: 12
} as const);

/** The custom properties the controls' style sheet reads, from the chart's theme. */
function chromeVariables(theme: ChartTheme): CSSProperties {
    return {
        '--tapeplot-ground': theme.panel,
        '--tapeplot-edge': theme.chipLine,
        '--tapeplot-text': theme.text,
        '--tapeplot-muted': theme.muted,
        '--tapeplot-pressed': theme.line,
        '--tapeplot-hover': theme.grid,
        '--tapeplot-focus': theme.accent,
        '--tapeplot-danger': theme.neg,
        '--tapeplot-ink': theme.bg
    } as CSSProperties;
}

/**
 * The text of the one `<style>` element `@tapeplot/react` puts in the page: the drawing controls' style sheet, rendered
 * by `DrawingRail`, `DrawingManager`, `DrawingToolbar` and `DrawingPrompt` (and so by `DrawingTools`). Nothing else the
 * package or `@tapeplot/web` draws needs a style element. A host whose Content-Security-Policy allows styles by hash
 * allows it with the SHA-256 of this text, in base64 (`'sha256-…'` in `style-src`); one that uses a nonce passes it as
 * the controls' `nonce` prop.
 */
export const DRAWING_CONTROLS_STYLE = `
[data-tapeplot-controls] { box-sizing: border-box; }
[data-tapeplot-controls] button {
    all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
    min-width: ${DRAWING_CHROME.button}px; height: ${DRAWING_CHROME.button}px; padding: 0 6px; border-radius: ${DRAWING_CHROME.radius}px;
    color: var(--tapeplot-muted); cursor: pointer; font: inherit; white-space: nowrap; flex: none;
}
[data-tapeplot-controls] button[data-icon] { padding: 0; width: ${DRAWING_CHROME.button}px; }
@media (pointer: coarse) {
    [data-tapeplot-controls] button { min-width: ${DRAWING_CHROME.coarseButton}px; height: ${DRAWING_CHROME.coarseButton}px; }
    [data-tapeplot-controls] button[data-icon] { width: ${DRAWING_CHROME.coarseButton}px; }
}
@media (hover: hover) {
    [data-tapeplot-controls] button:hover { color: var(--tapeplot-text); background: var(--tapeplot-hover); }
    [data-tapeplot-controls] button[data-danger]:hover { color: var(--tapeplot-danger); }
}
[data-tapeplot-controls] button[aria-pressed='true'] { color: var(--tapeplot-text); background: var(--tapeplot-pressed); }
[data-tapeplot-controls] button:disabled { opacity: 0.4; cursor: default; background: none; }
[data-tapeplot-controls] button:focus-visible { outline: 2px solid var(--tapeplot-focus); outline-offset: -2px; }
[data-tapeplot-controls] [role='separator'] { flex: none; background: var(--tapeplot-edge); }
[data-tapeplot-dock] { container-type: inline-size; }
[data-tapeplot-dock] button {
    min-width: ${DRAWING_CHROME.dockedButton}px; height: ${DRAWING_CHROME.dockedButton}px; padding: 0 8px; gap: 6px;
    -webkit-tap-highlight-color: transparent;
}
[data-tapeplot-dock] button[data-icon] { width: ${DRAWING_CHROME.dockedButton}px; }
[data-tapeplot-dock] button:active { color: var(--tapeplot-text); background: var(--tapeplot-hover); }
[data-tapeplot-dock] button[aria-expanded='true'] { color: var(--tapeplot-text); background: var(--tapeplot-pressed); }
[data-tapeplot-dock] button[data-exit] {
    padding: 0 10px; border: 6px solid transparent; border-radius: ${DRAWING_CHROME.radius + 6}px; background-clip: padding-box;
    color: var(--tapeplot-text); font-weight: 600;
}
[data-tapeplot-dock] button[data-exit='quiet'] { box-shadow: inset 0 0 0 1px var(--tapeplot-muted); }
[data-tapeplot-dock] button[data-exit='main'] { color: var(--tapeplot-ink); background-color: var(--tapeplot-text); }
[data-tapeplot-dock] [data-label] { display: none; }
@container (min-width: 560px) {
    [data-tapeplot-dock] [data-label] { display: inline; }
    [data-tapeplot-dock] button[data-labeled] { width: auto; padding: 0 8px; }
}
@container (max-width: 340px) {
    [data-tapeplot-dock] [data-sample] { display: none; }
    [data-tapeplot-dock] [role='toolbar'] > button:not([data-icon]) { padding: 0 6px; }
}
`;

/**
 * The controls' style sheet. React keeps one copy in the document however many controls render it, so every control on
 * a page is given the same `nonce`; none is written when it is undefined.
 */
export function ControlsStyle({ nonce }: { nonce: string | undefined }): ReactNode {
    return (
        <style href="tapeplot-drawing-controls" precedence="default" nonce={nonce}>
            {DRAWING_CONTROLS_STYLE}
        </style>
    );
}

/** The frame of a group of controls: the theme's panel with a hairline edge. */
export function controlsFrame(theme: ChartTheme, fontFamily: string, vertical: boolean): CSSProperties {
    return {
        ...chromeVariables(theme),
        display: 'flex',
        flexDirection: vertical ? 'column' : 'row',
        alignItems: 'center',
        gap: DRAWING_CHROME.gap,
        padding: DRAWING_CHROME.padding,
        background: theme.panel,
        border: `1px solid ${theme.chipLine}`,
        borderRadius: DRAWING_CHROME.radius + DRAWING_CHROME.padding,
        color: theme.text,
        fontFamily,
        fontSize: DRAWING_CHROME.fontSize,
        pointerEvents: 'auto',
        userSelect: 'none'
    };
}

/** How deep the shade is that shows a scrolling group goes on past its edge, in CSS pixels. */
const SCROLL_SHADE = 18;

/**
 * The style of a group of controls in a frame that may be shorter than it: the group shrinks to the room there is and
 * scrolls along its direction with no scroll bar, and a shade at an edge shows that more buttons lie past it. Each shade
 * is under a cover that scrolls with the buttons, so it shows only at an edge with something past it, and a group that
 * fits has none.
 */
export function scrollingControls(theme: ChartTheme, vertical: boolean): CSSProperties {
    const [start, end] = vertical ? ['top', 'bottom'] : ['left', 'right'];
    const shade = (edge: string): string => `linear-gradient(to ${edge}, transparent, ${theme.chipLine})`;
    const cover = (edge: string): string => `linear-gradient(to ${edge}, transparent, ${theme.panel} 50%)`;
    const size = (depth: number): string => (vertical ? `100% ${depth}px` : `${depth}px 100%`);
    return {
        display: 'flex',
        flexDirection: vertical ? 'column' : 'row',
        alignItems: 'center',
        gap: DRAWING_CHROME.gap,
        minWidth: 0,
        minHeight: 0,
        overscrollBehavior: 'contain',
        scrollbarWidth: 'none',
        ...(vertical ? { overflowY: 'auto' } : { overflowX: 'auto' }),
        background: [
            `${cover(start)} ${start} / ${size(2 * SCROLL_SHADE)} no-repeat local`,
            `${cover(end)} ${end} / ${size(2 * SCROLL_SHADE)} no-repeat local`,
            `${shade(start)} ${start} / ${size(SCROLL_SHADE)} no-repeat scroll`,
            `${shade(end)} ${end} / ${size(SCROLL_SHADE)} no-repeat scroll`,
            theme.panel
        ].join(', ')
    };
}

interface IconButtonProps {
    glyph: DrawingGlyphName;
    /** The button's name, read out and shown as its tooltip. */
    label: string;
    /** A key that does the same, added to the tooltip. */
    shortcut?: string;
    /** For a button that is on or off. */
    pressed?: boolean;
    disabled?: boolean;
    danger?: boolean;
    /** Whether a docked row with room for it shows the name beside the glyph. */
    labeled?: boolean;
    onClick: () => void;
}

/** A button with a glyph and a name. */
export function IconButton({ glyph, label, shortcut, pressed, disabled, danger, labeled, onClick }: IconButtonProps): ReactNode {
    return (
        <button
            type="button"
            data-icon=""
            data-danger={danger ? '' : undefined}
            data-labeled={labeled ? '' : undefined}
            aria-label={label}
            aria-pressed={pressed}
            aria-keyshortcuts={shortcut}
            title={shortcut ? `${label} (${shortcut})` : label}
            disabled={disabled}
            onClick={onClick}
        >
            <DrawingGlyph name={glyph} size={DRAWING_CHROME.glyph} />
            {labeled && <span data-label="">{label}</span>}
        </button>
    );
}

/** A thin line between groups of buttons, across the direction they run in: a button long, or `full` for the groups' whole height. */
export function Separator({ vertical, full = false }: { vertical: boolean; full?: boolean }): ReactNode {
    const style: CSSProperties = vertical
        ? { width: DRAWING_CHROME.button - 8, height: 1, margin: `${DRAWING_CHROME.groupGap / 2}px 0` }
        : { width: 1, height: full ? 'auto' : DRAWING_CHROME.button - 8, margin: `0 ${DRAWING_CHROME.groupGap / 2}px` };
    return <div role="separator" aria-orientation={vertical ? 'horizontal' : 'vertical'} style={style} />;
}

/**
 * Moves the focus between a toolbar's buttons with the arrow keys along its direction, and Home and End, as a toolbar
 * is expected to; every button stays reachable with Tab too.
 */
export function toolbarKeys(vertical: boolean): (event: KeyboardEvent<HTMLElement>) => void {
    const back = vertical ? 'ArrowUp' : 'ArrowLeft';
    const next = vertical ? 'ArrowDown' : 'ArrowRight';
    return (event) => {
        if (event.key !== back && event.key !== next && event.key !== 'Home' && event.key !== 'End') return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if (buttons.length === 0) return;
        const at = buttons.findIndex((button) => button === event.target);
        const index =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : (at + (event.key === next ? 1 : -1) + buttons.length) % buttons.length;
        event.preventDefault();
        buttons[index]!.focus();
    };
}
