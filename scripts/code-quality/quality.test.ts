import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSource } from './analyze.ts';
import { compileMatchers, exceptionsForFile, loadConfig, resolveLimits } from './config.ts';
import { evaluateMetrics } from './evaluate.ts';
import { runSync } from './files.ts';
import { CHAINED_HOOK_MARKER, HOOK_MARKER, installPrePushHook } from './hook.ts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CLI_PATH = path.join(REPO_ROOT, 'scripts', 'code-quality', 'cli.ts');

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        rmSync(dir, { recursive: true, force: true });
    }
});

const TEST_QUALITY_CONFIG = {
    extensions: ['.ts', '.tsx'],
    ignorePatterns: ['**/node_modules/**', '**/dist/**', 'packages/boundary-fixtures/**'],
    configFiles: ['code-quality.json', '.oxlintrc.json', '.oxfmtrc.json', 'scripts/code-quality/**'],
    profiles: {
        general: {
            maxFileLines: 40,
            maxFileBytes: 4096,
            maxFunctionLines: 25,
            maxParams: 5,
            maxDepth: 3,
            maxComplexity: 6,
            maxClassLines: 40,
            maxClassMethods: 10,
            combinedFunction: { minLines: 20, minComplexity: 5 },
            maxLineWidth: null
        },
        ui: {
            match: ['packages/react/**'],
            maxFileLines: 30,
            maxFileBytes: 4096,
            maxComponentLines: 25,
            maxHookLines: 20,
            maxFunctionLines: 20,
            maxParams: 4,
            maxDepth: 3,
            maxComplexity: 5,
            maxClassLines: 40,
            maxClassMethods: 10,
            combinedFunction: { minLines: 20, minComplexity: 5 },
            maxLineWidth: 80
        }
    },
    testOverrides: {
        match: ['**/test/**', '**/*.test.*'],
        fileLinesMultiplier: 2,
        fileBytesMultiplier: 2,
        functionLinesMultiplier: 2,
        disableMaxLineWidth: true
    }
};

const TEST_OXLINT_CONFIG = {
    plugins: ['eslint', 'typescript'],
    categories: { correctness: 'off' },
    rules: {
        'no-var': 'error',
        'no-debugger': 'error'
    }
};

const TEST_OXFMT_CONFIG = {
    singleQuote: true,
    tabWidth: 4,
    semi: true,
    printWidth: 140,
    trailingComma: 'none'
};

function git(cwd: string, args: string[]) {
    return runSync(['git', ...args], cwd, {
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Tapeplot Test',
            GIT_AUTHOR_EMAIL: 'test@tapeplot.invalid',
            GIT_COMMITTER_NAME: 'Tapeplot Test',
            GIT_COMMITTER_EMAIL: 'test@tapeplot.invalid'
        }
    });
}

function mustGit(cwd: string, args: string[]): string {
    const res = git(cwd, args);
    if (res.exitCode !== 0) {
        throw new Error(`git ${args.join(' ')} failed (${res.exitCode}): ${res.stdout}\n${res.stderr}`);
    }
    return res.stdout.trim();
}

function commitAll(cwd: string, message: string): string {
    mustGit(cwd, ['add', '-A']);
    mustGit(cwd, ['-c', 'commit.gpgsign=false', 'commit', '-m', message]);
    return mustGit(cwd, ['rev-parse', 'HEAD']);
}

interface TestRepo {
    readonly workDir: string;
    readonly bareDir: string;
}

