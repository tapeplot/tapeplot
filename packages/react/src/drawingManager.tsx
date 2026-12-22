import type { Drawing, DrawingPane } from '@tapeplot/core';
import { DRAWING_TOOL_NAMES, isTextDrawing } from '@tapeplot/core/internal';
import { AXIS_FONT_FAMILY, drawingColor, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ControlsStyle, controlsFrame, IconButton, toolbarKeys } from './drawingChrome';
import { DrawingGlyph } from './drawingGlyphs';
import { useDrawings } from './drawingState';

/** The drawings to list, the panel's appearance and whether its controls are available. */
export interface DrawingManagerProps {
    /** The chart's drawings, or null while the chart is starting. */
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily?: string;
    /** Show the drawings and selection without any controls. This only affects the panel. */
    readOnly?: boolean;
    /** The panel's title and accessible name. Defaults to "Drawings". */
    label?: string;
    /** The heading of each pane's drawings. Defaults to "Price" for the price pane and to the pane's id for a lower one. */
    paneName?: (pane: DrawingPane) => string;
    /** The nonce for the shared drawing controls' style element. */
    nonce?: string;
    className?: string;
    style?: CSSProperties;
}

const paneTitle = (pane: DrawingPane): string => (pane === 'price' ? 'Price' : pane.slice('pane:'.length));

function byPane(drawings: readonly Drawing[]): [DrawingPane, Drawing[]][] {
    const panes = new Map<DrawingPane, Drawing[]>();
    for (let index = drawings.length - 1; index >= 0; index--) {
        const drawing = drawings[index]!;
        const entries = panes.get(drawing.pane) ?? [];
        entries.push(drawing);
        panes.set(drawing.pane, entries);
    }
    // Moving the last drawing on a pane must not move the entire pane in the list.
    return [...panes].sort(([a], [b]) => (a === 'price' ? -1 : b === 'price' ? 1 : a.localeCompare(b)));
}

function detailOf(drawing: Drawing): string {
    if (isTextDrawing(drawing)) return drawing.options.text;
    const first = drawing.anchors[0]!;
    if (drawing.tool === 'verticalLine' || drawing.tool === 'anchoredVwap' || drawing.tool === 'regressionChannel') {
        const date = new Date(first.time * 1000);
        return Number.isFinite(date.getTime()) ? `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC` : String(first.time);
    }
    return String(Number(first.price.toPrecision(8)));
}

const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 };
const nameStyle: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'start', flex: '1 1 120px', minWidth: 0, gap: 6 };
const nameLine: CSSProperties = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

const across = toolbarKeys(false);
const firstControl = (row: Element): HTMLButtonElement | null => row.querySelector<HTMLButtonElement>('button:not(:disabled)');
const hasFocus = (row: Element): boolean => row.contains((row.getRootNode() as Document | ShadowRoot).activeElement);

/** Left and right follow a drawing's controls. Up and down skip to the next drawing, across pane headings too. */
function rowKeys(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return across(event);
    const toolbar = event.currentTarget;
    const rows = Array.from(toolbar.closest('section')!.querySelectorAll('[role="toolbar"]'));
    const next = rows[rows.indexOf(toolbar) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!next) return;
    event.preventDefault();
    firstControl(next)?.focus();
}

interface RowProps {
    drawing: Drawing;
    editor: ChartDrawings | null;
    theme: ChartTheme;
    selected: boolean;
    hideAll: boolean;
    first: boolean;
    last: boolean;
}

