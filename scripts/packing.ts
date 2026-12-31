import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    APACHE_2_LICENSE_SHA256,
    BUN,
    importablePackages,
    isRecord,
    packageOfSpecifier,
    publishingFieldProblems,
    readJsonObject,
    REPOSITORY_ROOT,
    run,
    type LibraryPackage
} from './libraryPackages.ts';
import { moduleSpecifiers } from './moduleSpecifiers.ts';
import { readTarball } from './tarball.ts';

/*
 * Packing the library packages and inspecting the tarballs, as `bun run pack:check` (packCheck.ts) and
 * `bun run release:check` and `release:publish` (release.ts) do: both pack with the same code, so what the release
 * publishes is what the pack check proved.
 */

/** The folder work folders are made in, TAPEPLOT_PACK_DIR or the system's temporary folder, refused inside the repository. */
export function workRoot(): string {
    const parent = process.env.TAPEPLOT_PACK_DIR ?? os.tmpdir();
    mkdirSync(parent, { recursive: true });
    const real = realpathSync(parent);
    if (`${real}${path.sep}`.startsWith(realpathSync(REPOSITORY_ROOT) + path.sep)) {
        throw new Error(`Packing must happen outside the repository, and ${real} is inside it: set TAPEPLOT_PACK_DIR elsewhere`);
    }
    return real;
}

/**
 * The folder the pack check's work folder is made in: `workRoot()`, refused also if packages could resolve from
 * anywhere but the outside project the check installs into.
 */
export function workParent(): string {
    const real = workRoot();
    // Bun, Vite and TypeScript look for a package in every node_modules above the importing file, so one above the
    // outside project could supply a dependency a tarball forgot to declare, and the check would pass wrongly.
    for (let folder = real; ; folder = path.dirname(folder)) {
        if (existsSync(path.join(folder, 'node_modules'))) {
            throw new Error(
                `${folder} has a node_modules folder, which the outside project would resolve packages from: set TAPEPLOT_PACK_DIR elsewhere`
            );
        }
        if (folder === path.dirname(folder)) return real;
    }
}

export function step<T>(title: string, action: () => T): T {
    process.stdout.write(`- ${title}… `);
    const result = action();
    process.stdout.write('ok\n');
    return result;
}

export async function stepAsync<T>(title: string, action: () => Promise<T>): Promise<T> {
    process.stdout.write(`- ${title}… `);
    const result = await action();
    process.stdout.write('ok\n');
    return result;
}

/**
 * Packs a package with `bun pm pack` into a folder and returns the tarball's path. Packed from its own folder, the
 * package's `prepack` script refuses a missing or stale build. `staged` packs a copy of the package's files instead
 * (release.ts makes one to lift `"private"` for a rehearsal), running no script: the copy holds the build that the
 * package's own pack has just accepted.
 */
export function pack(library: LibraryPackage, destination: string, staged?: string): string {
    mkdirSync(destination, { recursive: true });
    const scripts = staged === undefined ? [] : ['--ignore-scripts'];
    const printed =
        run(BUN, ['pm', 'pack', ...scripts, '--destination', destination, '--quiet'], { cwd: staged ?? library.dir })
            .trim()
            .split('\n')
            .at(-1) ?? '';
    const tarball = path.resolve(destination, printed);
    if (printed === '' || !existsSync(tarball))
        throw new Error(`Packing ${library.manifest.name} printed "${printed}", which names no tarball`);
    return tarball;
}

/** Files a tarball may hold, relative to its `package/` folder. Everything else is refused. */
const ALLOWED = [/^package\.json$/, /^README\.md$/, /^LICENSE$/, /^NOTICE$/, /^dist\/.+\.(js|js\.map|d\.ts)$/];

