import { SceneLabels, type ItemHover, type PaneContents, type PanedViewportEvents, type PointerEvent } from '@tapeplot/core';
import type { Frame } from './frame';
import type { ChartPoint } from './gestures';
import type { ChartHit } from './hitTest';
import { ITEM_TOLERANCE, paneHasItems, paneItemAt, tagItemAt } from './itemHit';

/** The frame on screen, and the panes it drew, top to bottom, so a pane of the frame can be told apart from a pane of now. */
export interface DrawnFrame {
    frame: Frame;
    panes: readonly PaneContents[];
}

/** What the tracker needs of the viewport. */
export interface ItemHost {
    /** Whether anything listens for an item event; with nothing listening no hit test runs. */
    heard(event: 'itemHover' | 'itemClick'): boolean;
    /** What lies under a point of the chart now, as gestures see it. */
    hit(point: ChartPoint): ChartHit;
    /** The frame on screen; null before the first. */
    drawn(): DrawnFrame | null;
    /** The pane at an index now. */
    pane(index: number): PaneContents;
    emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void;
    /** The hovered item changed, which may change the cursor. */
    hoverChanged(): void;
    /** The pointer event for a point `x`, `y` from the top left of pane `pane`; null before the chart can place it. */
    pointerEvent(pane: number, x: number, y: number): PointerEvent | null;
}

/**
 * Keeps the item under the pointer and reports when it changes. It answers from the frame on screen, and is
 * asked again after every frame, so an item that moves under a still pointer, or a pointer that moved before
 * the frame caught up, ends up agreeing with what is drawn. While a drag or a pinch is under way it holds
 * nothing and tests nothing.
 */
export class ItemTracker {
    private readonly host: ItemHost;
    private point: ChartPoint | null = null;
    private paused = false;
    private current: ItemHover | null = null;
    /** Where each pane's scene labels are laid out as drawn, so the labels under the pointer are read from them. */
    private readonly labels = new WeakMap<PaneContents, SceneLabels>();

    constructor(host: ItemHost) {
        this.host = host;
    }

    /** The item under the pointer; null when there is none. */
    get hovered(): ItemHover | null {
        return this.current;
    }

    /** The pointer moved, or left (null). */
    pointer(point: ChartPoint | null): void {
        this.point = point;
        this.refresh();
    }

    /** A drag or pinch began: nothing is under the pointer until it ends. */
    pause(): void {
        this.paused = true;
        this.set(null);
    }

    /** The drag or pinch ended: look under the pointer again. */
    resume(): void {
        this.paused = false;
        this.refresh();
    }

    /** Looks under the pointer again, after a frame or a change in who listens. */
    refresh(): void {
        const { point } = this;
        const listening = this.host.heard('itemHover') || this.host.heard('itemClick');
        this.set(point && !this.paused && listening ? this.itemAt(point) : null);
    }

    /** Reports a click in a pane, or on a level's tag, with the item under it, to whoever listens. */
    click(point: ChartPoint): void {
        if (!this.host.heard('itemClick')) return;
        const hit = this.host.hit(point);
        if (hit.kind !== 'pane' && hit.kind !== 'priceAxis') return;
        const found = this.itemAt(point);
        // A click on the price axis counts only on a level's tag; elsewhere there it is a click on the axis.
        if (hit.kind === 'priceAxis' && !found) return;
        const pointer = this.host.pointerEvent(hit.pane, point.x, hit.y);
        if (pointer) this.host.emit('itemClick', { ...pointer, item: found?.item ?? null });
    }

    /** The buffer a pane's scene labels are laid out in when it is drawn, kept with the pane. */
    labelsOf(pane: PaneContents): SceneLabels {
        let labels = this.labels.get(pane);
        if (!labels) {
            labels = new SceneLabels();
            this.labels.set(pane, labels);
        }
        return labels;
    }

    /**
     * The item with an id under a point of the chart, in the pane it is in now: in a pane, or on a level's tag
     * beside it. Null where gestures see a separator, an axis or nothing, and where the frame drew no pane
     * that is still there.
     */
    itemAt(point: ChartPoint): ItemHover | null {
        const hit = this.host.hit(point);
        if (hit.kind !== 'pane' && hit.kind !== 'priceAxis') return null;
        const drawn = this.host.drawn();
        if (!drawn) return null;
        // The frame may predate a change to the panes; it is asked about the pane it drew, at its own position.
        const index = drawn.panes.indexOf(this.host.pane(hit.pane));
        const pane = drawn.frame.panes[index];
        if (!pane || !paneHasItems(pane) || point.y < pane.top || point.y >= pane.top + pane.height) return null;
        const item =
            hit.kind === 'pane'
                ? paneItemAt(drawn.frame, index, point.x, point.y - pane.top, ITEM_TOLERANCE)
                : tagItemAt(drawn.frame, index, point.y);
        return item === null ? null : { pane: hit.pane, item };
    }

    private set(next: ItemHover | null): void {
        const current = this.current;
        if (current === next || (current && next && current.pane === next.pane && current.item === next.item)) return;
        this.current = next;
        this.host.emit('itemHover', next);
        this.host.hoverChanged();
    }
}
