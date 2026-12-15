import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { PLAYGROUND_PORT, PLAYGROUND_URL } from './server';

// For scripts that drive the playground's pages from outside a Playwright test: the benchmark and the Android check.

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../..');

/** Whether a dev server already answers at the playground's address. A refused connection means none does. */
async function playgroundServing(): Promise<boolean> {
    try {
        await fetch(PLAYGROUND_URL);
        return true;
    } catch (error) {
        if (error instanceof TypeError && 'code' in error && error.code === 'ECONNREFUSED') return false;
        throw error;
    }
}

/** Starts the playground's dev server unless one is running, and returns the one it started, to be closed when the run ends. */
export async function startPlaygroundUnlessRunning(): Promise<ViteDevServer | null> {
    if (await playgroundServing()) return null;
    const server = await createServer({
        root: REPOSITORY_ROOT,
        configFile: path.join(REPOSITORY_ROOT, 'vite.config.ts'),
        logLevel: 'warn'
    });
    await server.listen(PLAYGROUND_PORT);
    return server;
}
