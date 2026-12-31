import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CompiledMatchers, normalizePosix, shouldInspectFile } from './config.ts';

const WALK_SKIP = new Set(['.git', '.bun-cache', 'node_modules', 'dist', 'build', 'coverage', '.next', 'out', 'target', 'vendor']);
const SCRIPT_REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

export interface SpawnResult {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
}

export interface RunOptions {
    readonly stdin?: string;
    readonly env?: NodeJS.ProcessEnv;
}

export function runSync(cmd: string[], cwd: string, options: RunOptions = {}): SpawnResult {
    const [file, ...args] = cmd;
    const proc = spawnSync(file!, args, {
        cwd,
        input: options.stdin,
        env: options.env,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return {
        exitCode: proc.status ?? 1,
        stdout: proc.stdout ?? '',
        stderr: proc.stderr ?? ''
    };
}

function walkDirectory(repoRoot: string, currentDir: string, matchers: CompiledMatchers, out: string[]): void {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
        if (WALK_SKIP.has(entry.name)) continue;
        const abs = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
            walkDirectory(repoRoot, abs, matchers, out);
        } else if (entry.isFile()) {
            const rel = normalizePosix(path.relative(repoRoot, abs));
            if (shouldInspectFile(rel, matchers)) out.push(rel);
        }
    }
}

export function listRepositoryFiles(repoRoot: string, matchers: CompiledMatchers): string[] {
    const listed = runSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], repoRoot);
    if (listed.exitCode === 0) {
        const files = listed.stdout
            .split('\0')
            .filter((entry) => entry.length > 0)
            .map(normalizePosix)
            .filter((rel) => shouldInspectFile(rel, matchers) && existsSync(path.join(repoRoot, rel)));
        return files.sort((a, b) => a.localeCompare(b));
    }
    const fallback: string[] = [];
    walkDirectory(repoRoot, repoRoot, matchers, fallback);
    return fallback.sort((a, b) => a.localeCompare(b));
}

export function resolveExplicitFiles(repoRoot: string, inputs: readonly string[], matchers: CompiledMatchers): string[] {
    const seen = new Set<string>();
    const resolved: string[] = [];
    for (const raw of inputs) {
        const abs = path.isAbsolute(raw) ? raw : path.resolve(repoRoot, raw);
        if (!existsSync(abs)) continue;
        const stats = statSync(abs);
        if (stats.isDirectory()) {
            const nested: string[] = [];
            walkDirectory(repoRoot, abs, matchers, nested);
            for (const item of nested) {
                if (!seen.has(item)) {
                    seen.add(item);
                    resolved.push(item);
                }
            }
            continue;
        }
        const rel = normalizePosix(path.relative(repoRoot, abs));
        if (!rel.startsWith('..') && shouldInspectFile(rel, matchers) && !seen.has(rel)) {
            seen.add(rel);
            resolved.push(rel);
        }
    }
    return resolved.sort((a, b) => a.localeCompare(b));
}

