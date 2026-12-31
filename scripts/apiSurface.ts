import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSync, Visitor, type ESTree } from 'vite';
import { addDeclarationExtensions, TSC } from './buildLibrary.ts';
import { BUN, libraryPackages, REPOSITORY_ROOT, run, type LibraryPackage } from './libraryPackages.ts';

/*
 * The surface of each entry point of each library package (`@tapeplot/core`, `@tapeplot/core/internal`, …), read from
 * the TypeScript declarations its build writes: every name the entry exports, what kind of thing it is, its
 * declaration as a user's editor sees it and its doc comment. `bun run api:report` writes it to api/,
 * `scripts/apiReport.test.ts` fails when the surface differs from what is checked in there or a public export has no doc
 * comment, and the pack check compares the declarations it packs with it too. See docs/api.md.
 *
 * Declarations are read with Vite's parser, not by pattern, and every name is followed through the files' imports and
 * re-exports to the declaration it stands for, so an alias or a re-export is reported as what it is.
 */

/** The folder the reports are checked in to. */
export const API_FOLDER = path.join(REPOSITORY_ROOT, 'api');

/** The checked-in report of an entry: `api/tapeplot-core.api.txt` for `@tapeplot/core`, `…-internal.api.txt` for its internal entry. */
export function reportFile(specifier: string): string {
    return path.join(API_FOLDER, `${specifier.replace(/^@/, '').replaceAll('/', '-')}.api.txt`);
}

/** Where a name leads: a declaration in one of the package's declaration files, or an export of another package. */
export type ApiTarget = { kind: 'declaration'; file: string; name: string } | { kind: 'package'; package: string; name: string };

/** One declaration of an exported name (a function's overloads, or a class and an interface merged, are several). */
export interface ApiDeclaration {
    /** The declaration file, relative to the package's declaration root (`storyBlind.d.ts`). */
    file: string;
    /** The kind of declaration: function, class, const, let, var, interface, type, enum or namespace. */
    kind: string;
    /** The declaration's text, with comments and private class members left out and `export`/`declare` dropped. */
    signature: string;
    /** Its doc comment's text (between `/**` and `*\/`), or null when it has none. */
    doc: string | null;
}

export interface ApiEntry {
    /** The name a user imports. */
    name: string;
    /** Exported with `export type`, so only its type can be imported even if it is a class or a value. */
    typeOnly: boolean;
    target: ApiTarget;
    /** The declarations it stands for; empty when it is another package's export passed on. */
    declarations: ApiDeclaration[];
}

/**
 * A declaration that public ones reach through the types they name, but that no export of the package names. A type
 * among them is a defect: a consumer cannot write it. A value reached through `typeof` is not, but its declaration is
 * still part of the API (a change to it changes the exported type built from it), so the report shows it too.
 */
export interface UnnamedDeclaration {
    name: string;
    declarations: ApiDeclaration[];
    /** The exports whose declarations reach it, directly or through other unnamed declarations. */
    reachedFrom: string[];
}

export interface ApiSurface {
    /** The entry's import specifier: `@tapeplot/core` or `@tapeplot/core/internal`. */
    specifier: string;
    /** Whether it is a package's root entry, which the stability promise covers; an internal entry is not. */
    root: boolean;
    entries: ApiEntry[];
    unnamed: UnnamedDeclaration[];
    /** Names the declarations use that resolve to nothing in their files: the globals of the libraries they compile against. */
    globals: string[];
    /** Other packages' exports the public declarations reach, as `package#name`: they must stay exported there. */
    packageReferences: string[];
}

/** Kinds of declaration that exist at run time; the others (interface, type) are types only. */
const VALUE_KINDS = new Set(['function', 'class', 'const', 'let', 'var', 'enum']);

/** The unnamed declarations that are types (not values reached through `typeof`): each one a defect. */
export function unnamedTypes(surface: ApiSurface): UnnamedDeclaration[] {
    return surface.unnamed.filter((unnamed) => unnamed.declarations.some((declaration) => !VALUE_ONLY_KINDS.has(declaration.kind)));
}

/** Kinds of declaration that are values and nothing else. */
const VALUE_ONLY_KINDS = new Set(['function', 'const', 'let', 'var']);

