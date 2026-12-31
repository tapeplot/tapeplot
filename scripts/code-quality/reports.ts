import path from 'node:path';
import { analyzeFile, type FileMetrics } from './analyze.ts';
import { compileMatchers, exceptionsForFile, loadConfig, resolveAdvisory, resolveLimits, type QualityException } from './config.ts';
import {
    evaluateAdvisory,
    evaluateMetrics,
    maxClassMethodsOf,
    maxComplexityOf,
    type AdvisoryFinding,
    type FileMetricDelta,
    type QualityViolation
} from './evaluate.ts';
import { runOxlintJson, type OxlintDiagnostic } from './files.ts';
import { evaluateGitHistoryGrowth, headDeltaForFile, type HistoryGrowthHit } from './history.ts';

export interface EvaluatedFile {
    readonly metrics: FileMetrics;
    readonly profile: 'general' | 'ui';
    readonly isTest: boolean;
    readonly violations: readonly QualityViolation[];
    readonly advisories: readonly AdvisoryFinding[];
}

export interface QualityReport {
    readonly filesScanned: number;
    readonly filesWithViolations: number;
    readonly scanErrors: readonly QualityViolation[];
    readonly violations: readonly QualityViolation[];
    readonly exceptions: readonly QualityException[];
    readonly evaluated: readonly EvaluatedFile[];
}

export function evaluateFiles(workRoot: string, relFiles: readonly string[], fallbackConfigRoot?: string): QualityReport {
    const config = loadConfig(workRoot, fallbackConfigRoot);
    const matchers = compileMatchers(config);
    const evaluated: EvaluatedFile[] = [];
    const violations: QualityViolation[] = [];
    const scanErrors: QualityViolation[] = [];
    const activeExceptions: QualityException[] = [];

    for (const rel of relFiles) {
        const limits = resolveLimits(rel, config, matchers);
        const advisoryLimits = resolveAdvisory(rel, config, matchers);
        const fileExceptions = exceptionsForFile(rel, config);
        for (const ex of fileExceptions) activeExceptions.push(ex);
        const metrics = analyzeFile(rel, path.join(workRoot, rel));
        const fileViolations = evaluateMetrics(metrics, limits, fileExceptions);
        const fileAdvisories = evaluateAdvisory(metrics, advisoryLimits);
        evaluated.push({ metrics, profile: limits.profile, isTest: limits.isTest, violations: fileViolations, advisories: fileAdvisories });
        for (const item of fileViolations) {
            violations.push(item);
            if (item.rule === 'parse-error') scanErrors.push(item);
        }
    }

    const filesWithViolations = evaluated.filter((item) => item.violations.length > 0).length;
    return { filesScanned: evaluated.length, filesWithViolations, scanErrors, violations, exceptions: activeExceptions, evaluated };
}

export function printViolations(report: QualityReport): void {
    if (report.violations.length === 0) {
        console.log(`Code quality check passed: 0 violations across ${report.filesScanned} files.`);
        return;
    }
    for (const item of report.violations) {
        console.error(`${item.file}:${item.line} [${item.rule}] ${item.message}`);
    }
    console.error(
        `\nCode quality check failed: ${report.violations.length} violation(s) in ${report.filesWithViolations} of ${report.filesScanned} files.`
    );
}

function summarizeProfiles(evaluated: readonly EvaluatedFile[]) {
    const counts = { general: 0, generalTest: 0, ui: 0, uiTest: 0 };
    for (const item of evaluated) {
        if (item.profile === 'ui') {
            if (item.isTest) counts.uiTest += 1;
            else counts.ui += 1;
        } else if (item.isTest) {
            counts.generalTest += 1;
        } else {
            counts.general += 1;
        }
    }
    return counts;
}

function topRankings(evaluated: readonly EvaluatedFile[]) {
    const largestFiles = [...evaluated]
        .sort((a, b) => b.metrics.lines - a.metrics.lines)
        .slice(0, 10)
        .map((item) => ({ file: item.metrics.file, lines: item.metrics.lines, bytes: item.metrics.bytes }));

    const allFunctions = evaluated.flatMap((item) =>
        item.metrics.functions.filter((fn) => !(fn.kind === 'suite' && item.isTest)).map((fn) => ({ file: item.metrics.file, ...fn }))
    );
    const mostComplexFunctions = [...allFunctions]
        .sort((a, b) => b.complexity - a.complexity || b.lines - a.lines)
        .slice(0, 10)
        .map((fn) => ({
            file: fn.file,
            line: fn.startLine,
            name: fn.name,
            lines: fn.lines,
            complexity: fn.complexity,
            depth: fn.depth,
            params: fn.params
        }));

    const largestClasses = evaluated
        .flatMap((item) => item.metrics.classes.map((cls) => ({ file: item.metrics.file, ...cls })))
        .sort((a, b) => b.methods - a.methods || b.lines - a.lines)
        .slice(0, 10);

    return { largestFiles, mostComplexFunctions, largestClasses };
}

