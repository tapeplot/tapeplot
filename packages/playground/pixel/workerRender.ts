import { measuredTextCount } from '@tapeplot/web/internal';
import { renderFrame } from '@tapeplot/web';
import { loadFont, workerFrame, type WebFont } from './workerFrame';

// The worker of the worker page: it builds the same frame as the page, draws it on an OffscreenCanvas and sends the
// pixels back. It has no document; fonts it draws in are those of its own font set, `self.fonts`.

/** What the page asks for: the frame's density and font family, and a face to load, if any. */
export interface WorkerRequest {
    pixelRatio: number;
    /** The family as the frame names it, in CSS. */
    fontFamily: string;
    /** A face to add to the worker's own font set; null to draw in installed fonts. */
    webFont: WebFont | null;
    /**
     * When the face arrives: `before` the worker draws, or `after` it has drawn once without it, as a page's web
     * font often does. Then it is fetched from a URL, as a web font is, and the frame drawn again once it is in.
     */
    fontArrives: 'before' | 'after';
}

export type WorkerReply =
    | {
          ok: true;
          width: number;
          height: number;
          /** RGBA, row by row. */
          pixels: ArrayBuffer;
          /** Whether the worker scope has a document, and whether it has a font set of its own. */
          hasDocument: boolean;
          hasFonts: boolean;
          /** For a face that arrived after the first frame, whether the second measured label text again; else null. */
          remeasured: boolean | null;
      }
    | { ok: false; error: string };

interface WorkerScope {
    postMessage(message: WorkerReply, transfer?: Transferable[]): void;
    addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void;
    fonts?: FontFaceSet;
}

const scope = self as unknown as WorkerScope;

scope.addEventListener('message', (event) => {
    draw(event.data).then(
        (reply) => scope.postMessage(reply, reply.ok ? [reply.pixels] : []),
        (error: unknown) =>
            scope.postMessage({ ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) })
    );
});

async function draw({ pixelRatio, fontFamily, webFont, fontArrives }: WorkerRequest): Promise<WorkerReply> {
    const { fonts } = scope;
    if (webFont && !fonts) throw new Error('This worker has no font set to load a font into');
    const frame = workerFrame(pixelRatio, fontFamily);
    const width = Math.round(frame.width * pixelRatio);
    const height = Math.round(frame.height * pixelRatio);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This worker did not provide a 2D context for an OffscreenCanvas');
    let remeasured: boolean | null = null;
    if (webFont && fonts) {
        if (fontArrives === 'before') await loadFont(fonts, webFont);
        else {
            renderFrame(ctx, frame);
            await loadLateFont(fonts, webFont);
            const measured = measuredTextCount();
            renderFrame(ctx, frame);
            remeasured = measuredTextCount() > measured;
        }
    }
    if (remeasured === null) renderFrame(ctx, frame);
    const pixels = ctx.getImageData(0, 0, width, height).data.buffer;
    return { ok: true, width, height, pixels, hasDocument: 'document' in self, hasFonts: fonts !== undefined, remeasured };
}

/**
 * Adds the face from a URL, as a web font arrives, rather than from its bytes: only a face that has to load is
 * reported by the font set. The URL is the worker's own, for the bytes it was sent. Returns once the font set has
 * finished loading and told its listeners.
 */
async function loadLateFont(fonts: FontFaceSet, { family, data }: WebFont): Promise<void> {
    const url = URL.createObjectURL(new Blob([data], { type: 'font/ttf' }));
    try {
        const face = new FontFace(family, `url(${url})`);
        fonts.add(face);
        await face.load();
        await fonts.ready;
        // The font set reports a finished load in a task of its own.
        await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
        URL.revokeObjectURL(url);
    }
}
