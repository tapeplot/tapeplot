import { readFileSync, statSync } from 'node:fs';
import { parseSync } from 'vite';

export type FunctionKind = 'component' | 'hook' | 'function' | 'method' | 'suite';

export interface FunctionMetrics {
    readonly name: string;
    readonly kind: FunctionKind;
    readonly startLine: number;
    readonly endLine: number;
    readonly lines: number;
    readonly params: number;
    readonly complexity: number;
    readonly depth: number;
}

export interface ClassMetrics {
    readonly name: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly lines: number;
    readonly methods: number;
}

export interface LineWidthHit {
    readonly line: number;
    readonly width: number;
}

export interface SuppressionHit {
    readonly line: number;
    readonly directive: string;
}

export interface FileMetrics {
    readonly file: string;
    readonly lines: number;
    readonly bytes: number;
    readonly longestLine: LineWidthHit;
    readonly lineWidths: readonly LineWidthHit[];
    readonly parseErrors: readonly string[];
    readonly suppressions: readonly SuppressionHit[];
    readonly functions: readonly FunctionMetrics[];
    readonly classes: readonly ClassMetrics[];
}

type AstNode = Record<string, unknown> & {
    type?: string;
    start?: number;
    end?: number;
};

const FUNCTION_NODE_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

const NESTING_NODE_TYPES = new Set([
    'IfStatement',
    'ForStatement',
    'ForInStatement',
    'ForOfStatement',
    'WhileStatement',
    'DoWhileStatement',
    'SwitchStatement',
    'TryStatement'
]);

const COMPLEXITY_NODE_TYPES = new Set([
    'IfStatement',
    'ForStatement',
    'ForInStatement',
    'ForOfStatement',
    'WhileStatement',
    'DoWhileStatement',
    'ConditionalExpression',
    'CatchClause',
    'AssignmentPattern'
]);

const LOGICAL_COMPLEXITY_OPS = new Set(['&&', '||', '??']);
const ASSIGN_COMPLEXITY_OPS = new Set(['&&=', '||=', '??=']);
const SKIP_KEYS = new Set(['start', 'end', 'loc', 'type']);
const SUPPRESSION_PATTERN = /\b(oxlint-disable(?:-[a-z-]+)?|eslint-disable(?:-[a-z-]+)?)\b|@(ts-ignore|ts-nocheck|ts-expect-error)\b/;

function asNode(value: unknown): AstNode | null {
    return value !== null && typeof value === 'object' ? (value as AstNode) : null;
}

function buildLineStarts(source: string): number[] {
    const starts = [0];
    for (let index = 0; index < source.length; index += 1) {
        if (source.charCodeAt(index) === 10) starts.push(index + 1);
    }
    return starts;
}

function offsetToLine(starts: readonly number[], offset: number): number {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (starts[mid]! <= offset) low = mid;
        else high = mid - 1;
    }
    return low + 1;
}

function measureLineWidths(source: string): { lines: number; longest: LineWidthHit; lineWidths: LineWidthHit[] } {
    if (source.length === 0) return { lines: 0, longest: { line: 0, width: 0 }, lineWidths: [] };
    const rawLines = source.split('\n');
    let line = 1;
    let width = 0;
    const lineWidths: LineWidthHit[] = [];
    for (let index = 0; index < rawLines.length; index += 1) {
        const current = rawLines[index]!.replace(/\r$/, '').length;
        lineWidths.push({ line: index + 1, width: current });
        if (current > width) {
            width = current;
            line = index + 1;
        }
    }
    return { lines: rawLines.length, longest: { line, width }, lineWidths };
}

function nodeChildren(node: AstNode): AstNode[] {
    const children: AstNode[] = [];
    for (const [key, value] of Object.entries(node)) {
        if (SKIP_KEYS.has(key)) continue;
        if (Array.isArray(value)) {
            for (const item of value) {
                const child = asNode(item);
                if (child?.type) children.push(child);
            }
        } else {
            const child = asNode(value);
            if (child?.type) children.push(child);
        }
    }
    return children;
}

function containsJsx(node: AstNode | null): boolean {
    if (!node?.type) return false;
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') return true;
    for (const child of nodeChildren(node)) {
        if (child.type && FUNCTION_NODE_TYPES.has(child.type)) continue;
        if (containsJsx(child)) return true;
    }
    return false;
}

