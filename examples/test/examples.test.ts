import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/*
 * Proves the examples the documentation includes: each compiles under the packages' strict settings, and each runs.
 * The page globals an example needs (window, document, a canvas) would leak into every other test file in the
 * repository, since Bun runs them in one process, so each file of runs below goes in a child process of its own
 * with page.ts preloaded, as @tapeplot/react's DOM tests do.
 */

const here = fileURLToPath(new URL('./', import.meta.url));
const examples = fileURLToPath(new URL('../', import.meta.url));
const files = readdirSync(here).filter((name) => name.endsWith('.dom.tsx'));

function run(args: string[]): { status: number | null; output: string } {
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90_000 });
    return { status: result.status, output: result.stdout + result.stderr };
}

describe('the examples', () => {
    test('compile under the packages’ strict settings', () => {
        const { status, output } = run(['check', '-p', `${examples}tsconfig.json`]);
        if (status !== 0) throw new Error(`The examples do not type-check:\n${output}`);
        expect(output).toContain('No type errors');
    }, 90_000);

    test('have their runs where this runner looks', () => {
        expect(files.sort()).toEqual(['gettingStarted.dom.tsx', 'guides.dom.tsx', 'quickStart.dom.tsx']);
    });

    for (const file of files) {
        test(`run: ${file}`, () => {
            const { status, output } = run(['test', '--preload', `${here}page.ts`, `${here}${file}`]);
            if (status !== 0) throw new Error(`${file} failed:\n${output}`);
            expect(output).toMatch(/ 0 fail/);
        }, 90_000);
    }
});
