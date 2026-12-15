import type { ViewportBehavior } from '@tapeplot/core';

/**
 * Matches the canvas to the behavior: a chart that takes keys can be reached with Tab and tells
 * assistive technology to pass keys through; one that does not is an image. A chart that neither
 * pans nor pinches leaves touch gestures to the page, so it scrolls past the chart.
 */
export function syncCanvasAccess(canvas: HTMLCanvasElement, behavior: ViewportBehavior): void {
    const { keyboard, dragPan, pinch } = behavior;
    if (keyboard) {
        canvas.tabIndex = 0;
        canvas.setAttribute('role', 'application');
    } else {
        canvas.removeAttribute('tabindex');
        canvas.setAttribute('role', 'img');
        if (document.activeElement === canvas) canvas.blur();
    }
    canvas.style.touchAction = dragPan || pinch ? 'none' : 'pan-x pan-y';
}
