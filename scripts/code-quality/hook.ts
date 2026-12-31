import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileMatchers, isConfigPath, loadConfig, normalizePosix, shouldInspectFile } from './config.ts';
import { linesOf, listRepositoryFiles, runFormatCheck, runOxlintText, runSync } from './files.ts';
import { evaluateFiles, printViolations } from './reports.ts';

export const HOOK_MARKER = '# tapeplot-managed-pre-push';
export const CHAINED_HOOK_MARKER = '# tapeplot-chained-pre-push';
const ZERO_SHA = '0000000000000000000000000000000000000000';

export type InstallHookStatus =
    | 'installed'
    | 'chained'
    | 'updated'
    | 'preserved-hooks-path'
    | 'preserved-existing-hook'
    | 'chain-target-exists';

export interface InstallHookOptions {
    readonly cliRelPath?: string;
    readonly chain?: boolean;
}

export interface InstallHookResult {
    readonly status: InstallHookStatus;
    readonly hooksDir: string;
    readonly hookPath: string;
    readonly chainedLocalPath: string | null;
    readonly configuredHooksPath: string | null;
}

export interface PushRefUpdate {
    readonly localRef: string;
    readonly localSha: string;
    readonly remoteRef: string;
    readonly remoteSha: string;
}

function cleanGitEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    if (!('GIT_INDEX_FILE' in extra)) delete env.GIT_INDEX_FILE;
    return env;
}

export function resolveHooksDir(repoRoot: string): { hooksDir: string; configuredHooksPath: string | null } {
    const env = cleanGitEnv();
    const configRes = runSync(['git', 'config', '--get', 'core.hooksPath'], repoRoot, { env });
    const configuredHooksPath = configRes.exitCode === 0 && configRes.stdout.trim().length > 0 ? configRes.stdout.trim() : null;
    const pathRes = runSync(['git', 'rev-parse', '--git-path', 'hooks'], repoRoot, { env });
    if (pathRes.exitCode !== 0 || pathRes.stdout.trim().length === 0) {
        throw new Error(`Could not resolve git hooks directory: ${pathRes.stderr.trim()}`);
    }
    const rawHooksDir = pathRes.stdout.trim();
    const hooksDir = path.isAbsolute(rawHooksDir) ? rawHooksDir : path.resolve(repoRoot, rawHooksDir);
    return { hooksDir, configuredHooksPath };
}

function buildHookScript(cliRelPath: string): string {
    return `#!/usr/bin/env sh
${HOOK_MARKER}
# Installed by \`bun run lint:install\`.
set -eu

REPO_ROOT="$(git rev-parse --show-toplevel)"
if [ -f "$REPO_ROOT/${cliRelPath}" ]; then
    exec bun "$REPO_ROOT/${cliRelPath}" pre-push "$@"
fi
`;
}

function buildChainedHookScript(cliRelPath: string): string {
    return `#!/usr/bin/env sh
${HOOK_MARKER}
${CHAINED_HOOK_MARKER}
# Installed by \`bun run lint:install -- --chain\`.
set -eu

HOOK_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
LOCAL_HOOK="$HOOK_DIR/pre-push.local"
REPO_ROOT="$(git rev-parse --show-toplevel)"

TMP_STDIN="$(mktemp "\${TMPDIR:-/tmp}/tapeplot-prepush-stdin.XXXXXX")"
cleanup() {
    rm -f "$TMP_STDIN"
}
trap cleanup EXIT HUP INT TERM
cat > "$TMP_STDIN"

if [ -e "$LOCAL_HOOK" ]; then
    if [ -x "$LOCAL_HOOK" ]; then
        "$LOCAL_HOOK" "$@" < "$TMP_STDIN"
    else
        echo "pre-push error: chained hook $LOCAL_HOOK is not executable" >&2
        exit 1
    fi
fi

if [ -f "$REPO_ROOT/${cliRelPath}" ]; then
    bun "$REPO_ROOT/${cliRelPath}" pre-push "$@" < "$TMP_STDIN"
fi
`;
}