function nodeComplexityDelta(node: AstNode): number {
    if (!node.type) return 0;
    if (COMPLEXITY_NODE_TYPES.has(node.type)) return 1;
    if ((node.type === 'MemberExpression' || node.type === 'CallExpression') && node.optional === true) return 1;
    if (node.type === 'SwitchCase' && node.test !== null) return 1;
    if (node.type === 'LogicalExpression' && typeof node.operator === 'string' && LOGICAL_COMPLEXITY_OPS.has(node.operator)) {
        return 1;
    }
    if (node.type === 'AssignmentExpression' && typeof node.operator === 'string' && ASSIGN_COMPLEXITY_OPS.has(node.operator)) {
        return 1;
    }
    return 0;
}

function measureFunction(fnNode: AstNode): { complexity: number; depth: number } {
    let complexity = 1;
    let maxDepth = 0;

    function visit(node: AstNode | null, depth: number, isElseIf = false): void {
        if (!node?.type || FUNCTION_NODE_TYPES.has(node.type)) return;
        const nextDepth = NESTING_NODE_TYPES.has(node.type) && !isElseIf ? depth + 1 : depth;
        if (nextDepth > maxDepth) maxDepth = nextDepth;
        complexity += nodeComplexityDelta(node);

        if (node.type === 'IfStatement') {
            visit(asNode(node.test), nextDepth);
            visit(asNode(node.consequent), nextDepth);
            const alternate = asNode(node.alternate);
            if (alternate) visit(alternate, nextDepth, alternate.type === 'IfStatement');
            return;
        }
        for (const child of nodeChildren(node)) visit(child, nextDepth);
    }

    const params = Array.isArray(fnNode.params) ? fnNode.params : [];
    for (const param of params) visit(asNode(param), 0);
    visit(asNode(fnNode.body), 0);
    return { complexity, depth: maxDepth };
}

function countParams(fnNode: AstNode): number {
    const params = Array.isArray(fnNode.params) ? fnNode.params : [];
    let count = 0;
    for (const param of params) {
        const node = asNode(param);
        if (node?.type === 'Identifier' && node.name === 'this') continue;
        count += 1;
    }
    return count;
}

function propertyName(key: AstNode | null): string {
    if (!key) return '<anonymous>';
    if (key.type === 'Identifier' && typeof key.name === 'string') return key.name;
    if (key.type === 'PrivateIdentifier' && typeof key.name === 'string') return `#${key.name}`;
    if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) {
        return String(key.value);
    }
    return '<computed>';
}

function isSuiteCall(parent: AstNode | null): boolean {
    if (parent?.type !== 'CallExpression') return false;
    const callee = asNode(parent.callee);
    if (!callee) return false;
    if (callee.type === 'Identifier') return callee.name === 'describe' || callee.name === 'suite';
    if (callee.type === 'MemberExpression') {
        const obj = asNode(callee.object);
        const prop = asNode(callee.property);
        return obj?.name === 'describe' || obj?.name === 'suite' || prop?.name === 'describe' || prop?.name === 'suite';
    }
    return false;
}

function inferFunctionName(fnNode: AstNode, parent: AstNode | null): string {
    const id = asNode(fnNode.id);
    if (typeof id?.name === 'string') return id.name;
    if (!parent) return '<anonymous>';
    if (parent.type === 'VariableDeclarator') {
        const varId = asNode(parent.id);
        return varId?.type === 'Identifier' && typeof varId.name === 'string' ? varId.name : '<anonymous>';
    }
    if (parent.type === 'Property' && parent.value === fnNode) return propertyName(asNode(parent.key));
    if (parent.type === 'CallExpression') {
        const callee = asNode(parent.callee);
        return callee?.type === 'Identifier' && typeof callee.name === 'string' ? `${callee.name}(...)` : '<anonymous>';
    }
    return '<anonymous>';
}

