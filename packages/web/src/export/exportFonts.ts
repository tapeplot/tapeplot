import { forgetTextWidths } from '../scene/textMeasure';
import { AXIS_FONT_FAMILY, STORY_FONT_FAMILY } from '../theme/tokens';
import { deepFreeze } from '@tapeplot/core/internal';

/**
 * The faces an exported story is drawn in, and the wait for them. Tapeplot loads no font: the host's page (or worker)
 * does, as it does for the player. An export waits for every face it draws with and refuses to draw without one, since a
 * picture or a clip silently drawn in a fallback face is wrong in a way nobody sees until it is shared.
 */

/** A face an export draws with: a family, the first of its font stack, at a weight. */
export interface StoryFontFace {
    family: string;
    weight: number;
}

/** The first family of a CSS font stack, unquoted. */
export function firstFamily(stack: string): string {
    const first = stack.split(',')[0]?.trim() ?? '';
    const family = first.replace(/^(['"])(.*)\1$/, '$2');
    if (family === '') throw new Error(`The font stack "${stack}" names no family`);
    return family;
}

/**
 * Every face a story frame draws with: the story's own family (`STORY_FONT_FAMILY`) at the weights of its text, and the
 * axis family (`AXIS_FONT_FAMILY`) at the weights of the chart's labels, tags and chips.
 */
export const STORY_EXPORT_FACES: readonly Readonly<StoryFontFace>[] = /* @__PURE__ */ deepFreeze([
    ...[400, 500, 700].map((weight) => ({ family: firstFamily(STORY_FONT_FAMILY), weight })),
    ...[400, 500, 600, 700].map((weight) => ({ family: firstFamily(AXIS_FONT_FAMILY), weight }))
]);

/**
 * Thrown by `exportStoryStill` and `exportStoryClip` when the environment cannot make the export, with the `reason`:
 * - `fonts`: a face of the story's type is not loaded (`loadStoryFonts`).
 * - `format`: the format is not one the export is made in (a clip of the preview).
 * - `canvas`: there is no canvas to draw on, or no 2D context for it.
 * - `image`: the browser could not encode the drawn picture as a PNG.
 * - `codec`: the browser cannot encode the clip as H.264 (`storyClipSupport`), or its encoder failed while encoding.
 *
 * The class and `reason` are stable; the message is for a person and may change. A failure from the environment
 * itself is kept as the error's `cause`. A stopped export rejects with its signal's reason instead, as the platform's
 * own APIs do.
 */
export class StoryExportError extends Error {
    readonly reason: 'fonts' | 'format' | 'canvas' | 'image' | 'codec';

    constructor(reason: StoryExportError['reason'], message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'StoryExportError';
        this.reason = reason;
    }
}

/** The parts of a font set the wait uses: the page's `document.fonts`, or a worker's `self.fonts`. */
export interface ExportFontSet {
    load(font: string, text?: string): Promise<readonly ExportFontFace[]>;
}

/** The parts of a loaded face the wait reads. */
export interface ExportFontFace {
    readonly status: string;
    readonly weight: string;
}

/** The font set of the page, or of the worker the export runs in. */
function exportFontSet(): ExportFontSet {
    if (typeof document !== 'undefined') return document.fonts;
    const scope: unknown = globalThis;
    if (typeof scope === 'object' && scope !== null && 'fonts' in scope) {
        const fonts: unknown = scope.fonts;
        if (typeof fonts === 'object' && fonts !== null && 'load' in fonts && typeof fonts.load === 'function')
            return fonts as ExportFontSet;
    }
    throw new StoryExportError('fonts', 'An export needs a font set to load its faces from: run it in a page or a worker');
}

/** The weights a face's `weight` descriptor covers: "400", "bold", "100 900" (a variable face). */
function weightRange(descriptor: string): { low: number; high: number } {
    const words = descriptor
        .trim()
        .split(/\s+/)
        .map((word) => (word === 'normal' ? 400 : word === 'bold' ? 700 : Number(word)));
    if (words.length === 0 || words.length > 2 || words.some((weight) => !Number.isFinite(weight)))
        throw new Error(`A face's weight is "${descriptor}", which is not a weight or a range of weights`);
    return { low: Math.min(...words), high: Math.max(...words) };
}

/**
 * Loads every face an export draws with, waiting until each is ready. Throws a `StoryExportError` naming each face the
 * font set has no face for, or whose face failed to load: a face is the family at a weight its faces cover, so a bold
 * the browser would make by thickening the regular face counts as missing. A face installed on the machine but not in
 * the font set (no `@font-face` or `FontFace` for it) counts as missing too: the font set cannot tell which of its
 * weights the machine has.
 */
export async function loadStoryFonts(
    fonts: ExportFontSet = exportFontSet(),
    faces: readonly StoryFontFace[] = STORY_EXPORT_FACES
): Promise<void> {
    const missing: string[] = [];
    await Promise.all(
        faces.map(async ({ family, weight }) => {
            const found = await fonts.load(`${weight} 16px "${family}"`);
            const covered = found.some((face) => {
                if (face.status !== 'loaded') return false;
                const range = weightRange(face.weight);
                return weight >= range.low && weight <= range.high;
            });
            if (!covered) missing.push(`${family} ${weight}`);
        })
    );
    if (missing.length === 0) {
        // Widths measured before the faces were in, in a fallback, are wrong now.
        forgetTextWidths();
        return;
    }
    missing.sort();
    throw new StoryExportError(
        'fonts',
        `A story is exported only in its own faces, and these are not loaded: ${missing.join(', ')}. Load them with @font-face or FontFace before exporting.`
    );
}