function DrawingRow({ drawing, editor, theme, selected, hideAll, first, last }: RowProps): ReactNode {
    const row = useRef<HTMLLIElement>(null);
    const { id, hidden, locked } = drawing;
    const tool = DRAWING_TOOL_NAMES[drawing.tool];
    const detail = detailOf(drawing);
    const name = `${tool} · ${detail}`;
    const description = (
        <>
            <span style={{ color: drawingColor(drawing.style.color, theme) }}>
                <DrawingGlyph name={drawing.tool} />
            </span>
            <span style={{ minWidth: 0, lineHeight: 1.15 }}>
                <span style={nameLine}>{tool}</span>
                <span style={nameLine}>{detail}</span>
            </span>
        </>
    );
    if (!editor)
        return (
            <li style={{ ...rowStyle, padding: 6, background: selected ? theme.line : undefined }} aria-current={selected || undefined}>
                <span style={nameStyle} title={name}>
                    {description}
                </span>
                {locked && <span>Locked</span>}
                {(hidden || hideAll) && <span>Hidden</span>}
            </li>
        );

    // A controlled host may still be showing an older document. Never act on a stale id or position.
    const target = (): Drawing | undefined => editor.commandDocument.drawings.find((item) => item.id === id);
    const toggle = (key: 'hidden' | 'locked'): void => {
        if (target()?.[key] !== drawing[key]) return;
        editor.apply({ type: 'update', id, changes: { [key]: !drawing[key] } });
        if (key === 'hidden' && editor.selection === id && target()?.hidden) editor.select(null);
    };
    const move = (step: 1 | -1): void => {
        const items = editor.commandDocument.drawings;
        const from = items.findIndex((item) => item.id === id);
        if (from === -1) return;
        // Neighbors on one pane can be far apart in the document.
        for (let index = from + step; index >= 0 && index < items.length; index += step) {
            if (items[index]!.pane !== items[from]!.pane) continue;
            // The pressed arrow can become disabled when the row reaches an end of its pane.
            const element = row.current;
            if (element && hasFocus(element)) firstControl(element)?.focus();
            editor.apply({ type: 'reorder', id, index });
            return;
        }
    };
    const remove = (): void => {
        if (!target()) return;
        // Keep keyboard focus in the panel when its focused row disappears.
        const element = row.current;
        if (element && hasFocus(element)) {
            const next = element.nextElementSibling ?? element.previousElementSibling;
            (next ? firstControl(next) : element.closest('section'))?.focus();
        }
        editor.apply({ type: 'remove', id });
        // A controlled chart may still show the row while it waits for the host. Close its toolbar immediately.
        if (editor.selection === id && !target()) editor.select(null);
    };
    const visibility = hidden ? 'Show' : 'Hide';
    return (
        <li ref={row}>
            <div role="toolbar" aria-label={name} style={rowStyle} onKeyDown={rowKeys}>
                <button
                    type="button"
                    style={nameStyle}
                    title={name}
                    aria-label={name}
                    aria-pressed={selected}
                    disabled={hidden || hideAll}
                    onClick={() => {
                        if (target()?.hidden !== false) return;
                        if (editor.tool) editor.arm(null);
                        editor.select(selected ? null : id);
                    }}
                >
                    {description}
                </button>
                <div style={{ ...rowStyle, marginLeft: 'auto' }}>
                    <IconButton
                        glyph={locked ? 'lock' : 'unlock'}
                        label={locked ? 'Unlock' : 'Lock'}
                        pressed={locked}
                        onClick={() => toggle('locked')}
                    />
                    <button type="button" disabled={hideAll} onClick={() => toggle('hidden')}>
                        {visibility}
                    </button>
                    <button
                        type="button"
                        data-icon=""
                        aria-label="Bring forward"
                        title="Bring forward"
                        disabled={first}
                        onClick={() => move(1)}
                    >
                        ↑
                    </button>
                    <button
                        type="button"
                        data-icon=""
                        aria-label="Send backward"
                        title="Send backward"
                        disabled={last}
                        onClick={() => move(-1)}
                    >
                        ↓
                    </button>
                    <IconButton glyph="delete" label="Delete" danger onClick={remove} />
                </div>
            </div>
        </li>
    );
}

/**
 * Lists the drawings on each pane front to back, including hidden drawings. The panel follows the chart's selection
 * and uses its commands and history, including the shared history when a ChartEditor owns the drawings.
 */
export function DrawingManager({
    drawings,
    theme,
    fontFamily = AXIS_FONT_FAMILY,
    readOnly = false,
    label = 'Drawings',
    paneName = paneTitle,
    nonce,
    className,
    style
}: DrawingManagerProps): ReactNode {
    const state = useDrawings(drawings);
    const entries = state?.document.drawings ?? [];
    const hideAll = state?.switches.hideAll ?? false;
    const editor = readOnly ? null : drawings;
    return (
        <section
            aria-label={label}
            tabIndex={-1}
            data-tapeplot-controls="manager"
            className={className}
            style={{ ...controlsFrame(theme, fontFamily, true), alignItems: 'stretch', minWidth: 0, maxWidth: '100%', ...style }}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <ControlsStyle nonce={nonce} />
            <div style={rowStyle}>
                <strong style={{ marginRight: 'auto', padding: 6, overflowWrap: 'anywhere' }}>
                    {label} ({entries.length})
                </strong>
                {editor && (
                    <>
                        <IconButton
                            glyph="hideAll"
                            label="Hide all drawings"
                            pressed={hideAll}
                            onClick={() => editor.setSwitches({ hideAll: !hideAll })}
                        />
                        <button type="button" disabled={!state?.canUndo} onClick={() => editor.canUndo && editor.undo()}>
                            Undo
                        </button>
                        <button type="button" disabled={!state?.canRedo} onClick={() => editor.canRedo && editor.redo()}>
                            Redo
                        </button>
                    </>
                )}
            </div>
            {entries.length === 0 && <span style={{ padding: 6, color: theme.muted }}>No drawings</span>}
            <div style={{ overflow: 'auto', overscrollBehavior: 'contain' }}>
                {byPane(entries).map(([pane, rows]) => {
                    const title = paneName(pane);
                    return (
                        <div key={pane} style={{ borderTop: `1px solid ${theme.chipLine}` }}>
                            <div style={{ padding: 6, color: theme.muted, overflowWrap: 'anywhere' }}>{title}</div>
                            <ol role="list" aria-label={title} style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                                {rows.map((drawing, i) => (
                                    <DrawingRow
                                        key={drawing.id}
                                        drawing={drawing}
                                        editor={editor}
                                        theme={theme}
                                        selected={drawing.id === state?.selection}
                                        hideAll={hideAll}
                                        first={i === 0}
                                        last={i === rows.length - 1}
                                    />
                                ))}
                            </ol>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
