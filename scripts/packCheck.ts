import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild, createServer, defaultClientConditions, type Rolldown } from 'vite';
import { packageSurfaces, reportMismatch, unnamedTypes, unnamedTypesMessage } from './apiSurface.ts';
import { buildLibrary, sizeTable } from './buildLibrary.ts';
import { BUN, libraryPackages, readJsonObject, REPOSITORY_ROOT, run, SOURCE_CONDITION, type LibraryPackage } from './libraryPackages.ts';
import {
    checkManagerTree,
    developmentVersion,
    installWithManager,
    managerCache,
    MANAGER_MODES,
    nodeTools,
    OUTSIDE_PACKAGES,
    packageCopies,
    typeCheckWithManager
} from './packageManagers.ts';
import { inspectTarball, pack, step, stepAsync, tarballTable, workParent } from './packing.ts';

/*
 * `bun run pack:check`: proves that the three packages, packed as they would be published, work when installed by a
 * project outside this repository. It builds and packs them, inspects the tarballs, installs them with React into a
 * fresh project (offline, from Bun's cache), checks the installed declarations of every entry point against the API
 * reports in api/, type-checks a consumer under strict settings with both "bundler" and "nodenext" resolution, runs it
 * (which also proves that a package's entries share its classes), bundles an entry with Vite, and checks that the source
 * condition still points a linked install's every entry at the sources. Any failure throws with what went wrong; the
 * exit status is then 1.
 *
 * `bun run pack:check:npm` (`--npm`) also installs the same tarballs into a second project with npm, offline, React
 * packed from this repository's node_modules, and runs a consumer there with plain Node. It is separate because it
 * needs npm and Node on the PATH, which nothing else here does.
 *
 * `bun run pack:check:managers` (`--managers`) also installs the tarballs with pnpm, Yarn 1 and Yarn 4 (node-modules
 * linker and Plug'n'Play), each at a pinned version through npx, and in each project checks the tree Node resolves
 * (one copy of each package, every dependency and peer found from the package that declares it), type-checks the
 * consumer and runs the Node consumer (see packageManagers.ts). It needs the network on its first run.
 *
 * The work happens in a new folder under the system's temporary folder, or under TAPEPLOT_PACK_DIR when set. It is
 * removed after a pass unless `--keep` is given, and kept after a failure for inspection.
 */

const TEMPLATE = path.join(import.meta.dirname, 'pack-consumer');
const TSC = path.join(REPOSITORY_ROOT, 'node_modules/typescript/bin/tsc');
const keep = process.argv.includes('--keep');
const withNpm = process.argv.includes('--npm');
const withManagers = process.argv.includes('--managers');

const work = mkdtempSync(path.join(workParent(), 'tapeplot-pack-check-'));

/** Writes the outside project, installs the tarballs and React into it, and returns its folder. */
function installConsumer(consumer: string, packages: readonly LibraryPackage[], tarballs: readonly string[]): string {
    cpSync(TEMPLATE, consumer, { recursive: true });
    // Check the guides' optional saved document and tool definition against the installed types with exactOptionalPropertyTypes.
    for (const guide of ['drawing-manager.tsx', 'agent-tool.ts'])
        cpSync(path.join(REPOSITORY_ROOT, 'examples/guides', guide), path.join(consumer, guide));
    const tarballOf = Object.fromEntries(packages.map((library, i) => [library.manifest.name, `file:${tarballs[i]}`]));
    // React and the DOM come at the versions this repository develops against, which `bun install` here has cached.
    writeFileSync(
        path.join(consumer, 'package.json'),
        `${JSON.stringify(
            {
                name: 'tapeplot-pack-consumer',
                private: true,
                type: 'module',
                dependencies: { ...tarballOf, ...Object.fromEntries(OUTSIDE_PACKAGES.map((name) => [name, developmentVersion(name)])) },
                // A package's dependency on another (web on core) names a version, which no registry holds yet: it
                // resolves to the packed tarball too.
                overrides: tarballOf
            },
            null,
            4
        )}\n`
    );
    try {
        run(BUN, ['install', '--offline'], { cwd: consumer });
    } catch (error) {
        throw new Error(
            `${error instanceof Error ? error.message : String(error)}\nThe outside project installs from Bun's cache alone: run \`bun install\` at the repository root to fill it.`,
            { cause: error }
        );
    }
    const modules = path.join(consumer, 'node_modules');
    for (const library of packages) {
        if (!existsSync(path.join(modules, library.manifest.name, 'dist/index.js')))
            throw new Error(`${library.manifest.name} did not install into ${modules}`);
    }
    for (const shared of ['react', 'react-dom']) {
        const copies = packageCopies([modules], shared);
        if (copies.length !== 1)
            throw new Error(`The outside project installed ${copies.length} copies of ${shared}: ${copies.join(', ')}`);
    }
    return consumer;
}

