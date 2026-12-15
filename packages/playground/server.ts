/** The playground's port unless TAPEPLOT_PLAYGROUND_PORT names another. */
const DEFAULT_PLAYGROUND_PORT = 8090;

/**
 * The port named by `TAPEPLOT_PLAYGROUND_PORT`, or the usual one. A second checkout of this repository (a git
 * worktree, say) sets it so that its dev server and its browser tests do not meet the first checkout's: the browser
 * tests reuse whatever server answers at the playground's address, and would otherwise test the other checkout's code.
 */
function playgroundPort(): number {
    const named = process.env.TAPEPLOT_PLAYGROUND_PORT;
    if (named === undefined || named === '') return DEFAULT_PLAYGROUND_PORT;
    const port = Number(named);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error(`TAPEPLOT_PLAYGROUND_PORT must be a whole number from 1024 to 65535, and is "${named}"`);
    }
    return port;
}

/** The playground's dev server (`bun run dev` at the repository root). */
export const PLAYGROUND_PORT = playgroundPort();
export const PLAYGROUND_URL = `http://localhost:${PLAYGROUND_PORT}`;