/** Whether an export can be imported as a value (it is not a type, and was not exported with `export type`). */
export function isRuntimeExport(entry: ApiEntry, surfaceOf: (specifier: string) => ApiSurface | undefined): boolean {
    if (entry.typeOnly) return false;
    if (entry.target.kind === 'package') {
        const { package: from, name } = entry.target;
        const passedOn = surfaceOf(from)?.entries.find((other) => other.name === name);
        if (passedOn === undefined) throw new Error(`${entry.name} is passed on from ${from}, which has no export ${name}`);
        return isRuntimeExport(passedOn, surfaceOf);
    }
    return entry.declarations.some((declaration) => VALUE_KINDS.has(declaration.kind));
}

interface Comment {
    type: 'Line' | 'Block';
    value: string;
    start: number;
    end: number;
}

interface LocalDeclaration {
    node: ESTree.Declaration;
    /** Where the statement starts, `export` included: its doc comment ends just before. */
    statementStart: number;
}

interface ExportBinding {
    /** The name in the module named by `source`, or in this module when `source` is null. */
    local: string;
    source: string | null;
    typeOnly: boolean;
}

interface DeclarationModule {
    file: string;
    code: string;
    comments: Comment[];
    imports: Map<string, { source: string; imported: string }>;
    locals: Map<string, LocalDeclaration[]>;
    exports: Map<string, ExportBinding>;
    starSources: string[];
}

/** Reads the declarations under a folder, with `index.d.ts` as the entry. */
class DeclarationTree {
    private readonly modules = new Map<string, DeclarationModule>();

    constructor(readonly root: string) {}

    module(file: string): DeclarationModule {
        const known = this.modules.get(file);
        if (known) return known;
        const parsed = parseDeclarationFile(file);
        this.modules.set(file, parsed);
        return parsed;
    }

    /** The file a relative module name in `from` names. */
    resolveFile(from: string, specifier: string): string {
        const base = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ''));
        for (const candidate of [`${base}.d.ts`, path.join(base, 'index.d.ts')]) if (existsSync(candidate)) return candidate;
        throw new Error(`${from} imports ${specifier}, which names no declaration file under ${this.root}`);
    }

    /** What an export of a module stands for, followed through re-exports and imports. */
    resolveExport(file: string, name: string, seen: ReadonlySet<string> = new Set()): ApiTarget {
        const key = `${file}#${name}`;
        if (seen.has(key)) throw new Error(`${name} is re-exported in a cycle through ${file}`);
        const next = new Set(seen).add(key);
        const module = this.module(file);
        const binding = module.exports.get(name);
        if (binding) {
            if (binding.source === null) {
                const target = this.resolveLocal(module, binding.local, next);
                if (target === null) throw new Error(`${file} exports ${binding.local}, which it neither declares nor imports`);
                return target;
            }
            return this.resolveIn(file, binding.source, binding.local, next);
        }
        for (const source of module.starSources) {
            const target = this.module(this.resolveFile(file, source)).exports.has(name);
            if (target) return this.resolveIn(file, source, name, next);
        }
        throw new Error(`${file} has no export ${name}`);
    }

    /** What a name in a module's scope stands for; null when the module neither declares nor imports it (a global). */
    resolveLocal(module: DeclarationModule, name: string, seen: ReadonlySet<string> = new Set()): ApiTarget | null {
        if (module.locals.has(name)) return { kind: 'declaration', file: module.file, name };
        const imported = module.imports.get(name);
        if (!imported) return null;
        return this.resolveIn(module.file, imported.source, imported.imported, seen);
    }

    private resolveIn(from: string, source: string, name: string, seen: ReadonlySet<string>): ApiTarget {
        if (!source.startsWith('.')) return { kind: 'package', package: source, name };
        return this.resolveExport(this.resolveFile(from, source), name, seen);
    }

    declarationsOf(target: ApiTarget & { kind: 'declaration' }): LocalDeclaration[] {
        const found = this.module(target.file).locals.get(target.name);
        if (!found) throw new Error(`${target.file} does not declare ${target.name}`);
        return found;
    }
}

const LOCAL_DECLARATION_TYPES = new Set([
    'VariableDeclaration',
    'FunctionDeclaration',
    'TSDeclareFunction',
    'ClassDeclaration',
    'TSTypeAliasDeclaration',
    'TSInterfaceDeclaration',
    'TSEnumDeclaration',
    'TSModuleDeclaration'
]);

