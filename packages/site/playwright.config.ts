import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { REPOSITORY_DIR, SITE_DIR, SITE_TEST_PORT } from './paths.ts';

// The site's browser test (`bun run site:browser`): the built site, served with its `_headers`, in the installed Chrome.
// It builds the site first, and always starts its own server, so it never tests another checkout's build.

export default defineConfig({
    testDir: SITE_DIR,
    testMatch: '*.pw.ts',
    outputDir: path.join(SITE_DIR, 'test-results'),
    reporter: 'list',
    workers: 1,
    fullyParallel: false,
    use: {
        baseURL: `http://localhost:${SITE_TEST_PORT}`,
        // The Chrome already installed, so no browser download is needed.
        channel: 'chrome'
    },
    webServer: {
        command: 'bun run site:build && bun packages/site/scripts/serveDist.ts',
        cwd: REPOSITORY_DIR,
        url: `http://localhost:${SITE_TEST_PORT}/`,
        reuseExistingServer: false,
        timeout: 120_000
    }
});