function classifyFunction(fnNode: AstNode, parent: AstNode | null, relPath: string): { name: string; kind: FunctionKind } {
    if (parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') {
        return { name: propertyName(asNode(parent.key)), kind: 'method' };
    }
    if (isSuiteCall(parent)) {
        const args = Array.isArray(parent?.arguments) ? parent.arguments : [];
        const label = asNode(args[0])?.value;
        return { name: `describe(${typeof label === 'string' ? label : ''})`, kind: 'suite' };
    }
    const name = inferFunctionName(fnNode, parent);
    if (/^use[A-Z0-9_]/.test(name)) return { name, kind: 'hook' };
    const isJsxFile = relPath.endsWith('.tsx') || relPath.endsWith('.jsx');
    if (/^[A-Z]/.test(name) && isJsxFile && containsJsx(asNode(fnNode.body))) {
        return { name, kind: 'component' };
    }
    return { name, kind: 'function' };
}

function isConcreteClassMethod(member: AstNode): boolean {
    if (member.type === 'MethodDefinition') {
        const value = asNode(member.value);
        return value?.type !== 'TSEmptyBodyFunctionExpression';
    }
    if (member.type === 'PropertyDefinition') {
        const value = asNode(member.value);
        return Boolean(value?.type && FUNCTION_NODE_TYPES.has(value.type));
    }
    return false;
}

function classNameOf(classNode: AstNode, parent: AstNode | null): string {
    const id = asNode(classNode.id);
    if (typeof id?.name === 'string') return id.name;
    if (parent?.type === 'VariableDeclarator') {
        const varId = asNode(parent.id);
        if (typeof varId?.name === 'string') return varId.name;
    }
    return '<anonymous>';
}

function collectSuppressions(
    comments: readonly { readonly value: string; readonly start: number }[],
    starts: readonly number[]
): SuppressionHit[] {
    const hits: SuppressionHit[] = [];
    for (const comment of comments) {
        const match = SUPPRESSION_PATTERN.exec(comment.value);
        if (!match) continue;
        const directive = match[1] ?? `@${match[2]!}`;
        hits.push({ line: offsetToLine(starts, comment.start), directive });
    }
    return hits;
}

export function analyzeSource(relPath: string, source: string, bytes: number): FileMetrics {
    const parsed = parseSync(relPath, source);
    const starts = buildLineStarts(source);
    const { lines, longest, lineWidths } = measureLineWidths(source);
    const functions: FunctionMetrics[] = [];
    const classes: ClassMetrics[] = [];

    function walk(node: AstNode, parent: AstNode | null): void {
        if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
            const start = typeof node.start === 'number' ? node.start : 0;
            const end = typeof node.end === 'number' ? node.end : start;
            const startLine = offsetToLine(starts, start);
            const endLine = offsetToLine(starts, Math.max(start, end - 1));
            const body = asNode(node.body);
            const members = Array.isArray(body?.body) ? body.body : [];
            const methods = members.filter((item) => {
                const member = asNode(item);
                return member !== null && isConcreteClassMethod(member);
            }).length;
            classes.push({ name: classNameOf(node, parent), startLine, endLine, lines: endLine - startLine + 1, methods });
        }

        if (node.type && FUNCTION_NODE_TYPES.has(node.type)) {
            const spanNode = parent?.type === 'MethodDefinition' ? parent : node;
            const start = typeof spanNode.start === 'number' ? spanNode.start : 0;
            const end = typeof spanNode.end === 'number' ? spanNode.end : start;
            const startLine = offsetToLine(starts, start);
            const endLine = offsetToLine(starts, Math.max(start, end - 1));
            const { name, kind } = classifyFunction(node, parent, relPath);
            const { complexity, depth } = measureFunction(node);
            functions.push({
                name,
                kind,
                startLine,
                endLine,
                lines: endLine - startLine + 1,
                params: countParams(node),
                complexity,
                depth
            });
        }

        for (const child of nodeChildren(node)) walk(child, node);
    }

    walk(parsed.program as unknown as AstNode, null);
    const parseErrors = parsed.errors.map((err) => err.message);
    const suppressions = collectSuppressions(parsed.comments, starts);

    return { file: relPath, lines, bytes, longestLine: longest, lineWidths, parseErrors, suppressions, functions, classes };
}

export function analyzeFile(relPath: string, absPath: string): FileMetrics {
    try {
        const source = readFileSync(absPath, 'utf8');
        const bytes = statSync(absPath).size;
        return analyzeSource(relPath, source, bytes);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            file: relPath,
            lines: 0,
            bytes: 0,
            longestLine: { line: 0, width: 0 },
            lineWidths: [],
            parseErrors: [`Failed to read file: ${message}`],
            suppressions: [],
            functions: [],
            classes: []
        };
    }
}
