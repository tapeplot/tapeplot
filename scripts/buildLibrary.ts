import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    BUN,
    importablePackages,
    libraryPackages,
    packageOfSpecifier,
    readJsonObject,
    REPOSITORY_ROOT,
    run,
    type LibraryEntry,
    type LibraryPackage
} from './libraryPackages.ts';
import { moduleSpecifiers, replaceModuleSpecifiers } from './moduleSpecifiers.ts';
import { buildNativeParts, fillNativeParts, NATIVE_FOLDER, type NativeParts } from './nativePage.ts';

/*
 * Builds each library package into its own dist/: one ES module per entry point bundling the package's own sources
 * (dist/index.js, and dist/internal.js for a package with an internal entry), the code two entries share split into
 * chunks they both import (dist/chunk-<hash>.js) so that each class and constant exists once however it is imported,
 * each with a linked source map that embeds the sources; and TypeScript declarations mirroring src/ (dist/index.d.ts,
 * dist/internal.d.ts and the files they import). A package's dependencies and peer dependencies stay imports:
 * @tapeplot/web imports @tapeplot/core, @tapeplot/react imports both and React, and no package carries another's code.
 *
 * Bun writes the JavaScript; it does not write declarations (its bundler documentation says to use tsc for them), so
 * the TypeScript compiler at the version `bun check` matches writes those.
 *
 * @tapeplot/react-native also carries the page its WebView shows, @tapeplot/web included, as a string in its module; see
 * nativePage.ts.
 */

export const TSC = path.join(REPOSITORY_ROOT, 'node_modules/typescript/bin/tsc');
/** The bundler's module graphs, kept out of dist/ so that they are never packed. */
const METAFILES = path.join(REPOSITORY_ROOT, 'node_modules/.tmp/tapeplot-build');

/** The size of a package's built entry with the chunks it imports, in bytes. */
export interface EntrySize {
    /** The entry's import specifier: `@tapeplot/core` or `@tapeplot/core/internal`. */
    name: string;
    /** dist/<entry>.js and its chunks as built: not minified, since a host's bundler minifies. */
    raw: number;
    gzip: number;
    /** The same module minified, as a host's production bundle would carry it in full. */
    minified: number;
    minifiedGzip: number;
}

/** Builds every library package, in dependency order, and returns the sizes of their entries. */
export function buildLibrary(): EntrySize[] {
    if (!existsSync(TSC)) throw new Error(`The TypeScript compiler is missing at ${TSC}: run \`bun install\` at the repository root`);
    mkdirSync(METAFILES, { recursive: true });
    const packages = libraryPackages();
    const native = buildNativeParts();
    for (const library of packages) {
        const dist = path.join(library.dir, 'dist');
        rmSync(dist, { recursive: true, force: true });
        bundle(library);
        if (library.folder === NATIVE_FOLDER) fillNativeParts(path.join(dist, 'index.js'), native);
        run(BUN, [TSC, '-p', 'tsconfig.build.json'], { cwd: library.dir });
        addDeclarationExtensions(dist);
    }
    return packages.flatMap((library) => {
        const minified = minifiedBuild(library, native);
        return library.manifest.entries.map((entry) => entrySize(library, entry, minified));
    });
}

/** Arguments for `bun build` shared by the build and the size measurement: every entry, their shared code split out. */
function bundleArguments(library: LibraryPackage): string[] {
    const external = [...importablePackages(library.manifest)].flatMap((name) => [`--external=${name}`, `--external=${name}/*`]);
    const entries = library.manifest.entries.map((entry) => `src/${entry.stem}.ts`);
    return ['build', ...entries, '--splitting', '--chunk-naming=chunk-[hash].[ext]', '--format=esm', '--target=browser', ...external];
}

/** A chunk of code the entries share, as Bun names it. */
const CHUNK = /^chunk-[a-z0-9]+\.js$/;

/** NODE_ENV=production makes Bun compile JSX for react/jsx-runtime; under development it emits jsxDEV calls. */
const BUILD_ENV = { ...process.env, NODE_ENV: 'production' };

function bundle(library: LibraryPackage): void {
    const metafile = path.join(METAFILES, `${library.folder}.json`);
    run(BUN, [...bundleArguments(library), '--outdir=dist', '--sourcemap=linked', `--metafile=${metafile}`], {
        cwd: library.dir,
        env: BUILD_ENV
    });
    checkBundle(library, metafile);
}

/**
 * Fails the build when the bundle carries anything but the package's own sources (an import of a package the manifest
 * does not declare is bundled rather than left external), writes a module that is neither an entry nor a shared chunk,
 * or compiled JSX for development.
 */
