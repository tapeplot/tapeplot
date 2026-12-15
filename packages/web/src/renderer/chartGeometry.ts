import { stackPanes, type PaneBox, type PaneStack } from '@tapeplot/core/internal';
import type { PaneContents } from '@tapeplot/core';
import { CHROME } from '../theme/tokens';
import type { ChartPoint } from './gestures';
import { MIN_PANE_HEIGHT } from './gestureRouting';
import { hitTest, type ChartHit } from './hitTest';
import type { SettledLayout } from './settledLayout';

/** The size of what a chart is drawn on: CSS pixels, and device pixels per CSS pixel. A canvas element's follows its container. */
export interface SurfaceSize {
    readonly width: number;
    readonly height: number;
    readonly pixelRatio: number;
}

/** The height of the time axis along the bottom, in CSS pixels. */
const TIME_AXIS_HEIGHT = 26;
/** How far into the panes either side of the gap between them a press still takes hold of the separator, in CSS pixels. */
const SEPARATOR_GRAB = 3;

/**
 * Where the panes, the price axis and the time axis are on the canvas now. Everything is worked out again
 * from the canvas size, the price axis's width and the panes' weights, so it can never be out of date.
 */
export class ChartGeometry {
    private readonly surface: SurfaceSize;
    private readonly layout: SettledLayout;
    private readonly panes: PaneStack;
    private readonly separatorDrag: () => boolean;

    constructor(surface: SurfaceSize, layout: SettledLayout, panes: PaneStack, separatorDrag: () => boolean) {
        this.surface = surface;
        this.layout = layout;
        this.panes = panes;
        this.separatorDrag = separatorDrag;
    }

    paneWidth(): number {
        return Math.max(1, this.surface.width - this.layout.width);
    }

    /** The height the panes share, the gaps between them included; the time axis takes the rest. */
    panesHeight(): number {
        return Math.max(1, this.surface.height - TIME_AXIS_HEIGHT);
    }

    boxes(): PaneBox[] {
        const { panes } = this.panes;
        const fixed = panes.some((pane) => pane.height !== null) ? panes.map((pane) => pane.height) : undefined;
        return stackPanes(
            panes.map((pane) => pane.weight),
            this.panesHeight(),
            this.surface.pixelRatio,
            MIN_PANE_HEIGHT,
            fixed,
            CHROME.paneGap
        );
    }

    /** Where a pane is now. Throws for a pane that has been removed, so a stale `coordinates` object does not answer for another pane. */
    boxOf(contents: PaneContents): PaneBox {
        const box = this.boxes()[this.panes.panes.indexOf(contents)];
        if (!box) throw new Error('This pane has been removed');
        return box;
    }

    hit(point: ChartPoint): ChartHit {
        const { width, height } = this.surface;
        const hit = hitTest(point, this.boxes(), this.paneWidth(), width, height, SEPARATOR_GRAB);
        // A switched-off gesture leaves nothing to take hold of: a separator or price axis then reads as the pane beside it.
        if (hit.kind === 'separator' && !this.separatorDrag()) return { kind: 'outside' };
        return hit;
    }
}
