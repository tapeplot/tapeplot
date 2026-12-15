import { DRAWING_COLOR_NAMES, DRAWING_DASHES, DRAWING_TOOL_NAMES, DRAWING_WIDTHS, ratioText } from '@tapeplot/core/internal';
import type { Drawing, DrawingChanges, DrawingColorName, DrawingDash } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, drawingColor, type ChartDrawings, type ChartTheme, type DrawingBox } from '@tapeplot/web';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ControlsStyle, controlsFrame, DRAWING_CHROME, IconButton, Separator, toolbarKeys } from './drawingChrome';
import type { DrawingGlyphName } from './drawingGlyphs';
import { useDrawings, useSelectionBounds } from './drawingState';

/**
 * The props of `DrawingToolbar`: the chart's drawings (none while null), the theme it wears, its font and its class and style.
 */
export interface DrawingToolbarProps {
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily?: string;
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
            return [flip('measure', 'Show the change', 'measure', drawing.options.measure)];
        case 'horizontalLine':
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
        case 'fibRetracement': {
            const log = drawing.options.spacing === 'logPrice';
            return [
                flip('extendRight', 'Extend right', 'extendRight', drawing.options.extendRight),
                flip('text', 'Level labels', 'labels', drawing.options.labels),
                {
                    glyph: 'logSpacing',
                    label: 'Levels in equal steps of log price',
                    on: log,
                    changes: { options: { spacing: log ? 'price' : 'logPrice' } }
                }
            ];
        }
        case 'position':
            return [flip('measure', 'Show the outcome', 'outcome', drawing.options.outcome)];
        case 'anchoredVwap':
            return [flip('text', 'Value label', 'label', drawing.options.label)];
        case 'ruler':
        case 'callout':
            return [];
    }
}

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

/**
 * The selected drawing's toolbar: its color, line width and dash, the switches its tool has (extend, labels, the
 * levels of a retracement), and lock, duplicate and delete; a callout's has Edit text. It sits by the selection without
 * covering it, inside the chart, and follows it as the chart moves. Put it inside a `<Chart>`, where it is placed in the
 * chart's own coordinates (its parent element is the box it keeps inside); it shows nothing with nothing selected, while a callout's text is edited, or while the
 * selection is out of view. Every control is a button reachable with Tab, and the arrow keys move along the toolbar.
 */
export function DrawingToolbar({
    drawings,
    theme,
    fontFamily = AXIS_FONT_FAMILY,
    nonce,
    className,
    style
}: DrawingToolbarProps): ReactNode {
    const state = useDrawings(drawings);
    const bounds = useSelectionBounds(drawings);
    const element = useRef<HTMLDivElement>(null);
    const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
    const [levelsOpen, setLevelsOpen] = useState(false);
    const drawing = state?.selectedDrawing ?? null;
    const shown = drawing !== null && bounds !== null && state?.editing === null;

    useLayoutEffect(() => {
        const toolbar = element.current;
        if (!shown || !toolbar || !bounds) return;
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

    if (!shown || !drawings) return null;
    const update = (changes: DrawingChanges): void => drawings.apply({ type: 'update', id: drawing.id, changes });
    const vertical = false;
    const frame: CSSProperties = {
        ...controlsFrame(theme, fontFamily, vertical),
        position: 'absolute',
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        // Measured in place before it is first seen, so it never shows at the corner.
        visibility: place ? 'visible' : 'hidden',
        flexWrap: 'wrap',
        maxWidth: `calc(100% - ${2 * DRAWING_CHROME.toolbarGap}px)`,
        ...style
    };
    const { color, width, dash } = drawing.style;
    const switches = switchesOf(drawing);

    return (
        <div
            ref={element}
            role="toolbar"
            aria-label={`${DRAWING_TOOL_NAMES[drawing.tool]} options`}
            data-tapeplot-controls="toolbar"
            className={className}
            style={frame}
            onKeyDown={toolbarKeys(vertical)}
            // The chart under the toolbar never sees its presses.
            onPointerDown={(event) => event.stopPropagation()}
        >
            <ControlsStyle nonce={nonce} />
            {DRAWING_COLOR_NAMES.map((name) => (
                <button
                    key={name}
                    type="button"
                    data-icon=""
                    aria-label={`Color: ${COLOR_NAMES[name]}`}
                    title={COLOR_NAMES[name]}
                    aria-pressed={color === name}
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
            ))}
            <Separator vertical={vertical} />
            {DRAWING_WIDTHS.map((value) => (
                <button
                    key={value}
                    type="button"
                    data-icon=""
                    aria-label={`Width ${value}`}
                    title={`Width ${value}`}
                    aria-pressed={width === value}
                    onClick={() => update({ style: { width: value } })}
                >
                    <LineSample width={value} dash="solid" />
                </button>
            ))}
            <Separator vertical={vertical} />
            {DRAWING_DASHES.map((value) => (
                <button
                    key={value}
                    type="button"
                    data-icon=""
                    aria-label={DASH_NAMES[value]}
                    title={DASH_NAMES[value]}
                    aria-pressed={dash === value}
                    onClick={() => update({ style: { dash: value } })}
                >
                    <LineSample width={1.5} dash={value} />
                </button>
            ))}
            {switches.length > 0 && <Separator vertical={vertical} />}
            {switches.map((option) => (
                <IconButton
                    key={option.label}
                    glyph={option.glyph}
                    label={option.label}
                    pressed={option.on}
                    onClick={() => update(option.changes)}
                />
            ))}
            {drawing.tool === 'fibRetracement' && (
                <IconButton glyph="levels" label="Levels" pressed={levelsOpen} onClick={() => setLevelsOpen((open) => !open)} />
            )}
            {drawing.tool === 'callout' && (
                <>
                    <Separator vertical={vertical} />
                    <IconButton glyph="text" label="Edit text" onClick={() => drawings.editText(drawing.id)} />
                </>
            )}
            <Separator vertical={vertical} />
            <IconButton
                glyph={drawing.locked ? 'lock' : 'unlock'}
                label={drawing.locked ? 'Unlock' : 'Lock'}
                pressed={drawing.locked}
                onClick={() => update({ locked: !drawing.locked })}
            />
            <IconButton glyph="duplicate" label="Duplicate" shortcut="Mod+D" onClick={() => drawings.duplicateSelection()} />
            <IconButton glyph="delete" label="Delete" shortcut="Delete" danger onClick={() => drawings.removeSelection()} />
            {drawing.tool === 'fibRetracement' && levelsOpen && (
                <div role="group" aria-label="Levels" style={{ display: 'flex', flexWrap: 'wrap', gap: 2, flexBasis: '100%' }}>
                    {drawing.options.levels.map((level, index) => (
                        <button
                            key={`${level.ratio}-${index}`}
                            type="button"
                            aria-pressed={level.visible}
                            aria-label={`Level ${ratioText(level.ratio)}`}
                            onClick={() =>
                                update({
                                    options: {
                                        levels: drawing.options.levels.map((each, at) =>
                                            at === index ? { ...each, visible: !each.visible } : each
                                        )
                                    }
                                })
                            }
                        >
                            {ratioText(level.ratio)}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
