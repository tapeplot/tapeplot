import { describe, expect, test } from 'bun:test';
import path from 'node:path';

// Each file in this directory breaks one boundary rule on purpose (or, for the one control,
// obeys it). These tests prove the rules are wired up: a rule that stopped firing would
// let a real violation through without anyone noticing.

const repoRoot = path.resolve(import.meta.dir, '../..');
const fixturesDir = path.relative(repoRoot, import.meta.dir);

async function run(command: string[]): Promise<{ exitCode: number; output: string }> {
    const child = Bun.spawn(command, { cwd: repoRoot, stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited
    ]);
    return { exitCode, output: stdout + stderr };
}

interface LintDiagnostic {
    filename: string;
    code: string;
    message: string;
}

// One fixture for each pattern of each package's override, so every rule that is written down is proven to fire.
const mustFailLint: Record<string, string> = {
    'core/importsReact.ts': "'react'",
    'core/importsWebPackage.ts': "'@tapeplot/web'",
    'core/importsSiblingSource.ts': "'../../web/src/renderer/canvasViewport'",
    'web/importsReact.ts': "'react'",
    'web/importsReactPackage.ts': "'@tapeplot/react'",
    'web/importsSiblingSource.ts': "'../../core/src/priceFormat'",
    'react/importsNativePackage.ts': "'@tapeplot/react-native'",
    'react/importsSiblingSource.ts': "'../../web/src/renderer/canvasViewport'",
    'react-native/importsWebAtRunTime.ts': "'@tapeplot/web'",
    'react-native/importsReactPackage.ts': "'@tapeplot/react'",
    'react-native/importsPage.ts': "'../../react-native/page/chartPage'",
    'react-native/importsSiblingSource.ts': "'../../web/src/renderer/canvasViewport'",
    'react-native-page/importsReactNative.ts': "'react-native'",
    'react-native-page/importsSiblingSource.ts': "'../../web/src/renderer/canvasViewport'"
};

describe('Tapeplot package boundaries', () => {
    test('lint rejects every forbidden import and nothing else', async () => {
        const { output } = await run(['bunx', 'oxlint', '--disable-nested-config', '--format', 'json', fixturesDir]);
        const report = JSON.parse(output) as { diagnostics: LintDiagnostic[]; number_of_files: number };
        const restricted = report.diagnostics.filter((diagnostic) => diagnostic.code === 'eslint(no-restricted-imports)');
        const flagged = new Map(
            restricted.map((diagnostic) => [
                path.relative(import.meta.dir, path.resolve(repoRoot, diagnostic.filename)),
                diagnostic.message
            ])
        );

        for (const [file, importName] of Object.entries(mustFailLint)) {
            expect(flagged.get(file), `${file} should be rejected`).toContain(importName);
        }
        // Each kind of bindings may import its own React and the Tapeplot packages below it, and the fixtures that use the DOM
        // have no imports.
        expect([...flagged.keys()].sort()).toEqual(Object.keys(mustFailLint).sort());
        expect(report.number_of_files).toBeGreaterThanOrEqual(Object.keys(mustFailLint).length + 4);
        // React Native has no DOM either, but the types of the canvas renderer name it, so lint is what refuses its globals there.
        const globals = report.diagnostics.filter((diagnostic) => diagnostic.code === 'eslint(no-restricted-globals)');
        expect(globals.map(({ filename }) => path.basename(path.dirname(filename)) + '/' + path.basename(filename))).toEqual([
            'react-native/usesDom.ts'
        ]);
    }, 60_000);

    test('the core does not compile code that uses the DOM', async () => {
        const { exitCode, output } = await run(['bun', 'check', '-p', path.join(fixturesDir, 'tsconfig.core.json')]);
        expect(exitCode).not.toBe(0);
        expect(output).toContain('usesDom.ts');
        expect(output).toContain('window');
    }, 60_000);
});