function createRepoWithRemote(installHook = true): TestRepo {
    const root = makeTempDir('tapeplot-quality-test-');
    const bareDir = path.join(root, 'remote.git');
    const workDir = path.join(root, 'work');
    mkdirSync(bareDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });

    mustGit(bareDir, ['init', '--bare', '--initial-branch=main']);
    mustGit(workDir, ['init', '--initial-branch=main']);
    mustGit(workDir, ['remote', 'add', 'origin', bareDir]);
    mustGit(workDir, ['config', 'user.name', 'Tapeplot Test']);
    mustGit(workDir, ['config', 'user.email', 'test@tapeplot.invalid']);

    writeFileSync(path.join(workDir, '.gitignore'), 'node_modules\nscripts/code-quality\n');
    writeFileSync(path.join(workDir, 'code-quality.json'), `${JSON.stringify(TEST_QUALITY_CONFIG, null, 4)}\n`);
    writeFileSync(path.join(workDir, '.oxlintrc.json'), `${JSON.stringify(TEST_OXLINT_CONFIG, null, 4)}\n`);
    writeFileSync(path.join(workDir, '.oxfmtrc.json'), `${JSON.stringify(TEST_OXFMT_CONFIG, null, 4)}\n`);
    mkdirSync(path.join(workDir, 'src'), { recursive: true });
    writeFileSync(path.join(workDir, 'src', 'clean.ts'), 'export function add(a: number, b: number): number {\n    return a + b;\n}\n');
    mkdirSync(path.join(workDir, 'scripts'), { recursive: true });
    symlinkSync(path.join(REPO_ROOT, 'scripts', 'code-quality'), path.join(workDir, 'scripts', 'code-quality'), 'dir');
    symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(workDir, 'node_modules'), 'dir');

    commitAll(workDir, 'initial commit');
    mustGit(workDir, ['push', '-u', 'origin', 'main']);

    if (installHook) {
        const installed = installPrePushHook(workDir);
        expect(installed.status).toBe('installed');
    }
    return { workDir, bareDir };
}

function makeComplexSource(): string {
    return [
        'export function branchy(x: number): number {',
        '    if (x === 1) return 1;',
        '    if (x === 2) return 2;',
        '    if (x === 3) return 3;',
        '    if (x === 4) return 4;',
        '    if (x === 5) return 5;',
        '    if (x === 6) return 6;',
        '    return 0;',
        '}',
        ''
    ].join('\n');
}

function makeOversizedSource(lineCount: number): string {
    const lines: string[] = [];
    for (let i = 0; i < lineCount; i += 1) lines.push(`export const VALUE_${i} = ${i};`);
    lines.push('');
    return lines.join('\n');
}

