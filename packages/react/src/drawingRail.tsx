import { DRAWING_TOOL_NAMES, DRAWING_TOOLS } from '@tapeplot/core/internal';
import type { DrawingTool } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, type ChartDrawings, type ChartTheme } from '@tapeplot/web';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { ControlsStyle, controlsFrame, DRAWING_CHROME, IconButton, scrollingControls, Separator, toolbarKeys } from './drawingChrome';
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

/** The fewest tools in view in a rail that has its switches under them. A rail with them beside covers more of the chart. */
const LEAST_TOOLS = 3;
/** The magnet, keep drawing, hide all and remove all. */
const SWITCHES = 4;

/**
 * The least height of a vertical rail with its switches under its tools, in CSS pixels, for a pointer that is a finger or
 * not. With less, `LEAST_TOOLS` tools would not be in view above the switches, and the two go side by side.
 */
export function stackedRailHeight(coarse: boolean): number {
    const { button, coarseButton, gap, groupGap, padding } = DRAWING_CHROME;
    const buttons = LEAST_TOOLS + SWITCHES;
    // Every button but the first has a gap before it, and so does the separator, a line with half a group's gap on each side.
    return buttons * (coarse ? coarseButton : button) + buttons * gap + 1 + groupGap + 2 * (padding + 1);
}

/** Lets the wheel of a mouse, which turns one way, scroll a row of controls along; a trackpad moved sideways does already. */
function wheelScrollsAlong(row: HTMLDivElement | null): (() => void) | undefined {
    if (!row) return undefined;
    const turn = (event: WheelEvent): void => {
        if (event.ctrlKey || row.scrollWidth <= row.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        event.preventDefault();
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : DRAWING_CHROME.button;
        row.scrollLeft += event.deltaY * unit;
    };
    // React's own wheel listeners are passive, and could not keep the page from scrolling too.
    row.addEventListener('wheel', turn, { passive: false });
    return () => row.removeEventListener('wheel', turn);
}

/**
 * The drawing tools: the pointer, then each tool, then the magnet, keep drawing, hide all and remove all. Each is a
 * button with a name and a tooltip that gives its shortcut, if one is set; a tool's button is pressed while it is armed.
 * Remove all asks first, in place, and is one step of history, so undo brings the drawings back. Place it anywhere: it
 * takes the drawings to act on and the theme to wear, so it works inside a `<Chart>` or beside one. A column given a
 * `maxHeight` in `style` scrolls its tools and keeps the rest in view; a row wraps its tools.
 */
export function DrawingRail(props: DrawingRailProps): ReactNode {
    return <RailControls {...props} oneRow={false} sideBySide={false} />;
}

function RailToolButtons({
    tools,
    state,
    onArm
}: {
    tools: readonly DrawingTool[];
    state: DrawingsSnapshot | null;
    onArm: (tool: DrawingTool | null) => void;
}): ReactNode {
    const off = state === null;
    const shortcuts = state?.shortcuts;
    return (
        <>
            <IconButton
                glyph="pointer"
                label="Pointer"
                shortcut={shortcutOf(shortcuts, 'pointer')}
                pressed={!off && state.tool === null}
                disabled={off}
                onClick={() => onArm(null)}
            />
            {tools.map((tool) => (
                <IconButton
                    key={tool}
                    glyph={tool}
                    label={DRAWING_TOOL_NAMES[tool]}
                    shortcut={shortcutOf(shortcuts, tool)}
                    pressed={!off && state.tool === tool}
                    disabled={off}
                    onClick={() => onArm(tool)}
                />
            ))}
        </>
    );
}

function RailRemoveControl({
    count,
    off,
    confirming,
    groupStyle,
    onAsk,
    onCancel,
    onRemoveAll
}: {
    count: number;
    off: boolean;
    confirming: boolean;
    groupStyle: CSSProperties;
    onAsk: () => void;
    onCancel: () => void;
    onRemoveAll: () => void;
}): ReactNode {
    if (!confirming || count === 0) {
        return <IconButton glyph="removeAll" label="Remove all drawings" danger disabled={off || count === 0} onClick={onAsk} />;
    }
    return (
        <div
            role="group"
            aria-label={`Remove all ${count} drawings?`}
            // Side by side, a column with one button more could be too tall for the rail.
            style={groupStyle}
            onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                onCancel();
            }}
        >
            <IconButton glyph="confirm" label={`Remove all ${count} drawings`} danger onClick={onRemoveAll} />
            <IconButton glyph="cancel" label="Keep the drawings" onClick={onCancel} />
        </div>
    );
}