/** Bundles the consumer's app.tsx with Vite, as an application's production build would, and checks what went in. */
async function bundleConsumer(consumer: string, packages: readonly LibraryPackage[]): Promise<void> {
    const output = await viteBuild({
        root: consumer,
        configFile: false,
        logLevel: 'silent',
        build: { write: false, rollupOptions: { input: path.join(consumer, 'app.tsx') } }
    });
    const outputs: readonly Rolldown.RolldownOutput[] = Array.isArray(output) ? output : 'output' in output ? [output] : [];
    if (outputs.length === 0) throw new Error('Vite returned no bundle');
    const modules = outputs.flatMap((bundle) => bundle.output.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : [])));
    const outsideConsumer = modules.filter((id) => path.isAbsolute(id) && !id.startsWith(consumer + path.sep));
    if (outsideConsumer.length > 0)
        throw new Error(`Vite bundled files from outside the consumer: ${outsideConsumer.slice(0, 5).join(', ')}`);
    // The app asks for no schema of the commands, which is long, so none of it may be in the bundle.
    const code = outputs.flatMap((bundle) => bundle.output.map((chunk) => (chunk.type === 'chunk' ? chunk.code : '')));
    if (code.some((text) => text.includes('json-schema.org')))
        throw new Error('The bundle holds the JSON Schema of the chart commands, which the app does not import');
    // The app imports the root entries; a package may import another's internal entry (web imports the core's). So each
    // package is bundled from its dist/index.js, and from nothing but its entries and their shared chunks.
    for (const library of packages) {
        const folder = path.join(consumer, 'node_modules', library.manifest.name) + path.sep;
        const used = modules.filter((id) => id.startsWith(folder));
        const entry = path.join(folder, 'dist/index.js');
        const built = new Set(library.manifest.entries.map(({ stem }) => `${stem}.js`));
        const stray = used.filter((id) => {
            const file = path.relative(path.join(folder, 'dist'), id);
            return !built.has(file) && !/^chunk-[a-z0-9]+\.js$/.test(file);
        });
        if (!used.includes(entry) || stray.length > 0) {
            throw new Error(
                `Vite should bundle ${library.manifest.name} from ${entry}, its other entries and their chunks, and bundled ${used.join(', ') || 'nothing'}`
            );
        }
    }
    for (const shared of ['react', 'react-dom']) {
        const copies = new Set(
            modules
                .flatMap((id) => /^(.*\/node_modules\/[^/]+)\//.exec(id)?.[1] ?? [])
                .filter((folder) => folder.endsWith(`/node_modules/${shared}`))
        );
        if (copies.size !== 1) throw new Error(`The bundle holds ${copies.size} copies of ${shared}: ${[...copies].join(', ') || 'none'}`);
    }
}

/**
 * Installs the packages as links to this repository, as a host working on the library would, and checks that Bun,
 * Vite and TypeScript resolve each entry point of each to dist/ by default and to src/ with the source condition on.
 */
