import { DRAWING_TOOL_NAMES, MAX_DRAWING_TEXT, drawingTextLayout, isTextDrawing, type TextDrawing } from '@tapeplot/core/internal';
import { EMPTY_DRAWING_DOCUMENT, type DrawingDocument, type DrawingSwitches, type DrawingTool } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import { useEffectEvent, useLayoutEffect, useRef, useState, use, type CSSProperties, type ReactNode } from 'react';
import { EditorContext, useChartLook } from './context';
import { DRAWING_CHROME } from './drawingChrome';
import {
    BoxProbe,
    DOCKED_ROW_HEIGHT,
    TIME_AXIS_HEIGHT,
    safeInset,
    useChartBox,
    isDocked,
    useCoarsePointer,
    useDockAtTop,
    type DrawingToolbarLayout
} from './drawingDock';
import { DrawingPrompt } from './drawingPrompt';
import { RailControls, stackedRailHeight } from './drawingRail';
import { useChartDrawings, usePlacement, useTextEditRequest } from './drawingState';
import { DrawingToolbar } from './drawingToolbar';

/** The props of `CalloutEditor`: the chart's drawings (none while null), the theme it wears and its font. */
export interface CalloutEditorProps {
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily?: string;
}

/**
 * The editor of a callout's or a text note's text: a text area over its box, set as the chart sets the text, shown while the
 * drawings ask for one. It commits on blur and on Cmd/Ctrl+Enter, and Escape leaves the text as it was; Enter starts a
 * new line. The chart's keys never act while it has the focus. Put it inside a `<Chart>`.
 */
export function CalloutEditor({ drawings, theme, fontFamily = AXIS_FONT_FAMILY }: CalloutEditorProps): ReactNode {
    const request = useTextEditRequest(drawings);
    const drawing = drawings?.selectedDrawing;
    if (!request || !drawings || !drawing || !isTextDrawing(drawing)) return null;
    // Keyed by the drawing, so a new edit starts from its own text.
    return (
        <CalloutTextArea
            key={request.id}
            drawings={drawings}
            drawing={drawing}
            theme={theme}
            fontFamily={fontFamily}
            text={request.text}
            box={request.box}
        />
    );
}

function CalloutTextArea({
    drawings,
    drawing,
    theme,
    fontFamily,
    text,
    box
}: {
    drawings: ChartDrawings;
    drawing: TextDrawing;
    theme: ChartTheme;
    fontFamily: string;
    text: string;
    box: { left: number; top: number; width: number; height: number };
}): ReactNode {
    const [value, setValue] = useState(text);
    const area = useRef<HTMLTextAreaElement>(null);
    // Set once the edit has ended, so the blur that follows Escape or Cmd/Ctrl+Enter does not end it again.
    const ended = useRef(false);
    useLayoutEffect(() => {
        const element = area.current;
        if (!element) throw new Error('The callout editor has no text area');
        element.focus();
        element.select();
    }, []);
    const end = (commit: boolean): void => {
        if (ended.current) return;
        ended.current = true;
        if (commit) drawings.commitText(value);
        else drawings.cancelText();
    };
    const { fontSize, lineHeight, padX, padY } = drawingTextLayout(drawing);
    const lines = value.split('\n');
    const longest = Math.max(...lines.map((line) => line.length));
    const style: CSSProperties = {
        position: 'absolute',
        left: box.left,
        top: box.top,
        // At least the box, and room for what is typed: a character of the chart's monospaced face is about 0.62em wide.
        width: Math.max(box.width, Math.ceil(longest * fontSize * 0.62) + 2 * padX + 4),
        height: Math.max(box.height, lines.length * lineHeight + 2 * padY),
        boxSizing: 'border-box',
        margin: 0,
        padding: `${padY}px ${padX}px`,
        border: `1px solid ${theme.text}`,
        borderRadius: 3,
        outline: 'none',
        background: theme.bg,
        color: theme.text,
        fontFamily,
        fontSize,
        lineHeight: `${lineHeight}px`,
        resize: 'none',
        overflow: 'hidden',
        whiteSpace: 'pre',
        pointerEvents: 'auto'
    };
    return (
        <textarea
            ref={area}
            aria-label={`${DRAWING_TOOL_NAMES[drawing.tool]} text`}
            data-tapeplot-callout-editor=""
            value={value}
            maxLength={MAX_DRAWING_TEXT}
            spellCheck={false}
            style={style}
            onChange={(event) => setValue(event.target.value)}
            onBlur={() => end(true)}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
                // Nothing typed here reaches the page or the chart.
                event.stopPropagation();
                if (event.key === 'Escape') {
                    event.preventDefault();
                    end(false);
                } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    end(true);
                }
            }}
        />
    );
}