function writeManagedHook(hookPath: string, script: string): void {
    const current = existsSync(hookPath) ? readFileSync(hookPath, 'utf8') : null;
    if (current !== script) {
        writeFileSync(hookPath, script, { mode: 0o755 });
    }
    chmodSync(hookPath, 0o755);
}

export function installPrePushHook(repoRoot: string, options: InstallHookOptions = {}): InstallHookResult {
    const cliRelPath = options.cliRelPath ?? 'scripts/code-quality/cli.ts';
    const chain = options.chain ?? false;
    const { hooksDir, configuredHooksPath } = resolveHooksDir(repoRoot);
    const hookPath = path.join(hooksDir, 'pre-push');
    const localPath = path.join(hooksDir, 'pre-push.local');

    if (configuredHooksPath !== null) {
        return {
            status: 'preserved-hooks-path',
            hooksDir,
            hookPath,
            chainedLocalPath: null,
            configuredHooksPath
        };
    }

    mkdirSync(hooksDir, { recursive: true });
    if (existsSync(hookPath)) {
        const current = readFileSync(hookPath, 'utf8');
        if (current.includes(HOOK_MARKER)) {
            const isChained = current.includes(CHAINED_HOOK_MARKER) || existsSync(localPath);
            writeManagedHook(hookPath, isChained ? buildChainedHookScript(cliRelPath) : buildHookScript(cliRelPath));
            return {
                status: 'updated',
                hooksDir,
                hookPath,
                chainedLocalPath: isChained ? localPath : null,
                configuredHooksPath: null
            };
        }
        if (!chain) {
            return {
                status: 'preserved-existing-hook',
                hooksDir,
                hookPath,
                chainedLocalPath: null,
                configuredHooksPath: null
            };
        }
        if (existsSync(localPath)) {
            return {
                status: 'chain-target-exists',
                hooksDir,
                hookPath,
                chainedLocalPath: localPath,
                configuredHooksPath: null
            };
        }
        renameSync(hookPath, localPath);
        writeManagedHook(hookPath, buildChainedHookScript(cliRelPath));
        return {
            status: 'chained',
            hooksDir,
            hookPath,
            chainedLocalPath: localPath,
            configuredHooksPath: null
        };
    }

    writeManagedHook(hookPath, buildHookScript(cliRelPath));
    return {
        status: 'installed',
        hooksDir,
        hookPath,
        chainedLocalPath: null,
        configuredHooksPath: null
    };
}

export function parsePrePushStdin(stdinText: string): PushRefUpdate[] {
    const updates: PushRefUpdate[] = [];
    for (const rawLine of stdinText.split('\n')) {
        const line = rawLine.trim();
        if (line.length === 0) continue;
        const parts = line.split(/\s+/);
        if (parts.length < 4) continue;
        updates.push({
            localRef: parts[0]!,
            localSha: parts[1]!,
            remoteRef: parts[2]!,
            remoteSha: parts[3]!
        });
    }
    return updates;
}

export function filterBranchUpdates(updates: readonly PushRefUpdate[]): PushRefUpdate[] {
    return updates.filter((update) => {
        if (update.localSha === ZERO_SHA) return false;
        if (update.localRef.startsWith('refs/tags/') || update.remoteRef.startsWith('refs/tags/')) return false;
        return true;
    });
}

interface RefChanges {
    readonly fullScan: boolean;
    readonly allChanged: readonly string[];
    readonly addedOrModified: readonly string[];
}

