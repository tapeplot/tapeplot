import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/*
 * The binding tests need page globals (window, document, MutationObserver) that would leak into every other
 * test file in the repository, since Bun runs them in one process. So each file under dom/ runs in a child
 * process of its own: the DOM tests with happy-dom preloaded, the server test without it.
 */

const dom = fileURLToPath(new URL('./dom/', import.meta.url));
const setup = `${dom}setup.ts`;
const files = readdirSync(dom).filter((name) => name.endsWith('.dom.tsx'));

function run(file: string, preload: boolean): { status: number | null; output: string } {
    const result = spawnSync(process.execPath, ['test', ...(preload ? ['--preload', setup] : []), `${dom}${file}`], {
        encoding: 'utf8',
        timeout: 60_000
    });
    return { status: result.status, output: result.stdout + result.stderr };
}

describe('@tapeplot/react', () => {
    test('has its tests where this runner looks', () => {
        expect(files).toContain('server.dom.tsx');
        expect(files.length).toBeGreaterThanOrEqual(6);
    });

    for (const file of files) {
        test(
            file,
            () => {
                const { status, output } = run(file, file !== 'server.dom.tsx');
                if (status !== 0) throw new Error(`${file} failed:\n${output}`);
                expect(output).toMatch(/ 0 fail/);
            },
            60_000
        );
    }
});
