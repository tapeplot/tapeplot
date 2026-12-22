import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/*
 * The tests of the page and of the components need page globals and a stand-in for React Native, which would leak into every other
 * test file, since Bun runs them in one process. So each file under apart/ runs in a child process of its own.
 */

const apart = fileURLToPath(new URL('./apart/', import.meta.url));
const files = readdirSync(apart).filter((name) => /\.(page|native)\.tsx?$/.test(name));

test('there are tests of the page and of the components', () => {
    expect(files.filter((name) => name.includes('.page.')).length).toBeGreaterThanOrEqual(2);
    expect(files.filter((name) => name.includes('.native.')).length).toBeGreaterThanOrEqual(3);
});

describe('apart', () => {
    for (const file of files)
        test(
            file,
            () => {
                const setup = file.includes('.page.') ? 'pageSetup.ts' : 'nativeSetup.tsx';
                const { status, stdout, stderr } = spawnSync(process.execPath, ['test', '--preload', apart + setup, apart + file], {
                    encoding: 'utf8',
                    timeout: 120_000
                });
                if (status !== 0) throw new Error(`${file} failed:\n${stdout}${stderr}`);
                expect(stdout + stderr).toMatch(/ 0 fail/);
            },
            120_000
        );
});
