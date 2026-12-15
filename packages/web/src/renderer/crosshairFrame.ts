import { indexToX, paneLabel, scaleToY } from '@tapeplot/core/internal';
import type { CrosshairMark, PaneContents, TimeIndex, TimeView, UnixSeconds } from '@tapeplot/core';
import type { FrameCrosshair, FrameCrosshairLevel, FramePane } from './frame';
import type { CrosshairTarget } from './gestureRouting';

/** What a frame's crosshair is worked out from. */
export interface CrosshairInputs {
    /** The chart's own crosshair, from the pointer or the keyboard; null when it has none. */
    target: CrosshairTarget | null;
    /** The time a linked chart points at, from `showCrosshairAt`; null when there is none. */
    linkedTime: UnixSeconds | null;
    /** Null while the chart has no slots. */
    slots: TimeIndex | null;
    /** The panes now, to find the pane the pointer's crosshair is in. */
    panes: readonly PaneContents[];
    /** Whether the crosshair shows its horizontal line and price tag. */
    crosshairPrice: boolean;
    /** Where the keyboard crosshair reads a price at a slot. */
    keyboardPrice: (index: number) => number | null;
    /** The crosshair's time tag for a time. */
    timeText: (time: UnixSeconds) => string;
}

/** The slot the chart's own crosshair is on, for series' dots; null when it has none or the slot holds no data. */
/** The crosshair the latest frame drew, reported to `report` only when it differs from the one last reported. */
export class CrosshairMarks {
    private last: CrosshairMark | null = null;
    private readonly report: (mark: CrosshairMark | null) => void;

    constructor(report: (mark: CrosshairMark | null) => void) {
        this.report = report;
    }

    /** A copy of the crosshair last drawn, so a caller cannot change what is compared against. */
    get current(): CrosshairMark | null {
        return this.last && { ...this.last };
    }

    drawn(mark: CrosshairMark | null): void {
        const last = this.last;
        if (last === mark || (last && mark && last.source === mark.source && last.index === mark.index && last.time === mark.time)) return;
        this.last = mark;
        this.report(mark);
    }
}

export function crosshairIndex(target: CrosshairTarget | null, slotCount: number): number | null {
    if (!target) return null;
    const index = target.source === 'pointer' ? Math.round(target.index) : target.index;
    return index >= 0 && index < slotCount ? index : null;
}

/** The crosshair a frame draws, and what it marks, as `crosshairChange` reports it. */
interface DrawnCrosshair {
    crosshair: FrameCrosshair;
    mark: CrosshairMark;
}

/**
 * The crosshair to draw: the chart's own, from the pointer or the keyboard, or failing that the time a
 * linked chart points at. The vertical line sits on the center of a bar slot, including slots beyond
 * the last bar, and none is drawn while that slot is out of view.
 */
export function frameCrosshair(
    source: CrosshairInputs,
    view: TimeView,
    paneWidth: number,
    panes: readonly FramePane[]
): DrawnCrosshair | null {
    const { slots, target } = source;
    if (!slots) return null;
    let index: number;
    let level: FrameCrosshairLevel | null = null;
    if (target) {
        const pane = target.source === 'pointer' ? source.panes.indexOf(target.pane) : 0;
        // The pane under the pointer may have been removed since; the crosshair went with it.
        if (pane < 0) return null;
        index = target.source === 'pointer' ? Math.round(target.index) : target.index;
        const price = target.source === 'pointer' ? target.price : source.keyboardPrice(index);
        const box = panes[pane];
        const scale = box?.scale;
        // With the horizontal line switched off, the crosshair marks a time only, as a linked chart's does.
        if (box && scale && price !== null && box.height > 0 && source.crosshairPrice) {
            const y = scaleToY(scale, box.height, price);
            // A price the pane has scrolled away from gets no line, rather than one pinned to an edge.
            if (y >= 0 && y <= box.height) {
                const contents = source.panes[pane];
                if (!contents) throw new Error(`The crosshair is in pane ${pane}, which the chart does not have`);
                level = { pane, y, priceText: paneLabel(scale, price, contents.options) };
            }
        }
    } else if (source.linkedTime !== null) {
        index = slots.barAt(source.linkedTime);
    } else {
        return null;
    }
    if (indexToX(view, index + 0.5) < 0 || indexToX(view, index - 0.5) > paneWidth) return null;
    const time = slots.timeOf(index);
    return {
        crosshair: { x: indexToX(view, index), timeText: source.timeText(time), level },
        mark: { source: target ? target.source : 'link', index, time }
    };
}