const UNSUPPORTED_EXPORT_TYPES = new Set(['ExportDefaultDeclaration', 'TSExportAssignment', 'TSNamespaceExportDeclaration']);

function recordImportDeclaration(module: DeclarationModule, statement: ESTree.ImportDeclaration): void {
    for (const specifier of statement.specifiers) {
        const imported =
            specifier.type === 'ImportSpecifier'
                ? exportName(specifier.imported)
                : specifier.type === 'ImportDefaultSpecifier'
                  ? 'default'
                  : '*';
        module.imports.set(specifier.local.name, { source: statement.source.value, imported });
    }
}

function recordNamedExport(
    module: DeclarationModule,
    statement: ESTree.ExportNamedDeclaration,
    declare: (node: ESTree.Declaration, statementStart: number) => string[]
): void {
    const source = statement.source?.value ?? null;
    if (statement.declaration) {
        for (const name of declare(statement.declaration, statement.start)) {
            module.exports.set(name, { local: name, source: null, typeOnly: false });
        }
    }
    for (const specifier of statement.specifiers) {
        module.exports.set(exportName(specifier.exported), {
            local: exportName(specifier.local),
            source,
            typeOnly: statement.exportKind === 'type' || specifier.exportKind === 'type'
        });
    }
}

function parseDeclarationFile(file: string): DeclarationModule {
    const code = readFileSync(file, 'utf8');
    const parsed = parseSync(file, code, { lang: 'dts' });
    const [firstError] = parsed.errors;
    if (firstError) throw new Error(`${file} does not parse: ${firstError.message}`);
    const module: DeclarationModule = {
        file,
        code,
        comments: [...parsed.comments].sort((a, b) => a.start - b.start),
        imports: new Map(),
        locals: new Map(),
        exports: new Map(),
        starSources: []
    };
    const declare = (node: ESTree.Declaration, statementStart: number): string[] => {
        const names = declaredNames(node, file);
        for (const name of names) module.locals.set(name, [...(module.locals.get(name) ?? []), { node, statementStart }]);
        return names;
    };
    for (const statement of parsed.program.body) {
        if (statement.type === 'ImportDeclaration') {
            recordImportDeclaration(module, statement);
        } else if (statement.type === 'ExportNamedDeclaration') {
            recordNamedExport(module, statement, declare);
        } else if (statement.type === 'ExportAllDeclaration') {
            if (statement.exported !== null) throw new Error(`${file}: \`export * as\` is not supported by the API report`);
            module.starSources.push(statement.source.value);
        } else if (UNSUPPORTED_EXPORT_TYPES.has(statement.type)) {
            throw new Error(`${file}: a ${statement.type} is not supported by the API report; the packages export names only`);
        } else if (LOCAL_DECLARATION_TYPES.has(statement.type)) {
            declare(statement as ESTree.Declaration, statement.start);
        }
    }
    return module;
}

function exportName(name: ESTree.ModuleExportName): string {
    return name.type === 'Literal' ? name.value : name.name;
}

function declaredNames(node: ESTree.Declaration, file: string): string[] {
    switch (node.type) {
        case 'VariableDeclaration':
            return node.declarations.map((declarator) => {
                if (declarator.id.type !== 'Identifier') throw new Error(`${file}: a destructured declaration is not supported`);
                return declarator.id.name;
            });
        case 'TSModuleDeclaration':
            if (node.id.type !== 'Identifier') throw new Error(`${file}: a module declaration named by a string is not supported`);
            return [node.id.name];
        case 'TSImportEqualsDeclaration':
            throw new Error(`${file}: \`import =\` is not supported by the API report`);
        default:
            if (!node.id) throw new Error(`${file}: a ${node.type} without a name`);
            return [node.id.name];
    }
}

function declarationKind(node: ESTree.Declaration): string {
    switch (node.type) {
        case 'VariableDeclaration':
            return node.kind;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'TSDeclareFunction':
        case 'TSEmptyBodyFunctionExpression':
            return 'function';
        case 'ClassDeclaration':
        case 'ClassExpression':
            return 'class';
        case 'TSTypeAliasDeclaration':
            return 'type';
        case 'TSInterfaceDeclaration':
            return 'interface';
        case 'TSEnumDeclaration':
            return 'enum';
        case 'TSModuleDeclaration':
            return 'namespace';
        case 'TSImportEqualsDeclaration':
            return 'import';
    }
}

