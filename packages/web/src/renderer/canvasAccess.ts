import type { ViewportBehavior } from '@tapeplot/core';

/**
 * Matches the canvas to the behavior: a chart that takes keys can be reached with Tab and tells
 * assistive technology to pass keys through; one that does not is an image.
 */
export function syncCanvasAccess(canvas: HTMLCanvasElement, behavior: ViewportBehavior): void {
    const { keyboard } = behavior;
    if (keyboard) {
        canvas.tabIndex = 0;
        canvas.setAttribute('role', 'application');
    } else {
        canvas.removeAttribute('tabindex');
        canvas.setAttribute('role', 'img');
        if (document.activeElement === canvas) canvas.blur();
    }
}

/**
 * Says which touches the browser may scroll the page with, from the next one on. While a drawing tool is armed, none. A
 * chart that neither pans nor pinches leaves them all to the page; otherwise `touchPageScroll` leaves it those that go up
 * or down. No value lets a double tap or two fingers zoom the page from the chart.
 */
export function syncTouchAction(canvas: HTMLCanvasElement, behavior: ViewportBehavior, toolArmed: boolean): void {
    const { dragPan, pinch, touchPageScroll } = behavior;
    const page = dragPan || pinch ? (touchPageScroll ? 'pan-y' : 'none') : 'pan-x pan-y';
    canvas.style.touchAction = toolArmed ? 'none' : page;
}