/** Things that must never ship, each with the reason given when one does. */
const FORBIDDEN: readonly [RegExp, string][] = [
    [/(^|\/)(test|tests|__tests__)\//, 'a test folder'],
    [/\.(test|spec|dom)\.[cm]?[jt]sx?$/, 'a test file'],
    [/(^|\/)playground\//, 'the playground'],
    [/(^|\/)boundary-fixtures\//, 'a boundary fixture'],
    [/^src\//, 'TypeScript sources, which the source maps already embed'],
    [/(^|\/)tsconfig[^/]*\.json$/, 'a tsconfig file']
];

/** `/// <reference types="…" />` and `/// <reference path="…" />`. */
const REFERENCE = /^\/\/\/\s*<reference\s+(types|path|lib)\s*=\s*(['"])([^'"]+)\2/gm;

function unpackTarballEntries(tarball: string, fail: (problem: string) => never): Map<string, Buffer> {
    const entries = readTarball(tarball);
    const files = new Map<string, Buffer>();
    for (const [entry, contents] of entries) {
        if (!entry.startsWith('package/')) fail(`${entry} is outside the package/ folder`);
        files.set(entry.slice('package/'.length), contents);
    }
    return files;
}

function verifyTarballLayout(library: LibraryPackage, files: ReadonlyMap<string, Buffer>, fail: (problem: string) => never): void {
    for (const file of files.keys()) {
        for (const [pattern, what] of FORBIDDEN) if (pattern.test(file)) fail(`holds ${what}: ${file}`);
        if (!ALLOWED.some((pattern) => pattern.test(file))) {
            fail(`holds ${file}, which is not the build, the manifest, README.md, LICENSE or NOTICE`);
        }
    }
    const built = library.manifest.entries.flatMap(({ stem }) => [`dist/${stem}.js`, `dist/${stem}.js.map`, `dist/${stem}.d.ts`]);
    for (const required of ['package.json', 'README.md', 'LICENSE', 'NOTICE', ...built]) {
        if ((files.get(required)?.length ?? 0) === 0) fail(`has no ${required}, or it is empty`);
    }
}

function verifyTarballLicenseAndManifest(
    library: LibraryPackage,
    packages: readonly LibraryPackage[],
    files: ReadonlyMap<string, Buffer>,
    fail: (problem: string) => never
): void {
    const text = (file: string): string => (files.get(file) ?? fail(`has no ${file}`)).toString('utf8');
    // The license: the Apache License 2.0 unmodified and the repository's NOTICE.
    const licenseHash = createHash('sha256')
        .update(files.get('LICENSE') ?? fail('has no LICENSE'))
        .digest('hex');
    if (licenseHash !== APACHE_2_LICENSE_SHA256) {
        fail(`LICENSE is not the unmodified Apache License 2.0 (SHA-256 ${licenseHash}, expected ${APACHE_2_LICENSE_SHA256})`);
    }
    if (text('NOTICE') !== readFileSync(path.join(REPOSITORY_ROOT, 'NOTICE'), 'utf8')) {
        fail("NOTICE differs from the repository's NOTICE");
    }
    // The manifest that ships: the repository's, with every export target but the source condition's in the tarball.
    const shipped: unknown = JSON.parse(text('package.json'));
    if (!isRecord(shipped)) return fail('package.json is not an object');
    if (shipped.name !== library.manifest.name || shipped.version !== library.manifest.version) {
        fail('package.json names another package or version than the repository');
    }
    // What the registry shows about the package: license, author, repository, site, issues, access and keywords.
    for (const problem of publishingFieldProblems(shipped, library.folder)) fail(`package.json: ${problem}`);
    if (JSON.stringify(shipped.exports) !== JSON.stringify(readJsonObject(path.join(library.dir, 'package.json')).exports)) {
        fail(`package.json's "exports" differ from the repository's`);
    }
    for (const { stem, subpath } of library.manifest.entries) {
        for (const target of [`dist/${stem}.js`, `dist/${stem}.d.ts`]) {
            if (!files.has(target)) fail(`exports "${subpath}" names ./${target}, which is not in the tarball`);
        }
    }
    for (const sibling of packages) {
        const wanted = library.manifest.dependencies[sibling.manifest.name];
        if (wanted !== undefined && wanted !== sibling.manifest.version) {
            fail(
                `depends on ${sibling.manifest.name}@${wanted}, but the repository's ${sibling.manifest.name} is ${sibling.manifest.version}`
            );
        }
    }
}

function verifyTarballDistFiles(library: LibraryPackage, files: ReadonlyMap<string, Buffer>, fail: (problem: string) => never): void {
    const importable = importablePackages(library.manifest);
    const machinePaths = [realpathSync(REPOSITORY_ROOT), REPOSITORY_ROOT, os.homedir()];
    for (const [file, contents] of files) {
        if (!file.startsWith('dist/')) continue;
        const code = contents.toString('utf8');
        for (const machinePath of machinePaths) {
            if (code.includes(machinePath)) fail(`${file} holds a path of this machine (${machinePath})`);
        }
        if (code.includes('file://')) fail(`${file} holds a file:// URL`);
        if (file.endsWith('.js.map')) {
            checkSourceMap(file, code, fail);
            continue;
        }
        for (const specifier of moduleSpecifiers(file, code)) checkSpecifier(file, specifier.value, files, importable, fail);
        for (const match of code.matchAll(REFERENCE)) {
            fail(`${file} has a /// <reference ${match[1]}="${match[3]}" /> directive, which an installed copy may not satisfy`);
        }
        if (file.endsWith('.js') && !code.includes(`//# sourceMappingURL=${path.posix.basename(file)}.map`)) {
            fail(`${file} does not link its source map`);
        }
    }
}

export function inspectTarball(library: LibraryPackage, tarball: string, packages: readonly LibraryPackage[]): void {
    const fail = (problem: string): never => {
        throw new Error(`${path.basename(tarball)} (${library.manifest.name}): ${problem}`);
    };
    const files = unpackTarballEntries(tarball, fail);
    verifyTarballLayout(library, files, fail);
    verifyTarballLicenseAndManifest(library, packages, files, fail);
    verifyTarballDistFiles(library, files, fail);
}

function checkSpecifier(
    file: string,
    specifier: string,
    files: ReadonlyMap<string, Buffer>,
    importable: ReadonlySet<string>,
    fail: (problem: string) => never
): void {
    if (specifier.startsWith('/') || /^[A-Za-z]:[\\/]/.test(specifier)) fail(`${file} imports the absolute path ${specifier}`);
    if (/(^|\/)src(\/|$)/.test(specifier)) fail(`${file} imports ${specifier}, a source path that does not exist when installed`);
    if (specifier.startsWith('.')) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
        if (!target.startsWith('dist/')) fail(`${file} imports ${specifier}, outside the package's build`);
        if (!specifier.endsWith('.js'))
            fail(`${file} imports ${specifier} with no extension, which "node16" and "nodenext" resolution cannot find`);
        const counterpart = file.endsWith('.d.ts') ? `${target.slice(0, -'.js'.length)}.d.ts` : target;
        if (!files.has(counterpart)) fail(`${file} imports ${specifier}, but ${counterpart} is not in the tarball`);
        return;
    }
    const imported = packageOfSpecifier(specifier);
    if (!importable.has(imported)) {
        fail(
            `${file} imports ${specifier}, but ${imported} is neither a dependency nor a peer dependency` +
                (imported.startsWith('@tapeplot/') ? ' (a path alias the build left unresolved, or a missing dependency)' : '')
        );
    }
}

/** A map whose sources are relative and embedded, so that it works without the sources in the tarball. */
function checkSourceMap(file: string, text: string, fail: (problem: string) => never): void {
    const map = JSON.parse(text) as unknown;
    const sources: unknown = typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : undefined;
    const contents: unknown = typeof map === 'object' && map !== null ? Reflect.get(map, 'sourcesContent') : undefined;
    if (!Array.isArray(sources) || !Array.isArray(contents)) return fail(`${file} lacks "sources" or "sourcesContent"`);
    // An entry that only passes on what its chunks define has no code of its own, and so an empty map.
    const mappings: unknown = Reflect.get(map as object, 'mappings');
    if (sources.length === 0 && contents.length === 0 && mappings === '') return;
    if (sources.length === 0 || contents.length !== sources.length || !contents.every((entry) => typeof entry === 'string')) {
        fail(`${file} does not embed the content of every source`);
    }
    for (const source of sources) {
        if (typeof source !== 'string' || source.startsWith('/') || !source.startsWith('../src/')) {
            fail(`${file} names the source ${String(source)}; sources must be relative paths into the package's src/`);
        }
    }
}

export function tarballTable(tarballs: readonly string[]): string {
    const rows = tarballs.map((tarball) => {
        const unpacked = [...readTarball(tarball).values()].reduce((sum, file) => sum + file.length, 0);
        return `| \`${path.basename(tarball)}\` | ${(statSync(tarball).size / 1024).toFixed(1)} KiB | ${(unpacked / 1024).toFixed(1)} KiB |`;
    });
    return ['| Tarball | packed | unpacked |', '| --- | --- | --- |', ...rows].join('\n');
}