export interface StructuralInventoryPayload {
    readonly schemaVersion: 1;
    readonly mode: 'inventory:structural';
    readonly filesScanned: number;
    readonly profiles: { readonly general: number; readonly generalTest: number; readonly ui: number; readonly uiTest: number };
    readonly findingCount: number;
    readonly filesWithFindings: number;
    readonly scanErrorCount: number;
    readonly exceptionCount: number;
    readonly exceptions: readonly QualityException[];
    readonly findings: readonly QualityViolation[];
    readonly scanErrors: readonly QualityViolation[];
    readonly largestFiles: readonly { readonly file: string; readonly lines: number; readonly bytes: number }[];
    readonly mostComplexFunctions: readonly {
        readonly file: string;
        readonly line: number;
        readonly name: string;
        readonly lines: number;
        readonly complexity: number;
        readonly depth: number;
        readonly params: number;
    }[];
    readonly largestClasses: readonly {
        readonly file: string;
        readonly name: string;
        readonly startLine: number;
        readonly endLine: number;
        readonly lines: number;
        readonly methods: number;
    }[];
}

export function buildStructuralInventory(report: QualityReport): StructuralInventoryPayload {
    const rankings = topRankings(report.evaluated);
    return {
        schemaVersion: 1,
        mode: 'inventory:structural',
        filesScanned: report.filesScanned,
        profiles: summarizeProfiles(report.evaluated),
        findingCount: report.violations.length,
        filesWithFindings: report.filesWithViolations,
        scanErrorCount: report.scanErrors.length,
        exceptionCount: report.exceptions.length,
        exceptions: report.exceptions,
        findings: report.violations,
        scanErrors: report.scanErrors,
        ...rankings
    };
}

export interface FullInventoryPayload {
    readonly schemaVersion: 1;
    readonly mode: 'inventory';
    readonly filesScanned: number;
    readonly profiles: { readonly general: number; readonly generalTest: number; readonly ui: number; readonly uiTest: number };
    readonly findingCount: number;
    readonly oxlintFindingCount: number;
    readonly structuralFindingCount: number;
    readonly scanErrorCount: number;
    readonly exceptionCount: number;
    readonly exceptions: readonly QualityException[];
    readonly oxlintFindings: readonly OxlintDiagnostic[];
    readonly structuralFindings: readonly QualityViolation[];
    readonly scanErrors: readonly string[];
}

export function buildFullInventory(repoRoot: string, relFiles: readonly string[]): FullInventoryPayload {
    const report = evaluateFiles(repoRoot, relFiles);
    const oxlint = runOxlintJson(repoRoot, null);
    const scanErrors: string[] = report.scanErrors.map((err) => `${err.file}:${err.line} ${err.message}`);
    if (oxlint.scanError) scanErrors.push(`oxlint: ${oxlint.scanError}`);

    return {
        schemaVersion: 1,
        mode: 'inventory',
        filesScanned: report.filesScanned,
        profiles: summarizeProfiles(report.evaluated),
        findingCount: oxlint.diagnostics.length + report.violations.length,
        oxlintFindingCount: oxlint.diagnostics.length,
        structuralFindingCount: report.violations.length,
        scanErrorCount: scanErrors.length,
        exceptionCount: report.exceptions.length,
        exceptions: report.exceptions,
        oxlintFindings: oxlint.diagnostics,
        structuralFindings: report.violations,
        scanErrors
    };
}

export interface ReviewFileSummary {
    readonly file: string;
    readonly profile: 'general' | 'ui';
    readonly isTest: boolean;
    readonly lines: number;
    readonly bytes: number;
    readonly longestLine: { readonly line: number; readonly width: number };
    readonly maxComplexity: number;
    readonly maxClassMethods: number;
    readonly functionCount: number;
    readonly classCount: number;
    readonly deltaVsHead: FileMetricDelta | null;
    readonly hardFindings: readonly QualityViolation[];
    readonly advisories: readonly AdvisoryFinding[];
}

