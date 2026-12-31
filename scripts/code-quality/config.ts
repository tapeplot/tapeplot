import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface CombinedLimit {
    readonly minLines: number;
    readonly minComplexity: number;
}

export interface ProfileLimits {
    readonly maxFileLines: number;
    readonly maxFileBytes: number;
    readonly maxComponentLines?: number;
    readonly maxHookLines?: number;
    readonly maxFunctionLines: number;
    readonly maxParams: number;
    readonly maxDepth: number;
    readonly maxComplexity: number;
    readonly maxClassLines: number;
    readonly maxClassMethods: number;
    readonly combinedFunction: CombinedLimit;
    readonly maxLineWidth: number | null;
}

export interface UiProfileConfig extends ProfileLimits {
    readonly match: readonly string[];
}

export interface TestOverrideConfig {
    readonly match: readonly string[];
    readonly fileLinesMultiplier: number;
    readonly fileBytesMultiplier: number;
    readonly functionLinesMultiplier: number;
    readonly disableMaxLineWidth?: boolean;
}

export interface AdvisoryProfile {
    readonly maxFileLines: number;
    readonly maxComponentLines?: number;
    readonly maxHookLines?: number;
    readonly maxFunctionLines: number;
    readonly maxComplexity: number;
    readonly maxClassMethods: number;
}

export interface GrowthThresholds {
    readonly fileLines: number;
    readonly maxComplexity: number;
    readonly classMethods: number;
}

export interface AdvisoryConfig {
    readonly general: AdvisoryProfile;
    readonly ui: AdvisoryProfile;
    readonly growthThresholds: GrowthThresholds;
}

export interface QualityException {
    readonly file: string;
    readonly symbol: string;
    readonly rule: 'max-params';
    readonly line: number;
    readonly max: number;
    readonly reason: string;
}

export interface CodeQualityConfig {
    readonly extensions: readonly string[];
    readonly ignorePatterns: readonly string[];
    readonly configFiles?: readonly string[];
    readonly profiles: {
        readonly general: ProfileLimits;
        readonly ui: UiProfileConfig;
    };
    readonly testOverrides: TestOverrideConfig;
    readonly advisory?: AdvisoryConfig;
    readonly exceptions?: readonly QualityException[];
}

export type ProfileName = 'general' | 'ui';

export interface EffectiveLimits {
    readonly profile: ProfileName;
    readonly isTest: boolean;
    readonly maxFileLines: number;
    readonly maxFileBytes: number;
    readonly maxComponentLines: number;
    readonly maxHookLines: number;
    readonly maxFunctionLines: number;
    readonly maxParams: number;
    readonly maxDepth: number;
    readonly maxComplexity: number;
    readonly maxClassLines: number;
    readonly maxClassMethods: number;
    readonly combinedFunction: CombinedLimit;
    readonly maxLineWidth: number | null;
}

export interface EffectiveAdvisory {
    readonly profile: ProfileName;
    readonly isTest: boolean;
    readonly maxFileLines: number;
    readonly maxComponentLines: number;
    readonly maxHookLines: number;
    readonly maxFunctionLines: number;
    readonly maxComplexity: number;
    readonly maxClassMethods: number;
}

const DEFAULT_CONFIG_FILES = [
    'code-quality.json',
    '.oxlintrc.json',
    '.oxfmtrc.json',
    'package.json',
    'tsconfig.json',
    'tsconfig.node.json',
    'packages/*/tsconfig.json',
    'scripts/code-quality/**'
] as const;

const DEFAULT_ADVISORY: AdvisoryConfig = {
    general: { maxFileLines: 750, maxFunctionLines: 100, maxComplexity: 15, maxClassMethods: 35 },
    ui: { maxFileLines: 380, maxComponentLines: 180, maxHookLines: 110, maxFunctionLines: 45, maxComplexity: 12, maxClassMethods: 35 },
    growthThresholds: { fileLines: 50, maxComplexity: 3, classMethods: 5 }
};

export function loadConfig(repoRoot: string, fallbackRoot?: string): CodeQualityConfig {
    const primary = path.join(repoRoot, 'code-quality.json');
    const chosen = existsSync(primary) ? primary : fallbackRoot ? path.join(fallbackRoot, 'code-quality.json') : primary;
    const raw = readFileSync(chosen, 'utf8');
    return JSON.parse(raw) as CodeQualityConfig;
}

export function advisoryConfig(config: CodeQualityConfig): AdvisoryConfig {
    return config.advisory ?? DEFAULT_ADVISORY;
}

