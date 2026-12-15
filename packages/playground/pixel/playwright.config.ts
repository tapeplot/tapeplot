import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { PLAYGROUND_URL } from '../server';

// Pixel-diff harness: screenshots of chart pages compared with stored baselines.
//   bun run pixels           compare with the baselines
//   bun run pixels:update    accept the current rendering as the new baselines
// Text rendering differs between machines, so baselines are only comparable on the machine that made them.

export default defineConfig({
    testDir: import.meta.dirname,
    testMatch: '*.pw.ts',
    snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
    outputDir: path.join(import.meta.dirname, 'test-results'),
    reporter: 'list',
    workers: 1,
    fullyParallel: false,
    use: {
        baseURL: PLAYGROUND_URL,
        // The Chrome already installed, so no browser download is needed.
        channel: 'chrome',
        launchOptions: {
            // Chrome normally draws a 2D canvas on the graphics processor, and that gives one of two
            // slightly different results from run to run (measured: 18 against 12 in 30 loads of one
            // page). Drawn in software every run is identical, which an exact comparison needs.
            args: ['--disable-accelerated-2d-canvas']
        },
        viewport: { width: 1700, height: 900 },
        deviceScaleFactor: 1
    },
    expect: {
        // Exact comparison: `threshold` is the color difference a pixel may have before it counts,
        // and its default would let small color changes through.
        toHaveScreenshot: { maxDiffPixels: 0, threshold: 0, animations: 'disabled', caret: 'hide' }
    },
    webServer: {
        // The playground's own dev server, started from the repository root unless one is already running.
        command: 'bun run dev',
        cwd: path.resolve(import.meta.dirname, '../../..'),
        // A page rather than the root, which has no index.html and so answers 404, which Playwright reads as not ready.
        url: `${PLAYGROUND_URL}/packages/playground/pixel/panes.html`,
        reuseExistingServer: true
    }
});