describe('pre-push hook installer', () => {
    test('is idempotent when run twice in a standard repo', () => {
        const dir = makeTempDir('tapeplot-hook-idempotent-');
        mustGit(dir, ['init', '--initial-branch=main']);

        const first = installPrePushHook(dir);
        expect(first.status).toBe('installed');
        expect(existsSync(first.hookPath)).toBe(true);
        const contentAfterFirst = readFileSync(first.hookPath, 'utf8');
        expect(contentAfterFirst).toContain(HOOK_MARKER);

        const second = installPrePushHook(dir);
        expect(second.status).toBe('updated');
        expect(readFileSync(second.hookPath, 'utf8')).toBe(contentAfterFirst);
    });

    test('preserves custom core.hooksPath without modifying config or hook files and exits non-zero', () => {
        const dir = makeTempDir('tapeplot-hook-custom-path-');
        mustGit(dir, ['init', '--initial-branch=main']);
        const customDir = path.join(dir, '.custom-hooks');
        mkdirSync(customDir, { recursive: true });
        const customHook = path.join(customDir, 'pre-push');
        const original = '#!/bin/sh\necho custom-hooks-path\n';
        writeFileSync(customHook, original, { mode: 0o755 });
        chmodSync(customHook, 0o755);
        mustGit(dir, ['config', 'core.hooksPath', '.custom-hooks']);

        const defaultCli = runSync(['bun', CLI_PATH, 'install-hook'], dir);
        expect(defaultCli.exitCode).toBe(1);
        expect(defaultCli.stderr).toContain('core.hooksPath');
        expect(defaultCli.stderr).toContain('mktemp');

        const chainCli = runSync(['bun', CLI_PATH, 'install-hook', '--chain'], dir);
        expect(chainCli.exitCode).toBe(1);
        expect(mustGit(dir, ['config', '--get', 'core.hooksPath'])).toBe('.custom-hooks');
        expect(readFileSync(customHook, 'utf8')).toBe(original);
    });

    test('default install preserves an unmanaged pre-push hook and exits non-zero with chaining instructions', () => {
        const dir = makeTempDir('tapeplot-hook-existing-');
        mustGit(dir, ['init', '--initial-branch=main']);
        const hookPath = path.join(dir, '.git', 'hooks', 'pre-push');
        mkdirSync(path.dirname(hookPath), { recursive: true });
        const original = '#!/bin/sh\necho keep-my-custom-hook\n';
        writeFileSync(hookPath, original, { mode: 0o750 });
        chmodSync(hookPath, 0o750);

        const cliRes = runSync(['bun', CLI_PATH, 'install-hook'], dir);
        expect(cliRes.exitCode).toBe(1);
        expect(cliRes.stderr).toContain('-- --chain');
        expect(cliRes.stderr).toContain('mktemp');
        expect(readFileSync(hookPath, 'utf8')).toBe(original);
        expect(statSync(hookPath).mode & 0o777).toBe(0o750);
    });

    test('--chain preserves permissions, refuses if pre-push.local exists, and is idempotent across repeats', () => {
        const dir = makeTempDir('tapeplot-hook-chain-');
        mustGit(dir, ['init', '--initial-branch=main']);
        const hooksDir = path.join(dir, '.git', 'hooks');
        const hookPath = path.join(hooksDir, 'pre-push');
        const localPath = path.join(hooksDir, 'pre-push.local');
        mkdirSync(hooksDir, { recursive: true });
        const original = '#!/bin/sh\necho custom-hook\n';
        writeFileSync(hookPath, original, { mode: 0o750 });
        chmodSync(hookPath, 0o750);

        const chained = runSync(['bun', CLI_PATH, 'install-hook', '--chain'], dir);
        expect(chained.exitCode).toBe(0);
        expect(readFileSync(localPath, 'utf8')).toBe(original);
        expect(statSync(localPath).mode & 0o777).toBe(0o750);
        const wrapper = readFileSync(hookPath, 'utf8');
        expect(wrapper).toContain(HOOK_MARKER);
        expect(wrapper).toContain(CHAINED_HOOK_MARKER);

        const repeatDefault = runSync(['bun', CLI_PATH, 'install-hook'], dir);
        expect(repeatDefault.exitCode).toBe(0);
        expect(readFileSync(hookPath, 'utf8')).toBe(wrapper);
        expect(readFileSync(localPath, 'utf8')).toBe(original);

        const repeatChain = runSync(['bun', CLI_PATH, 'install-hook', '--chain'], dir);
        expect(repeatChain.exitCode).toBe(0);
        expect(readFileSync(hookPath, 'utf8')).toBe(wrapper);

        // Refuses to overwrite an already-existing pre-push.local when an unmanaged hook is present.
        const unmanaged = '#!/bin/sh\necho another-unmanaged\n';
        writeFileSync(hookPath, unmanaged, { mode: 0o755 });
        const conflict = runSync(['bun', CLI_PATH, 'install-hook', '--chain'], dir);
        expect(conflict.exitCode).toBe(1);
        expect(readFileSync(hookPath, 'utf8')).toBe(unmanaged);
        expect(readFileSync(localPath, 'utf8')).toBe(original);
    });

    test('chained hook preserves multi-line push stdin newlines and args and propagates failures from either hook', () => {
        const { workDir, bareDir } = createRepoWithRemote(false);
        const hookPath = path.join(workDir, '.git', 'hooks', 'pre-push');
        const logDir = makeTempDir('tapeplot-chain-log-');
        const argsLog = path.join(logDir, 'args.txt');
        const stdinLog = path.join(logDir, 'stdin.txt');
        const failFlag = path.join(logDir, 'fail.flag');

        const customHook = [
            '#!/bin/sh',
            'set -eu',
            `printf '%s|%s\\n' "$1" "$2" > "${argsLog}"`,
            `cat > "${stdinLog}"`,
            `if [ -f "${failFlag}" ]; then exit 7; fi`,
            ''
        ].join('\n');
        writeFileSync(hookPath, customHook, { mode: 0o755 });
        chmodSync(hookPath, 0o755);

        expect(runSync(['bun', CLI_PATH, 'install-hook', '--chain'], workDir).exitCode).toBe(0);

        // Multi-ref valid push: verifies exact args and byte-for-byte multi-line stdin with trailing newline.
        mustGit(workDir, ['checkout', '-b', 'branch-a']);
        writeFileSync(path.join(workDir, 'src', 'a.ts'), 'export const A = 1;\n');
        const shaA = commitAll(workDir, 'commit a');

        mustGit(workDir, ['checkout', 'main']);
        mustGit(workDir, ['checkout', '-b', 'branch-b']);
        writeFileSync(path.join(workDir, 'src', 'b.ts'), 'export const B = 2;\n');
        const shaB = commitAll(workDir, 'commit b');

        const multiPush = git(workDir, ['push', 'origin', 'branch-a', 'branch-b']);
        expect(multiPush.exitCode).toBe(0);
        expect(readFileSync(argsLog, 'utf8')).toBe(`origin|${bareDir}\n`);
        const capturedStdin = readFileSync(stdinLog, 'utf8');
        expect(capturedStdin.endsWith('\n')).toBe(true);
        const stdinLines = capturedStdin.slice(0, -1).split('\n');
        expect(stdinLines).toHaveLength(2);
        expect(stdinLines[0]).toContain(`refs/heads/branch-a ${shaA}`);
        expect(stdinLines[1]).toContain(`refs/heads/branch-b ${shaB}`);

        // Failure propagation 1: failing custom hook blocks push and leaves remote unchanged.
        mustGit(workDir, ['checkout', 'main']);
        const mainBefore = mustGit(bareDir, ['rev-parse', 'refs/heads/main']);
        writeFileSync(path.join(workDir, 'src', 'c.ts'), 'export const C = 3;\n');
        commitAll(workDir, 'clean commit blocked by custom hook');
        writeFileSync(failFlag, 'fail\n');

        const blockedByCustom = git(workDir, ['push', 'origin', 'main']);
        expect(blockedByCustom.exitCode).not.toBe(0);
        expect(mustGit(bareDir, ['rev-parse', 'refs/heads/main'])).toBe(mainBefore);

        // Failure propagation 2: passing custom hook + Tapeplot quality violation blocks push and leaves remote unchanged.
        rmSync(failFlag, { force: true });
        writeFileSync(path.join(workDir, 'src', 'tooComplex.ts'), makeComplexSource());
        commitAll(workDir, 'violating commit blocked by tapeplot gate');

        const blockedByTapeplot = git(workDir, ['push', 'origin', 'main']);
        expect(blockedByTapeplot.exitCode).not.toBe(0);
        expect(blockedByTapeplot.stderr).toContain('[max-complexity]');
        expect(mustGit(bareDir, ['rev-parse', 'refs/heads/main'])).toBe(mainBefore);
    });
});