/**
 * The props of `DrawingTools`: the document, tool, selection, switches and shortcuts, each controlled when given, their
 * change handlers, which of the rail, toolbar and prompt it shows, and where the toolbar goes.
 */
export interface DrawingToolsProps {
    /**
     * The document, for a host that owns it (controlled): every change is proposed to `onDocumentChange` and drawn once
     * the host passes that document back. Leave it out for the chart to keep the document (uncontrolled), starting from
     * `defaultDocument`. A document that does not parse throws a `DrawingDocumentError`.
     */
    document?: DrawingDocument;
    defaultDocument?: DrawingDocument;
    /** Each change of the document: a proposal when controlled, the new document when not. Save it as it is. */
    onDocumentChange?: (document: DrawingDocument) => void;
    /**
     * The armed tool, or null for the pointer; the chart arms it when it changes. Changes made on the chart are
     * reported to `onToolChange`.
     */
    tool?: DrawingTool | null;
    onToolChange?: (tool: DrawingTool | null) => void;
    /**
     * The selected drawing's id, or null; the chart selects it when it changes. Changes made on the chart are reported
     * to `onSelectionChange`.
     */
    selection?: string | null;
    onSelectionChange?: (id: string | null) => void;
    /** The switches to start with: magnet, keep drawing and hide all, each off by default. */
    defaultSwitches?: Partial<DrawingSwitches>;
    onSwitchesChange?: (switches: DrawingSwitches) => void;
    /** Single-letter keys that arm tools (lower case; `pointer` disarms); none by default. */
    shortcuts?: Readonly<Record<string, DrawingTool | 'pointer'>> | null;
    /** Where the rail goes over the chart: `left` (the default), `top`, or `none` for a host that places a `<DrawingRail>` itself. */
    rail?: 'left' | 'top' | 'none';
    /** Whether the selected drawing's toolbar is shown; true by default. */
    toolbar?: boolean;
    /**
     * Where the toolbar goes: `floating` by the selected drawing, `docked` along the chart's edge, or `auto` (the
     * default), which docks it where the primary pointer is a finger or the chart is narrow (see `DrawingToolbarLayout`).
     */
    layout?: DrawingToolbarLayout;
    /** Whether a line at the bottom of the chart says how to place an armed tool's points, where the layout is docked; true by default. */
    prompt?: boolean;
    /** The nonce of a nonce-based Content-Security-Policy, given to the rail, the toolbar and the prompt (see `DrawingRailProps.nonce`). */
    nonce?: string;
}

