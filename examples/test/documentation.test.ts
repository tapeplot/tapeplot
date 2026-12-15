import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTradeStory } from '@tapeplot/core';
import { parseBenchData } from '../../packages/playground/bench/realData';

/*
 * Keeps the documentation true to the repository: every relative link reaches a file, and its anchor a heading; every
 * code sample is a copy of an example that examples.test.ts compiles and runs, or a quotation of the source; and the
 * JSON documents the guides show are accepted by the parsers they describe.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));
/** The address the package READMEs link to, which npm shows away from the repository: a path in this repository. */
const REPOSITORY_URL = 'https://github.com/tapeplot/tapeplot/blob/main/';
/** API reference that lists signatures rather than runnable code, so its fences are not examples. */
const REFERENCE_FILES = new Set(['docs/api.md']);
const CODE_LANGUAGES = new Set(['ts', 'tsx', 'js', 'jsx', 'typescript', 'javascript']);

/**
 * The repository's documentation: the markdown git tracks, and any new file git does not ignore. Asked of git, not of
 * the folder, so that a file kept out of the repository (ignored there, or in a checkout's own exclude list) is not
 * held to the repository's rules.
 */
function repositoryMarkdown(): string[] {
    const listed = Bun.spawnSync({
        cmd: [
            'git',
            'ls-files',
            '--cached',
            '--others',
            '--exclude-standard',
            '-z',
            '--',
            ':(glob)*.md',
            ':(glob)docs/**/*.md',
            ':(glob)packages/*/README.md'
        ],
        cwd: root
    });
    if (listed.exitCode !== 0) {
        throw new Error(`git could not list the documentation: ${listed.stderr.toString().trim()}`);
    }
    const files = listed.stdout
        .toString()
        .split('\0')
        .filter((file) => file !== '');
    if (files.length === 0) throw new Error('git listed no documentation at all');
    return files.sort((a, b) => a.localeCompare(b));
}

const markdownFiles = repositoryMarkdown();
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

interface Fence {
    language: string;
    body: string;
    /** The HTML comment just before the fence, blank lines between allowed; null when there is none. */
    marker: string | null;
    line: number;
}

interface Parsed {
    /** The text outside fences, line by line; a fenced line is an empty string, so line numbers hold. */
    prose: string[];
    fences: Fence[];
}

function parse(text: string): Parsed {
    const lines = text.split('\n');
    const prose: string[] = [];
    const fences: Fence[] = [];
    let marker: string | null = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const open = /^(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
        if (open) {
            const fence = open[1]!;
            const body: string[] = [];
            const start = i;
            prose.push('');
            for (i++; i < lines.length && !lines[i]!.startsWith(fence); i++) {
                body.push(lines[i]!);
                prose.push('');
            }
            if (i === lines.length) throw new Error(`A fence opened on line ${start + 1} is never closed`);
            prose.push('');
            fences.push({ language: open[2]!, body: body.length === 0 ? '' : `${body.join('\n')}\n`, marker, line: start + 1 });
            marker = null;
            continue;
        }
        prose.push(line);
        if (/^<!--.*-->$/.test(line.trim())) marker = line.trim();
        else if (line.trim() !== '') marker = null;
    }
    return { prose, fences };
}

/** The anchor GitHub gives a heading: lower case, punctuation dropped, spaces as hyphens, repeats numbered. */
function slug(heading: string, seen: Map<string, number>): string {
    const text = heading
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
        .replace(/ /g, '-');
    const count = seen.get(text) ?? 0;
    seen.set(text, count + 1);
    return count === 0 ? text : `${text}-${count}`;
}

const parsed = new Map(markdownFiles.map((file) => [file, parse(read(file))]));

function anchorsOf(file: string): Set<string> {
    const seen = new Map<string, number>();
    const anchors = new Set<string>();
    for (const line of parsed.get(file)!.prose) {
        const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading) anchors.add(slug(heading[1]!, seen));
    }
    return anchors;
}

