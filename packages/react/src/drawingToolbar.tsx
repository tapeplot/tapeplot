import {
    DRAWING_COLOR_NAMES,
    DRAWING_DASHES,
    DRAWING_TOOL_NAMES,
    DRAWING_WIDTHS,
    TEXT_NOTE_SIZES,
    isTextDrawing,
    ratioText
} from '@tapeplot/core/internal';
import type { Drawing, DrawingChanges, DrawingColorName, DrawingDash } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, drawingColor, type ChartDrawings, type ChartTheme, type DrawingBox } from '@tapeplot/web';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ControlsStyle, controlsFrame, DRAWING_CHROME, IconButton, Separator, toolbarKeys } from './drawingChrome';
import { BoxProbe, Dock, focusChart, useChartBox, isDocked, useCoarsePointer, type DrawingToolbarLayout } from './drawingDock';
import { DrawingGlyph, type DrawingGlyphName } from './drawingGlyphs';
import { useDrawings, useSelectionBounds, useSelectionVisible } from './drawingState';

/**
 * The props of `DrawingToolbar`: the chart's drawings (none while null), the theme it wears, its font, where it goes and
 * its class and style.
 */
export interface DrawingToolbarProps {
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily?: string;
    /** `floating` by the selected drawing, `docked` along the chart's edge, or `auto` (the default), which picks one (see `DrawingToolbarLayout`). */
    layout?: DrawingToolbarLayout;
    /**
     * The nonce of a nonce-based Content-Security-Policy, written on the controls' one `<style>` element
     * (`DRAWING_CONTROLS_STYLE`); none by default.
     */
    nonce?: string;
    className?: string;
    style?: CSSProperties;
}

/** The size of a box `placeDrawingToolbar` places or places within (the toolbar, the chart), in CSS pixels. */
export interface BoxSize {
    width: number;
    height: number;
}

/**
 * Where the toolbar goes for a selection: centered over it, else under it, inside the chart and `gap` from its edges.
 * Where neither fits (a selection as tall as the chart), it goes at the chart's top or bottom edge, whichever covers
 * less of the selection. A toolbar wider than the chart starts at its left edge.
 */
export function placeDrawingToolbar(
    selection: DrawingBox,
    toolbar: BoxSize,
    chart: BoxSize,
    gap: number = DRAWING_CHROME.toolbarGap
): { left: number; top: number } {
    const centered = selection.left + selection.width / 2 - toolbar.width / 2;
    const left = Math.max(0, Math.min(Math.max(gap, centered), chart.width - toolbar.width - gap));
    const above = selection.top - gap - toolbar.height;
    if (above >= gap) return { left, top: above };
    const below = selection.top + selection.height + gap;
    if (below + toolbar.height <= chart.height - gap) return { left, top: below };
    const overlap = (top: number): number =>
        Math.max(0, Math.min(top + toolbar.height, selection.top + selection.height) - Math.max(top, selection.top));
    const atTop = gap;
    const atBottom = Math.max(gap, chart.height - gap - toolbar.height);
    return { left, top: overlap(atTop) <= overlap(atBottom) ? atTop : atBottom };
}

interface Switch {
    glyph: DrawingGlyphName;
    label: string;
    /** The words shown beside the glyph where they are shown, when `label` is too long for that. */
    short?: string;
    on: boolean;
    changes: DrawingChanges;
}

