import type { FileMetrics, FunctionMetrics } from './analyze.ts';
import type { EffectiveAdvisory, EffectiveLimits, QualityException } from './config.ts';

export interface QualityViolation {
    readonly file: string;
    readonly line: number;
    readonly rule: string;
    readonly message: string;
}

export interface AdvisoryFinding {
    readonly file: string;
    readonly line: number;
    readonly rule: string;
    readonly actual: number;
    readonly target: number;
    readonly message: string;
}

export interface FileMetricDelta {
    readonly lines: number;
    readonly bytes: number;
    readonly maxComplexity: number;
    readonly maxClassMethods: number;
    readonly functionCount: number;
}

function functionLineLimit(fn: FunctionMetrics, limits: EffectiveLimits): number {
    if (fn.kind === 'component') return limits.maxComponentLines;
    if (fn.kind === 'hook') return limits.maxHookLines;
    return limits.maxFunctionLines;
}

function advisoryFunctionLimit(fn: FunctionMetrics, advisory: EffectiveAdvisory): number {
    if (fn.kind === 'component') return advisory.maxComponentLines;
    if (fn.kind === 'hook') return advisory.maxHookLines;
    return advisory.maxFunctionLines;
}

function allowedParamsLimit(fn: FunctionMetrics, limits: EffectiveLimits, exceptions: readonly QualityException[]): number {
    const match = exceptions.find((item) => item.rule === 'max-params' && item.symbol === fn.name && item.line === fn.startLine);
    return match ? Math.max(limits.maxParams, match.max) : limits.maxParams;
}

function evaluateFunction(
    file: string,
    fn: FunctionMetrics,
    limits: EffectiveLimits,
    exceptions: readonly QualityException[],
    out: QualityViolation[]
): void {
    if (fn.kind === 'suite' && limits.isTest) return;

    const maxLines = functionLineLimit(fn, limits);
    if (fn.lines > maxLines) {
        out.push({
            file,
            line: fn.startLine,
            rule: `max-${fn.kind}-lines`,
            message: `${fn.kind} '${fn.name}' is ${fn.lines} lines (limit ${maxLines})`
        });
    }
    const maxParams = allowedParamsLimit(fn, limits, exceptions);
    if (fn.params > maxParams) {
        out.push({
            file,
            line: fn.startLine,
            rule: 'max-params',
            message: `${fn.kind} '${fn.name}' has ${fn.params} parameters (limit ${maxParams})`
        });
    }
    if (fn.depth > limits.maxDepth) {
        out.push({
            file,
            line: fn.startLine,
            rule: 'max-depth',
            message: `${fn.kind} '${fn.name}' has nesting depth ${fn.depth} (limit ${limits.maxDepth})`
        });
    }
    if (fn.complexity > limits.maxComplexity) {
        out.push({
            file,
            line: fn.startLine,
            rule: 'max-complexity',
            message: `${fn.kind} '${fn.name}' has cyclomatic complexity ${fn.complexity} (limit ${limits.maxComplexity})`
        });
    }
    if (fn.lines >= limits.combinedFunction.minLines && fn.complexity >= limits.combinedFunction.minComplexity) {
        out.push({
            file,
            line: fn.startLine,
            rule: 'combined-length-complexity',
            message: `${fn.kind} '${fn.name}' is both long (${fn.lines} >= ${limits.combinedFunction.minLines} lines) and complex (${fn.complexity} >= ${limits.combinedFunction.minComplexity} cx)`
        });
    }
}

