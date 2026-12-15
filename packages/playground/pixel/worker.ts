import { AXIS_FONT_FAMILY, renderFrame } from '@tapeplot/web';
import { markFailed, markReady } from './ready';
import { loadFont, workerFrame, type WebFont } from './workerFrame';
import type { WorkerReply, WorkerRequest } from './workerRender';

// The same frame drawn by `renderFrame` twice: on the main thread into the page's canvas, and inside a worker on an
// OffscreenCanvas. Both pictures are shown side by side and compared pixel for pixel.
// ?font=<url> draws both in a face made from that file, added to the page's font set and to the worker's own; the
// family is named alone, with nothing to fall back on, so a face missing from either would show. With &late the worker
// draws once before its face arrives and again after, so the picture compared is the one drawn once the font came.
// Without ?font both draw in the installed fonts of the default font stack.

/** What the comparison found, for the test. */
export interface WorkerComparison {
    width: number;
    height: number;
    /** Pixels whose color differs in any channel between the two pictures. */
    differing: number;
    /** Whether the worker had a document, and a font set of its own. */
    workerHasDocument: boolean;
    workerHasFonts: boolean;
    /** With &late, whether the worker measured label text again once its font arrived; otherwise null. */
    workerRemeasured: boolean | null;
}

declare global {
    interface Window {
        tapeplotWorkerComparison?: WorkerComparison;
    }
}

const WEB_FONT_FAMILY = 'Tapeplot Worker Font';

async function compare(): Promise<void> {
    const query = new URLSearchParams(location.search);
    const fontUrl = query.get('font');
    const webFont: WebFont | null = fontUrl === null ? null : { family: WEB_FONT_FAMILY, data: await fontFile(fontUrl) };
    const fontFamily = webFont ? `'${webFont.family}'` : AXIS_FONT_FAMILY;
    const pixelRatio = window.devicePixelRatio || 1;
    if (webFont) await loadFont(document.fonts, webFont);

    const frame = workerFrame(pixelRatio, fontFamily);
    const main = pictureCanvas('Drawn on the main thread', frame.width, frame.height, pixelRatio);
    const ctx = main.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser did not provide a 2D canvas context');
    renderFrame(ctx, frame);
    const ours = ctx.getImageData(0, 0, main.width, main.height);

    const theirs = await drawInWorker({ pixelRatio, fontFamily, webFont, fontArrives: query.has('late') ? 'after' : 'before' });
    if (theirs.width !== ours.width || theirs.height !== ours.height)
        throw new Error(`The worker drew ${theirs.width} by ${theirs.height} pixels, the page ${ours.width} by ${ours.height}`);
    const workerPixels = new Uint8ClampedArray(theirs.pixels);
    const shown = pictureCanvas('Drawn in a worker', frame.width, frame.height, pixelRatio).getContext('2d');
    if (!shown) throw new Error('This browser did not provide a 2D canvas context');
    shown.putImageData(new ImageData(workerPixels, theirs.width, theirs.height), 0, 0);

    window.tapeplotWorkerComparison = {
        width: ours.width,
        height: ours.height,
        differing: differingPixels(ours.data, workerPixels),
        workerHasDocument: theirs.hasDocument,
        workerHasFonts: theirs.hasFonts,
        workerRemeasured: theirs.remeasured
    };
}

async function fontFile(url: string): Promise<ArrayBuffer> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The font at ${url} did not load: ${response.status} ${response.statusText}`);
    return response.arrayBuffer();
}

/** A canvas of the page, `width` by `height` CSS pixels, under a caption. */
function pictureCanvas(caption: string, width: number, height: number, pixelRatio: number): HTMLCanvasElement {
    const figure = document.createElement('figure');
    const title = document.createElement('figcaption');
    title.textContent = caption;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    figure.append(title, canvas);
    document.body.append(figure);
    return canvas;
}

function drawInWorker(request: WorkerRequest): Promise<Extract<WorkerReply, { ok: true }>> {
    const worker = new Worker(new URL('./workerRender.ts', import.meta.url), { type: 'module' });
    return new Promise((resolve, reject) => {
        worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
            worker.terminate();
            const reply = event.data;
            if (reply.ok) resolve(reply);
            else reject(new Error(`The worker failed: ${reply.error}`));
        });
        // A worker that fails to load or throws outside the message handler reports only here.
        worker.addEventListener('error', (event) => {
            worker.terminate();
            reject(new Error(`The worker failed to run: ${event.message || 'no message (the script did not load)'}`));
        });
        worker.postMessage(request);
    });
}

function differingPixels(first: Uint8ClampedArray, second: Uint8ClampedArray): number {
    if (first.length !== second.length) throw new Error(`Pictures of ${first.length} and ${second.length} bytes cannot be compared`);
    let differing = 0;
    for (let offset = 0; offset < first.length; offset += 4) {
        if (
            first[offset] !== second[offset] ||
            first[offset + 1] !== second[offset + 1] ||
            first[offset + 2] !== second[offset + 2] ||
            first[offset + 3] !== second[offset + 3]
        )
            differing++;
    }
    return differing;
}

compare().then(markReady, markFailed);
