import type { CanvasViewportHandle } from '@tapeplot/web';

declare global {
    interface Window {
        /** The viewport on a page drawn by the canvas renderer, for tests and for trying things in the console. */
        tapeplotViewport?: CanvasViewportHandle;
        /** Every viewport on a page with more than one chart, top to bottom. */
        tapeplotViewports?: CanvasViewportHandle[];
        /** Undoes the link between the charts of a page that links them. */
        tapeplotUnlink?: () => void;
    }
}

/** The element every pixel page draws into. */
export function chartElement(): HTMLElement {
    const element = document.getElementById('chart');
    if (!element) throw new Error('The pixel page has no #chart element');
    return element;
}

/** Tells the screenshot test the page has finished drawing: fonts loaded and two frames painted. */
export async function markReady(): Promise<void> {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    document.documentElement.dataset.ready = 'true';
}

/** Reports a failure on the page itself, so a broken fixture fails the test with its reason instead of timing out blank. */
export function markFailed(error: unknown): void {
    document.documentElement.dataset.failed = error instanceof Error ? error.message : String(error);
    throw error;
}