function collectNewBranchChanges(repoRoot: string, localSha: string, env: NodeJS.ProcessEnv): RefChanges {
    const remotes = runSync(['git', 'for-each-ref', '--format=%(objectname)', 'refs/remotes'], repoRoot, { env });
    const hasRemoteRefs = remotes.exitCode === 0 && remotes.stdout.trim().length > 0;
    if (!hasRemoteRefs) {
        return { fullScan: true, allChanged: [], addedOrModified: [] };
    }

    const revList = runSync(['git', 'rev-list', localSha, '--not', '--remotes'], repoRoot, { env });
    if (revList.exitCode !== 0) return { fullScan: true, allChanged: [], addedOrModified: [] };
    const commits = linesOf(revList.stdout);
    if (commits.length === 0) return { fullScan: false, allChanged: [], addedOrModified: [] };

    const allChanged = new Set<string>();
    const addedOrModified = new Set<string>();
    for (const commit of commits) {
        const allRes = runSync(['git', 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', commit], repoRoot, { env });
        if (allRes.exitCode === 0) {
            for (const file of linesOf(allRes.stdout)) allChanged.add(normalizePosix(file));
        }
        const modRes = runSync(
            ['git', 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '--diff-filter=ACMR', commit],
            repoRoot,
            { env }
        );
        if (modRes.exitCode === 0) {
            for (const file of linesOf(modRes.stdout)) addedOrModified.add(normalizePosix(file));
        }
    }
    return { fullScan: false, allChanged: [...allChanged], addedOrModified: [...addedOrModified] };
}

function collectRefChanges(repoRoot: string, update: PushRefUpdate, env: NodeJS.ProcessEnv): RefChanges {
    if (update.remoteSha !== ZERO_SHA) {
        const hasRemote = runSync(['git', 'cat-file', '-e', `${update.remoteSha}^{commit}`], repoRoot, { env });
        if (hasRemote.exitCode === 0) {
            const range = `${update.remoteSha}..${update.localSha}`;
            const allRes = runSync(['git', 'diff', '--name-only', range], repoRoot, { env });
            const modRes = runSync(['git', 'diff', '--name-only', '--diff-filter=ACMR', range], repoRoot, { env });
            return {
                fullScan: false,
                allChanged: allRes.exitCode === 0 ? linesOf(allRes.stdout).map(normalizePosix) : [],
                addedOrModified: modRes.exitCode === 0 ? linesOf(modRes.stdout).map(normalizePosix) : []
            };
        }
    }
    return collectNewBranchChanges(repoRoot, update.localSha, env);
}

interface SnapshotHandle {
    readonly worktree: string;
    cleanup(): void;
}

export function materializeSnapshot(repoRoot: string, sha: string): SnapshotHandle {
    const baseEnv = cleanGitEnv();
    const gitDirRes = runSync(['git', 'rev-parse', '--absolute-git-dir'], repoRoot, { env: baseEnv });
    if (gitDirRes.exitCode !== 0) {
        throw new Error(`Could not resolve git dir for snapshot ${sha}: ${gitDirRes.stderr.trim()}`);
    }
    const gitDir = gitDirRes.stdout.trim();
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'tapeplot-prepush-'));
    const worktree = path.join(tmpRoot, 'tree');
    const indexFile = path.join(tmpRoot, 'index');
    mkdirSync(worktree, { recursive: true });

    const cleanup = (): void => {
        rmSync(tmpRoot, { recursive: true, force: true });
    };

    try {
        const snapEnv = cleanGitEnv({ GIT_INDEX_FILE: indexFile });
        const readTree = runSync(['git', `--git-dir=${gitDir}`, `--work-tree=${worktree}`, 'read-tree', sha], repoRoot, {
            env: snapEnv
        });
        if (readTree.exitCode !== 0) {
            throw new Error(`git read-tree ${sha} failed: ${readTree.stderr.trim()}`);
        }
        const checkout = runSync(['git', `--git-dir=${gitDir}`, `--work-tree=${worktree}`, 'checkout-index', '-a', '-f'], repoRoot, {
            env: snapEnv
        });
        if (checkout.exitCode !== 0) {
            throw new Error(`git checkout-index ${sha} failed: ${checkout.stderr.trim()}`);
        }
        const repoNodeModules = path.join(repoRoot, 'node_modules');
        const snapNodeModules = path.join(worktree, 'node_modules');
        if (existsSync(repoNodeModules) && !existsSync(snapNodeModules)) {
            symlinkSync(repoNodeModules, snapNodeModules, 'dir');
        }
        return { worktree, cleanup };
    } catch (error) {
        cleanup();
        throw error;
    }
}