describe('pre-push outgoing snapshot enforcement', () => {
    test('allows valid pushes and ignores tags and branch deletions', () => {
        const { workDir } = createRepoWithRemote();
        writeFileSync(
            path.join(workDir, 'src', 'valid.ts'),
            'export function multiply(a: number, b: number): number {\n    return a * b;\n}\n'
        );
        commitAll(workDir, 'add valid helper');

        const pushMain = git(workDir, ['push', 'origin', 'main']);
        expect(pushMain.exitCode).toBe(0);

        mustGit(workDir, ['checkout', '-b', 'temp-feature']);
        writeFileSync(path.join(workDir, 'src', 'feat.ts'), 'export const READY = true;\n');
        commitAll(workDir, 'add feature file');
        expect(git(workDir, ['push', 'origin', 'temp-feature']).exitCode).toBe(0);

        mustGit(workDir, ['tag', 'v0.1.0']);
        expect(git(workDir, ['push', 'origin', 'v0.1.0']).exitCode).toBe(0);
        expect(git(workDir, ['push', 'origin', '--delete', 'temp-feature']).exitCode).toBe(0);
    });

    test('blocks oversized files and overly complex functions', () => {
        const { workDir } = createRepoWithRemote();
        writeFileSync(path.join(workDir, 'src', 'oversized.ts'), makeOversizedSource(45));
        commitAll(workDir, 'oversized file');

        const oversizedPush = git(workDir, ['push', 'origin', 'main']);
        expect(oversizedPush.exitCode).not.toBe(0);
        expect(oversizedPush.stderr).toContain('[max-file-lines]');

        mustGit(workDir, ['reset', '--hard', 'origin/main']);
        writeFileSync(path.join(workDir, 'src', 'complex.ts'), makeComplexSource());
        commitAll(workDir, 'complex function');

        const complexPush = git(workDir, ['push', 'origin', 'main']);
        expect(complexPush.exitCode).not.toBe(0);
        expect(complexPush.stderr).toContain('[max-complexity]');
    });

    test('blocks dirty-masked pushes where working tree hides a broken commit, without touching working tree', () => {
        const { workDir } = createRepoWithRemote();
        const filePath = path.join(workDir, 'src', 'masked.ts');
        writeFileSync(filePath, makeComplexSource());
        commitAll(workDir, 'commit complex function');

        // Uncommitted fix in the working tree must not mask the broken outgoing commit.
        const fixedWorkingCopy = 'export function branchy(x: number): number {\n    return x;\n}\n';
        writeFileSync(filePath, fixedWorkingCopy);

        const push = git(workDir, ['push', 'origin', 'main']);
        expect(push.exitCode).not.toBe(0);
        expect(push.stderr).toContain('[max-complexity]');
        expect(readFileSync(filePath, 'utf8')).toBe(fixedWorkingCopy);
    });

    test('allows a valid committed push even when an unrelated dirty file exists in the working tree', () => {
        const { workDir } = createRepoWithRemote();
        writeFileSync(path.join(workDir, 'src', 'clean2.ts'), 'export const VALUE = 42;\n');
        commitAll(workDir, 'clean commit');

        const dirtyPath = path.join(workDir, 'src', 'uncommitted-broken.ts');
        writeFileSync(dirtyPath, makeComplexSource());

        const push = git(workDir, ['push', 'origin', 'main']);
        expect(push.exitCode).toBe(0);
        expect(readFileSync(dirtyPath, 'utf8')).toBe(makeComplexSource());
    });

    test('blocks non-HEAD pushes and multi-ref pushes containing a violating branch', () => {
        const { workDir } = createRepoWithRemote();
        mustGit(workDir, ['checkout', '-b', 'bad-branch']);
        writeFileSync(path.join(workDir, 'src', 'bad.ts'), makeComplexSource());
        commitAll(workDir, 'commit bad branch');

        mustGit(workDir, ['checkout', 'main']);
        mustGit(workDir, ['checkout', '-b', 'good-branch']);
        writeFileSync(path.join(workDir, 'src', 'good.ts'), 'export const GOOD = 1;\n');
        commitAll(workDir, 'commit good branch');

        mustGit(workDir, ['checkout', 'main']);
        const nonHeadPush = git(workDir, ['push', 'origin', 'bad-branch']);
        expect(nonHeadPush.exitCode).not.toBe(0);
        expect(nonHeadPush.stderr).toContain('[max-complexity]');

        const multiPush = git(workDir, ['push', 'origin', 'good-branch', 'bad-branch']);
        expect(multiPush.exitCode).not.toBe(0);
        expect(multiPush.stderr).toContain('[max-complexity]');
    });

    test('re-scans the full snapshot when quality config changes', () => {
        const { workDir } = createRepoWithRemote();
        writeFileSync(path.join(workDir, 'src', 'medium.ts'), makeOversizedSource(25));
        commitAll(workDir, 'commit medium file under old limit');
        expect(git(workDir, ['push', 'origin', 'main']).exitCode).toBe(0);

        const stricter = {
            ...TEST_QUALITY_CONFIG,
            profiles: {
                ...TEST_QUALITY_CONFIG.profiles,
                general: { ...TEST_QUALITY_CONFIG.profiles.general, maxFileLines: 15 }
            }
        };
        writeFileSync(path.join(workDir, 'code-quality.json'), `${JSON.stringify(stricter, null, 4)}\n`);
        commitAll(workDir, 'tighten maxFileLines');

        const push = git(workDir, ['push', 'origin', 'main']);
        expect(push.exitCode).not.toBe(0);
        expect(push.stderr).toContain('src/medium.ts');
        expect(push.stderr).toContain('[max-file-lines]');
    });
});