/** Every link target in a file's prose, inline code left out. */
function linksOf(file: string): { target: string; line: number }[] {
    const links: { target: string; line: number }[] = [];
    parsed.get(file)!.prose.forEach((text, index) => {
        const outsideCode = text.replace(/`[^`]*`/g, '');
        for (const match of outsideCode.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) links.push({ target: match[1]!, line: index + 1 });
    });
    return links;
}

describe('the documentation', () => {
    test('is found where this test looks', () => {
        for (const file of ['README.md', 'CONTRIBUTING.md', 'docs/getting-started.md', 'packages/core/README.md']) {
            expect(markdownFiles).toContain(file);
        }
    });

    for (const file of markdownFiles) {
        test(`${file}: every link to this repository reaches a file, and its anchor a heading there`, () => {
            const broken: string[] = [];
            for (const { target, line } of linksOf(file)) {
                let local: string;
                if (target.startsWith(REPOSITORY_URL)) local = target.slice(REPOSITORY_URL.length);
                else if (/^[a-z][a-z+.-]*:/i.test(target)) continue;
                else local = target.startsWith('#') ? `${path.basename(file)}${target}` : target;
                const [pathPart, anchor] = local.split('#') as [string, string | undefined];
                const resolved = target.startsWith(REPOSITORY_URL)
                    ? path.normalize(pathPart)
                    : path.normalize(path.join(path.dirname(file), decodeURIComponent(pathPart)));
                if (!existsSync(path.join(root, resolved))) {
                    broken.push(`line ${line}: ${target} (no ${resolved})`);
                    continue;
                }
                if (anchor === undefined) continue;
                if (!resolved.endsWith('.md') || statSync(path.join(root, resolved)).isDirectory()) {
                    broken.push(`line ${line}: ${target} (an anchor into a file that is not markdown)`);
                    continue;
                }
                if (!parsed.has(resolved)) {
                    broken.push(`line ${line}: ${target} (${resolved} is not read by this test)`);
                    continue;
                }
                if (!anchorsOf(resolved).has(anchor)) broken.push(`line ${line}: ${target} (no heading #${anchor} in ${resolved})`);
            }
            expect(broken).toEqual([]);
        });

        test(`${file}: every code sample is an example's copy or a quotation of the source`, () => {
            const problems: string[] = [];
            for (const fence of parsed.get(file)!.fences) {
                const example = /^<!-- example: (\S+) -->$/.exec(fence.marker ?? '');
                const quoted = /^<!-- quoted from: (\S+) -->$/.exec(fence.marker ?? '');
                if (example) {
                    const source = example[1]!;
                    if (!source.startsWith('examples/')) problems.push(`line ${fence.line}: ${source} is not under examples/`);
                    else if (!existsSync(path.join(root, source))) problems.push(`line ${fence.line}: ${source} does not exist`);
                    else if (read(source) !== fence.body) problems.push(`line ${fence.line}: the copy differs from ${source}`);
                } else if (quoted) {
                    const source = quoted[1]!;
                    if (!existsSync(path.join(root, source))) problems.push(`line ${fence.line}: ${source} does not exist`);
                    else if (!read(source).includes(fence.body)) problems.push(`line ${fence.line}: the quotation is not in ${source}`);
                } else if (CODE_LANGUAGES.has(fence.language) && !REFERENCE_FILES.has(file)) {
                    problems.push(`line ${fence.line}: a ${fence.language} sample that is neither an example nor a quotation`);
                }
            }
            expect(problems).toEqual([]);
        });
    }

    test('the companion in the replay guide is one a story accepts', () => {
        const fences = parsed.get('docs/replay.md')!.fences.filter((fence) => fence.language === 'json');
        expect(fences.length).toBe(2);
        const story = JSON.parse(fences[0]!.body) as Record<string, unknown>;
        const companion: unknown = JSON.parse(fences[1]!.body);
        const parsedStory = parseTradeStory({ ...story, companions: [companion] });
        expect(parsedStory.companions?.map((one) => one.id)).toEqual(['daily']);
    });

    test('the benchmark guide’s data file is one the benchmark reads', () => {
        const fences = parsed.get('docs/benchmark.md')!.fences.filter((fence) => fence.language === 'json');
        expect(fences.length).toBe(1);
        const data = parseBenchData(JSON.parse(fences[0]!.body));
        expect(data.bars.length).toBe(1);
        expect(data.trades.length).toBe(1);
    });

    test('the anchors are worked out as GitHub does', () => {
        const seen = new Map<string, number>();
        expect(slug('3. Drawing tools and a saved document', seen)).toBe('3-drawing-tools-and-a-saved-document');
        expect(slug('`StoryPlayer` and `<Chart>`', seen)).toBe('storyplayer-and-chart');
        expect(slug('Drawing it, and the clock', seen)).toBe('drawing-it-and-the-clock');
        expect(slug('Drawing it, and the clock', seen)).toBe('drawing-it-and-the-clock-1');
    });
});