async function checkSourceCondition(linked: string, packages: readonly LibraryPackage[]): Promise<void> {
    const scope = path.join(linked, 'node_modules/@tapeplot');
    mkdirSync(scope, { recursive: true });
    for (const library of packages) symlinkSync(library.dir, path.join(linked, 'node_modules', library.manifest.name), 'dir');
    const entries = packages.flatMap((library) => library.manifest.entries.map((entry) => ({ library, entry })));
    const names = entries.map(({ entry }) => entry.specifier);
    const expected = (withSource: boolean): string[] =>
        entries.map(({ library, entry }) =>
            path.join(realpathSync(library.dir), withSource ? `src/${entry.stem}.ts` : `dist/${entry.stem}.js`)
        );
    const same = (found: readonly string[], wanted: readonly string[], who: string): void => {
        if (found.join('\n') !== wanted.join('\n'))
            throw new Error(`${who} resolved\n  ${found.join('\n  ')}\ninstead of\n  ${wanted.join('\n  ')}`);
    };

    // Bun, with and without `--conditions`.
    writeFileSync(
        path.join(linked, 'resolve.mjs'),
        `for (const name of ${JSON.stringify(names)}) console.log(import.meta.resolve(name));\n`
    );
    const bunResolves = (args: readonly string[]): string[] =>
        run(BUN, [...args, 'resolve.mjs'], { cwd: linked })
            .trim()
            .split('\n')
            .map((line) => (line.startsWith('file:') ? fileURLToPath(line) : line));
    same(bunResolves([]), expected(false), 'Bun');
    same(bunResolves([`--conditions=${SOURCE_CONDITION}`]), expected(true), `Bun with --conditions=${SOURCE_CONDITION}`);

    // Vite, with and without `resolve.conditions`.
    const viteResolves = async (conditions: string[] | undefined): Promise<string[]> => {
        const server = await createServer({
            root: linked,
            configFile: false,
            logLevel: 'silent',
            server: { middlewareMode: true, ws: false },
            optimizeDeps: { noDiscovery: true },
            ...(conditions === undefined ? {} : { resolve: { conditions } })
        });
        try {
            const container = server.environments.client.pluginContainer;
            const importer = path.join(linked, 'main.js');
            const ids: string[] = [];
            for (const name of names) {
                const resolved = await container.resolveId(name, importer);
                if (resolved === null) throw new Error(`Vite could not resolve ${name}`);
                ids.push(resolved.id.split('?')[0] ?? resolved.id);
            }
            return ids;
        } finally {
            await server.close();
        }
    };
    same(await viteResolves(undefined), expected(false), 'Vite');
    same(
        await viteResolves([SOURCE_CONDITION, ...defaultClientConditions]),
        expected(true),
        `Vite with resolve.conditions ['${SOURCE_CONDITION}', …]`
    );

    // TypeScript, with and without `customConditions`.
    writeFileSync(path.join(linked, 'main.ts'), `${names.map((name, i) => `export * as package${i} from '${name}';`).join('\n')}\n`);
    const tsResolves = (conditions: readonly string[]): string[] => {
        writeFileSync(
            path.join(linked, 'tsconfig.json'),
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2022',
                    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
                    module: 'ESNext',
                    moduleResolution: 'bundler',
                    jsx: 'react-jsx',
                    types: [],
                    strict: true,
                    noEmit: true,
                    customConditions: conditions
                },
                files: ['main.ts']
            })
        );
        const trace = run(BUN, [TSC, '-p', 'tsconfig.json', '--traceResolution', '--listFilesOnly'], { cwd: linked });
        return names.map((name) => {
            const found = new RegExp(`^======== Module name '${name}' was successfully resolved to '([^']+)'`, 'm').exec(trace)?.[1];
            if (found === undefined) throw new Error(`TypeScript did not resolve ${name}`);
            return realpathSync(found);
        });
    };
    const declarations = expected(false).map((file) => file.replace(/\.js$/, '.d.ts'));
    same(tsResolves([]), declarations, 'TypeScript');
    same(tsResolves([SOURCE_CONDITION]), expected(true), `TypeScript with customConditions ['${SOURCE_CONDITION}']`);
}

