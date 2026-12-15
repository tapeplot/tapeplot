import type { Unsubscribe } from '@tapeplot/core';

/**
 * Text on a canvas is drawn in whatever font is there at the time, and nothing redraws it when a web font
 * arrives later, so text measured or drawn before then is in a fallback font. A font set reports `loading`
 * when it starts loading fonts and `loadingdone` when they have finished, and resolves its `ready` promise then.
 */

/** The parts of a font set that following its loads needs. */
export interface FontLoadEvents extends EventTarget {
    /** Resolves once the fonts being loaded have finished loading. */
    readonly ready: Promise<unknown>;
}

/**
 * The font set text is drawn with: the page's, or in a worker the worker's own, which is separate from its
 * page's. Null where there is none: on a server, or where the CSS Font Loading API is missing. `scope` is the
 * global scope, given only by tests.
 */
export function pageFonts(scope: object = globalThis): FontLoadEvents | null {
    if (typeof document !== 'undefined' && 'fonts' in document) return document.fonts;
    return 'fonts' in scope && isFontLoadEvents(scope.fonts) ? scope.fonts : null;
}

function isFontLoadEvents(value: unknown): value is FontLoadEvents {
    return value instanceof EventTarget && 'ready' in value && value.ready instanceof Promise;
}

/**
 * Calls `loaded` whenever `fonts` finishes loading fonts. Returns the function that stops listening, which
 * does nothing when there was no font set to listen to.
 *
 * WebKit reports `loading` but never `loadingdone` (measured in Playwright's WebKit 27.2, for a font from a URL
 * given to `FontFace` or to CSS), so a load that starts is also followed to the `ready` promise. Chrome and
 * Firefox report both, and `loaded` then runs twice for one load, which costs one more measure; Firefox reports
 * only `loadingdone` for a font from `local()`, so neither event can be left out.
 */
export function onFontsLoaded(loaded: () => void, fonts: FontLoadEvents | null = pageFonts()): Unsubscribe {
    if (!fonts) return () => {};
    let listening = true;
    const followLoad = (): void => {
        void fonts.ready.then(() => {
            if (listening) loaded();
        });
    };
    fonts.addEventListener('loading', followLoad);
    fonts.addEventListener('loadingdone', loaded);
    return () => {
        listening = false;
        fonts.removeEventListener('loading', followLoad);
        fonts.removeEventListener('loadingdone', loaded);
    };
}
