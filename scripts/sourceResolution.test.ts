import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createServer } from 'vite';
import { libraryPackages, REPOSITORY_ROOT } from './libraryPackages.ts';

/*
 * Inside this repository the packages are used as source, with no build step: Bun (the tests, the benchmark's runner)
 * through the `paths` of the nearest tsconfig, and Vite (the playground, the pixel tests, the benchmark's pages)
 * through the aliases in vite.config.ts. Each package's manifest also points at dist/ for an installed copy; this test
 * fails if any of those tools ever starts reading dist/ instead, which would hide source changes behind a stale build.
 */

/** Every entry point of every package (`@tapeplot/core`, `@tapeplot/core/internal`, …) and the source it is. */
const entries = libraryPackages().flatMap((library) =>
    library.manifest.entries.map((entry) => ({ specifier: entry.specifier, source: path.join(library.dir, `src/${entry.stem}.ts`) }))
);

/** Folders whose files import the packages by name. */
const IMPORTERS = [
    'examples',
    'packages/core/test',
    'packages/web/src',
    'packages/web/test',
    'packages/react/src',
    'packages/react/test/dom',
    'packages/playground/pixel',
    'packages/playground/bench',
    'packages/playground/fixtures'
];

describe('the packages resolve to their sources inside the repository', () => {
    for (const importer of IMPORTERS) {
        test(`under Bun, from ${importer}`, () => {
            const from = path.join(REPOSITORY_ROOT, importer, 'importer.ts');
            for (const { specifier, source } of entries) expect(Bun.resolveSync(specifier, from)).toBe(source);
        });
    }

    test('under Vite, with the playground configuration', async () => {
        const server = await createServer({
            configFile: path.join(REPOSITORY_ROOT, 'vite.config.ts'),
            logLevel: 'silent',
            server: { middlewareMode: true, ws: false }
        });
        try {
            const importer = path.join(REPOSITORY_ROOT, 'packages/playground/pixel/renderer.ts');
            for (const { specifier, source } of entries) {
                const resolved = await server.environments.client.pluginContainer.resolveId(specifier, importer);
                expect(resolved?.id).toBe(source);
            }
        } finally {
            await server.close();
        }
    });
});