function checkBundle(library: LibraryPackage, metafile: string): void {
    const graph = readJsonObject(metafile);
    const inputs = graph.inputs;
    const outputs = graph.outputs;
    if (typeof inputs !== 'object' || inputs === null || typeof outputs !== 'object' || outputs === null) {
        throw new Error(`${metafile} has no "inputs" and "outputs"`);
    }
    const name = library.manifest.name;
    const importable = importablePackages(library.manifest);
    const source = path.join(library.dir, 'src') + path.sep;
    for (const [input, details] of Object.entries(inputs)) {
        if (!path.resolve(library.dir, input).startsWith(source)) {
            throw new Error(
                `${name}'s bundle includes ${input}, which is not one of its own sources. A package it imports must be a ` +
                    'dependency or peer dependency in its package.json, so that it stays an import.'
            );
        }
        for (const imported of importsOf(details, metafile)) {
            if (!imported.external) continue;
            if (imported.path.startsWith('.')) {
                // Bun marks a relative import whose bindings are used only as types (and so dropped) as external.
                // It is harmless if it names one of the package's own sources; anything else would be a broken import.
                if (path.resolve(library.dir, path.dirname(input), imported.path).startsWith(source)) continue;
                throw new Error(`${name}'s bundle leaves ${imported.path} (in ${input}) as an import, outside its sources`);
            }
            const imports = packageOfSpecifier(imported.path);
            if (!importable.has(imports)) {
                throw new Error(`${name} imports ${imported.path} (in ${input}) but declares no dependency on ${imports}`);
            }
        }
    }
    const written = Object.keys(outputs).map((output) => path.normalize(output));
    const entries = library.manifest.entries.map((entry) => `${entry.stem}.js`);
    const stray = written.filter((output) => !entries.includes(output) && !CHUNK.test(output));
    const missing = entries.filter((entry) => !written.includes(entry));
    if (stray.length > 0 || missing.length > 0) {
        throw new Error(
            `${name}'s bundle should be its entries (${entries.join(', ')}) and the chunks they share, and is ${written.join(', ')}`
        );
    }
    for (const output of written) {
        const code = readFileSync(path.join(library.dir, 'dist', output), 'utf8');
        if (/jsx-dev-runtime|jsxDEV/.test(code)) throw new Error(`${name}'s ${output} calls React's development JSX runtime`);
    }
}

function importsOf(details: unknown, metafile: string): { path: string; external: boolean }[] {
    const imports: unknown = typeof details === 'object' && details !== null ? Reflect.get(details, 'imports') : undefined;
    if (!Array.isArray(imports)) throw new Error(`An input in ${metafile} has no "imports" list`);
    return imports.map((entry: unknown) => {
        const specifier: unknown = typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'path') : undefined;
        if (typeof specifier !== 'string') throw new Error(`An import in ${metafile} has no "path"`);
        return { path: specifier, external: Reflect.get(entry as object, 'external') === true };
    });
}

/**
 * The sources import each other without extensions, which TypeScript resolves only under "bundler" resolution.
 * Under "node16" and "nodenext", which follow Node's own rules, an extensionless import in an installed declaration
 * file resolves to nothing, and with `skipLibCheck` (the usual setting) every type behind it silently becomes `any`.
 * So each relative module name in dist/ gets the extension of the module it names: `./types` becomes `./types.js`,
 * a folder `./scene` becomes `./scene/index.js`. A name that matches no emitted file fails the build.
 */
export function addDeclarationExtensions(dist: string): void {
    for (const file of declarationFiles(dist)) {
        const text = readFileSync(file, 'utf8');
        const rewritten = replaceModuleSpecifiers(file, text, (specifier) =>
            specifier.startsWith('.') ? withExtension(file, specifier) : specifier
        );
        if (rewritten !== text) writeFileSync(file, rewritten);
    }
}

function withExtension(file: string, specifier: string): string {
    const target = path.resolve(path.dirname(file), specifier);
    if (specifier.endsWith('.js') && existsSync(`${target.slice(0, -3)}.d.ts`)) return specifier;
    if (existsSync(`${target}.d.ts`)) return `${specifier}.js`;
    if (existsSync(path.join(target, 'index.d.ts'))) return `${specifier}/index.js`;
    throw new Error(`${file} imports ${specifier}, which names no declaration file the build wrote`);
}

/** Every .d.ts file under a folder. */
export function declarationFiles(folder: string): string[] {
    return readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.d.ts'))
        .map((name) => path.join(folder, name));
}

/** Builds the package again, minified, into a folder of its own (outside dist/), and returns the folder. */
function minifiedBuild(library: LibraryPackage, native: NativeParts): string {
    const folder = path.join(METAFILES, `${library.folder}-minified`);
    rmSync(folder, { recursive: true, force: true });
    run(BUN, [...bundleArguments(library), '--minify', `--outdir=${folder}`], { cwd: library.dir, env: BUILD_ENV });
    if (library.folder === NATIVE_FOLDER) fillNativeParts(path.join(folder, 'index.js'), native);
    return folder;
}

/** An entry's module and every chunk it imports, directly or through another chunk, joined in a stable order. */
function entryClosure(folder: string, entry: LibraryEntry): Buffer {
    const seen = new Set<string>();
    const queue = [`${entry.stem}.js`];
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
        if (seen.has(file)) continue;
        seen.add(file);
        const code = readFileSync(path.join(folder, file), 'utf8');
        for (const { value } of moduleSpecifiers(file, code)) {
            if (!value.startsWith('./')) continue;
            const imported = path.posix.normalize(value);
            if (!CHUNK.test(imported)) throw new Error(`${path.join(folder, file)} imports ${value}, which is not a shared chunk`);
            queue.push(imported);
        }
    }
    return Buffer.concat([...seen].sort().map((file) => readFileSync(path.join(folder, file))));
}

function entrySize(library: LibraryPackage, entry: LibraryEntry, minifiedFolder: string): EntrySize {
    const built = entryClosure(path.join(library.dir, 'dist'), entry);
    const minified = entryClosure(minifiedFolder, entry);
    return {
        name: entry.specifier,
        raw: built.length,
        gzip: gzipSync(built, { level: 9 }).length,
        minified: minified.length,
        minifiedGzip: gzipSync(minified, { level: 9 }).length
    };
}

/** The sizes as a table for the terminal and docs/building.md. */
export function sizeTable(sizes: readonly EntrySize[]): string {
    const kib = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KiB`;
    const rows = sizes.map(
        (size) => `| \`${size.name}\` | ${kib(size.raw)} | ${kib(size.gzip)} | ${kib(size.minified)} | ${kib(size.minifiedGzip)} |`
    );
    return [
        '| Entry | its module and chunks | gzipped | minified | minified and gzipped |',
        '| --- | --- | --- | --- | --- |',
        ...rows
    ].join('\n');
}
