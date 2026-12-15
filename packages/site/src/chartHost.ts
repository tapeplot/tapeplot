import type { FrameSummary, PanedViewport } from '@tapeplot/core';

/*
 * Each chart on the page is set up in a host element that holds a text alternative until then. The host's
 * `data-chart` says where it stands: `waiting` until it comes near the screen, `drawn` once the chart has drawn its bars,
 * `failed` with the reason shown in the host. The browser test reads it.
 */

export type ChartState = 'waiting' | 'drawn' | 'failed';

/** The element with `id`, which the page must have. */
export function pageElement(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`The page has no element with the id "${id}"`);
    return element;
}

/** Marks `host` drawn if `frame` drew bars, and says whether it did. */
export function markDrawn(host: HTMLElement, frame: FrameSummary): boolean {
    if (frame.panesWithData === 0) return false;
    host.dataset.chart = 'drawn' satisfies ChartState;
    return true;
}

/** Marks `host` drawn after the viewport's first frame with bars in it. */
export function reportDrawn(host: HTMLElement, viewport: Pick<PanedViewport<unknown>, 'on'>): void {
    const stop = viewport.on('draw', (frame) => {
        if (markDrawn(host, frame)) stop();
    });
}

/**
 * Sets up a chart in `host` once it comes within a screen of view, by `setUp` (a dynamic import, so the code of a chart
 * is loaded only then). If setting it up fails, the host says so in place of the chart and the error is thrown on.
 */
export function whenNearView(host: HTMLElement, setUp: (host: HTMLElement) => Promise<void>): void {
    const observer = new IntersectionObserver(
        (entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            setUp(host).catch((error: unknown) => {
                host.dataset.chart = 'failed' satisfies ChartState;
                host.textContent = `The chart could not be drawn: ${error instanceof Error ? error.message : String(error)}`;
                throw error;
            });
        },
        { rootMargin: '100% 0px' }
    );
    observer.observe(host);
}
