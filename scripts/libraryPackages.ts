import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/** The root of this repository. */
export const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');

/**
 * The export condition that points a package's entry at its TypeScript source instead of its build. A host that
 * installs Tapeplot from a checkout (a link, a workspace) turns it on to run the library from source; everything
 * else, an installed tarball included, gets `types` and `default`, which point at dist/.
 */
export const SOURCE_CONDITION = 'tapeplot-source';

/** The SPDX identifier of the license the repository and every package are released under. */
export const LICENSE_SPDX = 'Apache-2.0';

/**
 * SHA-256 of the Apache License 2.0 as published at https://www.apache.org/licenses/LICENSE-2.0.txt, unmodified: every
 * LICENSE file in this repository and in each tarball must be exactly that text.
 */
export const APACHE_2_LICENSE_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

/** Who publishes the packages, as each manifest's "author" names them. */
export const PUBLISHER = 'Meteoric, LLC';

/** The project's site, each manifest's "homepage". */
export const HOMEPAGE = 'https://tapeplot.dev';

/** Where problems are reported, each manifest's "bugs". */
export const ISSUES_URL = 'https://github.com/tapeplot/tapeplot/issues';

/** The repository, as each manifest's "repository" names it (with the package's folder as its "directory"). */
export const REPOSITORY_GIT_URL = 'git+https://github.com/tapeplot/tapeplot.git';

/**
 * What a library package's manifest must say about itself on the registry: its license and author, where its
 * repository, site and issues are, public access (a scoped package is otherwise published as restricted), and
 * keywords. Returns a sentence for each field that is missing or wrong, none when all are right. The pack check runs it
 * on the manifest inside each tarball, and a test on the repository's manifests.
 */
export function publishingFieldProblems(manifest: Readonly<Record<string, unknown>>, folder: string): string[] {
    const wanted: Readonly<Record<string, unknown>> = {
        license: LICENSE_SPDX,
        author: PUBLISHER,
        repository: { type: 'git', url: REPOSITORY_GIT_URL, directory: `packages/${folder}` },
        homepage: HOMEPAGE,
        bugs: { url: ISSUES_URL },
        publishConfig: { access: 'public' }
    };
    const problems = Object.entries(wanted)
        .filter(([field, value]) => !isDeepStrictEqual(manifest[field], value))
        .map(([field, value]) => `"${field}" must be ${JSON.stringify(value)}, and is ${JSON.stringify(manifest[field]) ?? 'missing'}`);
    const keywords = manifest.keywords;
    if (
        !Array.isArray(keywords) ||
        keywords.length === 0 ||
        !keywords.every((keyword) => typeof keyword === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(keyword)) ||
        new Set(keywords).size !== keywords.length
    ) {
        problems.push('"keywords" must be a list of distinct lowercase words (letters, digits and hyphens)');
    }
    return problems;
}

/** The library packages, in build order: each one's declarations are checked against those built before it. */
const LIBRARY_FOLDERS = ['core', 'web', 'react', 'react-native'] as const;

/**
 * The packages that are built, checked and packed with the others and are left out of every release, until the maintainers
 * decide to publish them: then the folder's name goes from here, and `"private"` from its manifest (docs/releasing.md).
 */
const HELD_BACK: ReadonlySet<string> = new Set(['react-native']);

/**
 * One entry point of a library package: `@tapeplot/core` itself, or a subpath such as `@tapeplot/core/internal`. Each
 * is a module of its own in src/ (`src/internal.ts`) and in dist/ (`dist/internal.js`, `dist/internal.d.ts`); the
 * build splits the code they share into chunks, so that a class is one class whichever entry it is imported through.
 */
export interface LibraryEntry {
    /** What a user imports: `@tapeplot/core/internal`. */
    specifier: string;
    /** The key in the manifest's `exports`: `.` or `./internal`. */
    subpath: string;
    /** The file name it has in src/ and dist/: `index` or `internal`. */
    stem: string;
    /** Whether it is the package's root entry, the one the stability promise covers. */
    root: boolean;
}

/** The fields of a library package's package.json that the build and the pack check read. */
export interface LibraryManifest {
    name: string;
    version: string;
    dependencies: Readonly<Record<string, string>>;
    peerDependencies: Readonly<Record<string, string>>;
    /** The entry points, the root first. */
    entries: readonly LibraryEntry[];
    files: readonly string[];
}

/** The conditions every entry's export has, in this order: the sources, then the declarations, then the build. */
function entryConditions(stem: string): Record<string, string> {
    return { [SOURCE_CONDITION]: `./src/${stem}.ts`, types: `./dist/${stem}.d.ts`, default: `./dist/${stem}.js` };
}

export interface LibraryPackage {
    /** The folder under packages/, such as `core`. */
    folder: string;
    /** The package's absolute directory. */
    dir: string;
    manifest: LibraryManifest;
    /** Whether releases leave it out. Its manifest then says `"private": true`, so that npm refuses it too. */
    heldBack: boolean;
}

/** Whether a package runs in React Native, where there is no page: a bundler for browsers cannot take it. */
export const runsInReactNative = (library: LibraryPackage): boolean => 'react-native' in library.manifest.peerDependencies;

/** The packages a library package's built JavaScript may import: its dependencies and peer dependencies. */
export function importablePackages(manifest: LibraryManifest): Set<string> {
    return new Set([...Object.keys(manifest.dependencies), ...Object.keys(manifest.peerDependencies)]);
}

