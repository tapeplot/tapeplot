import type { ViewportBehavior } from '@tapeplot/core';
import { syncCanvasAccess, syncTouchAction } from './canvasAccess';

/**
 * The chart's canvas element and what belongs to it alone: its size in CSS and device pixels, the screen's
 * pixel density, its cursor, its focus ring and its role for assistive technology (its name and description are
 * `ChartAccess`'s). It knows nothing of bars or
 * panes; the viewport asks it to follow its container and draws into its context.
 */
export class CanvasSurface {
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
    /** Size of the chart in CSS pixels, and device pixels per CSS pixel, as of the latest `sync`. */
    width = 0;
    height = 0;
    pixelRatio = 1;
    private readonly container: HTMLElement;
    private readonly listeners = new AbortController();
    private resizeObserver: ResizeObserver | null = null;
    private cursor = 'crosshair';
    /** Whether the focus ring is shown: from keyboard focus or a key pressed while focused, until the focus goes. */
    private focusRingShown = false;

    constructor(container: HTMLElement, behavior: ViewportBehavior) {
        this.container = container;
        this.canvas = document.createElement('canvas');
        // The outline is drawn inside the canvas so a container that clips its content cannot hide it.
        this.canvas.style.cssText =
            'display:block;width:100%;height:100%;cursor:crosshair;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline-offset:-2px';
        const ctx = this.canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('This browser did not provide a 2D canvas context');
        this.ctx = ctx;
        this.syncAccess(behavior, false);
        container.append(this.canvas);
    }

    /**
     * Starts following the container's size and the screen's pixel density, calling `resized` when either may
     * have changed, and shows the focus ring in `accent` for keyboard focus only. Call it once the canvas's
     * gesture listeners are in place, so they hear each event first.
     */
    watch(resized: () => void, blurred: () => void, accent: () => string): void {
        // The focus ring shows only for keyboard focus, so clicking the chart does not change how it looks.
        const listen = { signal: this.listeners.signal };
        const { canvas } = this;
        canvas.addEventListener('focus', () => this.showFocusRing(canvas.matches(':focus-visible'), accent()), listen);
        canvas.addEventListener('blur', () => this.showFocusRing(false, accent()), listen);
        // A key pressed while the chart has focus shows the ring, however the focus came. Chrome and WebKit then
        // match `:focus-visible` from the first key, but Firefox never does for a chart focused by a click
        // (measured), so the key itself decides. A shortcut with Control, Alt or Command is not taken as keyboard use.
        canvas.addEventListener(
            'keydown',
            (event) => {
                const used = !(event.ctrlKey || event.altKey || event.metaKey) || canvas.matches(':focus-visible');
                if (used && !this.focusRingShown) this.showFocusRing(true, accent());
            },
            listen
        );
        canvas.addEventListener('blur', blurred, listen);
        this.watchPixelRatio(resized);
        this.resizeObserver = new ResizeObserver(resized);
        this.resizeObserver.observe(this.container);
    }

    /** Matches the canvas to its container and the screen's pixel density. Returns whether anything changed. */
    sync(): boolean {
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        const pixelRatio = window.devicePixelRatio || 1;
        if (width === this.width && height === this.height && pixelRatio === this.pixelRatio) return false;
        this.width = width;
        this.height = height;
        this.pixelRatio = pixelRatio;
        this.canvas.width = Math.round(width * pixelRatio);
        this.canvas.height = Math.round(height * pixelRatio);
        return true;
    }

    setCursor(cursor: string): void {
        if (cursor === this.cursor) return;
        this.cursor = cursor;
        this.canvas.style.cursor = cursor;
    }

    /** Follows the behavior, and whether a drawing tool is armed, which takes every touch. */
    syncAccess(behavior: ViewportBehavior, toolArmed: boolean): void {
        syncCanvasAccess(this.canvas, behavior);
        syncTouchAction(this.canvas, behavior, toolArmed);
    }

    /** Draws the focus ring, if it is shown, in `accent`: for a change of theme. */
    syncFocusRing(accent: string): void {
        this.canvas.style.outline = this.focusRingShown ? `2px solid ${accent}` : '';
    }

    private showFocusRing(shown: boolean, accent: string): void {
        this.focusRingShown = shown;
        this.syncFocusRing(accent);
    }

    /** A copy of what the canvas shows now, at its full pixel size. */
    copy(): HTMLCanvasElement {
        const { canvas } = this;
        const copy = document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        const ctx = copy.getContext('2d');
        if (!ctx) throw new Error('This browser did not provide a 2D canvas context');
        ctx.drawImage(canvas, 0, 0);
        return copy;
    }

    /** Stops following the container and takes the canvas off the page. */
    destroy(): void {
        this.listeners.abort();
        this.resizeObserver?.disconnect();
        this.canvas.remove();
    }

    /**
     * Moving the window to a screen of another pixel density changes no element's size, so the
     * resize observer stays quiet. A media query for the current density reports when it stops
     * matching; it is then replaced by one for the new density.
     */
    private watchPixelRatio(resized: () => void): void {
        const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        const onChange = (): void => {
            this.watchPixelRatio(resized);
            resized();
        };
        query.addEventListener('change', onChange, { once: true, signal: this.listeners.signal });
    }
}
