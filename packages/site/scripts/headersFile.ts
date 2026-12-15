/*
 * The `_headers` file Cloudflare Pages reads: a path pattern on a line of its own, then its headers indented under it as
 * `Name: value`; `#` starts a comment line. A pattern's `*` stands for any run of characters. Every rule whose pattern
 * matches a path applies to it, and a header set by more than one is joined with a comma, as Pages joins it. Read here
 * so that the browser test serves the built site with the same headers, and the unit test can check them.
 */

/** One rule of the file: the path pattern and the headers it sets, in the file's order. */
export interface HeaderRule {
    pattern: string;
    headers: ReadonlyArray<readonly [name: string, value: string]>;
}

/** Parses the file, throwing with the line number on a line it does not understand. */
export function parseHeadersFile(text: string): HeaderRule[] {
    const rules: { pattern: string; headers: [string, string][] }[] = [];
    text.split('\n').forEach((line, index) => {
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) return;
        if (!/^\s/.test(line)) {
            if (!trimmed.startsWith('/')) throw new Error(`_headers line ${index + 1}: a path pattern must start with "/"`);
            rules.push({ pattern: trimmed, headers: [] });
            return;
        }
        const rule = rules.at(-1);
        const colon = trimmed.indexOf(':');
        if (!rule) throw new Error(`_headers line ${index + 1}: a header before any path pattern`);
        if (colon <= 0) throw new Error(`_headers line ${index + 1}: a header must be "Name: value"`);
        rule.headers.push([trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1).trim()]);
    });
    return rules;
}

/** Whether `pathname` matches `pattern`, whose `*` stands for any run of characters. */
export function patternMatches(pattern: string, pathname: string): boolean {
    const source = pattern
        .split('*')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${source}$`).test(pathname);
}

/** The headers every matching rule sets for `pathname`, by lower-case name, a name set twice joined with a comma. */
export function headersFor(rules: readonly HeaderRule[], pathname: string): Map<string, string> {
    const headers = new Map<string, string>();
    for (const rule of rules) {
        if (!patternMatches(rule.pattern, pathname)) continue;
        for (const [name, value] of rule.headers) {
            const key = name.toLowerCase();
            const before = headers.get(key);
            headers.set(key, before === undefined ? value : `${before}, ${value}`);
        }
    }
    return headers;
}
