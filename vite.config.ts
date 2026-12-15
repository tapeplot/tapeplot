import { defineConfig } from 'vite';
import { PLAYGROUND_PORT } from './packages/playground/server.ts';
import { packageAliases } from './scripts/packageAliases.ts';

// Serves the playground: the pixel-diff pages under /packages/playground/pixel/ and the benchmark under
// /packages/playground/bench/. The packages are served as source, so a change shows on the next reload.

export default defineConfig({
    resolve: {
        // Each package's entries to their sources, as packages/tsconfig.base.json `paths` map them.
        alias: packageAliases()
    },

    server: {
        port: PLAYGROUND_PORT,
        strictPort: true,
        open: false
    }
});
