import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { buildNativeParts, fillNativeParts, inlineScript, sourceHash, type NativeParts } from './nativePage.ts';

// The document the WebView of @tapeplot/react-native shows, as the build makes it.

let parts: NativeParts;
let work: string;

beforeAll(() => {
    parts = buildNativeParts();
    work = mkdtempSync(path.join(tmpdir(), 'tapeplot-native-page-'));
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** What a module's code exports as its default. */
async function valueOf(code: string): Promise<unknown> {
    const file = path.join(work, `${Bun.hash(code)}.mjs`);
    writeFileSync(file, code);
    const module = (await import(file)) as { default: unknown };
    return module.default;
}

/** The text of the page's one element of this name. */
function only(element: string): string {
    const found = [...parts.page.matchAll(new RegExp(`<${element}>([^]*?)</${element}>`, 'g'))];
    expect(found, `one <${element}>`).toHaveLength(1);
    return found[0]![1]!;
}

describe('the chart page', () => {
    test('may run its own script, wear its own style and load nothing', () => {
        const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(parts.page)?.[1];
        expect(policy?.split('; ')).toEqual([
            "default-src 'none'",
            `script-src '${sourceHash(only('script'))}'`,
            `style-src '${sourceHash(only('style'))}'`,
            "base-uri 'none'",
            "form-action 'none'"
        ]);
        // The policy stands before anything it governs.
        expect(parts.page.indexOf('Content-Security-Policy')).toBeLessThan(parts.page.indexOf('<style>'));
    });

    test('is whole in itself: it names no file and no place on the machine that built it', () => {
        const markup = parts.page.replace(only('script'), '');
        expect(markup).not.toMatch(/\s(src|href|srcdoc)=/);
        for (const text of ['file://', homedir(), 'sourceMappingURL', 'http://', 'https://']) expect(parts.page).not.toContain(text);
    });

    test('runs no text as code', () => {
        expect(only('script')).not.toMatch(/\beval\(|new Function\(|\.innerHTML\s*=|document\.write/);
    });

    test('has the two themes the native controls wear', () => {
        const themes = JSON.parse(parts.themes) as Record<string, Record<string, string>>;
        expect(Object.keys(themes)).toEqual(['dark', 'light']);
        for (const theme of Object.values(themes)) expect(theme['bg']).toMatch(/^#[0-9a-f]{6}$/i);
    });
});

test('a program cannot end its own script element, and means what it did', async () => {
    const program = 'const a = "</script><!-- <SCRIPT>"; a';
    const inline = inlineScript(program);
    expect(inline).not.toMatch(/<\/?script|<!--/i);
    expect(await valueOf(inline.replace('; a', '; export default a'))).toBe('</script><!-- <SCRIPT>');
});

describe('putting the parts in a module', () => {
    const fill = (code: string, given: NativeParts): string => {
        const file = path.join(work, 'module.js');
        writeFileSync(file, code);
        fillNativeParts(file, given);
        return readFileSync(file, 'utf8');
    };
    const module = "export default { page: '__TAPEPLOT_CHART_PAGE__', themes: `__TAPEPLOT_CHART_THEMES__` };\n";

    test('each is a string on the line its name was on, whatever is in it', async () => {
        const page = 'a "quoted" \\ `line`\n$& ${x} \u2028 \u2029 $1';
        const filled = fill(module, { page, themes: '{}' });
        expect(filled.split('\n')).toHaveLength(2);
        expect(filled).not.toMatch(/[\u2028\u2029]/);
        expect(await valueOf(filled)).toEqual({ page, themes: '{}' });
    });

    test('a module without a place for one, or with two, stops the build', () => {
        expect(() => fill('export const page = "";', { page: '', themes: '' })).toThrow('0 places for its page');
        expect(() => fill(module + module, { page: '', themes: '' })).toThrow('2 places for its page');
    });
});