/**
 * Fails when the declarations of any entry a project installed differ from the checked-in API reports, or name a type
 * not exported.
 */
function checkApiReports(consumer: string, packages: readonly LibraryPackage[]): void {
    for (const library of packages) {
        for (const surface of packageSurfaces(library, path.join(consumer, 'node_modules', library.manifest.name, 'dist'))) {
            if (unnamedTypes(surface).length > 0) throw new Error(unnamedTypesMessage(surface));
            const mismatch = reportMismatch(surface);
            if (mismatch !== null) throw new Error(mismatch);
        }
    }
}

/** React and React DOM as this repository installed them, with every package they depend on, by name. */
function reactPackages(): { name: string; dir: string; version: string }[] {
    const found = new Map<string, { name: string; dir: string; version: string }>();
    const queue = ['react', 'react-dom'];
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        if (found.has(name)) continue;
        const dir = path.join(REPOSITORY_ROOT, 'node_modules', name);
        const manifest = readJsonObject(path.join(dir, 'package.json'));
        const version = manifest.version;
        if (typeof version !== 'string') throw new Error(`${dir}/package.json has no version`);
        found.set(name, { name, dir, version });
        const dependencies = manifest.dependencies;
        if (typeof dependencies === 'object' && dependencies !== null) queue.push(...Object.keys(dependencies));
    }
    return [...found.values()];
}

/**
 * Installs the tarballs with npm into a fresh project, offline and with a cache of its own (so neither the network nor
 * the machine's npm cache is used), with React packed by npm from this repository's node_modules, and puts the Node
 * consumer in it. Returns the project's folder.
 */
function installWithNpm(consumer: string, packages: readonly LibraryPackage[], tarballs: readonly string[]): string {
    const { npm, env } = nodeTools(work, 'bun run pack:check:npm');
    const cache = path.join(work, 'npm-cache');
    const packed = path.join(work, 'npm-tarballs');
    mkdirSync(packed, { recursive: true });
    mkdirSync(consumer, { recursive: true });
    const offline = ['--offline', '--ignore-scripts', '--cache', cache];
    const react = reactPackages().map(({ name, dir, version }) => {
        const printed = run(npm, ['pack', dir, '--pack-destination', packed, '--json', ...offline], { cwd: packed, env });
        const parsed: unknown = JSON.parse(printed);
        const filename: unknown = Array.isArray(parsed) && typeof parsed[0] === 'object' ? Reflect.get(parsed[0], 'filename') : undefined;
        if (typeof filename !== 'string') throw new Error(`npm pack ${dir} printed no file name: ${printed}`);
        return { name, version, spec: `file:${path.join(packed, filename)}` };
    });
    const specs = Object.fromEntries([
        ...packages.map((library, i) => [library.manifest.name, `file:${tarballs[i]}`]),
        ...react.map(({ name, spec }) => [name, spec])
    ]);
    writeFileSync(
        path.join(consumer, 'package.json'),
        // The overrides send every dependency between these packages (web on core, React DOM on its scheduler) to the
        // same tarballs; nothing is looked up in a registry.
        `${JSON.stringify({ name: 'tapeplot-npm-consumer', private: true, type: 'module', dependencies: specs, overrides: specs }, null, 4)}\n`
    );
    run(npm, ['install', '--no-audit', '--no-fund', ...offline], { cwd: consumer, env });
    const modules = path.join(consumer, 'node_modules');
    for (const { name, version } of [...packages.map((library) => library.manifest), ...react]) {
        const installed = path.join(modules, name);
        if (!existsSync(path.join(installed, 'package.json')) || realpathSync(installed) !== installed) {
            throw new Error(`npm did not install ${name} as a copy in ${modules}`);
        }
        if (readJsonObject(path.join(installed, 'package.json')).version !== version) {
            throw new Error(`npm installed another version of ${name} than ${version}`);
        }
    }
    for (const shared of ['react', 'react-dom']) {
        const copies = packageCopies([modules], shared);
        if (copies.length !== 1) throw new Error(`npm installed ${copies.length} copies of ${shared}: ${copies.join(', ')}`);
    }
    for (const file of ['node-consumer.mjs', 'story.json']) cpSync(path.join(TEMPLATE, file), path.join(consumer, file));
    return consumer;
}