/** The on-and-off options of the selected drawing's tool, for its toolbar. */
function switchesOf(drawing: Drawing): Switch[] {
    const flip = (glyph: DrawingGlyphName, label: string, key: string, on: boolean): Switch => ({
        glyph,
        label,
        on,
        changes: { options: { [key]: !on } }
    });
    switch (drawing.tool) {
        case 'trendLine':
            return [
                flip('extendLeft', 'Extend left', 'extendLeft', drawing.options.extendLeft),
                flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight),
                flip('measure', 'Show the change', 'measure', drawing.options.measure)
            ];
        case 'ray':
        case 'extendedLine':
        case 'arrow':
            return [flip('measure', 'Show the change', 'measure', drawing.options.measure)];
        case 'horizontalLine':
        case 'horizontalRay':
            return [flip('axisLabel', 'Price on the axis', 'axisLabel', drawing.options.axisLabel)];
        case 'verticalLine':
            return [flip('axisLabel', 'Time on the axis', 'axisLabel', drawing.options.axisLabel)];
        case 'zone':
            return [flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight)];
        case 'parallelChannel':
            return [
                flip('extendLeft', 'Extend left', 'extendLeft', drawing.options.extendLeft),
                flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight),
                flip('midline', 'Midline', 'midline', drawing.options.midline)
            ];
        case 'regressionChannel':
            return [
                flip('extendLeft', 'Extend left', 'extendLeft', drawing.options.extendLeft),
                flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight)
            ];
        case 'pitchfork':
            return [flip('midline', 'Inner lines', 'innerLines', drawing.options.innerLines)];
        case 'fibRetracement':
        case 'fibExtension': {
            const log = drawing.options.spacing === 'logPrice';
            return [
                flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight),
                flip('text', 'Level labels', 'labels', drawing.options.labels),
                {
                    glyph: 'logSpacing',
                    label: 'Levels in equal steps of log price',
                    short: 'Log price steps',
                    on: log,
                    changes: { options: { spacing: log ? 'price' : 'logPrice' } }
                }
            ];
        }
        case 'position':
            return [flip('measure', 'Show the outcome', 'outcome', drawing.options.outcome)];
        case 'anchoredVwap':
            return [flip('text', 'Value label', 'label', drawing.options.label)];
        case 'polyline':
        case 'ellipse':
        case 'ruler':
        case 'callout':
        case 'textNote':
            return [];
    }
}

/** One of a few values an option can take, written on its button. */
interface Choice {
    text: string;
    label: string;
    on: boolean;
    changes: DrawingChanges;
}

const SIZE_LETTERS: Readonly<Record<(typeof TEXT_NOTE_SIZES)[number], string>> = { small: 'S', medium: 'M', large: 'L' };

/** The option of the selected drawing's tool that takes one of a few values, for its toolbar; null for a tool with none. */
function choicesOf(drawing: Drawing): { name: string; choices: Choice[] } | null {
    if (drawing.tool === 'textNote')
        return {
            name: 'Size',
            choices: TEXT_NOTE_SIZES.map((size) => ({
                text: SIZE_LETTERS[size],
                label: `Size: ${size}`,
                on: drawing.options.size === size,
                changes: { options: { size } }
            }))
        };
    if (drawing.tool === 'regressionChannel')
        return {
            name: 'Deviations',
            choices: [1, 2, 3].map((deviations) => ({
                text: `${deviations}σ`,
                label: `${deviations} standard deviation${deviations === 1 ? '' : 's'}`,
                on: drawing.options.deviations === deviations,
                changes: { options: { deviations } }
            }))
        };
    return null;
}

/** The drawings with a list of levels: a Fibonacci retracement and an extension. */
type LeveledDrawing = Extract<Drawing, { tool: 'fibRetracement' | 'fibExtension' }>;

const hasLevels = (drawing: Drawing): drawing is LeveledDrawing => drawing.tool === 'fibRetracement' || drawing.tool === 'fibExtension';

const DASH_NAMES: Readonly<Record<DrawingDash, string>> = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' };
const COLOR_NAMES: Readonly<Record<DrawingColorName, string>> = {
    neutral: 'Pencil',
    ink: 'Ink',
    blue: 'Blue',
    violet: 'Violet',
    pink: 'Pink'
};