function RailSwitchButtons({
    state,
    confirming,
    groupStyle,
    onToggle,
    onAskRemove,
    onCancelRemove,
    onRemoveAll
}: {
    state: DrawingsSnapshot | null;
    confirming: boolean;
    groupStyle: CSSProperties;
    onToggle: (name: 'magnet' | 'keepDrawing' | 'hideAll') => void;
    onAskRemove: () => void;
    onCancelRemove: () => void;
    onRemoveAll: () => void;
}): ReactNode {
    const off = state === null;
    const switches = state?.switches;
    const count = state?.document.drawings.length ?? 0;
    return (
        <>
            <IconButton
                glyph="magnet"
                label="Magnet"
                pressed={switches?.magnet ?? false}
                disabled={off}
                onClick={() => onToggle('magnet')}
            />
            <IconButton
                glyph="keepDrawing"
                label="Keep drawing"
                pressed={switches?.keepDrawing ?? false}
                disabled={off}
                onClick={() => onToggle('keepDrawing')}
            />
            <IconButton
                glyph="hideAll"
                label="Hide all drawings"
                pressed={switches?.hideAll ?? false}
                disabled={off}
                onClick={() => onToggle('hideAll')}
            />
            <RailRemoveControl
                count={count}
                off={off}
                confirming={confirming}
                groupStyle={groupStyle}
                onAsk={onAskRemove}
                onCancel={onCancelRemove}
                onRemoveAll={onRemoveAll}
            />
        </>
    );
}

/** The rail, with what `DrawingTools` decides from the room its chart has. */
export function RailControls({
    drawings,
    theme,
    fontFamily = AXIS_FONT_FAMILY,
    orientation = 'vertical',
    tools = DRAWING_TOOLS,
    label = 'Drawing tools',
    nonce,
    className,
    style,
    oneRow,
    sideBySide
}: DrawingRailProps & {
    /** Whether a horizontal rail's tools scroll in one row where they are wider than their room, and do not wrap. */
    oneRow: boolean;
    /** Whether a vertical rail has its switches in a column beside its tools, and not under them. */
    sideBySide: boolean;
}): ReactNode {
    const state = useDrawings(drawings);
    const [confirming, setConfirming] = useState(false);
    const vertical = orientation === 'vertical';
    const beside = vertical && sideBySide;
    const stacked = vertical && !beside;
    // A row that wraps has every button in view, so its tools and switches are no boxes of their own and wrap as one.
    const wraps = !vertical && !oneRow;
    const group: CSSProperties = {
        display: 'flex',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: 'center',
        gap: DRAWING_CHROME.gap,
        flex: 'none'
    };
    // Beside the tools, the switches scroll as well in a rail too short even for them.
    const switchContainerStyle: CSSProperties = wraps
        ? { display: 'contents' }
        : beside
          ? { ...scrollingControls(theme, true), alignItems: 'flex-start', flex: 'none' }
          : group;

    const arm = (tool: DrawingTool | null): void => {
        if (!drawings) throw new Error('The drawing rail has no drawings to arm a tool for');
        // A tool's button pressed again goes back to the pointer.
        drawings.arm(tool !== null && drawings.tool === tool ? null : tool);
    };
    const toggle = (name: 'magnet' | 'keepDrawing' | 'hideAll'): void => {
        if (!drawings) throw new Error('The drawing rail has no drawings to switch');
        drawings.setSwitches({ [name]: !drawings.switches[name] });
    };
    const removeAll = (): void => {
        if (!drawings) throw new Error('The drawing rail has no drawings to remove');
        drawings.removeAll();
        setConfirming(false);
    };

    return (
        <div
            role="toolbar"
            aria-label={label}
            aria-orientation={orientation}
            data-tapeplot-controls="rail"
            className={className}
            // Side by side, each group is as tall as the rail, which gives the tools a height to scroll in.
            style={{
                ...controlsFrame(theme, fontFamily, stacked),
                boxSizing: 'border-box',
                flexWrap: wraps ? 'wrap' : 'nowrap',
                ...(beside && { alignItems: 'stretch' }),
                ...style
            }}
            onKeyDown={toolbarKeys(vertical)}
        >
            <ControlsStyle nonce={nonce} />
            {/* Only the tools scroll. The switches keep their size, so they are in view however many tools there are. */}
            <div ref={oneRow ? wheelScrollsAlong : undefined} style={wraps ? { display: 'contents' } : scrollingControls(theme, vertical)}>
                <RailToolButtons tools={tools} state={state} onArm={arm} />
            </div>
            <Separator vertical={stacked} full={beside} />
            <div style={switchContainerStyle}>
                <RailSwitchButtons
                    state={state}
                    confirming={confirming}
                    groupStyle={group}
                    onToggle={toggle}
                    onAskRemove={() => setConfirming(true)}
                    onCancelRemove={() => setConfirming(false)}
                    onRemoveAll={removeAll}
                />
            </div>
        </div>
    );
}
