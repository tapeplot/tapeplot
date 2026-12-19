import type { BarStyle, CrosshairMark, TimeView } from '@tapeplot/core';
import type { PaneBox } from '@tapeplot/core/internal';
import type { FrameDrawings } from '../drawings/drawDrawings';
import type { ChartTheme } from '../theme/tokens';
import { frameCrosshair, type CrosshairInputs } from './crosshairFrame';
import type { Frame, FramePane } from './frame';
import type { TimeSlots } from './timeSlots';

/** Everything a frame is made of that the viewport holds, besides its panes as `SettledLayout.framePanes` gives them. */
interface FrameParts {
    width: number;
    height: number;
    pixelRatio: number;
    paneWidth: number;
    view: TimeView;
    boxes: readonly PaneBox[];
    panes: FramePane[];
    barStyle?: BarStyle;
    theme: ChartTheme;
    fontFamily: string;
    maxMarkers: number;
    slots: TimeSlots;
    /** Whether every other major period of the time axis carries a band. */
    periodBands: boolean;
    crosshair: Omit<CrosshairInputs, 'slots' | 'timeText'>;
    /** The drawings on all panes, or null for none. */
    drawings: FrameDrawings | null;
}

/** A frame to draw, and the crosshair it marks as `crosshairChange` reports it; null for none. */
export function composeFrame(parts: FrameParts): { frame: Frame; mark: CrosshairMark | null } {
    const { width, height, pixelRatio, paneWidth, view, boxes, panes, slots } = parts;
    const lastBox = boxes[boxes.length - 1];
    if (!lastBox) throw new Error('A frame needs at least one pane');
    const crosshair = frameCrosshair(
        { ...parts.crosshair, slots: slots.index, timeText: (time) => slots.fullLabel(time) },
        view,
        paneWidth,
        panes
    );
    const frame: Frame = {
        width,
        height,
        pixelRatio,
        paneWidth,
        timeAxisTop: lastBox.top + lastBox.height,
        theme: parts.theme,
        fontFamily: parts.fontFamily,
        view,
        lastIndex: (slots.index?.length ?? 0) - 1,
        timeTicks: slots.select(view, paneWidth),
        panes,
        barStyle: parts.barStyle,
        maxMarkers: parts.maxMarkers,
        sessions: slots.shading(view, paneWidth, pixelRatio),
        periods: slots.periods(view, paneWidth, pixelRatio, parts.periodBands),
        crosshair: crosshair?.crosshair ?? null,
        drawings: parts.drawings
    };
    return { frame, mark: crosshair?.mark ?? null };
}