/** A sub-tree wrapped as a program, since Vite's visitor walks programs. */
function asProgram(node: ESTree.Declaration): ESTree.Program {
    return { type: 'Program', body: [node], sourceType: 'module', hashbang: null, start: node.start, end: node.end };
}

function leftmostName(name: ESTree.TSTypeName | ESTree.TSImportTypeQualifier | ESTree.Expression): string | null {
    switch (name.type) {
        case 'Identifier':
            return name.name;
        case 'TSQualifiedName':
            return leftmostName(name.left);
        case 'MemberExpression':
            return leftmostName(name.object);
        default:
            return null;
    }
}

/** A name a declaration refers to: in its own module's scope, or an export of the module `source` names. */
interface Reference {
    name: string;
    source: string | null;
}

function references(node: ESTree.Declaration): { found: Reference[]; typeParameters: Set<string> } {
    const typeParameters = new Set<string>();
    const found: Reference[] = [];
    const add = (name: string | null): void => {
        if (name !== null) found.push({ name, source: null });
    };
    new Visitor({
        TSTypeParameter: (parameter) => typeParameters.add(parameter.name.name),
        TSMappedType: (mapped) => typeParameters.add(mapped.key.name),
        TSTypeReference: (reference) => add(leftmostName(reference.typeName)),
        TSTypeQuery: (query) => {
            if (query.exprName.type !== 'TSImportType') add(leftmostName(query.exprName));
        },
        TSImportType: (imported) => {
            const name = imported.qualifier === null ? null : leftmostName(imported.qualifier);
            if (name !== null) found.push({ name, source: imported.source.value });
        },
        TSInterfaceHeritage: (heritage) => add(leftmostName(heritage.expression)),
        TSClassImplements: (implemented) => add(leftmostName(implemented.expression)),
        ClassDeclaration: (declared) => {
            if (declared.superClass) add(leftmostName(declared.superClass));
        },
        TSModuleDeclaration: () => {
            throw new Error('A namespace in a public declaration is not supported by the API report');
        }
    }).visit(asProgram(node));
    // A type parameter (a mapped type's key included) is named only inside the declaration that declares it. The caller
    // refuses one that shadows a name of the module, which would make this filter drop a real reference.
    return { found: found.filter((reference) => reference.source !== null || !typeParameters.has(reference.name)), typeParameters };
}

/** The text of a declaration as the report shows it: no comments, no private class members, no `export`/`declare`. */
function signature(module: DeclarationModule, node: ESTree.Declaration): string {
    const cut: { start: number; end: number }[] = module.comments.filter(
        (comment) => comment.start >= node.start && comment.end <= node.end
    );
    const dropPrivate = (member: ESTree.MethodDefinition | ESTree.PropertyDefinition | ESTree.AccessorProperty): void => {
        const isConstructor = member.type !== 'PropertyDefinition' && 'kind' in member && member.kind === 'constructor';
        if (member.key.type === 'PrivateIdentifier' || (member.accessibility === 'private' && !isConstructor)) cut.push(member);
    };
    new Visitor({
        MethodDefinition: dropPrivate,
        TSAbstractMethodDefinition: dropPrivate,
        PropertyDefinition: dropPrivate,
        TSAbstractPropertyDefinition: dropPrivate,
        AccessorProperty: dropPrivate,
        TSAbstractAccessorProperty: dropPrivate
    }).visit(asProgram(node));
    cut.sort((a, b) => a.start - b.start);
    let text = '';
    let at = node.start;
    for (const range of cut) {
        if (range.start < at) continue;
        text += module.code.slice(at, range.start);
        at = range.end;
    }
    text += module.code.slice(at, node.end);
    const lines = text
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim() !== '');
    // Lines after the first keep the indentation they have in the file, where the declaration starts at column 0.
    const first = (lines[0] ?? '').replace(/^(export\s+)?(declare\s+)?/, '');
    return [first, ...lines.slice(1)].join('\n');
}

