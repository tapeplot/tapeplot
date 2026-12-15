import type { PaneBox } from '@tapeplot/core/internal';
import type { ChartPoint } from './gestures';

/**
 * What lies under a point of the chart. Hover, click, double click, the wheel and every drag are routed
 * by it; a drag by what lay under its origin.
 */
export type ChartHit =
    /** Inside a pane; `x` and `y` are measured from the pane's top-left corner. */
    | { kind: 'pane'; pane: number; x: number; y: number }
    /** On the price axis beside a pane; `y` is measured from the pane's top. */
    | { kind: 'priceAxis'; pane: number; y: number }
    /** On or near the gap below pane `above`, which is the separator between it and the next, across the whole width of the chart. */
    | { kind: 'separator'; above: number }
    /** On the time axis below the panes. */
    | { kind: 'timeAxis'; x: number }
    | { kind: 'outside' };

/**
 * Finds what lies under a point, given the panes' boxes (from `stackPanes`), the width the panes take,
 * and the size of the whole chart. The time axis fills the height below the last pane.
 *
 * The separator between two panes is the gap between them, and it also claims `grab` CSS pixels of the panes
 * either side of it, so a gap only a device pixel tall can still be grabbed; never more than a third of a pane, so
 * a short pane can still be pointed into.
 */
export function hitTest(
    point: ChartPoint,
    boxes: readonly PaneBox[],
    paneWidth: number,
    width: number,
    height: number,
    grab: number
): ChartHit {
    const { x, y } = point;
    const last = boxes[boxes.length - 1];
    if (!last) throw new Error('A chart has at least one pane; there are no pane boxes to test against');
    if (!(grab >= 0)) throw new Error(`The separator grab must be zero or more pixels, got ${grab}`);
    if (!(x >= 0 && x < width && y >= 0 && y < height)) return { kind: 'outside' };
    if (y >= last.top + last.height) return { kind: 'timeAxis', x };
    for (let above = 0; above < boxes.length - 1; above++) {
        const upper = boxes[above]!;
        const lower = boxes[above + 1]!;
        const top = upper.top + upper.height - Math.min(grab, upper.height / 3);
        const bottom = lower.top + Math.min(grab, lower.height / 3);
        if (y >= top && y < bottom) return { kind: 'separator', above };
    }
    for (const [pane, box] of boxes.entries()) {
        if (y < box.top + box.height)
            return x < paneWidth ? { kind: 'pane', pane, x, y: y - box.top } : { kind: 'priceAxis', pane, y: y - box.top };
    }
    throw new Error(`Point ${x}, ${y} is above the time axis but in no pane or separator`);
}