interface SnapshotPlan {
    fullScan: boolean;
    readonly changedPaths: Set<string>;
    readonly modifiedPaths: Set<string>;
}

function buildSnapshotPlans(repoRoot: string, updates: readonly PushRefUpdate[], env: NodeJS.ProcessEnv): Map<string, SnapshotPlan> {
    const plans = new Map<string, SnapshotPlan>();
    for (const update of updates) {
        const changes = collectRefChanges(repoRoot, update, env);
        let plan = plans.get(update.localSha);
        if (!plan) {
            plan = { fullScan: false, changedPaths: new Set(), modifiedPaths: new Set() };
            plans.set(update.localSha, plan);
        }
        if (changes.fullScan) plan.fullScan = true;
        for (const item of changes.allChanged) plan.changedPaths.add(item);
        for (const item of changes.addedOrModified) plan.modifiedPaths.add(item);
    }
    return plans;
}

function validateSnapshotAt(workRoot: string, repoRoot: string, plan: SnapshotPlan): number {
    const config = loadConfig(workRoot, repoRoot);
    const matchers = compileMatchers(config);
    const touchedConfig = [...plan.changedPaths].some((rel) => isConfigPath(rel, matchers));
    const fullScan = plan.fullScan || touchedConfig;

    const changedEligible = [...plan.modifiedPaths]
        .filter((rel) => shouldInspectFile(rel, matchers) && existsSync(path.join(workRoot, rel)))
        .sort((a, b) => a.localeCompare(b));

    if (!fullScan && changedEligible.length === 0) return 0;

    const targets = fullScan ? listRepositoryFiles(workRoot, matchers) : changedEligible;
    const oxlintCode = runOxlintText(workRoot, fullScan ? null : targets, repoRoot);
    const report = evaluateFiles(workRoot, targets, repoRoot);
    printViolations(report);
    const fmtTargets = fullScan ? changedEligible : targets;
    const fmtCode = runFormatCheck(workRoot, fmtTargets);
    return oxlintCode === 0 && report.violations.length === 0 && fmtCode === 0 ? 0 : 1;
}

export function runPrePushCheck(repoRoot: string, stdinText: string): number {
    const env = cleanGitEnv();
    const updates = parsePrePushStdin(stdinText);
    const branchUpdates = filterBranchUpdates(updates);

    if (updates.length > 0 && branchUpdates.length === 0) return 0;

    const headRes = runSync(['git', 'rev-parse', 'HEAD'], repoRoot, { env });
    if (headRes.exitCode !== 0) {
        console.error(`pre-push failed: ${headRes.stderr.trim()}`);
        return 1;
    }
    const headSha = headRes.stdout.trim();
    const effectiveUpdates: PushRefUpdate[] =
        branchUpdates.length > 0 ? branchUpdates : [{ localRef: 'HEAD', localSha: headSha, remoteRef: 'HEAD', remoteSha: ZERO_SHA }];

    const statusRes = runSync(['git', 'status', '--porcelain'], repoRoot, { env });
    const isClean = statusRes.exitCode === 0 && statusRes.stdout.trim().length === 0;
    const plans = buildSnapshotPlans(repoRoot, effectiveUpdates, env);

    for (const [sha, plan] of plans.entries()) {
        const useWorkingTree = isClean && sha === headSha;
        if (useWorkingTree) {
            const code = validateSnapshotAt(repoRoot, repoRoot, plan);
            if (code !== 0) return code;
            continue;
        }
        const snapshot = materializeSnapshot(repoRoot, sha);
        try {
            const code = validateSnapshotAt(snapshot.worktree, repoRoot, plan);
            if (code !== 0) return code;
        } finally {
            snapshot.cleanup();
        }
    }
    return 0;
}
