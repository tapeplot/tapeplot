import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BUN, REPOSITORY_ROOT, run, SOURCE_CONDITION } from './libraryPackages.ts';

/*
 * The chart page of @tapeplot/react-native: the HTML document its WebView shows, with @tapeplot/web and the page's own program
 * (packages/react-native/page/) in it as one script. The package's build writes it into the package's module as a string, so an
 * app has it in its own bundle and needs no network and no file. It is not checked in, as it changes with every source it is
 * made from.
 *
 * Its Content-Security-Policy lets it run that one script and use that one style sheet, both named by their hash, and load
 * nothing at all.
 */

/** The folder, under packages/, of the package the page belongs to. */
export const NATIVE_FOLDER = 'react-native';

const PACKAGE = path.join(REPOSITORY_ROOT, 'packages', NATIVE_FOLDER);
const PAGE_SOURCES = path.join(PACKAGE, 'page');
const WORK = path.join(REPOSITORY_ROOT, 'node_modules/.tmp/tapeplot-native-page');

/** Builds the chart page from the sources and returns its HTML. */
export function buildChartPage(): string {
    mkdirSync(WORK, { recursive: true });
    const program = path.join(WORK, 'page.js');
    run(
        BUN,
        [
            'build',
            path.join(PAGE_SOURCES, 'main.ts'),
            '--minify',
            '--format=iife',
            '--target=browser',
            `--conditions=${SOURCE_CONDITION}`,
            `--outfile=${program}`
        ],
        { cwd: PACKAGE, env: { ...process.env, NODE_ENV: 'production' } }
    );
    const script = inlineScript(readFileSync(program, 'utf8').trim());
    const style = readFileSync(path.join(PAGE_SOURCES, 'page.css'), 'utf8').trim();
    const policy = [
        "default-src 'none'",
        `script-src '${sourceHash(script)}'`,
        `style-src '${sourceHash(style)}'`,
        "base-uri 'none'",
        "form-action 'none'"
    ].join('; ');
    return pageDocument({ policy, style, script });
}

/** The page's document. The style and the script stand in their elements as they were hashed, to the last space. */
const pageDocument = ({ policy, style, script }: Readonly<Record<'policy' | 'style' | 'script', string>>): string =>
    [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        '<meta name="viewport" content="initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no">',
        '<title>Tapeplot</title>',
        `<style>${style}</style>`,
        '</head>',
        '<body>',
        '<div id="chart"></div>',
        `<script>${script}</script>`,
        '</body>',
        '</html>'
    ].join('\n');

/** How a Content-Security-Policy names an inline script or style by its text. */
export const sourceHash = (text: string): string => `sha256-${createHash('sha256').update(text).digest('base64')}`;

/**
 * A program as it can stand in a script element, whose end the HTML parser looks for without knowing JavaScript. In a string or a
 * regular expression, the only places a program has these texts, the escapes mean the same.
 */
export function inlineScript(program: string): string {
    return program.replace(/<(\/script|!--|script)/gi, String.raw`\x3C$1`);
}

/** The names that src/chartPage.ts has where the build puts the page and the themes. */
const PLACES = { page: '__TAPEPLOT_CHART_PAGE__', themes: '__TAPEPLOT_CHART_THEMES__' } as const;

/** What the build puts in the package's module. */
export interface NativeParts {
    page: string;
    themes: string;
}

export function buildNativeParts(): NativeParts {
    return { page: buildChartPage(), themes: run(BUN, [path.join(PAGE_SOURCES, 'printThemes.ts')], { cwd: PACKAGE }).trim() };
}

/** Puts the parts in a built module in place of their names. Each stays on its line, so the module's source map still holds. */
export function fillNativeParts(module: string, parts: NativeParts): void {
    let code = readFileSync(module, 'utf8');
    for (const part of ['page', 'themes'] as const) {
        const pieces = code.split(new RegExp(`["'\`]${PLACES[part]}["'\`]`));
        if (pieces.length !== 2) throw new Error(`${module} has ${pieces.length - 1} places for its ${part}, and should have one`);
        code = pieces.join(stringLiteral(parts[part]));
    }
    writeFileSync(module, code);
}

/** A string as JavaScript of any version reads it: JSON, with the two line separators that were once not allowed escaped. */
const stringLiteral = (text: string): string =>
    JSON.stringify(text)
        .replaceAll('\u2028', String.raw`\u2028`)
        .replaceAll('\u2029', String.raw`\u2029`);
