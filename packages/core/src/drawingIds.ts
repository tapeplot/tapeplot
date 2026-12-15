/**
 * Unique drawing ids, so a host that merges documents edited in several tabs, devices or editors can take one id for
 * one drawing. An id is `DRAWING_ID_PREFIX` and `DRAWING_ID_RANDOM_LENGTH` characters drawn from 32 lowercase letters
 * and digits by Web Crypto (`crypto.getRandomValues`): 100 random bits, 23 ASCII characters in all. The prefix keeps
 * the ids apart from numbered ids such as `d1`, which are unique only within one editor.
 *
 * Where Web Crypto is absent (a React Native host without a polyfill), `newDrawingId` throws rather than make an id
 * that might repeat; such a host passes its own generator to the editor (`DrawingEditorOptions.newId`).
 */

export const DRAWING_ID_PREFIX = 'tp-';
export const DRAWING_ID_RANDOM_LENGTH = 20;

/** 32 characters, so each random byte gives one without bias (256 is a multiple of 32). */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Web Crypto's `getRandomValues`, the one part of it used here. */
interface RandomValues {
    getRandomValues(array: Uint8Array): Uint8Array;
}

const isRandomValues = (value: unknown): value is RandomValues =>
    typeof value === 'object' && value !== null && 'getRandomValues' in value && typeof value.getRandomValues === 'function';

/** The platform's Web Crypto; throws where there is none. */
function webCrypto(): RandomValues {
    // Read from `globalThis`, as the core is compiled without the DOM library, which is where `crypto` is declared.
    const crypto: unknown = Reflect.get(globalThis, 'crypto');
    if (!isRandomValues(crypto)) {
        throw new Error(
            'Drawing ids need Web Crypto (globalThis.crypto.getRandomValues), which this platform does not have; ' +
                'pass the drawing editor a newId generator of your own'
        );
    }
    return crypto;
}

/** A new drawing id, unlike any other made anywhere (see above). Throws where Web Crypto is absent. */
export function newDrawingId(): string {
    const bytes = webCrypto().getRandomValues(new Uint8Array(DRAWING_ID_RANDOM_LENGTH));
    let id = DRAWING_ID_PREFIX;
    for (const byte of bytes) id += ALPHABET.charAt(byte & 31);
    return id;
}

/** Whether `id` is a numbered id, `d` and digits, unique only within one editor. */
export const isNumberedDrawingId = (id: string): boolean => /^d\d+$/.test(id);
