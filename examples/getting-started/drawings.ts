import { parseDrawingDocument, type DrawingTool } from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';

const STORAGE_KEY = 'example-drawings';
const TOOLS: readonly [DrawingTool, string][] = [
    ['trendLine', 'Trend line'],
    ['horizontalLine', 'Horizontal line'],
    ['fibRetracement', 'Fibonacci retracement']
];

/**
 * Buttons that arm three of the drawing tools, and the drawings saved after every change and read back when the page
 * opens again. Returns a function that stops saving.
 */
export function addDrawingTools(viewport: CanvasViewportHandle, toolbar: HTMLElement, storage: Storage): () => void {
    const { drawings } = viewport;

    // A saved document is checked field by field; one that does not parse throws a DrawingDocumentError.
    const saved = storage.getItem(STORAGE_KEY);
    if (saved !== null) drawings.setDocument(parseDrawingDocument(JSON.parse(saved)));

    for (const [tool, name] of TOOLS) {
        const button = document.createElement('button');
        button.textContent = name;
        // Armed, the tool places its points where the user clicks on the price pane.
        button.addEventListener('click', () => drawings.arm(tool));
        toolbar.append(button);
    }
    // Keys that arm tools while the chart has the focus; Escape, Delete and Cmd/Ctrl+Z work without this.
    drawings.setShortcuts({ t: 'trendLine', h: 'horizontalLine', f: 'fibRetracement' });

    // The document is plain JSON in prices and times, never pixels, so it can be stored as it is.
    return drawings.onDocumentChange((document) => storage.setItem(STORAGE_KEY, JSON.stringify(document)));
}
