import type { ChartFont } from '../src/protocol';

/** The faces the app gave the page last. */
let loaded: FontFace[] = [];

/** Puts the app's fonts in the page in place of those it gave before. Rejects, keeping the old ones, when one is not a font. */
export async function loadFonts(faces: readonly ChartFont[]): Promise<void> {
    const next = await Promise.all(
        faces.map(async ({ family, weight, data }) => {
            const face = new FontFace(family, bytesOf(data, family), { weight });
            try {
                return await face.load();
            } catch (error) {
                throw new Error(
                    `The font "${family}" (${weight}) could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
                    {
                        cause: error
                    }
                );
            }
        })
    );
    for (const face of loaded) document.fonts.delete(face);
    for (const face of next) document.fonts.add(face);
    loaded = next;
}

function bytesOf(base64: string, family: string): ArrayBuffer {
    let binary: string;
    try {
        binary = atob(base64);
    } catch (error) {
        throw new Error(`The font "${family}" is not given in base64`, { cause: error });
    }
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}
