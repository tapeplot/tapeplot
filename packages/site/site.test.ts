import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { darkTheme, lightTheme, AXIS_FONT_FAMILY, STORY_FONT_FAMILY, type ChartTheme } from '@tapeplot/web';
import { DRAWING_CONTROLS_STYLE } from '@tapeplot/react';
import { Window, type Document } from 'happy-dom';
import { build } from 'vite';
import { libraryPackages } from '../../scripts/libraryPackages.ts';
import { REPOSITORY_DIR, SITE_DIR, SITE_ORIGIN } from './paths.ts';
import { headersFor, parseHeadersFile } from './scripts/headersFile.ts';

/*
 * The built site: the files a static host needs, the text, links and meta tags in the HTML itself, nothing loaded from
 * another origin, nothing the Content-Security-Policy would refuse, and the facts it states agreeing with the README and
 * the docs, from which they are taken.
 */

const REPOSITORY_URL = 'https://github.com/tapeplot/tapeplot';
const DOCS_URL = `${REPOSITORY_URL}/blob/main/`;
const NPM_URL = 'https://www.npmjs.com/package/';

let out = '';
let index: Document;
let notFound: Document;

const read = (file: string): string => readFileSync(path.join(out, file), 'utf8');
const repositoryText = (file: string): string => readFileSync(path.join(REPOSITORY_DIR, file), 'utf8');
/** Text with its runs of white space made single spaces, as a reader sees it. */
const spaced = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
/** Markdown with its links and code marks taken out, leaving the text a reader sees. */
const markdownText = (markdown: string): string => spaced(markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/`/g, ''));

function parse(html: string): Document {
    const window = new Window({ url: `${SITE_ORIGIN}/` });
    return new window.DOMParser().parseFromString(html, 'text/html');
}

function attribute(document: Document, selector: string, name: string): string {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`The page has no ${selector}`);
    const value = element.getAttribute(name);
    if (value === null) throw new Error(`${selector} has no ${name}`);
    return value;
}

/** The lines of the README's install commands. */
function readmeInstallLines(): string[] {
    const install = /## Install\n\n```sh\n([\s\S]*?)\n```/.exec(repositoryText('README.md'))?.[1];
    if (install === undefined) throw new Error('The README has no install block');
    return install.split('\n');
}

/** The README's table of packages: each package's name and what it holds. */
function readmePackages(): [string, string][] {
    return [...repositoryText('README.md').matchAll(/^\| `(@tapeplot\/[a-z]+)` +\| (.+?) +\|$/gm)].map((row) => [
        row[1] ?? '',
        markdownText(row[2] ?? '')
    ]);
}

beforeAll(async () => {
    out = mkdtempSync(path.join(tmpdir(), 'tapeplot-site-'));
    await build({ configFile: path.join(SITE_DIR, 'vite.config.ts'), logLevel: 'silent', build: { outDir: out } });
    index = parse(read('index.html'));
    notFound = parse(read('404.html'));
}, 120_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('the files', () => {
    test('a static host has every file it needs', () => {
        for (const file of ['index.html', '404.html', 'robots.txt', 'sitemap.xml', '_headers', 'favicon.svg', 'og.png']) {
            expect(existsSync(path.join(out, file)), file).toBe(true);
        }
    });

    test('the link preview is a 1200 by 630 PNG', () => {
        const png = readFileSync(path.join(out, 'og.png'));
        expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    });

    test('the sitemap lists the one page, and robots.txt points at it', () => {
        expect([...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])).toEqual([`${SITE_ORIGIN}/`]);
        expect(read('robots.txt')).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
    });

    test('every script and style sheet is under /assets/ with a hash in its name', () => {
        const built = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(js|css)$/.test(file));
        expect(built.length).toBeGreaterThan(0);
        for (const file of built) expect(file).toMatch(/^assets\/[\w.]+-[\w-]{8}\.(js|css)$/);
    });
});

describe('the headers', () => {
    const rules = (): ReturnType<typeof parseHeadersFile> => parseHeadersFile(read('_headers'));

    test('every response gets a strict policy and the security headers', () => {
        for (const pathname of ['/', '/404.html', '/assets/index-0123abcd.js', '/og.png']) {
            const headers = headersFor(rules(), pathname);
            const policy = headers.get('content-security-policy') ?? '';
            expect(policy).toContain("default-src 'none'");
            expect(policy).toContain("script-src 'self'");
            expect(policy).toContain("frame-ancestors 'none'");
            expect(policy).not.toContain('unsafe');
            expect(policy).toMatch(/style-src 'self' 'sha256-[^']+';/);
            expect(headers.get('x-content-type-options')).toBe('nosniff');
            expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        }
    });

    test("the policy's one style hash is that of the drawing controls' style sheet, DRAWING_CONTROLS_STYLE", () => {
        const hash = createHash('sha256').update(DRAWING_CONTROLS_STYLE).digest('base64');
        const policy = headersFor(rules(), '/').get('content-security-policy') ?? '';
        expect([...policy.matchAll(/'sha256-([^']+)'/g)].map((match) => match[1])).toEqual([hash]);
    });

    test('only the hashed files are cached for long', () => {
        expect(headersFor(rules(), '/assets/index-0123abcd.js').get('cache-control')).toBe('public, max-age=31536000, immutable');
        for (const pathname of ['/', '/index.html', '/og.png', '/favicon.svg', '/sitemap.xml']) {
            expect(headersFor(rules(), pathname).has('cache-control'), pathname).toBe(false);
        }
    });

    test('a pattern matches by its stars, and a header set twice is joined', () => {
        const twice = parseHeadersFile('/*\n  X-A: one\n/a/*\n  X-A: two\n');
        expect(headersFor(twice, '/a/b').get('x-a')).toBe('one, two');
        expect(headersFor(twice, '/b').get('x-a')).toBe('one');
        expect(() => parseHeadersFile('  X-A: one\n')).toThrow('line 1');
    });
});

describe('the head', () => {
    test('title, description, canonical address, link preview and icon', () => {
        expect(index.title).toBe('Tapeplot: a chart library for market data');
        expect(attribute(index, 'meta[name="description"]', 'content')).toStartWith('Tapeplot is a chart library for market data');
        expect(attribute(index, 'link[rel="canonical"]', 'href')).toBe(`${SITE_ORIGIN}/`);
        expect(attribute(index, 'meta[property="og:url"]', 'content')).toBe(`${SITE_ORIGIN}/`);
        expect(attribute(index, 'meta[property="og:image"]', 'content')).toBe(`${SITE_ORIGIN}/og.png`);
        expect(attribute(index, 'meta[property="og:image:width"]', 'content')).toBe('1200');
        expect(attribute(index, 'meta[property="og:image:height"]', 'content')).toBe('630');
        expect(attribute(index, 'meta[name="twitter:card"]', 'content')).toBe('summary_large_image');
        expect(attribute(index, 'meta[name="twitter:image"]', 'content')).toBe(`${SITE_ORIGIN}/og.png`);
        for (const name of ['og:title', 'og:description', 'og:image:alt']) {
            expect(attribute(index, `meta[property="${name}"]`, 'content').length, name).toBeGreaterThan(10);
        }
        expect(attribute(index, 'link[rel="icon"]', 'href')).toBe('/favicon.svg');
        expect(attribute(notFound, 'meta[name="robots"]', 'content')).toBe('noindex');
    });

    test('nothing is loaded from another origin', () => {
        for (const [name, document] of [
            ['index.html', index],
            ['404.html', notFound]
        ] as const) {
            const loaded = [
                ...[...document.querySelectorAll('[src]')].map((element) => element.getAttribute('src')),
                ...[...document.querySelectorAll('[srcset]')].map((element) => element.getAttribute('srcset')),
                ...[...document.querySelectorAll('link[href]:not([rel="canonical"])')].map((element) => element.getAttribute('href'))
            ];
            expect(loaded.length, name).toBeGreaterThan(0);
            for (const address of loaded) expect(address, `${name}: ${address}`).toMatch(/^\/(?!\/)/);
        }
        for (const file of readdirSync(path.join(out, 'assets')).filter((name) => name.endsWith('.css'))) {
            expect(read(`assets/${file}`)).not.toMatch(/url\(|@import/);
        }
    });

    test('nothing in the HTML needs an inline script or style', () => {
        for (const document of [index, notFound]) {
            for (const script of document.querySelectorAll('script')) expect(script.getAttribute('src')).toBeTruthy();
            expect(document.querySelectorAll('style, [style]').length).toBe(0);
            for (const element of document.querySelectorAll('*')) {
                expect(element.getAttributeNames().filter((name) => name.startsWith('on'))).toEqual([]);
            }
        }
    });
});

describe('the text', () => {
    test('one heading at the top, and the opening says what the README says', () => {
        expect(index.querySelectorAll('h1').length).toBe(1);
        const opening = /^(Tapeplot is [\s\S]*?)\s+It comes as three\s+packages:/m.exec(repositoryText('README.md'))?.[1];
        if (opening === undefined) throw new Error('The README has no opening paragraph');
        expect(spaced(`${index.querySelector('h1')?.textContent} ${index.querySelector('.lede')?.textContent}`)).toBe(spaced(opening));
    });

    test("the install commands are the README's", () => {
        const lines = [...index.querySelectorAll('.command__line')].map((line) => line.textContent);
        expect(lines).toEqual(readmeInstallLines());
        const copied = [...index.querySelectorAll('button[data-copy]')].map((button) => button.getAttribute('data-copy'));
        expect(copied).toEqual(readmeInstallLines().map((line) => line.replace(/\s+#.*$/, '')));
    });

    test("the packages and what each holds are the README's", () => {
        const rows = [...index.querySelectorAll('.packages tbody tr')].map((row) => [
            spaced(row.querySelector('th')?.textContent),
            spaced(row.querySelector('td')?.textContent)
        ]);
        expect(rows).toEqual(readmePackages());
    });

    test('the status states the version, the promise before 1.0 and the browsers as the docs do', () => {
        const status = spaced(index.querySelector('#status')?.closest('section')?.textContent);
        const version = libraryPackages()[0]?.manifest.version;
        expect(status).toContain(`Version ${version}.`);
        const promise = 'Until 1.0, a minor version may change or remove exports, and every such change is listed in the changelog.';
        expect(status).toContain(promise);
        expect(markdownText(repositoryText('docs/api.md'))).toContain(promise);
        const readme = markdownText(repositoryText('README.md'));
        for (const sentence of [
            'Tapeplot needs a browser with ES2022 and Canvas 2D.',
            'We tested 0.5.0 in the Android emulator and 0.4.1 with VoiceOver in Safari on a Mac.',
            'We also tested touch on an iPhone.'
        ]) {
            expect(status).toContain(sentence);
            expect(readme).toContain(sentence);
        }
    });

    test('each chart has a text alternative and a caption or heading', () => {
        for (const id of ['hero-chart', 'story-player', 'drawings-chart']) {
            const host = index.getElementById(id);
            expect(host?.getAttribute('data-chart'), id).toBe('waiting');
            expect(spaced(host?.querySelector('.chart__alt')?.textContent).length, id).toBeGreaterThan(40);
        }
        expect(spaced(index.querySelector('figcaption')?.textContent)).toContain('Synthetic one-minute bars, not market data.');
    });

    test('the footer names the license, the copyright holder and whom to write to, on both pages', () => {
        const copyright = repositoryText('NOTICE').split('\n')[1] ?? '';
        expect(copyright).toBe('Copyright 2026 Meteoric, LLC');
        for (const document of [index, notFound]) {
            const footer = spaced(document.querySelector('footer')?.textContent);
            expect(footer).toContain('Apache License 2.0');
            expect(footer).toContain(copyright);
            expect(footer).toContain('Other questions: brian@meteoric.com.');
            const links = [...document.querySelectorAll('footer a')].map((link) => link.getAttribute('href'));
            for (const href of ['mailto:brian@meteoric.com', `${DOCS_URL}SECURITY.md`, `${DOCS_URL}CHANGELOG.md`, `${DOCS_URL}LICENSE`]) {
                expect(links).toContain(href);
            }
        }
    });
});

describe('the links', () => {
    const hrefs = (): string[] => [...index.querySelectorAll('a[href]')].map((link) => link.getAttribute('href') ?? '');

    test('the header links to the repository, the docs and npm, and the page to every package and the issues', () => {
        expect([...index.querySelectorAll('header nav a')].map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
            ['GitHub', REPOSITORY_URL],
            ['Docs', `${DOCS_URL}docs/getting-started.md`],
            ['npm', `${NPM_URL}@tapeplot/core`]
        ]);
        for (const name of ['core', 'web', 'react']) expect(hrefs()).toContain(`${NPM_URL}@tapeplot/${name}`);
        expect(hrefs()).toContain(`${REPOSITORY_URL}/issues`);
        expect(hrefs()).toContain(`${DOCS_URL}docs/browsers.md`);
    });

    test('every link into the repository reaches a file in it, and every link on the page goes to a known place', () => {
        for (const href of hrefs()) {
            if (href.startsWith(DOCS_URL)) {
                expect(existsSync(path.join(REPOSITORY_DIR, href.slice(DOCS_URL.length))), href).toBe(true);
                continue;
            }
            const known = [REPOSITORY_URL, NPM_URL, 'mailto:brian@meteoric.com', '#', '/'].some((start) => href.startsWith(start));
            expect(known, href).toBe(true);
        }
        for (const anchor of hrefs().filter((href) => href.startsWith('#'))) {
            expect(index.getElementById(anchor.slice(1)), anchor).not.toBeNull();
        }
    });
});

describe('the look', () => {
    const css = readFileSync(path.join(SITE_DIR, 'src/styles.css'), 'utf8');
    /** The custom properties set in the first block that `opening` starts. */
    function properties(opening: string): Map<string, string> {
        const start = css.indexOf(opening);
        if (start < 0) throw new Error(`styles.css has no ${opening}`);
        const block = css.slice(start, css.indexOf('}', start));
        return new Map([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));
    }
    const TOKENS: Readonly<Record<string, keyof ChartTheme>> = {
        '--bg': 'bg',
        '--panel': 'panel',
        '--line': 'line',
        '--text': 'text',
        '--muted': 'muted',
        '--label': 'label',
        '--accent': 'accent',
        '--on-accent': 'onAccent',
        '--chip-line': 'chipLine'
    };

    test("the page's colors are the chart themes", () => {
        for (const [opening, theme] of [
            [':root {', darkTheme],
            ['@media (prefers-color-scheme: light) {', lightTheme]
        ] as const) {
            const set = properties(opening);
            for (const [property, token] of Object.entries(TOKENS)) {
                expect(set.get(property)?.toUpperCase(), `${opening} ${property}`).toBe(theme[token]);
            }
        }
        const head = readFileSync(path.join(SITE_DIR, 'partials/head.html'), 'utf8');
        expect(head).toContain(`content="${darkTheme.bg}" media="(prefers-color-scheme: dark)"`);
        expect(head).toContain(`content="${lightTheme.bg}" media="(prefers-color-scheme: light)"`);
    });

    test("the page's faces are the library's stacks", () => {
        const set = properties(':root {');
        expect(set.get('--sans')).toBe(STORY_FONT_FAMILY);
        expect(set.get('--mono')).toBe(AXIS_FONT_FAMILY);
    });
});
