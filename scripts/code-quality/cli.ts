import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileMatchers, loadConfig } from './config.ts';
import { detectChangedFiles, listRepositoryFiles, resolveExplicitFiles, runFormatCheck, runOxlintText, runSync } from './files.ts';
import { installPrePushHook, runPrePushCheck } from './hook.ts';
import {
    buildAdvisoryReport,
    buildFullInventory,
    buildReviewReport,
    buildStructuralInventory,
    evaluateFiles,
    printAdvisorySummary,
    printViolations
} from './reports.ts';

function defaultRepoRoot(): string {
    const cwd = process.cwd();
    if (existsSync(path.join(cwd, 'code-quality.json'))) return cwd;
    const top = runSync(['git', 'rev-parse', '--show-toplevel'], cwd);
    if (top.exitCode === 0 && top.stdout.trim().length > 0) return top.stdout.trim();
    return path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
}

function resolveTargets(repoRoot: string, args: readonly string[], mode: 'all' | 'changed'): string[] {
    const config = loadConfig(repoRoot);
    const matchers = compileMatchers(config);
    if (args.length > 0) return resolveExplicitFiles(repoRoot, args, matchers);
    if (mode === 'changed') return detectChangedFiles(repoRoot, matchers);
    return listRepositoryFiles(repoRoot, matchers);
}

function handleLintAll(repoRoot: string): number {
    const config = loadConfig(repoRoot);
    const matchers = compileMatchers(config);
    const allFiles = listRepositoryFiles(repoRoot, matchers);
    const changedFiles = detectChangedFiles(repoRoot, matchers);

    const oxlintCode = runOxlintText(repoRoot, null);
    const report = evaluateFiles(repoRoot, allFiles);
    printViolations(report);
    const fmtCode = runFormatCheck(repoRoot, changedFiles);
    return oxlintCode === 0 && report.violations.length === 0 && fmtCode === 0 ? 0 : 1;
}

function handleChanged(repoRoot: string, args: readonly string[]): number {
    const files = resolveTargets(repoRoot, args, 'changed');
    if (files.length === 0) {
        console.log('No matching changed files to inspect.');
        return 0;
    }
    const oxlintCode = runOxlintText(repoRoot, files);
    const report = evaluateFiles(repoRoot, files);
    printViolations(report);
    const fmtCode = runFormatCheck(repoRoot, files);
    return oxlintCode === 0 && report.violations.length === 0 && fmtCode === 0 ? 0 : 1;
}

function handleReview(repoRoot: string, args: readonly string[]): number {
    const files = resolveTargets(repoRoot, args, 'changed');
    const review = buildReviewReport(repoRoot, files);
    console.log(JSON.stringify(review, null, 2));
    return 0;
}

function handleAdvisory(repoRoot: string, args: readonly string[]): number {
    const asJson = args.includes('--json');
    const fileArgs = args.filter((arg) => arg !== '--json');
    const files = resolveTargets(repoRoot, fileArgs, 'all');
    const payload = buildAdvisoryReport(repoRoot, files);
    if (asJson) console.log(JSON.stringify(payload, null, 2));
    else printAdvisorySummary(payload);
    return payload.hardViolationCount === 0 ? 0 : 1;
}

function handleInventory(repoRoot: string, args: readonly string[]): number {
    const files = resolveTargets(repoRoot, args, 'all');
    const payload = buildFullInventory(repoRoot, files);
    console.log(JSON.stringify(payload, null, 2));
    return payload.findingCount === 0 && payload.scanErrorCount === 0 ? 0 : 1;
}

function handleStructuralInventory(repoRoot: string, args: readonly string[]): number {
    const files = resolveTargets(repoRoot, args, 'all');
    const report = evaluateFiles(repoRoot, files);
    const payload = buildStructuralInventory(report);
    console.log(JSON.stringify(payload, null, 2));
    return payload.findingCount === 0 && payload.scanErrorCount === 0 ? 0 : 1;
}

function printManualChainingHint(): void {
    console.error('To chain Tapeplot pre-push checks manually while preserving stdin newlines:');
    console.error('  tmp="$(mktemp)"; trap \'rm -f "$tmp"\' EXIT; cat > "$tmp"');
    console.error('  <your existing hook commands> < "$tmp"');
    console.error('  bun "$(git rev-parse --show-toplevel)/scripts/code-quality/cli.ts" pre-push "$@" < "$tmp"');
}

function handleInstallHook(repoRoot: string, args: readonly string[]): number {
    const unknown = args.filter((arg) => arg !== '--chain');
    if (unknown.length > 0) {
        console.error(`Unknown option(s) for install-hook: ${unknown.join(', ')}`);
        console.error('Usage: bun run lint:install [-- --chain]');
        return 1;
    }
    const chain = args.includes('--chain');
    const result = installPrePushHook(repoRoot, { chain });
    if (result.status === 'preserved-hooks-path') {
        console.error(`Refused to overwrite custom core.hooksPath (${result.configuredHooksPath}); left ${result.hookPath} untouched.`);
        printManualChainingHint();
        return 1;
    }
    if (result.status === 'preserved-existing-hook') {
        console.error(`Refused to overwrite existing unmanaged pre-push hook at ${result.hookPath}.`);
        console.error(
            'Re-run with `bun run lint:install -- --chain` to move it to pre-push.local and chain both hooks, or chain manually:'
        );
        printManualChainingHint();
        return 1;
    }
    if (result.status === 'chain-target-exists') {
        console.error(
            `Refused to overwrite existing backup hook at ${result.chainedLocalPath}; reconcile ${result.hookPath} and ${result.chainedLocalPath} manually.`
        );
        return 1;
    }
    if (result.status === 'chained') {
        console.log(`Moved existing pre-push hook to ${result.chainedLocalPath} and installed chained wrapper at ${result.hookPath}`);
        return 0;
    }
    console.log(`${result.status === 'installed' ? 'Installed' : 'Verified'} pre-push hook at ${result.hookPath}`);
    return 0;
}

function handlePrePush(repoRoot: string): number {
    const stdinText = process.stdin.isTTY ? '' : readFileSync(0, 'utf8');
    return runPrePushCheck(repoRoot, stdinText);
}

const COMMANDS: Readonly<Record<string, (repoRoot: string, args: readonly string[]) => number>> = {
    lint: (repoRoot) => handleLintAll(repoRoot),
    changed: handleChanged,
    review: handleReview,
    advisory: handleAdvisory,
    inventory: handleInventory,
    'inventory-structural': handleStructuralInventory,
    'install-hook': handleInstallHook,
    'pre-push': (repoRoot) => handlePrePush(repoRoot),
    check: (repoRoot, args) => {
        const files = resolveTargets(repoRoot, args, 'all');
        const report = evaluateFiles(repoRoot, files);
        printViolations(report);
        return report.violations.length === 0 ? 0 : 1;
    }
};

function main(): number {
    const [command = 'check', ...rest] = process.argv.slice(2);
    const repoRoot = defaultRepoRoot();
    const handler = COMMANDS[command];
    if (handler) return handler(repoRoot, rest);

    console.error(`Unknown code-quality command: ${command}`);
    console.error(
        'Usage: bun scripts/code-quality/cli.ts <lint|changed|review|advisory|inventory|inventory-structural|install-hook|pre-push|check> [files...]'
    );
    return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exit(main());
}