/** Converts a simple glob pattern (`*`, `**`, `?`, `[A-Z]`) to a RegExp over POSIX paths. */
export function globToRegExp(pattern: string): RegExp {
    let out = '^';
    let index = 0;
    while (index < pattern.length) {
        if (pattern.slice(index, index + 3) === '**/') {
            out += '(?:.*/)?';
            index += 3;
            continue;
        }
        if (pattern.slice(index, index + 2) === '**') {
            out += '.*';
            index += 2;
            continue;
        }
        const ch = pattern[index]!;
        if (ch === '*') {
            out += '[^/]*';
        } else if (ch === '?') {
            out += '[^/]';
        } else if (ch === '[') {
            const close = pattern.indexOf(']', index + 1);
            if (close !== -1) {
                out += pattern.slice(index, close + 1);
                index = close + 1;
                continue;
            }
            out += '\\[';
        } else if (/[.+^${}()|\\]/.test(ch)) {
            out += `\\${ch}`;
        } else {
            out += ch;
        }
        index += 1;
    }
    return new RegExp(`${out}$`);
}

export interface CompiledMatchers {
    readonly extensions: ReadonlySet<string>;
    readonly ignore: readonly RegExp[];
    readonly configFiles: readonly RegExp[];
    readonly ui: readonly RegExp[];
    readonly test: readonly RegExp[];
}

export function compileMatchers(config: CodeQualityConfig): CompiledMatchers {
    return {
        extensions: new Set(config.extensions),
        ignore: config.ignorePatterns.map(globToRegExp),
        configFiles: (config.configFiles ?? DEFAULT_CONFIG_FILES).map(globToRegExp),
        ui: config.profiles.ui.match.map(globToRegExp),
        test: config.testOverrides.match.map(globToRegExp)
    };
}

export function normalizePosix(filePath: string): string {
    return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function shouldInspectFile(relPath: string, matchers: CompiledMatchers): boolean {
    const normalized = normalizePosix(relPath);
    if (!matchers.extensions.has(path.extname(normalized))) return false;
    return !matchers.ignore.some((re) => re.test(normalized));
}

export function isConfigPath(relPath: string, matchers: CompiledMatchers): boolean {
    const normalized = normalizePosix(relPath);
    return matchers.configFiles.some((re) => re.test(normalized));
}

export function resolveLimits(relPath: string, config: CodeQualityConfig, matchers: CompiledMatchers): EffectiveLimits {
    const normalized = normalizePosix(relPath);
    const isTest = matchers.test.some((re) => re.test(normalized));
    const profile: ProfileName = matchers.ui.some((re) => re.test(normalized)) ? 'ui' : 'general';
    const base = profile === 'ui' ? config.profiles.ui : config.profiles.general;
    const fileMult = isTest ? config.testOverrides.fileLinesMultiplier : 1;
    const byteMult = isTest ? config.testOverrides.fileBytesMultiplier : 1;
    const fnMult = isTest ? config.testOverrides.functionLinesMultiplier : 1;
    const maxLineWidth = isTest && config.testOverrides.disableMaxLineWidth ? null : base.maxLineWidth;

    return {
        profile,
        isTest,
        maxFileLines: base.maxFileLines * fileMult,
        maxFileBytes: base.maxFileBytes * byteMult,
        maxComponentLines: (base.maxComponentLines ?? base.maxFunctionLines) * fnMult,
        maxHookLines: (base.maxHookLines ?? base.maxFunctionLines) * fnMult,
        maxFunctionLines: base.maxFunctionLines * fnMult,
        maxParams: base.maxParams,
        maxDepth: base.maxDepth,
        maxComplexity: base.maxComplexity,
        maxClassLines: base.maxClassLines,
        maxClassMethods: base.maxClassMethods,
        combinedFunction: base.combinedFunction,
        maxLineWidth
    };
}

export function exceptionsForFile(relPath: string, config: CodeQualityConfig): readonly QualityException[] {
    const normalized = normalizePosix(relPath);
    return (config.exceptions ?? []).filter((entry) => normalizePosix(entry.file) === normalized);
}

export function resolveAdvisory(relPath: string, config: CodeQualityConfig, matchers: CompiledMatchers): EffectiveAdvisory {
    const normalized = normalizePosix(relPath);
    const isTest = matchers.test.some((re) => re.test(normalized));
    const profile: ProfileName = matchers.ui.some((re) => re.test(normalized)) ? 'ui' : 'general';
    const adv = advisoryConfig(config);
    const base = profile === 'ui' ? adv.ui : adv.general;
    const fileMult = isTest ? config.testOverrides.fileLinesMultiplier : 1;
    const fnMult = isTest ? config.testOverrides.functionLinesMultiplier : 1;

    return {
        profile,
        isTest,
        maxFileLines: base.maxFileLines * fileMult,
        maxComponentLines: (base.maxComponentLines ?? base.maxFunctionLines) * fnMult,
        maxHookLines: (base.maxHookLines ?? base.maxFunctionLines) * fnMult,
        maxFunctionLines: base.maxFunctionLines * fnMult,
        maxComplexity: base.maxComplexity,
        maxClassMethods: base.maxClassMethods
    };
}
