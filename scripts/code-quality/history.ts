import { analyzeSource, type FileMetrics } from './analyze.ts';
import {
    advisoryConfig,
    type CodeQualityConfig,
    type CompiledMatchers,
    normalizePosix,
    resolveLimits,
    shouldInspectFile
} from './config.ts';
import { computeDelta, type FileMetricDelta } from './evaluate.ts';
import { linesOf, readGitFile, runSync } from './files.ts';

export interface HistoryGrowthHit {
    readonly file: string;
    readonly baselineRef: string;
    readonly deltaLines: number;
    readonly deltaComplexity: number;
    readonly deltaClassMethods: number;
    readonly reasons: readonly string[];
}

export function analyzeGitRevision(repoRoot: string, rev: string, relPath: string): FileMetrics | null {
    const content = readGitFile(repoRoot, rev, relPath);
    if (content === null) return null;
    return analyzeSource(relPath, content, Buffer.byteLength(content, 'utf8'));
}

export function headDeltaForFile(repoRoot: string, metrics: FileMetrics, isTest: boolean): FileMetricDelta | null {
    const previous = analyzeGitRevision(repoRoot, 'HEAD', metrics.file);
    if (!previous) return null;
    return computeDelta(metrics, previous, isTest);
}

function detectHistoryBaseRef(repoRoot: string): string | null {
    const status = runSync(['git', 'status', '--porcelain'], repoRoot);
    if (status.exitCode === 0 && status.stdout.trim().length > 0) {
        const hasHead = runSync(['git', 'rev-parse', '--verify', 'HEAD'], repoRoot);
        if (hasHead.exitCode === 0) return 'HEAD';
    }
    for (const candidate of ['origin/main', 'HEAD~5', 'HEAD~1']) {
        const res = runSync(['git', 'rev-parse', '--verify', candidate], repoRoot);
        if (res.exitCode === 0) return candidate;
    }
    return null;
}

function filesModifiedSince(repoRoot: string, baseRef: string, matchers: CompiledMatchers): string[] {
    const res = runSync(['git', 'diff', '--name-only', '--diff-filter=ACMR', baseRef], repoRoot);
    if (res.exitCode !== 0) return [];
    return linesOf(res.stdout)
        .map(normalizePosix)
        .filter((rel) => shouldInspectFile(rel, matchers))
        .sort((a, b) => a.localeCompare(b));
}

export function evaluateGitHistoryGrowth(
    repoRoot: string,
    evaluatedByFile: ReadonlyMap<string, FileMetrics>,
    config: CodeQualityConfig,
    matchers: CompiledMatchers
): { readonly baselineRef: string | null; readonly increases: readonly HistoryGrowthHit[] } {
    const baselineRef = detectHistoryBaseRef(repoRoot);
    if (!baselineRef) return { baselineRef: null, increases: [] };

    const thresholds = advisoryConfig(config).growthThresholds;
    const candidateFiles = filesModifiedSince(repoRoot, baselineRef, matchers);
    const increases: HistoryGrowthHit[] = [];

    for (const rel of candidateFiles) {
        const current = evaluatedByFile.get(rel);
        if (!current) continue;
        const previous = analyzeGitRevision(repoRoot, baselineRef, rel);
        if (!previous) continue;
        const limits = resolveLimits(rel, config, matchers);
        const delta = computeDelta(current, previous, limits.isTest);
        const reasons: string[] = [];
        if (delta.lines >= thresholds.fileLines) reasons.push(`+${delta.lines} lines`);
        if (delta.maxComplexity >= thresholds.maxComplexity) reasons.push(`+${delta.maxComplexity} max complexity`);
        if (delta.maxClassMethods >= thresholds.classMethods) reasons.push(`+${delta.maxClassMethods} class methods`);
        if (reasons.length > 0) {
            increases.push({
                file: rel,
                baselineRef,
                deltaLines: delta.lines,
                deltaComplexity: delta.maxComplexity,
                deltaClassMethods: delta.maxClassMethods,
                reasons
            });
        }
    }

    increases.sort((a, b) => b.deltaLines - a.deltaLines || b.deltaComplexity - a.deltaComplexity);
    return { baselineRef, increases };
}
