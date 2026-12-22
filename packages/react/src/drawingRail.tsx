import { DRAWING_TOOL_NAMES, DRAWING_TOOLS } from '@tapeplot/core/internal';
import type { DrawingTool } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { ControlsStyle, controlsFrame, IconButton, Separator, toolbarKeys } from './drawingChrome';
import { useDrawings, type DrawingsSnapshot } from './drawingState';

/** The props of `DrawingRail`: the drawings it arms tools for, the theme it wears, its orientation and its tools. */
export interface DrawingRailProps {
    /** The drawings it arms tools for and switches; the rail is disabled while null. */
    drawings: ChartDrawings | null;
    theme: ChartTheme;
    fontFamily?: string;
    /** `vertical` (the default) for a column at the chart's side, `horizontal` for a row above it. */
    orientation?: 'vertical' | 'horizontal';
    /** The tools offered, in order; every tool by default. */
    tools?: readonly DrawingTool[];
    /** The toolbar's name for assistive technology; "Drawing tools" by default. */
    label?: string;
    /**
     * The nonce of a nonce-based Content-Security-Policy, written on the controls' one `<style>` element
     * (`DRAWING_CONTROLS_STYLE`); none by default.
     */
    nonce?: string;
    className?: string;
    style?: CSSProperties;
}

/** The key that arms `choice` among the drawings' shortcuts, written as a tooltip shows it; undefined for none. */
function shortcutOf(shortcuts: DrawingsSnapshot['shortcuts'] | undefined, choice: DrawingTool | 'pointer'): string | undefined {
    if (!shortcuts) return undefined;
    for (const [key, target] of Object.entries(shortcuts)) if (target === choice) return key.toUpperCase();
    return undefined;
}

/** Scrolls a rail too long for its room to its end, where asking to remove the drawings takes one button more. */
function showEnd(question: HTMLDivElement | null): void {
    const rail = question?.parentElement;
    if (!rail) return;
    rail.scrollTop = rail.scrollHeight;
    rail.scrollLeft = rail.scrollWidth;
}

/**
 * The drawing tools: the pointer, then each tool, then the magnet, keep drawing, hide all and remove all. Each is a
 * button with a name and a tooltip that gives its shortcut, if one is set; a tool's button is pressed while it is armed.
 * Remove all asks first, in place, and is one step of history, so undo brings the drawings back. Place it anywhere: it
 * takes the drawings to act on and the theme to wear, so it works inside a `<Chart>` or beside one.
 */
export function DrawingRail({
    drawings,
    theme,
    fontFamily = AXIS_FONT_FAMILY,
    orientation = 'vertical',
    tools = DRAWING_TOOLS,
    label = 'Drawing tools',
    nonce,
    className,
    style
}: DrawingRailProps): ReactNode {
    const state = useDrawings(drawings);
    const [confirming, setConfirming] = useState(false);
    const vertical = orientation === 'vertical';
    const off = state === null;
    const count = state?.document.drawings.length ?? 0;
    const confirmRemoval = confirming && count > 0;

    const arm = (tool: DrawingTool | null): void => {
        if (!drawings) throw new Error('The drawing rail has no drawings to arm a tool for');
        // A tool's button pressed again goes back to the pointer.
        drawings.arm(tool !== null && drawings.tool === tool ? null : tool);
    };
    const toggle = (name: 'magnet' | 'keepDrawing' | 'hideAll'): void => {
        if (!drawings) throw new Error('The drawing rail has no drawings to switch');
        drawings.setSwitches({ [name]: !drawings.switches[name] });
    };

    return (
        <div
            role="toolbar"
            aria-label={label}
            aria-orientation={orientation}
            data-tapeplot-controls="rail"
            className={className}
            // A row wraps onto a second line where it is wider than the room it has.
            style={{ ...controlsFrame(theme, fontFamily, vertical), flexWrap: vertical ? 'nowrap' : 'wrap', ...style }}
            onKeyDown={toolbarKeys(vertical)}
        >
            <ControlsStyle nonce={nonce} />
            <IconButton
                glyph="pointer"
                label="Pointer"
                shortcut={shortcutOf(state?.shortcuts, 'pointer')}
                pressed={!off && state.tool === null}
                disabled={off}
                onClick={() => arm(null)}
            />
            {tools.map((tool) => (
                <IconButton
                    key={tool}
                    glyph={tool}
                    label={DRAWING_TOOL_NAMES[tool]}
                    shortcut={shortcutOf(state?.shortcuts, tool)}
                    pressed={!off && state.tool === tool}
                    disabled={off}
                    onClick={() => arm(tool)}
                />
            ))}
            <Separator vertical={vertical} />
            <IconButton
                glyph="magnet"
                label="Magnet"
                pressed={state?.switches.magnet ?? false}
                disabled={off}
                onClick={() => toggle('magnet')}
            />
            <IconButton
                glyph="keepDrawing"
                label="Keep drawing"
                pressed={state?.switches.keepDrawing ?? false}
                disabled={off}
                onClick={() => toggle('keepDrawing')}
            />
            <IconButton
                glyph="hideAll"
                label="Hide all drawings"
                pressed={state?.switches.hideAll ?? false}
                disabled={off}
                onClick={() => toggle('hideAll')}
            />
            {confirmRemoval ? (
                <div
                    ref={showEnd}
                    role="group"
                    aria-label={`Remove all ${count} drawings?`}
                    style={{ display: 'flex', flexDirection: vertical ? 'column' : 'row', alignItems: 'center', gap: 2 }}
                    onKeyDown={(event) => {
                        if (event.key !== 'Escape') return;
                        event.preventDefault();
                        setConfirming(false);
                    }}
                >
                    <IconButton
                        glyph="confirm"
                        label={`Remove all ${count} drawings`}
                        danger
                        onClick={() => {
                            if (!drawings) throw new Error('The drawing rail has no drawings to remove');
                            drawings.removeAll();
                            setConfirming(false);
                        }}
                    />
                    <IconButton glyph="cancel" label="Keep the drawings" onClick={() => setConfirming(false)} />
                </div>
            ) : (
                <IconButton
                    glyph="removeAll"
                    label="Remove all drawings"
                    danger
                    disabled={off || count === 0}
                    onClick={() => setConfirming(true)}
                />
            )}
        </div>
    );
}