/** A small picture of a line's width or dash, in the button's color. */
function LineSample({ width, dash }: { width: number; dash: DrawingDash }): ReactNode {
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

/** The handle of a change to the selected drawing: one step of history. */
type Update = (changes: DrawingChanges) => void;

interface PartProps<T extends Drawing = Drawing> {
    drawing: T;
    update: Update;
}

function ColorButtons({ drawing, update, theme }: PartProps & { theme: ChartTheme }): ReactNode {
    return DRAWING_COLOR_NAMES.map((name) => (
        <button
            key={name}
            type="button"
            data-icon=""
            aria-label={`Color: ${COLOR_NAMES[name]}`}
            title={COLOR_NAMES[name]}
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

function WidthButtons({ drawing, update }: PartProps): ReactNode {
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

function DashButtons({ drawing, update }: PartProps): ReactNode {
    return DRAWING_DASHES.map((value) => (
        <button
            key={value}
            type="button"
            data-icon=""
            aria-label={DASH_NAMES[value]}
            title={DASH_NAMES[value]}
            aria-pressed={drawing.style.dash === value}
            onClick={() => update({ style: { dash: value } })}
        >
            <LineSample width={1.5} dash={value} />
        </button>
    ));
}

function ChoiceButtons({ choices, update }: { choices: readonly Choice[]; update: Update }): ReactNode {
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

function LevelButtons({ drawing, update }: PartProps<LeveledDrawing>): ReactNode {
    const { levels } = drawing.options;
    const toggled = (index: number): DrawingChanges => ({
        options: { levels: levels.map((each, at) => (at === index ? { ...each, visible: !each.visible } : each)) }
    });
    return levels.map((level, index) => (
        <button
            key={`${level.ratio}-${index}`}
            type="button"
            aria-pressed={level.visible}
            aria-label={`Level ${ratioText(level.ratio)}`}
            onClick={() => update(toggled(index))}
        >
            {ratioText(level.ratio)}
        </button>
    ));
}

/** Lock, duplicate and delete, which every drawing has. */
function ActionButtons({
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

/** What either layout of the toolbar is given: the selected drawing, and the ways out of it, which hand the focus to the chart. */
interface LayoutProps extends PartProps {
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

const toolbarName = (drawing: Drawing): string => `${DRAWING_TOOL_NAMES[drawing.tool]} options`;

/** The toolbar's element, for a handler that runs only while it is on the page. */
function shownElement(element: HTMLElement | null): HTMLElement {
    if (!element) throw new Error('The drawing toolbar is not on the page');
    return element;
}

/** Runs `escape` for the Escape key, which then reaches nothing else, and the toolbar's own keys otherwise. */
function keysWithEscape(escape: () => void): (event: KeyboardEvent<HTMLElement>) => void {
    const move = toolbarKeys(false);
    return (event) => {
        if (event.key !== 'Escape') return move(event);
        event.preventDefault();
        event.stopPropagation();
        escape();
    };
}

/** Every control in one bar by the selection, which it follows as the chart moves. */
function FloatingToolbar({ drawing, update, drawings, theme, fontFamily, nonce, className, style, close, remove }: LayoutProps): ReactNode {
    const bounds = useSelectionBounds(drawings);
    const element = useRef<HTMLDivElement>(null);
    const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
    const [levelsOpen, setLevelsOpen] = useState(false);

    useLayoutEffect(() => {
        const toolbar = element.current;
        if (!toolbar || !bounds) return;
        // Its parent is the box it is placed in: in a <Chart>, the layer over the whole chart.
        const chart = toolbar.parentElement;
        if (!chart) throw new Error('The drawing toolbar has no parent element to be placed in');
        const next = placeDrawingToolbar(
            bounds,
            { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
            { width: chart.clientWidth, height: chart.clientHeight }
        );
        setPlace((previous) => (previous && previous.left === next.left && previous.top === next.top ? previous : next));
    });

    if (!bounds) return null;
    const frame: CSSProperties = {
        ...controlsFrame(theme, fontFamily, false),
        position: 'absolute',
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        // Measured in place before it is first seen, so it never shows at the corner.
        visibility: place ? 'visible' : 'hidden',
        flexWrap: 'wrap',
        maxWidth: `calc(100% - ${2 * DRAWING_CHROME.toolbarGap}px)`,
        ...style
    };
    const switches = switchesOf(drawing);
    const choice = choicesOf(drawing);
    return (
        <div
            ref={element}
            role="toolbar"
            aria-label={toolbarName(drawing)}
            data-tapeplot-controls="toolbar"
            className={className}
            style={frame}
            onKeyDown={keysWithEscape(() => close(shownElement(element.current)))}
            // The chart under the toolbar never sees its presses.
            onPointerDown={(event) => event.stopPropagation()}
        >
            <ControlsStyle nonce={nonce} />
            <ColorButtons drawing={drawing} update={update} theme={theme} />
            {/* A text note has no lines. */}
            {drawing.tool !== 'textNote' && (
                <>
                    <Separator vertical={false} />
                    <WidthButtons drawing={drawing} update={update} />
                    <Separator vertical={false} />
                    <DashButtons drawing={drawing} update={update} />
                </>
            )}
            {choice && (
                <>
                    <Separator vertical={false} />
                    <ChoiceButtons choices={choice.choices} update={update} />
                </>
            )}
            {switches.length > 0 && <Separator vertical={false} />}
            {switches.map((option) => (
                <IconButton
                    key={option.label}
                    glyph={option.glyph}
                    label={option.label}
                    pressed={option.on}
                    onClick={() => update(option.changes)}
                />
            ))}
            {hasLevels(drawing) && (
                <IconButton glyph="levels" label="Levels" pressed={levelsOpen} onClick={() => setLevelsOpen((open) => !open)} />
            )}
            {isTextDrawing(drawing) && (
                <>
                    <Separator vertical={false} />
                    <IconButton glyph="text" label="Edit text" onClick={() => drawings.editText(drawing.id)} />
                </>
            )}
            <Separator vertical={false} />
            <ActionButtons drawing={drawing} update={update} drawings={drawings} onDelete={() => remove(shownElement(element.current))} />
            <Separator vertical={false} />
            <IconButton glyph="cancel" label="Close" shortcut="Escape" onClick={() => close(shownElement(element.current))} />
            {hasLevels(drawing) && levelsOpen && (
                <div role="group" aria-label="Levels" style={{ display: 'flex', flexWrap: 'wrap', gap: 2, flexBasis: '100%' }}>
                    <LevelButtons drawing={drawing} update={update} />
                </div>
            )}
        </div>
    );
}

/** One kind of choice in the style panel: its name, then its buttons, which wrap where they must. */
function PanelRow({ name, theme, children }: { name: string; theme: ChartTheme; children: ReactNode }): ReactNode {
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

/**
 * One row along the chart's edge: Style, the actions, and Done at its end. Style opens a panel inside the chart with
 * everything about the drawing's look, which scrolls where the chart is too short for it.
 */
function DockedToolbar({ drawing, update, drawings, theme, fontFamily, nonce, className, style, close, remove }: LayoutProps): ReactNode {
    // A saved drawing can be selected before prices arrive or while its pane is absent.
    const visible = useSelectionVisible(drawings);
    const panelId = useId();
    const row = useRef<HTMLDivElement>(null);
    const styleButton = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    // The drawing whose panel is open. The panel closes as the selection goes to another, a duplicate among them.
    const [openFor, setOpenFor] = useState<string | null>(null);
    if (openFor !== null && openFor !== drawing.id) setOpenFor(null);
    const open = openFor === drawing.id;
    // Opened from the keyboard, the panel takes the focus, as it comes before the row in the page's order.
    const focusPanel = useRef(false);
    useLayoutEffect(() => {
        if (!open || !focusPanel.current) return;
        focusPanel.current = false;
        panel.current?.querySelector('button')?.focus();
    }, [open]);

    const frame: CSSProperties = {
        ...controlsFrame(theme, fontFamily, false),
        boxSizing: 'border-box',
        fontSize: DRAWING_CHROME.dockedFontSize
    };
    const switches = switchesOf(drawing);
    const choice = choicesOf(drawing);
    const { width, dash, color } = drawing.style;
    return (
        <Dock name="toolbar" drawings={drawings} theme={theme} nonce={nonce} className={className} style={style}>
            {open && (
                <div
                    ref={panel}
                    id={panelId}
                    role="group"
                    aria-label="Style"
                    style={{
                        ...frame,
                        display: 'grid',
                        gridTemplateColumns: 'auto 1fr',
                        alignItems: 'start',
                        columnGap: 4,
                        padding: `${DRAWING_CHROME.padding}px ${DRAWING_CHROME.padding}px ${DRAWING_CHROME.padding}px 10px`,
                        // On a wide chart the panel keeps to its content's width, over the button that opened it.
                        width: '100%',
                        maxWidth: 420,
                        minHeight: 0,
                        overflowY: 'auto',
                        overscrollBehavior: 'contain'
                    }}
                    onKeyDown={keysWithEscape(() => {
                        setOpenFor(null);
                        shownElement(styleButton.current).focus();
                    })}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <PanelRow name="Color" theme={theme}>
                        <ColorButtons drawing={drawing} update={update} theme={theme} />
                    </PanelRow>
                    {drawing.tool !== 'textNote' && (
                        <>
                            <PanelRow name="Width" theme={theme}>
                                <WidthButtons drawing={drawing} update={update} />
                            </PanelRow>
                            <PanelRow name="Line" theme={theme}>
                                <DashButtons drawing={drawing} update={update} />
                            </PanelRow>
                        </>
                    )}
                    {choice && (
                        <PanelRow name={choice.name} theme={theme}>
                            <ChoiceButtons choices={choice.choices} update={update} />
                        </PanelRow>
                    )}
                    {switches.length > 0 && (
                        <PanelRow name="Options" theme={theme}>
                            {switches.map((option) => (
                                <button
                                    key={option.label}
                                    type="button"
                                    title={option.label}
                                    aria-pressed={option.on}
                                    // Two of them side by side in a chart 320 pixels wide.
                                    style={{ padding: '0 5px' }}
                                    onClick={() => update(option.changes)}
                                >
                                    <DrawingGlyph name={option.glyph} size={DRAWING_CHROME.glyph} />
                                    {option.short ?? option.label}
                                </button>
                            ))}
                        </PanelRow>
                    )}
                    {hasLevels(drawing) && (
                        <PanelRow name="Levels" theme={theme}>
                            <LevelButtons drawing={drawing} update={update} />
                        </PanelRow>
                    )}
                </div>
            )}
            <div
                ref={row}
                role="toolbar"
                aria-label={toolbarName(drawing)}
                style={{ ...frame, flex: 'none' }}
                onKeyDown={keysWithEscape(() => {
                    if (open) setOpenFor(null);
                    else close(shownElement(row.current));
                })}
                onPointerDown={(event) => event.stopPropagation()}
            >
                <button
                    ref={styleButton}
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={(event) => {
                        // A click made with a key has no press to count.
                        focusPanel.current = !open && event.detail === 0;
                        setOpenFor(open ? null : drawing.id);
                    }}
                >
                    {/* A row with Edit text has one button more, and drops the sample where that leaves no room for it. */}
                    <span data-sample={isTextDrawing(drawing) ? '' : undefined} style={{ color: drawingColor(color, theme) }}>
                        {drawing.tool === 'textNote' ? (
                            <DrawingGlyph name="textNote" size={DRAWING_CHROME.glyph} />
                        ) : (
                            <LineSample width={width} dash={dash} />
                        )}
                    </span>
                    Style
                </button>
                {isTextDrawing(drawing) && (
                    <IconButton glyph="text" label="Edit text" labeled disabled={!visible} onClick={() => drawings.editText(drawing.id)} />
                )}
                <ActionButtons
                    drawing={drawing}
                    update={update}
                    drawings={drawings}
                    labeled
                    canDuplicate={visible}
                    onDelete={() => remove(shownElement(row.current))}
                />
                <div style={{ flex: 1 }} />
                <button
                    type="button"
                    data-exit="main"
                    aria-keyshortcuts="Escape"
                    title="Done (Escape)"
                    onClick={() => close(shownElement(row.current))}
                >
                    Done
                </button>
            </div>
        </Dock>
    );
}

/**
 * The selected drawing's toolbar: its color, line width and dash, the switches its tool has (extend, labels, the
 * levels of a Fibonacci drawing), then lock, duplicate and delete (a callout's and a text note's have Edit text), and last the way out, which
 * clears the selection. Floating, it is one bar that sits by the selection without covering it, inside the chart, and
 * follows it as the chart moves. Docked, it is one row along the chart's edge, with the drawing's look in a panel
 * that its Style button opens. Put it inside a `<Chart>`, where it is placed in the chart's own coordinates (its parent
 * element is the box it keeps inside). It shows nothing with nothing selected, while a tool is armed (so that every press
 * on the chart places a point), while a drawing's text is edited, or, when floating, while the selection is out of view. Every control is a button reachable with Tab, the arrow keys move along
 * the toolbar, and Escape in it closes it. The focus goes back to the chart when it closes or the drawing is deleted.
 */
export function DrawingToolbar({
    drawings,
    theme,
    fontFamily = AXIS_FONT_FAMILY,
    layout = 'auto',
    nonce,
    className,
    style
}: DrawingToolbarProps): ReactNode {
    const state = useDrawings(drawings);
    const [measure, { narrow }] = useChartBox();
    const docked = isDocked(layout, narrow, useCoarsePointer());
    const drawing = state?.selectedDrawing ?? null;
    const shown = drawing !== null && state?.tool === null && state.editing === null && !drawing.hidden;
    const Layout = docked ? DockedToolbar : FloatingToolbar;
    return (
        <>
            {layout === 'auto' && <BoxProbe measure={measure} />}
            {shown && drawings && (
                <Layout
                    drawing={drawing}
                    update={(changes) => drawings.apply({ type: 'update', id: drawing.id, changes })}
                    drawings={drawings}
                    theme={theme}
                    fontFamily={fontFamily}
                    nonce={nonce}
                    className={className}
                    style={style}
                    close={(from) => {
                        focusChart(from);
                        drawings.select(null);
                    }}
                    remove={(from) => {
                        focusChart(from);
                        drawings.removeSelection();
                    }}
                />
            )}
        </>
    );
}