/** The doc comment written just before a statement, if any. */
function docComment(module: DeclarationModule, statementStart: number): string | null {
    let preceding: Comment | undefined;
    for (const comment of module.comments) {
        if (comment.end > statementStart) break;
        preceding = comment;
    }
    if (!preceding || preceding.type !== 'Block' || !preceding.value.startsWith('*')) return null;
    if (module.code.slice(preceding.end, statementStart).trim() !== '') return null;
    return preceding.value.slice(1);
}

function targetKey(target: ApiTarget): string {
    return target.kind === 'declaration' ? `${target.file}#${target.name}` : `${target.package}#${target.name}`;
}

type DeclarationTarget = ApiTarget & { kind: 'declaration' };

interface ReachabilityCollector {
    readonly tree: DeclarationTree;
    readonly exported: ReadonlySet<string>;
    readonly namedElsewhere: ReadonlySet<string>;
    readonly describe: (target: DeclarationTarget) => ApiDeclaration[];
    readonly unnamed: Map<string, UnnamedDeclaration>;
    readonly globals: Set<string>;
    readonly packageReferences: Set<string>;
}

function assertNoShadowedTypeParameters(current: DeclarationTarget, module: DeclarationModule, typeParameters: ReadonlySet<string>): void {
    for (const parameter of typeParameters) {
        if (module.locals.has(parameter) || module.imports.has(parameter)) {
            throw new Error(`${current.file}: a type parameter of ${current.name} shadows ${parameter} of the module`);
        }
    }
}

function resolveReferenceTarget(
    tree: DeclarationTree,
    current: DeclarationTarget,
    module: DeclarationModule,
    reference: Reference
): ApiTarget | null {
    if (reference.source === null) return tree.resolveLocal(module, reference.name);
    if (reference.source.startsWith('.')) return tree.resolveExport(tree.resolveFile(current.file, reference.source), reference.name);
    return { kind: 'package', package: reference.source, name: reference.name };
}

function visitDeclarationReferences(
    collector: ReachabilityCollector,
    exportedName: string,
    current: DeclarationTarget,
    queue: DeclarationTarget[],
    visited: Set<string>
): void {
    const module = collector.tree.module(current.file);
    for (const { node } of collector.tree.declarationsOf(current)) {
        const { found, typeParameters } = references(node);
        assertNoShadowedTypeParameters(current, module, typeParameters);
        for (const reference of found) {
            const target = resolveReferenceTarget(collector.tree, current, module, reference);
            if (target === null) {
                collector.globals.add(reference.name);
                continue;
            }
            // Another package's export is named through that package; only this package's own can be unnamed.
            if (target.kind === 'package') {
                collector.packageReferences.add(targetKey(target));
                continue;
            }
            const key = targetKey(target);
            if (visited.has(key)) continue;
            visited.add(key);
            // Another entry's export is that entry's report's business, and so is what it reaches.
            if (collector.namedElsewhere.has(key)) continue;
            queue.push(target);
            if (collector.exported.has(key)) continue;
            const known = collector.unnamed.get(key);
            if (known) {
                if (!known.reachedFrom.includes(exportedName)) known.reachedFrom.push(exportedName);
            } else {
                collector.unnamed.set(key, { name: target.name, declarations: collector.describe(target), reachedFrom: [exportedName] });
            }
        }
    }
}

function collectExportReachability(collector: ReachabilityCollector, exportedEntry: ApiEntry): void {
    if (exportedEntry.target.kind !== 'declaration') {
        collector.packageReferences.add(targetKey(exportedEntry.target));
        return;
    }
    const queue: DeclarationTarget[] = [exportedEntry.target];
    const visited = new Set<string>([targetKey(exportedEntry.target)]);
    while (queue.length > 0) {
        const current = queue.shift();
        if (current === undefined) break;
        visitDeclarationReferences(collector, exportedEntry.name, current, queue, visited);
    }
}

/**
 * Reads an entry's surface from the declarations under `declarationRoot` (its `<stem>.d.ts` and what that imports).
 * `namedElsewhere` holds the declarations another entry of the package exports (as `file#name`), which this entry's
 * declarations may name without exporting them: an internal entry names the root entry's types.
 */
