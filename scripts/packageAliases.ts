import path from 'node:path';
import type { Alias } from 'vite';
import { libraryPackages, runsInReactNative } from './libraryPackages.ts';

/** A string matched literally inside a regular expression. */
function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Vite's aliases from every entry point of every library package a page can use (`@tapeplot/core`,
 * `@tapeplot/core/internal`, …) to its source, read from the packages' manifests, so that the pages Vite serves and builds in this repository use the
 * sources with no build step. Each name matches exactly: a plain string would also take `@tapeplot/core/internal` for
 * `@tapeplot/core` followed by `/internal`. Shared by every Vite configuration here, so none keeps a copy of the list.
 */
export function packageAliases(): Alias[] {
    return libraryPackages()
        .filter((library) => !runsInReactNative(library))
        .flatMap((library) =>
            library.manifest.entries.map((entry) => ({
                find: new RegExp(`^${escapeRegExp(entry.specifier)}$`),
                replacement: path.join(library.dir, 'src', `${entry.stem}.ts`)
            }))
        );
}