export function evaluateMetrics(
    metrics: FileMetrics,
    limits: EffectiveLimits,
    exceptions: readonly QualityException[] = []
): QualityViolation[] {
    const violations: QualityViolation[] = [];
    const { file } = metrics;

    for (const err of metrics.parseErrors) {
        violations.push({ file, line: 1, rule: 'parse-error', message: err });
    }
    for (const hit of metrics.suppressions) {
        violations.push({
            file,
            line: hit.line,
            rule: 'no-suppression-directive',
            message: `disallowed suppression directive '${hit.directive}'`
        });
    }
    if (metrics.lines > limits.maxFileLines) {
        violations.push({
            file,
            line: 1,
            rule: 'max-file-lines',
            message: `file is ${metrics.lines} lines (limit ${limits.maxFileLines} for ${limits.profile}${limits.isTest ? ':test' : ''})`
        });
    }
    if (metrics.bytes > limits.maxFileBytes) {
        violations.push({
            file,
            line: 1,
            rule: 'max-file-bytes',
            message: `file is ${metrics.bytes} bytes (limit ${limits.maxFileBytes} for ${limits.profile}${limits.isTest ? ':test' : ''})`
        });
    }
    if (limits.maxLineWidth !== null) {
        for (const hit of metrics.lineWidths) {
            if (hit.width > limits.maxLineWidth) {
                violations.push({
                    file,
                    line: hit.line,
                    rule: 'max-line-width',
                    message: `line length ${hit.width} exceeds limit ${limits.maxLineWidth}`
                });
            }
        }
    }

    for (const cls of metrics.classes) {
        if (cls.lines > limits.maxClassLines) {
            violations.push({
                file,
                line: cls.startLine,
                rule: 'max-class-lines',
                message: `class '${cls.name}' is ${cls.lines} lines (limit ${limits.maxClassLines})`
            });
        }
        if (cls.methods > limits.maxClassMethods) {
            violations.push({
                file,
                line: cls.startLine,
                rule: 'max-class-methods',
                message: `class '${cls.name}' has ${cls.methods} direct methods (limit ${limits.maxClassMethods})`
            });
        }
    }

    for (const fn of metrics.functions) {
        evaluateFunction(file, fn, limits, exceptions, violations);
    }

    return violations;
}

export function evaluateAdvisory(metrics: FileMetrics, advisory: EffectiveAdvisory): AdvisoryFinding[] {
    const hits: AdvisoryFinding[] = [];
    const { file } = metrics;
    if (metrics.lines > advisory.maxFileLines) {
        hits.push({
            file,
            line: 1,
            rule: 'advisory-file-lines',
            actual: metrics.lines,
            target: advisory.maxFileLines,
            message: `file has ${metrics.lines} lines (target <= ${advisory.maxFileLines})`
        });
    }
    for (const cls of metrics.classes) {
        if (cls.methods > advisory.maxClassMethods) {
            hits.push({
                file,
                line: cls.startLine,
                rule: 'advisory-class-methods',
                actual: cls.methods,
                target: advisory.maxClassMethods,
                message: `class '${cls.name}' has ${cls.methods} direct methods (target <= ${advisory.maxClassMethods})`
            });
        }
    }
    for (const fn of metrics.functions) {
        if (fn.kind === 'suite' && advisory.isTest) continue;
        const targetLines = advisoryFunctionLimit(fn, advisory);
        if (fn.lines > targetLines) {
            hits.push({
                file,
                line: fn.startLine,
                rule: `advisory-${fn.kind}-lines`,
                actual: fn.lines,
                target: targetLines,
                message: `${fn.kind} '${fn.name}' is ${fn.lines} lines (target <= ${targetLines})`
            });
        }
        if (fn.complexity > advisory.maxComplexity) {
            hits.push({
                file,
                line: fn.startLine,
                rule: 'advisory-complexity',
                actual: fn.complexity,
                target: advisory.maxComplexity,
                message: `${fn.kind} '${fn.name}' has complexity ${fn.complexity} (target <= ${advisory.maxComplexity})`
            });
        }
    }
    return hits;
}

export function maxComplexityOf(metrics: FileMetrics, isTest: boolean): number {
    let best = 0;
    for (const fn of metrics.functions) {
        if (fn.kind === 'suite' && isTest) continue;
        if (fn.complexity > best) best = fn.complexity;
    }
    return best;
}

export function maxClassMethodsOf(metrics: FileMetrics): number {
    let best = 0;
    for (const cls of metrics.classes) {
        if (cls.methods > best) best = cls.methods;
    }
    return best;
}

export function computeDelta(current: FileMetrics, previous: FileMetrics | null, isTest: boolean): FileMetricDelta {
    if (!previous) {
        return {
            lines: current.lines,
            bytes: current.bytes,
            maxComplexity: maxComplexityOf(current, isTest),
            maxClassMethods: maxClassMethodsOf(current),
            functionCount: current.functions.length
        };
    }
    return {
        lines: current.lines - previous.lines,
        bytes: current.bytes - previous.bytes,
        maxComplexity: maxComplexityOf(current, isTest) - maxComplexityOf(previous, isTest),
        maxClassMethods: maxClassMethodsOf(current) - maxClassMethodsOf(previous),
        functionCount: current.functions.length - previous.functions.length
    };
}