export function readApiSurface(
    entry: { specifier: string; stem: string; root: boolean },
    declarationRoot: string,
    namedElsewhere: ReadonlySet<string> = new Set()
): ApiSurface {
    const tree = new DeclarationTree(declarationRoot);
    const entryFile = path.join(declarationRoot, `${entry.stem}.d.ts`);
    const relative = (file: string): string => path.relative(declarationRoot, file).split(path.sep).join('/');
    const describe = (target: DeclarationTarget): ApiDeclaration[] => {
        const module = tree.module(target.file);
        return tree.declarationsOf(target).map(({ node, statementStart }) => ({
            file: relative(target.file),
            kind: declarationKind(node),
            signature: signature(module, node),
            doc: docComment(module, statementStart)
        }));
    };

    const entries: ApiEntry[] = [...tree.module(entryFile).exports.entries()].map(([name, binding]): ApiEntry => {
        const target = tree.resolveExport(entryFile, name);
        return { name, typeOnly: binding.typeOnly, target, declarations: target.kind === 'declaration' ? describe(target) : [] };
    });
    if (tree.module(entryFile).starSources.length > 0) throw new Error(`${entryFile} has \`export *\`, which the API report does not list`);
    entries.sort((a, b) => compareNames(a.name, b.name));

    // Every declaration a public one reaches through the types it names, and whether an export names it.
    const collector: ReachabilityCollector = {
        tree,
        exported: new Set(entries.map((item) => targetKey(item.target))),
        namedElsewhere,
        describe,
        unnamed: new Map(),
        globals: new Set(),
        packageReferences: new Set()
    };
    for (const exportedEntry of entries) collectExportReachability(collector, exportedEntry);
    return {
        specifier: entry.specifier,
        root: entry.root,
        entries,
        unnamed: [...collector.unnamed.values()].sort((a, b) => compareNames(a.name, b.name)),
        globals: [...collector.globals].sort(compareNames),
        packageReferences: [...collector.packageReferences].sort(compareNames)
    };
}

/** Names in a reading order that does not depend on the machine's locale: case-insensitive, then by code point. */
function compareNames(a: string, b: string): number {
    const lowerA = a.toLowerCase();
    const lowerB = b.toLowerCase();
    if (lowerA !== lowerB) return lowerA < lowerB ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
}

/** The line that starts each export's part of a report. */
function entryHeading(entry: ApiEntry): string {
    if (entry.target.kind === 'package') {
        const passedOn = entry.target.name === entry.name ? '' : ` as ${entry.target.name}`;
        return `// ${entry.name}: passed on from ${entry.target.package}${passedOn}${entry.typeOnly ? ', as a type only' : ''}`;
    }
    const kinds = [...new Set(entry.declarations.map((declaration) => declaration.kind))].join(' and ');
    const alias = entry.target.name === entry.name ? '' : `, declared as ${entry.target.name}`;
    // An interface or type alias is a type only however it is exported; a value exported with `export type` is noted.
    const valueAsType = entry.typeOnly && entry.declarations.some((declaration) => VALUE_KINDS.has(declaration.kind));
    return `// ${entry.name}: ${kinds}${alias}${valueAsType ? ', exported as a type only' : ''}`;
}

/** The checked-in report of a surface: a short header, then each export's heading and declarations, by name. */
export function apiReport(surface: ApiSurface): string {
    const header = surface.root
        ? [
              `// The public API of ${surface.specifier}: every export and its declaration, read from the declarations the build`,
              '// writes, comments and private members left out. Written by `bun run api:report`; do not edit it by hand. A change',
              '// here is a change to what users of the package can import, to be reviewed as such (docs/api.md).'
          ]
        : [
              `// ${surface.specifier}, for Tapeplot's own packages and outside the stability promise: every export and its`,
              '// declaration, read from the declarations the build writes, comments and private members left out. Written by',
              '// `bun run api:report`; do not edit it by hand. A change here is reviewed like any other (docs/api.md).'
          ];
    const parts = surface.entries.map((entry) =>
        [entryHeading(entry), ...entry.declarations.map((declaration) => declaration.signature)].join('\n')
    );
    // Then what the exports are built from but do not export, by name: changing one changes them.
    const unexported = surface.unnamed.map((unnamed) => {
        const kinds = [...new Set(unnamed.declarations.map((declaration) => declaration.kind))].join(' and ');
        const files = [...new Set(unnamed.declarations.map((declaration) => declaration.file))].join(', ');
        const heading = `// ${unnamed.name} (not exported, in ${files}): ${kinds}, reached through ${unnamed.reachedFrom.join(', ')}`;
        return [heading, ...unnamed.declarations.map((declaration) => declaration.signature)].join('\n');
    });
    return `${[header.join('\n'), ...parts, ...unexported].join('\n\n')}\n`;
}

