import {
    DRAWING_COLOR_LABELS,
    DRAWING_COLOR_NAMES,
    DRAWING_DASHES,
    DRAWING_DASH_NAMES,
    DRAWING_TOOL_NAMES,
    DRAWING_WIDTHS,
    levelToggled,
    ratioText,
    type DrawingChoice,
    type LeveledDrawing
} from '@tapeplot/core/internal';
import type { Drawing, DrawingChanges, DrawingDash } from '@tapeplot/core';
import { drawingColor, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { DRAWING_CHROME, IconButton, toolbarKeys } from './drawingChrome';

/** The handle of a change to the selected drawing: one step of history. */
export type Update = (changes: DrawingChanges) => void;

export interface PartProps<T extends Drawing = Drawing> {
    drawing: T;
    update: Update;
}

/** What either layout of the toolbar is given: the selected drawing, and the ways out of it, which hand the focus to the chart. */
export interface LayoutProps extends PartProps {
    drawings: ChartDrawings;
    theme: ChartTheme;
    fontFamily: string;
    nonce: string | undefined;
    className: string | undefined;
    style: CSSProperties | undefined;
    /** Clears the selection. `from` is an element of the toolbar. */
    close: (from: Element) => void;
    /** Removes the drawing. `from` is an element of the toolbar. */
    remove: (from: Element) => void;
}

export const toolbarName = (drawing: Drawing): string => `${DRAWING_TOOL_NAMES[drawing.tool]} options`;

/** The toolbar's element, for a handler that runs only while it is on the page. */
export function shownElement(element: HTMLElement | null): HTMLElement {
    if (!element) throw new Error('The drawing toolbar is not on the page');
    return element;
}

/** Runs `escape` for the Escape key, which then reaches nothing else, and the toolbar's own keys otherwise. */
export function keysWithEscape(escape: () => void): (event: KeyboardEvent<HTMLElement>) => void {
    const move = toolbarKeys(false);
    return (event) => {
        if (event.key !== 'Escape') return move(event);
        event.preventDefault();
        event.stopPropagation();
        escape();
    };
}

/** A small picture of a line's width or dash, in the button's color. */
export function LineSample({ width, dash }: { width: number; dash: DrawingDash }): ReactNode {
    const pattern = dash === 'dashed' ? `${3 * width + 2} ${2 * width + 1}` : dash === 'dotted' ? `0.01 ${2 * width + 1}` : undefined;
    return (
        <svg aria-hidden focusable={false} width={18} height={16} viewBox="0 0 18 16" style={{ display: 'block' }}>
            <path
                d="M2 8h14"
                stroke="currentColor"
                strokeWidth={width}
                strokeDasharray={pattern}
                strokeLinecap={dash === 'dotted' ? 'round' : 'butt'}
            />
        </svg>
    );
}

export function ColorButtons({ drawing, update, theme }: PartProps & { theme: ChartTheme }): ReactNode {
    return DRAWING_COLOR_NAMES.map((name) => (
        <button
            key={name}
            type="button"
            data-icon=""
            aria-label={`Color: ${DRAWING_COLOR_LABELS[name]}`}
            title={DRAWING_COLOR_LABELS[name]}
            aria-pressed={drawing.style.color === name}
            onClick={() => update({ style: { color: name } })}
        >
            <span
                aria-hidden
                style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    background: drawingColor(name, theme),
                    boxShadow: `inset 0 0 0 1px ${theme.chipLine}`
                }}
            />
        </button>
    ));
}

export function WidthButtons({ drawing, update }: PartProps): ReactNode {
    return DRAWING_WIDTHS.map((value) => (
        <button
            key={value}
            type="button"
            data-icon=""
            aria-label={`Width ${value}`}
            title={`Width ${value}`}
            aria-pressed={drawing.style.width === value}
            onClick={() => update({ style: { width: value } })}
        >
            <LineSample width={value} dash="solid" />
        </button>
    ));
}

export function DashButtons({ drawing, update }: PartProps): ReactNode {
    return DRAWING_DASHES.map((value) => (
        <button
            key={value}
            type="button"
            data-icon=""
            aria-label={DRAWING_DASH_NAMES[value]}
            title={DRAWING_DASH_NAMES[value]}
            aria-pressed={drawing.style.dash === value}
            onClick={() => update({ style: { dash: value } })}
        >
            <LineSample width={1.5} dash={value} />
        </button>
    ));
}

export function ChoiceButtons({ choices, update }: { choices: readonly DrawingChoice[]; update: Update }): ReactNode {
    return choices.map((choice) => (
        <button
            key={choice.label}
            type="button"
            aria-label={choice.label}
            title={choice.label}
            aria-pressed={choice.on}
            onClick={() => update(choice.changes)}
        >
            {choice.text}
        </button>
    ));
}

export function LevelButtons({ drawing, update }: PartProps<LeveledDrawing>): ReactNode {
    const { levels } = drawing.options;
    return levels.map((level, index) => (
        <button
            key={`${level.ratio}-${index}`}
            type="button"
            aria-pressed={level.visible}
            aria-label={`Level ${ratioText(level.ratio)}`}
            onClick={() => update(levelToggled(drawing, index))}
        >
            {ratioText(level.ratio)}
        </button>
    ));
}

/** Lock, duplicate and delete, which every drawing has. */
export function ActionButtons({
    drawing,
    update,
    drawings,
    labeled,
    canDuplicate = true,
    onDelete
}: PartProps & { drawings: ChartDrawings; labeled?: boolean; canDuplicate?: boolean; onDelete: () => void }): ReactNode {
    return (
        <>
            <IconButton
                glyph={drawing.locked ? 'lock' : 'unlock'}
                label={drawing.locked ? 'Unlock' : 'Lock'}
                pressed={drawing.locked}
                labeled={labeled}
                onClick={() => update({ locked: !drawing.locked })}
            />
            <IconButton
                glyph="duplicate"
                label="Duplicate"
                shortcut="Mod+D"
                disabled={!canDuplicate}
                labeled={labeled}
                onClick={() => drawings.duplicateSelection()}
            />
            <IconButton glyph="delete" label="Delete" shortcut="Delete" danger labeled={labeled} onClick={onDelete} />
        </>
    );
}

/** One kind of choice in the style panel: its name, then its buttons, which wrap where they must. */
export function PanelRow({ name, theme, children }: { name: string; theme: ChartTheme; children: ReactNode }): ReactNode {
    return (
        <>
            <div aria-hidden style={{ color: theme.label, lineHeight: `${DRAWING_CHROME.dockedButton}px` }}>
                {name}
            </div>
            <div role="group" aria-label={name} style={{ display: 'flex', flexWrap: 'wrap', gap: DRAWING_CHROME.gap, minWidth: 0 }}>
                {children}
            </div>
        </>
    );
}
