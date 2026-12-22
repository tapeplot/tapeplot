import { promptText } from '@tapeplot/core/internal';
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