/** A report's exports by name, each with its part of the report, to say which ones changed. */
function reportParts(report: string): Map<string, string> {
    const parts = new Map<string, string>();
    // Parts are separated by blank lines; the first is the header. Extra blank lines (a hand edit) are not parts.
    for (const part of report
        .split(/\n[ \t]*\n/)
        .slice(1)
        .map((text) => text.trim())
        .filter((text) => text !== '')) {
        const name = /^\/\/ ([^:]+):/.exec(part)?.[1];
        if (name === undefined) throw new Error(`A report part does not start with "// <name>:": ${part.slice(0, 80)}`);
        if (parts.has(name)) throw new Error(`A report has two parts headed ${name}`);
        parts.set(name, part);
    }
    return parts;
}

/**
 * What differs between a checked-in report and the surface as built, for a person: the exports added, removed and
 * changed, each with its declaration. Null when the two are the same text.
 */
export function describeReportChange(checkedIn: string, current: string): string | null {
    if (checkedIn === current) return null;
    const before = reportParts(checkedIn);
    const after = reportParts(current);
    const lines: string[] = [];
    const indent = (text: string): string =>
        text
            .split('\n')
            .map((line) => `    ${line}`)
            .join('\n');
    for (const [name, part] of after) if (!before.has(name)) lines.push(`Added ${name}:\n${indent(part)}`);
    for (const [name, part] of before) if (!after.has(name)) lines.push(`Removed ${name}:\n${indent(part)}`);
    for (const [name, part] of after) {
        const old = before.get(name);
        if (old !== undefined && old !== part) lines.push(`Changed ${name}, from:\n${indent(old)}\nto:\n${indent(part)}`);
    }
    if (lines.length === 0) lines.push('The exports are the same, but the report is laid out differently (its header, order or spacing).');
    return lines.join('\n\n');
}

/** What to tell a person whose surface no longer matches the checked-in report. */
export function reportMismatchMessage(specifier: string, change: string): string {
    return (
        `The API of ${specifier} differs from ${path.relative(REPOSITORY_ROOT, reportFile(specifier))}:\n\n${change}\n\n` +
        'If the change is intended, run `bun run api:report` and commit the updated report with it, so that the change to ' +
        'the API is reviewed as one (docs/api.md). If not, undo the change to the exports.'
    );
}

/** What to tell a person whose public declarations name types the package does not export. */
export function unnamedTypesMessage(surface: ApiSurface): string {
    const rows = unnamedTypes(surface).map((type) => {
        const where = type.declarations.map((declaration) => `${declaration.kind}, ${declaration.file}`).join('; ');
        const from = `${type.reachedFrom.slice(0, 5).join(', ')}${type.reachedFrom.length > 5 ? ', …' : ''}`;
        return `- ${type.name} (${where}), named by ${from}`;
    });
    return (
        `${surface.specifier}'s declarations name types it does not export, so a user cannot write them:\n` +
        `${rows.join('\n')}\nExport each from the entry's module in src/ (as a type), or stop naming it in an exported declaration.`
    );
}

/**
 * The declarations a package keeps in types/ of packages it runs beside and that are not installed here, as React Native is
 * not: each by the package's name.
 */
export function standInTypes(library: LibraryPackage): { name: string; file: string }[] {
    const folder = path.join(library.dir, 'types');
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
        .filter((file) => file.endsWith('.d.ts'))
        .map((file) => ({ name: file.slice(0, -'.d.ts'.length), file: path.join(folder, file) }));
}

/**
 * Writes every library package's declarations into `work`, exactly as the build writes them into dist/ (the same
 * compiler and settings, each package checked against the declarations of those before it, the same extensions),
 * without touching dist/. Returns each package's declaration root, in build order.
 */