function useDrawingToolsSync(drawings: ChartDrawings | null, inEditor: boolean, props: DrawingToolsProps): void {
    const {
        document,
        defaultDocument,
        onDocumentChange,
        tool,
        onToolChange,
        selection,
        onSelectionChange,
        defaultSwitches,
        onSwitchesChange,
        shortcuts = null
    } = props;
    // The drawings of the chart before it was made again, whose document and switches the new drawings start from.
    const previous = useRef<ChartDrawings | null>(null);
    const controlled = document !== undefined;
    const reportDocument = useEffectEvent((next: DrawingDocument) => onDocumentChange?.(next));
    const reportTool = useEffectEvent((next: DrawingTool | null) => onToolChange?.(next));
    const reportSelection = useEffectEvent((next: string | null) => onSelectionChange?.(next));
    const reportSwitches = useEffectEvent((next: DrawingSwitches) => onSwitchesChange?.(next));
    const start = useEffectEvent((target: ChartDrawings): void => {
        const before = previous.current !== target ? previous.current : null;
        if (!inEditor) {
            target.setControlled(controlled);
            target.setDocument(document ?? before?.document ?? defaultDocument ?? EMPTY_DRAWING_DOCUMENT);
        }
        target.setSwitches(before?.switches ?? { keepDrawing: false, magnet: false, hideAll: false, ...defaultSwitches });
        previous.current = target;
    });

    useLayoutEffect(() => {
        if (!drawings) return;
        start(drawings);
        const offs = [
            drawings.onDocumentChange((next) => reportDocument(next)),
            drawings.onToolChange((next) => reportTool(next)),
            drawings.onSelectionChange((next) => reportSelection(next)),
            drawings.onSwitchesChange((next) => reportSwitches(next))
        ];
        return () => {
            for (const off of offs) off();
        };
    }, [drawings, controlled]);
    useLayoutEffect(() => {
        if (drawings && document !== undefined) drawings.setDocument(document);
    }, [drawings, document]);
    useLayoutEffect(() => {
        drawings?.setShortcuts(shortcuts);
    }, [drawings, shortcuts]);
    useLayoutEffect(() => {
        if (drawings && tool !== undefined && drawings.tool !== tool) drawings.arm(tool);
    }, [drawings, tool]);
    useLayoutEffect(() => {
        if (drawings && selection !== undefined && drawings.selection !== selection) drawings.select(selection);
    }, [drawings, selection]);
}

function railPlacement(
    rail: 'left' | 'top' | 'none',
    docked: boolean,
    dockAtTop: boolean,
    box: { readonly safeTop: number; readonly edges: { readonly bottom: number } }
): { readonly style: CSSProperties; readonly taken: number } {
    const gap = DRAWING_CHROME.toolbarGap;
    const style: CSSProperties = {
        position: 'absolute',
        top: dockAtTop ? 2 * gap + DOCKED_ROW_HEIGHT + box.safeTop : gap,
        left: gap,
        maxWidth: `calc(100% - ${2 * gap}px)`
    };
    // A column keeps to the space above the time axis, or above the docked row (below it, when the row is at the top).
    const taken = docked ? 3 * gap + DOCKED_ROW_HEIGHT + (dockAtTop ? box.safeTop : 0) : 2 * gap + TIME_AXIS_HEIGHT;
    if (rail === 'left') style.maxHeight = `calc(100% - ${taken}px${docked ? ` - ${safeInset('bottom', box.edges.bottom)}` : ''})`;
    return { style, taken };
}

function assertDocumentOwnership(inEditor: boolean, props: DrawingToolsProps): void {
    if (inEditor && (props.document !== undefined || props.defaultDocument !== undefined)) {
        throw new Error('<DrawingTools> takes no document inside an <EditorChart>: its editor holds the drawings');
    }
}

