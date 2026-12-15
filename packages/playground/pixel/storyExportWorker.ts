import { prepareStory, type TradeStory } from '@tapeplot/core';
import { darkTheme, exportStoryClip, exportStoryStill, lightTheme } from '@tapeplot/web';
import { loadStandIns } from './storyStandIns';

// The export page's worker: it exports the story it is sent as the page would, a still and a clip, on an
// OffscreenCanvas with no document, in faces loaded into its own font set, and sends the files back.

/** What the page sends: the story as the page has it, shared and lengthened, and how to draw it. */
export interface ExportWorkerRequest {
    story: TradeStory;
    theme: 'dark' | 'light';
    attribution: string;
    /** The still's format and the clip's, each at the ratio given. */
    still: { format: 'preview' | 'portrait' | 'landscape'; pixelRatio: number };
    clip: { format: 'portrait' | 'landscape'; pixelRatio: number };
}

export type ExportWorkerReply =
    | {
          ok: true;
          hasDocument: boolean;
          png: ArrayBuffer;
          mp4: ArrayBuffer;
          frames: number;
          width: number;
          height: number;
          clipMs: number;
      }
    | { ok: false; error: string };

interface WorkerScope {
    postMessage(message: ExportWorkerReply, transfer?: Transferable[]): void;
    addEventListener(type: 'message', listener: (event: MessageEvent<ExportWorkerRequest>) => void): void;
    fonts?: FontFaceSet;
}

const scope = self as unknown as WorkerScope;

scope.addEventListener('message', (event) => {
    exportBoth(event.data).then(
        (reply) => scope.postMessage(reply, reply.ok ? [reply.png, reply.mp4] : []),
        (error: unknown) =>
            scope.postMessage({ ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) })
    );
});

async function exportBoth(request: ExportWorkerRequest): Promise<ExportWorkerReply> {
    const { fonts } = scope;
    if (!fonts) throw new Error('This worker has no font set to load the story faces into');
    await loadStandIns(fonts);
    const prepared = prepareStory(request.story);
    const theme = request.theme === 'light' ? lightTheme : darkTheme;
    const still = await exportStoryStill(prepared, { ...request.still, theme, attribution: request.attribution });
    const started = performance.now();
    const clip = await exportStoryClip(prepared, { ...request.clip, theme, attribution: request.attribution });
    const clipMs = performance.now() - started;
    return {
        ok: true,
        hasDocument: typeof document !== 'undefined',
        png: await still.png.arrayBuffer(),
        mp4: await clip.mp4.arrayBuffer(),
        frames: clip.frames,
        width: clip.width,
        height: clip.height,
        clipMs
    };
}
