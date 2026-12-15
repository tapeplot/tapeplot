import { parseSync, Visitor } from 'vite';

/** A module name in a file, and where its string literal (quotes included) is. */
export interface ModuleSpecifier {
    value: string;
    start: number;
    end: number;
}

interface Literal {
    value: string;
    start: number;
    end: number;
}

/**
 * Every module a built file names: static and dynamic imports, re-exports, `import('…')` types and `require` imports
 * of a declaration file. Read from the parsed file (Vite's own parser), so text in strings and comments is never
 * taken for an import. A file that does not parse, or a dynamic import of a computed name, throws.
 */
export function moduleSpecifiers(file: string, code: string): ModuleSpecifier[] {
    const parsed = parseSync(file, code, { lang: file.endsWith('.d.ts') ? 'dts' : 'js' });
    const [firstError] = parsed.errors;
    if (firstError) throw new Error(`${file} does not parse: ${firstError.message}`);
    const found: ModuleSpecifier[] = [];
    const add = (literal: Literal): void => {
        const quoted = code.slice(literal.start, literal.end);
        if (quoted.length < 2 || quoted.slice(1, -1) !== literal.value) {
            throw new Error(`${file}: the parser placed "${literal.value}" at ${literal.start}, where the text is ${quoted}`);
        }
        found.push({ value: literal.value, start: literal.start, end: literal.end });
    };
    new Visitor({
        ImportDeclaration: (node) => add(node.source),
        ExportNamedDeclaration: (node) => {
            if (node.source) add(node.source);
        },
        ExportAllDeclaration: (node) => add(node.source),
        TSImportType: (node) => add(node.source),
        TSExternalModuleReference: (node) => add(node.expression),
        ImportExpression: (node) => {
            const source = node.source;
            if (source.type !== 'Literal' || typeof source.value !== 'string') {
                throw new Error(`${file} imports a module whose name is computed, which no check can follow`);
            }
            add({ value: source.value, start: source.start, end: source.end });
        }
    }).visit(parsed.program);
    return found;
}

/** The file with some of its module names replaced; `replace` returns the new name, or the same one to keep it. */
export function replaceModuleSpecifiers(file: string, code: string, replace: (specifier: string) => string): string {
    let result = '';
    let at = 0;
    for (const specifier of moduleSpecifiers(file, code).sort((a, b) => a.start - b.start)) {
        const quote = code[specifier.start] ?? "'";
        result += `${code.slice(at, specifier.start)}${quote}${replace(specifier.value)}${quote}`;
        at = specifier.end;
    }
    return result + code.slice(at);
}
