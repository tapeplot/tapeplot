import type { DrawingTool } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import { useRef, type CSSProperties, type ReactNode } from 'react';
import { controlsFrame, DRAWING_CHROME } from './drawingChrome';
import { Dock, focusChart } from './drawingDock';
import { DrawingGlyph } from './drawingGlyphs';
import { usePlacement } from './drawingState';

/** The props of `DrawingPrompt`: the chart's drawings (none while null), the theme it wears, its font and its class and style. */
export interface DrawingPromptProps {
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

/** What to do for each point a tool takes, in order, in the words of touch: a drag places a tool's first two points. */
const PROMPTS: Readonly<Record<DrawingTool, readonly [string, ...string[]]>> = {
    trendLine: ['Drag to draw a trend line', 'Tap the other end'],
    ray: ['Drag to draw a ray', 'Tap a point it passes through'],
    horizontalLine: ['Tap where the line goes'],
    verticalLine: ['Tap where the line goes'],
    zone: ['Drag to draw a zone', 'Tap the opposite corner'],
    parallelChannel: ['Drag to draw a parallel channel', 'Tap the other end', 'Tap to set the width'],
    fibRetracement: ['Drag to draw a Fibonacci retracement', 'Tap the end of the move'],
    position: ['Drag a position from entry to target', 'Tap the target'],
    anchoredVwap: ['Tap where the anchored VWAP starts'],
    ruler: ['Drag the ruler to measure', 'Tap the other end'],
    callout: ['Drag a callout from what it names', 'Tap where the text goes']
};

/** The instruction for a tool with `placed` points down. */
export function promptText(tool: DrawingTool, placed: number): string {
    const steps = PROMPTS[tool];
    const text = steps[placed];
    if (text === undefined) throw new Error(`The ${tool} tool has ${steps.length} points to place, and ${placed} are placed`);
    return text;
}

/**
 * One line along the bottom of the chart while a tool is armed: how to place its next point, and Cancel, which puts the
 * tool down. Only Cancel takes the pointer; a press on the rest of the line reaches the chart. The instruction is a
 * polite live region, on the page from the start so that a screen reader hears it change. It is written for a finger:
 * `DrawingTools` shows it where its layout is docked, in the toolbar's place. Put it inside a `<Chart>`.
 */
export function DrawingPrompt({ drawings, theme, fontFamily = AXIS_FONT_FAMILY, nonce, className, style }: DrawingPromptProps): ReactNode {
    const placement = usePlacement(drawings);
    const row = useRef<HTMLDivElement>(null);
    const putDown = (): void => {
        if (!drawings || !row.current) throw new Error('The drawing prompt has no drawings to put the tool down for');
        focusChart(row.current);
        drawings.arm(null);
    };
    const frame: CSSProperties = {
        ...controlsFrame(theme, fontFamily, false),
        boxSizing: 'border-box',
        minHeight: DRAWING_CHROME.dockedButton + 2,
        padding: '0 0 0 12px',
        gap: 8,
        fontSize: DRAWING_CHROME.dockedFontSize,
        pointerEvents: 'none'
    };
    return (
        <Dock name={placement ? 'prompt' : undefined} theme={theme} nonce={nonce} className={className} style={style}>
            <div ref={row} style={placement ? frame : undefined}>
                {placement && <DrawingGlyph name={placement.tool} size={DRAWING_CHROME.glyph} />}
                <div role="status" style={{ flex: '1 1 0', minWidth: 0, lineHeight: '16px' }}>
                    {placement ? promptText(placement.tool, placement.placed) : ''}
                </div>
                {placement && (
                    <button
                        type="button"
                        data-exit="quiet"
                        style={{ pointerEvents: 'auto' }}
                        onClick={putDown}
                        onPointerDown={(event) => event.stopPropagation()}
                        onKeyDown={(event) => {
                            if (event.key !== 'Escape') return;
                            event.preventDefault();
                            event.stopPropagation();
                            putDown();
                        }}
                    >
                        Cancel
                    </button>
                )}
            </div>
        </Dock>
    );
}