/** The whole check, step by step; run once every declaration below it exists. */
async function main(): Promise<void> {
    try {
        console.log(`Pack check in ${work}`);
        const sizes = step('Build the packages', buildLibrary);
        const packages = libraryPackages();
        const tarballs = step('Pack them', () => packages.map((library) => pack(library, path.join(work, 'tarballs'))));
        step('Inspect the tarballs', () => packages.forEach((library, i) => inspectTarball(library, tarballs[i] ?? '', packages)));
        const consumer = step('Install them into an outside project, offline', () =>
            installConsumer(path.join(work, 'consumer'), packages, tarballs)
        );
        step('Check the installed declarations against the API reports', () => checkApiReports(consumer, packages));
        step('Type-check the consumer (bundler resolution)', () =>
            run(BUN, ['check', '--no-pretty', '-p', 'tsconfig.json'], { cwd: consumer })
        );
        step('Type-check the consumer (nodenext resolution)', () =>
            run(BUN, ['check', '--no-pretty', '-p', 'tsconfig.json', '--module', 'nodenext', '--moduleResolution', 'nodenext'], {
                cwd: consumer
            })
        );
        const said = step('Run the consumer', () => run(BUN, ['consumer.tsx'], { cwd: consumer }));
        await stepAsync('Bundle the consumer with Vite', () => bundleConsumer(consumer, packages));
        await stepAsync(`Resolve a linked install with the "${SOURCE_CONDITION}" condition`, () =>
            checkSourceCondition(path.join(work, 'linked'), packages)
        );

        let nodeSaid = '';
        if (withNpm) {
            const npmConsumer = step('Install them with npm into another outside project, offline', () =>
                installWithNpm(path.join(work, 'npm-consumer'), packages, tarballs)
            );
            nodeSaid = step('Run the Node consumer with plain Node', () => {
                const { node, env } = nodeTools(work, 'bun run pack:check:npm');
                return run(node, ['node-consumer.mjs'], { cwd: npmConsumer, env });
            });
        }

        const managersSaid: string[] = [];
        if (withManagers) {
            const cache = managerCache();
            console.log(
                `Package managers: each runs through npx at a pinned version, with its stores and a HOME of its own in ${cache} ` +
                    '(TAPEPLOT_PM_CACHE). The first run needs the network, to fetch the managers, React and TypeScript.'
            );
            for (const mode of MANAGER_MODES) {
                const project = step(`Install them with ${mode.label}`, () => installWithManager(mode, work, cache, packages, tarballs));
                step(`  check the tree (${mode.id})`, () => checkManagerTree(project, packages, tarballs));
                step(`  type-check the consumer (${mode.id})`, () => typeCheckWithManager(project));
                managersSaid.push(
                    `${mode.label}: ${step(`  run the Node consumer (${mode.id})`, () => project.node(['node-consumer.mjs'])).trim()}`
                );
            }
        }

        console.log(
            `\n${[said, nodeSaid, ...managersSaid]
                .map((line) => line.trim())
                .filter((line) => line !== '')
                .join('\n')}\n\n${sizeTable(sizes)}\n\n${tarballTable(tarballs)}\n\nPack check passed.`
        );
        if (keep) console.log(`Kept ${work}`);
        else rmSync(work, { recursive: true, force: true });
    } catch (error) {
        process.stdout.write('FAILED\n');
        console.error(
            `\n${error instanceof Error ? error.message : String(error)}\n\nThe pack check failed; its files are kept in ${work}`
        );
        process.exit(1);
    }
}

await main();