export interface ReviewPayload {
    readonly schemaVersion: 1;
    readonly mode: 'review';
    readonly nonBlocking: true;
    readonly filesScanned: number;
    readonly hardFindingCount: number;
    readonly advisoryCount: number;
    readonly scanErrorCount: number;
    readonly files: readonly ReviewFileSummary[];
}

export function buildReviewReport(repoRoot: string, relFiles: readonly string[]): ReviewPayload {
    const report = evaluateFiles(repoRoot, relFiles);
    let advisoryCount = 0;
    const files: ReviewFileSummary[] = report.evaluated.map((entry) => {
        advisoryCount += entry.advisories.length;
        return {
            file: entry.metrics.file,
            profile: entry.profile,
            isTest: entry.isTest,
            lines: entry.metrics.lines,
            bytes: entry.metrics.bytes,
            longestLine: entry.metrics.longestLine,
            maxComplexity: maxComplexityOf(entry.metrics, entry.isTest),
            maxClassMethods: maxClassMethodsOf(entry.metrics),
            functionCount: entry.metrics.functions.length,
            classCount: entry.metrics.classes.length,
            deltaVsHead: headDeltaForFile(repoRoot, entry.metrics, entry.isTest),
            hardFindings: entry.violations,
            advisories: entry.advisories
        };
    });

    return {
        schemaVersion: 1,
        mode: 'review',
        nonBlocking: true,
        filesScanned: report.filesScanned,
        hardFindingCount: report.violations.length,
        advisoryCount,
        scanErrorCount: report.scanErrors.length,
        files
    };
}

export interface AdvisoryReportPayload {
    readonly schemaVersion: 1;
    readonly mode: 'advisory';
    readonly filesScanned: number;
    readonly hardViolationCount: number;
    readonly advisoryCount: number;
    readonly baselineRef: string | null;
    readonly historyIncreaseCount: number;
    readonly hardViolations: readonly QualityViolation[];
    readonly advisories: readonly AdvisoryFinding[];
    readonly historyIncreases: readonly HistoryGrowthHit[];
}

export function buildAdvisoryReport(repoRoot: string, relFiles: readonly string[]): AdvisoryReportPayload {
    const config = loadConfig(repoRoot);
    const matchers = compileMatchers(config);
    const report = evaluateFiles(repoRoot, relFiles);
    const advisories = report.evaluated.flatMap((entry) => entry.advisories);
    const byFile = new Map(report.evaluated.map((entry) => [entry.metrics.file, entry.metrics]));
    const history = evaluateGitHistoryGrowth(repoRoot, byFile, config, matchers);

    return {
        schemaVersion: 1,
        mode: 'advisory',
        filesScanned: report.filesScanned,
        hardViolationCount: report.violations.length,
        advisoryCount: advisories.length,
        baselineRef: history.baselineRef,
        historyIncreaseCount: history.increases.length,
        hardViolations: report.violations,
        advisories,
        historyIncreases: history.increases
    };
}

export function printAdvisorySummary(payload: AdvisoryReportPayload): void {
    console.log(`Tapeplot Code Quality Advisory`);
    console.log(`  Files scanned: ${payload.filesScanned}`);
    console.log(`  Hard violations: ${payload.hardViolationCount}`);
    console.log(`  Advisory target notices: ${payload.advisoryCount}`);
    console.log(`  Git history increases (${payload.baselineRef ?? 'no baseline'}): ${payload.historyIncreaseCount}`);

    if (payload.hardViolations.length > 0) {
        console.error(`\nHard violations:`);
        for (const item of payload.hardViolations) {
            console.error(`  ${item.file}:${item.line} [${item.rule}] ${item.message}`);
        }
    }
    if (payload.advisories.length > 0) {
        console.log(`\nTop advisory targets (showing up to 15 of ${payload.advisories.length}):`);
        for (const item of payload.advisories.slice(0, 15)) {
            console.log(`  ${item.file}:${item.line} [${item.rule}] ${item.message}`);
        }
    }
    if (payload.historyIncreases.length > 0) {
        console.log(`\nNotable git history growth since ${payload.baselineRef}:`);
        for (const hit of payload.historyIncreases.slice(0, 15)) {
            console.log(`  ${hit.file}: ${hit.reasons.join(', ')}`);
        }
    }
}