describe('inventory, review, and boundary exclusions', () => {
    test('inventory exits nonzero on hard findings, ignores boundary-fixtures, and review stays nonblocking', () => {
        const { workDir } = createRepoWithRemote();
        mkdirSync(path.join(workDir, 'packages', 'boundary-fixtures', 'core'), { recursive: true });
        writeFileSync(path.join(workDir, 'packages', 'boundary-fixtures', 'core', 'ignored.ts'), makeOversizedSource(100));

        const cleanInv = runSync(['bun', CLI_PATH, 'inventory-structural'], workDir);
        expect(cleanInv.exitCode).toBe(0);
        const cleanJson = JSON.parse(cleanInv.stdout) as { findingCount: number; exceptionCount: number };
        expect(cleanJson.findingCount).toBe(0);
        expect(cleanJson.exceptionCount).toBe(0);

        writeFileSync(path.join(workDir, 'src', 'broken.ts'), makeComplexSource());

        const failInv = runSync(['bun', CLI_PATH, 'inventory-structural'], workDir);
        expect(failInv.exitCode).toBe(1);
        const failJson = JSON.parse(failInv.stdout) as { findingCount: number };
        expect(failJson.findingCount).toBeGreaterThan(0);

        const review = runSync(['bun', CLI_PATH, 'review', 'src/broken.ts'], workDir);
        expect(review.exitCode).toBe(0);
        const reviewJson = JSON.parse(review.stdout) as { nonBlocking: boolean; hardFindingCount: number };
        expect(reviewJson.nonBlocking).toBe(true);
        expect(reviewJson.hardFindingCount).toBeGreaterThan(0);

        const fullInv = runSync(['bun', CLI_PATH, 'inventory'], workDir);
        expect(fullInv.exitCode).toBe(1);
        const fullJson = JSON.parse(fullInv.stdout) as { findingCount: number; exceptionCount: number };
        expect(fullJson.findingCount).toBeGreaterThan(0);
        expect(fullJson.exceptionCount).toBe(0);

        mkdirSync(path.join(workDir, 'packages', 'react', 'src'), { recursive: true });
        writeFileSync(path.join(workDir, 'packages', 'react', 'src', 'wide.tsx'), `export const LABEL = '${'a'.repeat(90)}';\n`);
        const uiCheck = runSync(['bun', CLI_PATH, 'changed', 'packages/react/src/wide.tsx'], workDir);
        expect(uiCheck.exitCode).toBe(1);
        expect(uiCheck.stderr).toContain('[max-line-width]');
    });

    test('fails closed when oxlint binary is missing and enforces narrow exception bounds', () => {
        const { workDir } = createRepoWithRemote();
        const missingOxlint = runSync(['bun', CLI_PATH, 'changed', 'src/clean.ts'], workDir, {
            env: { ...process.env, TAPEPLOT_OXLINT_BIN: '/nonexistent/oxlint-binary' }
        });
        expect(missingOxlint.exitCode).toBe(1);
        expect(missingOxlint.stderr).toContain('refusing to skip Oxlint');

        const missingInv = runSync(['bun', CLI_PATH, 'inventory'], workDir, {
            env: { ...process.env, TAPEPLOT_OXLINT_BIN: '/nonexistent/oxlint-binary' }
        });
        expect(missingInv.exitCode).toBe(1);
        const invJson = JSON.parse(missingInv.stdout) as { scanErrorCount: number };
        expect(invJson.scanErrorCount).toBeGreaterThan(0);

        const withException = {
            ...TEST_QUALITY_CONFIG,
            exceptions: [
                {
                    file: 'src/locked.ts',
                    symbol: 'lockedApi',
                    rule: 'max-params',
                    line: 1,
                    max: 6,
                    reason: 'Locked test signature.'
                }
            ]
        };
        writeFileSync(path.join(workDir, 'code-quality.json'), `${JSON.stringify(withException, null, 4)}\n`);
        writeFileSync(
            path.join(workDir, 'src', 'locked.ts'),
            'export function lockedApi(a: number, b: number, c: number, d: number, e: number, f: number): number {\n    return a + b + c + d + e + f;\n}\n'
        );
        expect(runSync(['bun', CLI_PATH, 'check', 'src/locked.ts'], workDir).exitCode).toBe(0);

        writeFileSync(
            path.join(workDir, 'src', 'locked.ts'),
            'export function lockedApi(a: number, b: number, c: number, d: number, e: number, f: number, g: number): number {\n    return a + b + c + d + e + f + g;\n}\n'
        );
        const exceeded = runSync(['bun', CLI_PATH, 'check', 'src/locked.ts'], workDir);
        expect(exceeded.exitCode).toBe(1);
        expect(exceeded.stderr).toContain('[max-params]');
    });

    test('enforces the real code-quality.json separatorSizes exception ceiling on paneLayout.ts', () => {
        const relPath = 'packages/core/src/paneLayout.ts';
        const config = loadConfig(REPO_ROOT);
        const matchers = compileMatchers(config);
        const limits = resolveLimits(relPath, config, matchers);
        const exceptions = exceptionsForFile(relPath, config);

        expect(exceptions).toHaveLength(1);
        expect(exceptions[0]!.symbol).toBe('separatorSizes');
        expect(exceptions[0]!.max).toBe(8);

        const realSource = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
        expect(evaluateMetrics(analyzeSource(relPath, realSource, Buffer.byteLength(realSource)), limits, exceptions)).toHaveLength(0);

        const nineParamSource = realSource.replace(
            '    gap?: number\n): PaneSizing {',
            '    gap?: number,\n    extra?: number\n): PaneSizing {'
        );
        expect(nineParamSource).not.toBe(realSource);
        const nineViolations = evaluateMetrics(
            analyzeSource(relPath, nineParamSource, Buffer.byteLength(nineParamSource)),
            limits,
            exceptions
        );
        expect(
            nineViolations.some((v) => v.rule === 'max-params' && v.message.includes('separatorSizes') && v.message.includes('limit 8'))
        ).toBe(true);

        const otherEightParamSource = `${realSource}\nfunction otherEight(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number): number {\n    return a + b + c + d + e + f + g + h;\n}\n`;
        const otherViolations = evaluateMetrics(
            analyzeSource(relPath, otherEightParamSource, Buffer.byteLength(otherEightParamSource)),
            limits,
            exceptions
        );
        expect(
            otherViolations.some((v) => v.rule === 'max-params' && v.message.includes('otherEight') && v.message.includes('limit 7'))
        ).toBe(true);
    });

    test('analyzer catches suppression comments without false positives on string literals', () => {
        const cleanCode = 'export const pattern = "oxlint-disable-next-line";\n';
        expect(analyzeSource('src/clean.ts', cleanCode, cleanCode.length).suppressions).toHaveLength(0);

        const suppressedCode = `// ${'oxlint'}-disable-next-line no-var\nexport const x = 1;\n`;
        const metrics = analyzeSource('src/suppressed.ts', suppressedCode, suppressedCode.length);
        expect(metrics.suppressions).toHaveLength(1);
        expect(metrics.suppressions[0]!.line).toBe(1);
    });
});