export function emitDeclarations(work: string): { library: LibraryPackage; root: string }[] {
    if (!existsSync(TSC)) throw new Error(`The TypeScript compiler is missing at ${TSC}: run \`bun install\` at the repository root`);
    const emitted: { library: LibraryPackage; root: string }[] = [];
    for (const library of libraryPackages()) {
        const root = path.join(work, library.folder);
        const config = path.join(work, `${library.folder}.tsconfig.json`);
        // The build's own settings, writing elsewhere and reading the packages before this one from there.
        const paths = Object.fromEntries([
            ...emitted.flatMap((built) =>
                built.library.manifest.entries.map((entry) => [entry.specifier, [path.join(built.root, `${entry.stem}.d.ts`)]] as const)
            ),
            ...standInTypes(library).map(({ name, file }) => [name, [file]] as const)
        ]);
        writeFileSync(
            config,
            `${JSON.stringify(
                {
                    extends: path.join(library.dir, 'tsconfig.build.json'),
                    compilerOptions: { rootDir: path.join(library.dir, 'src'), outDir: root, paths },
                    include: [path.join(library.dir, 'src')]
                },
                null,
                4
            )}\n`
        );
        run(BUN, [TSC, '-p', config], { cwd: library.dir });
        addDeclarationExtensions(root);
        emitted.push({ library, root });
    }
    return emitted;
}

/** Every entry's surface as the sources stand, read from declarations written to a temporary folder; roots first. */
export function currentSurfaces(): ApiSurface[] {
    const work = mkdtempSync(path.join(os.tmpdir(), 'tapeplot-api-'));
    try {
        return emitDeclarations(work).flatMap(({ library, root }) => packageSurfaces(library, root));
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

/**
 * A package's entries' surfaces, read from its declarations under `declarationRoot`: the root entry's, then each other
 * entry's, which may name what the root entry exports.
 */
export function packageSurfaces(library: LibraryPackage, declarationRoot: string): ApiSurface[] {
    const [rootEntry, ...others] = library.manifest.entries;
    if (rootEntry === undefined || !rootEntry.root) throw new Error(`${library.manifest.name} lists no root entry first`);
    const rootSurface = readApiSurface(rootEntry, declarationRoot);
    const named = new Set(rootSurface.entries.map((entry) => targetKey(entry.target)));
    return [rootSurface, ...others.map((entry) => readApiSurface(entry, declarationRoot, named))];
}

/** The exports of a root entry that have no doc comment: each one a defect, as a user would get no help in an editor. */
export function undocumentedExports(surface: ApiSurface): string[] {
    if (!surface.root) return [];
    return surface.entries
        .filter(
            (entry) => entry.target.kind === 'package' || !entry.declarations.some((declaration) => (declaration.doc ?? '').trim() !== '')
        )
        .map((entry) => entry.name);
}

/** What to tell a person whose root entry has exports without a doc comment. */
export function undocumentedExportsMessage(surface: ApiSurface): string {
    return (
        `${surface.specifier} exports names without a doc comment: ${undocumentedExports(surface).join(', ')}.\n` +
        'Give each a doc comment saying what it is in a sentence a user can act on (units, what it returns, when it throws).'
    );
}

/** Exports another package defines, passed on: none may be, as each name is exported only by the package defining it. */
export function passedOnExports(surface: ApiSurface): string[] {
    return surface.entries.filter((entry) => entry.target.kind === 'package').map((entry) => entry.name);
}

/** The other packages' internal entries a root entry's declarations reach, which a user could not import. */
export function internalReferences(surface: ApiSurface): string[] {
    if (!surface.root) return [];
    return surface.packageReferences.filter((reference) => /^@tapeplot\/[^/#]+\/[^#]+#/.test(reference));
}

/**
 * Null when a surface matches its checked-in report; otherwise what to tell a person, naming each export added,
 * removed or changed, or the missing report.
 */
export function reportMismatch(surface: ApiSurface): string | null {
    const file = reportFile(surface.specifier);
    if (!existsSync(file)) {
        return `${path.relative(REPOSITORY_ROOT, file)}, the report of ${surface.specifier}'s API, is missing: run \`bun run api:report\`.`;
    }
    const change = describeReportChange(readFileSync(file, 'utf8'), apiReport(surface));
    return change === null ? null : reportMismatchMessage(surface.specifier, change);
}