export function linesOf(text: string): string[] {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

export function detectChangedFiles(repoRoot: string, matchers: CompiledMatchers): string[] {
    const candidates = new Set<string>();
    const sources: string[][] = [
        ['git', 'diff', '--name-only', '--diff-filter=ACMR', 'HEAD'],
        ['git', 'diff', '--name-only', '--diff-filter=ACMR', '--cached'],
        ['git', 'ls-files', '--others', '--exclude-standard']
    ];
    for (const cmd of sources) {
        const res = runSync(cmd, repoRoot);
        if (res.exitCode === 0) {
            for (const item of linesOf(res.stdout)) candidates.add(normalizePosix(item));
        }
    }

    if (candidates.size === 0) {
        for (const range of ['origin/main...HEAD', 'HEAD~1...HEAD']) {
            const res = runSync(['git', 'diff', '--name-only', '--diff-filter=ACMR', range], repoRoot);
            if (res.exitCode === 0 && res.stdout.trim().length > 0) {
                for (const item of linesOf(res.stdout)) candidates.add(normalizePosix(item));
                break;
            }
        }
    }

    return [...candidates]
        .filter((rel) => shouldInspectFile(rel, matchers) && existsSync(path.join(repoRoot, rel)))
        .sort((a, b) => a.localeCompare(b));
}

export function readGitFile(repoRoot: string, rev: string, relPath: string): string | null {
    const res = runSync(['git', 'show', `${rev}:${normalizePosix(relPath)}`], repoRoot);
    return res.exitCode === 0 ? res.stdout : null;
}

export function resolveOxlintBinary(workRoot: string, fallbackRoot?: string): string | null {
    const override = process.env.TAPEPLOT_OXLINT_BIN;
    if (override !== undefined) {
        return override.length > 0 && existsSync(override) ? override : null;
    }
    const candidates = [
        path.join(workRoot, 'node_modules', '.bin', 'oxlint'),
        ...(fallbackRoot ? [path.join(fallbackRoot, 'node_modules', '.bin', 'oxlint')] : []),
        path.join(SCRIPT_REPO_ROOT, 'node_modules', '.bin', 'oxlint')
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
    }
    return null;
}

export interface OxlintDiagnostic {
    readonly filename: string;
    readonly code: string;
    readonly severity: string;
    readonly message: string;
    readonly line: number;
}

export interface OxlintJsonResult {
    readonly exitCode: number;
    readonly diagnostics: readonly OxlintDiagnostic[];
    readonly scanError: string | null;
}

function buildOxlintArgs(oxlintBin: string, files: readonly string[] | null, json: boolean): string[] {
    const args = [
        oxlintBin,
        '--disable-nested-config',
        '--deny-warnings',
        '--report-unused-disable-directives-severity=error',
        '--ignore-pattern',
        'packages/boundary-fixtures/**'
    ];
    if (json) args.push('--format', 'json');
    if (files === null) args.push('.');
    else args.push(...files);
    return args;
}

export function runOxlintText(workRoot: string, files: readonly string[] | null, fallbackRoot?: string): number {
    if (files !== null && files.length === 0) return 0;
    if (!existsSync(path.join(workRoot, '.oxlintrc.json'))) {
        console.error(`Missing .oxlintrc.json in ${workRoot}; refusing to skip Oxlint.`);
        return 1;
    }
    const oxlintBin = resolveOxlintBinary(workRoot, fallbackRoot);
    if (!oxlintBin) {
        console.error('Could not locate oxlint binary in node_modules/.bin; refusing to skip Oxlint.');
        return 1;
    }
    const res = runSync(buildOxlintArgs(oxlintBin, files, false), workRoot);
    if (res.stdout.trim().length > 0) process.stdout.write(res.stdout);
    if (res.stderr.trim().length > 0) process.stderr.write(res.stderr);
    return res.exitCode;
}

function extractDiagnosticLine(entry: Record<string, unknown>): number {
    const labels = entry.labels;
    if (!Array.isArray(labels) || labels.length === 0) return 1;
    const first = labels[0] as Record<string, unknown> | undefined;
    const span = first?.span as Record<string, unknown> | undefined;
    return typeof span?.line === 'number' ? span.line : 1;
}

export function runOxlintJson(workRoot: string, files: readonly string[] | null, fallbackRoot?: string): OxlintJsonResult {
    if (files !== null && files.length === 0) return { exitCode: 0, diagnostics: [], scanError: null };
    if (!existsSync(path.join(workRoot, '.oxlintrc.json'))) {
        return { exitCode: 1, diagnostics: [], scanError: `Missing .oxlintrc.json in ${workRoot}` };
    }
    const oxlintBin = resolveOxlintBinary(workRoot, fallbackRoot);
    if (!oxlintBin) return { exitCode: 1, diagnostics: [], scanError: 'oxlint binary not found' };

    const res = runSync(buildOxlintArgs(oxlintBin, files, true), workRoot);
    const trimmed = res.stdout.trim();
    if (trimmed.length === 0) {
        return {
            exitCode: res.exitCode,
            diagnostics: [],
            scanError: res.exitCode === 0 ? null : res.stderr.trim() || `oxlint exited with code ${res.exitCode}`
        };
    }
    try {
        const parsed = JSON.parse(trimmed) as { diagnostics?: unknown[] };
        const rawList = Array.isArray(parsed.diagnostics) ? parsed.diagnostics : [];
        const diagnostics: OxlintDiagnostic[] = rawList.map((item) => {
            const rec = item as Record<string, unknown>;
            return {
                filename: normalizePosix(String(rec.filename ?? '')),
                code: String(rec.code ?? 'oxlint'),
                severity: String(rec.severity ?? 'error'),
                message: String(rec.message ?? ''),
                line: extractDiagnosticLine(rec)
            };
        });
        const scanError = res.exitCode !== 0 && diagnostics.length === 0 ? res.stderr.trim() || 'oxlint failed' : null;
        return { exitCode: res.exitCode, diagnostics, scanError };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { exitCode: 1, diagnostics: [], scanError: `Failed to parse oxlint JSON output: ${message}` };
    }
}

export function runFormatCheck(workRoot: string, files: readonly string[] | null): number {
    if (files !== null && files.length === 0) return 0;
    const args = ['bun', 'fmt', '--check', ...(files === null ? ['.'] : files)];
    const res = runSync(args, workRoot);
    if (res.stdout.trim().length > 0) process.stdout.write(res.stdout);
    if (res.stderr.trim().length > 0) process.stderr.write(res.stderr);
    return res.exitCode;
}