function DrawingToolsOverlays({
    drawings,
    theme,
    fontFamily,
    rail,
    toolbar,
    prompt,
    docked,
    armed,
    railStyle,
    sideBySide,
    nonce
}: {
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily: string;
    rail: 'left' | 'top' | 'none';
    toolbar: boolean;
    prompt: boolean;
    docked: boolean;
    armed: boolean;
    railStyle: CSSProperties;
    sideBySide: boolean;
    nonce: string | undefined;
}): ReactNode {
    const showToolbar = toolbar && !armed;
    const showPrompt = docked && prompt;
    return (
        <>
            {rail !== 'none' && (
                <RailControls
                    drawings={drawings}
                    theme={theme}
                    fontFamily={fontFamily}
                    orientation={rail === 'left' ? 'vertical' : 'horizontal'}
                    nonce={nonce}
                    style={railStyle}
                    // A row of finger-sized buttons would wrap onto several lines of a narrow chart, so it scrolls in one.
                    oneRow={rail === 'top' && docked}
                    sideBySide={sideBySide}
                />
            )}
            {/* The prompt and the docked toolbar share one place. An armed tool comes first: it is what the next press does. */}
            {showToolbar && (
                <DrawingToolbar
                    drawings={drawings}
                    theme={theme}
                    fontFamily={fontFamily}
                    layout={docked ? 'docked' : 'floating'}
                    nonce={nonce}
                />
            )}
            {showPrompt && <DrawingPrompt drawings={drawings} theme={theme} fontFamily={fontFamily} nonce={nonce} />}
            <CalloutEditor drawings={drawings} theme={theme} fontFamily={fontFamily} />
        </>
    );
}

/**
 * Drawing on a chart: the rail, the selected drawing's toolbar, the prompt and the callout editor over a `<Chart>`, wired
 * to its drawings. Put it inside the `<Chart>`. The document is controlled or not (see `document`); tool and selection follow
 * their props when given and report changes either way. A chart made again (a creation-time prop changed) keeps the
 * document, switches and shortcuts. Inside an `<EditorChart>` the editor holds the document, and the undo and redo buttons
 * go through its whole history, the layout's steps included. For the drawings themselves, `useChartDrawings` gives the
 * chart's `ChartDrawings`.
 */
export function DrawingTools({
    document,
    defaultDocument,
    onDocumentChange,
    tool,
    onToolChange,
    selection,
    onSelectionChange,
    defaultSwitches,
    onSwitchesChange,
    shortcuts,
    rail,
    toolbar,
    layout,
    prompt,
    nonce
}: DrawingToolsProps): ReactNode {
    const resolvedRail = rail ?? 'left';
    const resolvedToolbar = toolbar ?? true;
    const resolvedLayout = layout ?? 'auto';
    const resolvedPrompt = prompt ?? true;
    const drawings = useChartDrawings();
    const { theme, fontFamily } = useChartLook('<DrawingTools>');
    const inEditor = use(EditorContext) !== null;
    assertDocumentOwnership(inEditor, { document, defaultDocument });
    const [measure, box] = useChartBox();
    const coarse = useCoarsePointer();
    const docked = isDocked(resolvedLayout, box.narrow, coarse);
    // The toolbar gives way to the prompt, and to the points of the next drawing, while a tool is armed.
    const armed = usePlacement(drawings) !== null;
    const dockTarget = docked && resolvedToolbar && !armed && resolvedRail !== 'none' ? drawings : null;
    const dockAtTop = useDockAtTop(dockTarget, box);
    useDrawingToolsSync(drawings, inEditor, {
        document,
        defaultDocument,
        onDocumentChange,
        tool,
        onToolChange,
        selection,
        onSelectionChange,
        defaultSwitches,
        onSwitchesChange,
        shortcuts: shortcuts ?? null
    });

    const { style: railStyle, taken } = railPlacement(resolvedRail, docked, dockAtTop, box);
    const sideBySide = box.safeBottom > 0 && box.safeBottom - taken < stackedRailHeight(coarse);
    return (
        <>
            <BoxProbe measure={measure} />
            <DrawingToolsOverlays
                drawings={drawings}
                theme={theme}
                fontFamily={fontFamily}
                rail={resolvedRail}
                toolbar={resolvedToolbar}
                prompt={resolvedPrompt}
                docked={docked}
                armed={armed}
                railStyle={railStyle}
                sideBySide={sideBySide}
                nonce={nonce}
            />
        </>
    );
}