/** The package a bare import specifier names: `react` for `react/jsx-runtime`, `@tapeplot/core` for itself. */
export function packageOfSpecifier(specifier: string): string {
    const parts = specifier.split('/');
    const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (name === undefined || name === '' || (specifier.startsWith('@') && parts.length < 2)) {
        throw new Error(`"${specifier}" is not a bare package specifier`);
    }
    return name;
}

/**
 * Reads and checks the library packages' manifests, in build order. A package that depends on another of them names
 * that package's exact version, never a range: the packages are published together at one version, and an internal
 * entry may change in any release, so each must only ever meet the siblings it was built and tested with.
 */
export function libraryPackages(): LibraryPackage[] {
    const packages = LIBRARY_FOLDERS.map((folder) => {
        const dir = path.join(REPOSITORY_ROOT, 'packages', folder);
        const file = path.join(dir, 'package.json');
        const heldBack = HELD_BACK.has(folder);
        if (heldBack && readJsonObject(file).private !== true)
            throw new Error(
                `${file} must say "private": true while its package is held back from releases (HELD_BACK in libraryPackages.ts)`
            );
        return { folder, dir, manifest: readManifest(file), heldBack };
    });
    for (const { manifest } of packages) {
        for (const sibling of packages) {
            for (const [field, wanted] of [
                ['dependencies', manifest.dependencies[sibling.manifest.name]],
                ['peerDependencies', manifest.peerDependencies[sibling.manifest.name]]
            ] as const) {
                if (wanted !== undefined && wanted !== sibling.manifest.version) {
                    throw new Error(
                        `${manifest.name}'s ${field} name ${sibling.manifest.name}@${wanted}, and must name its exact version, ` +
                            `${sibling.manifest.version}: the packages are released together and pinned to each other`
                    );
                }
            }
        }
    }
    return packages;
}

/** Parses a JSON file into an object, naming the file in any error. */
export function readJsonObject(file: string): Record<string, unknown> {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isRecord(parsed)) throw new Error(`${file} does not hold a JSON object`);
    return parsed;
}

function readManifest(file: string): LibraryManifest {
    const json = readJsonObject(file);
    const text = (key: string): string => {
        const value = json[key];
        if (typeof value !== 'string' || value === '') throw new Error(`${file}: "${key}" must be a non-empty string`);
        return value;
    };
    const name = text('name');
    const exportsField = json.exports;
    if (!isRecord(exportsField) || !isRecord(exportsField['.']))
        throw new Error(`${file}: "exports" must map "." to an object of conditions`);
    const entries: LibraryEntry[] = [];
    for (const [subpath, target] of Object.entries(exportsField)) {
        if (subpath === './package.json') {
            if (target !== './package.json') throw new Error(`${file}: "exports"["./package.json"] must be "./package.json"`);
            continue;
        }
        const named = /^\.\/([a-z]+)$/.exec(subpath)?.[1];
        const stem = subpath === '.' ? 'index' : named;
        if (stem === undefined || named === 'index') {
            throw new Error(`${file}: "exports" has "${subpath}", which is not "." or "./<lowercase name>"`);
        }
        const wanted = entryConditions(stem);
        const conditions = isRecord(target) ? stringRecord(target, `${file}: "exports"["${subpath}"]`) : undefined;
        if (conditions === undefined || JSON.stringify(Object.entries(conditions)) !== JSON.stringify(Object.entries(wanted))) {
            throw new Error(`${file}: "exports"["${subpath}"] must be exactly ${JSON.stringify(wanted)}, in that order`);
        }
        entries.push({ specifier: subpath === '.' ? name : `${name}/${stem}`, subpath, stem, root: subpath === '.' });
    }
    const files = json.files;
    if (!Array.isArray(files) || !files.every((entry): entry is string => typeof entry === 'string')) {
        throw new Error(`${file}: "files" must be a list of paths`);
    }
    return {
        name,
        version: text('version'),
        dependencies: stringRecord(json.dependencies, `${file}: "dependencies"`),
        peerDependencies: stringRecord(json.peerDependencies, `${file}: "peerDependencies"`),
        entries,
        files
    };
}

function stringRecord(value: unknown, what: string): Record<string, string> {
    if (value === undefined) return {};
    if (!isRecord(value)) throw new Error(`${what} must be an object`);
    const entries = Object.entries(value);
    for (const [key, entry] of entries) {
        if (typeof entry !== 'string') throw new Error(`${what}.${key} must be a string`);
    }
    return Object.fromEntries(entries) as Record<string, string>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Runs a command to completion and returns its standard output. Throws, with the command and everything it printed,
 * when it cannot start, is killed or exits with any status but 0.
 */
export function run(command: string, args: readonly string[], options: SpawnSyncOptions & { cwd: string }): string {
    return runForOutput(command, args, options).stdout;
}

/** As `run`, returning what the command wrote to standard error too. */
export function runForOutput(
    command: string,
    args: readonly string[],
    options: SpawnSyncOptions & { cwd: string }
): { stdout: string; stderr: string } {
    const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
    const shown = `${command} ${args.join(' ')} (in ${options.cwd})`;
    if (result.error) throw new Error(`Could not run ${shown}: ${result.error.message}`);
    const output = (stream: string | Buffer | null): string => (stream === null ? '' : stream.toString());
    if (result.status !== 0) {
        const reason = result.signal === null ? `exited with status ${result.status}` : `was killed by ${result.signal}`;
        throw new Error(`${shown} ${reason}:\n${output(result.stdout)}${output(result.stderr)}`);
    }
    return { stdout: output(result.stdout), stderr: output(result.stderr) };
}

/** Bun, the runtime running this script; the build, the pack and the checks all run on it. */
export const BUN = process.execPath;
