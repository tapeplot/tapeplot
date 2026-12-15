import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { packageAliases } from '../../scripts/packageAliases.ts';
import { REPOSITORY_DIR, SITE_DEV_PORT, SITE_DIR, SITE_DIST, SITE_PAGES } from './paths.ts';

// The site at tapeplot.dev: `bun run site:dev` serves it, `bun run site:build` writes it as static files to dist/.

/**
 * Puts the shared parts of the pages in place: `<!--#include name-->` becomes partials/name.html, before Vite reads the
 * page, so the style sheet a partial links is built as any other. A name without a partial is an error.
 */
function includePartials(): Plugin {
    return {
        name: 'tapeplot-site-partials',
        transformIndexHtml: {
            order: 'pre',
            handler: (html) =>
                html.replace(/<!--#include ([a-z]+)-->/g, (_, name: string) =>
                    readFileSync(path.join(SITE_DIR, 'partials', `${name}.html`), 'utf8')
                )
        }
    };
}

export default defineConfig({
    root: SITE_DIR,
    resolve: { alias: packageAliases() },
    plugins: [includePartials()],
    server: {
        port: SITE_DEV_PORT,
        strictPort: true,
        open: false,
        // The packages' sources and the examples' generators are outside the site's folder.
        fs: { allow: [REPOSITORY_DIR] }
    },
    build: {
        outDir: SITE_DIST,
        emptyOutDir: true,
        // Every built script and style sheet is under /assets/ with a hash in its name; _headers caches only those for long.
        assetsDir: 'assets',
        rollupOptions: { input: SITE_PAGES }
    }
});
