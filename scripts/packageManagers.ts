import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUN, isRecord, readJsonObject, REPOSITORY_ROOT, run, runForOutput, type LibraryPackage } from './libraryPackages.ts';
import { readTarball } from './tarball.ts';

/*
 * The package managers `bun run pack:check:managers` installs the packed packages with, beside Bun and npm, and what
 * it checks under each. Each manager runs through npx at a pinned version, never from a global install; it and
 * everything it stores (the managers themselves, pnpm's store, Yarn's caches, a HOME of its own so no user
 * configuration is read or written) live in one folder outside the repository, TAPEPLOT_PM_CACHE or
 * `tapeplot-package-managers` in the system's temporary folder, kept between runs. The first run needs the network,
 * to fetch the managers, React and the TypeScript that Plug'n'Play needs; the packages themselves come from the tarballs.
 */

export const PNPM_VERSION = '12.29.0';
export const YARN_CLASSIC_VERSION = '1.22.22';
export const YARN_BERRY_VERSION = '4.19.0';
/**
 * The TypeScript that type-checks the consumer under Yarn's Plug'n'Play. TypeScript 7, the native compiler that
 * `bun check` matches, resolves no package there: Yarn makes TypeScript read its map by patching the JavaScript
 * compiler, which 7 no longer is. 6 is the last JavaScript one.
 */
export const PNP_TYPESCRIPT_VERSION = '6.0.3';

/** Packages an outside project installs beside the tarballs, at the versions this repository develops against. */
export const OUTSIDE_PACKAGES = ['react', 'react-dom', '@types/react', '@types/react-dom', 'happy-dom'] as const;

/** The version of a package this repository's package.json names as a devDependency. */
export function developmentVersion(name: string): string {
    const devDependencies = readJsonObject(path.join(REPOSITORY_ROOT, 'package.json')).devDependencies;
    const found = isRecord(devDependencies) ? devDependencies[name] : undefined;
    if (typeof found !== 'string') throw new Error(`The repository's package.json has no devDependency on ${name}`);
    return found;
}

/** Every copy of a program on the PATH, in order. */
function onPath(program: string): string[] {
    return (process.env.PATH ?? '')
        .split(path.delimiter)
        .filter((folder) => folder !== '')
        .map((folder) => path.join(folder, program))
        .filter((candidate) => existsSync(candidate) && statSync(candidate).isFile());
}

export interface NodeTools {
    node: string;
    npm: string;
    npx: string;
    /** The environment that runs npm and npx on that Node. */
    env: NodeJS.ProcessEnv;
}

/**
 * Node, npm and npx, run so that npm itself runs on that Node. `bun run` puts a `node` of its own first on the PATH
 * that is Bun under another name, so no `node` there is taken on trust: each is asked whether it is Bun.
 */
export function nodeTools(cwd: string, command: string): NodeTools {
    const node = onPath('node').find(
        (candidate) => run(candidate, ['-e', 'process.stdout.write(typeof Bun)'], { cwd }).trim() === 'undefined'
    );
    if (node === undefined) throw new Error(`\`${command}\` runs Node, and the PATH has none but Bun standing in for it`);
    const env = { ...process.env, PATH: `${path.dirname(node)}${path.delimiter}${process.env.PATH ?? ''}` };
    const [npm] = onPath('npm');
    const [npx] = onPath('npx');
    if (npm === undefined || npx === undefined) throw new Error(`\`${command}\` runs npm and npx, and the PATH lacks one`);
    return { node, npm, npx, env };
}

/**
 * Every copy of a package under some node_modules folders, nested ones included, as real paths: a link (pnpm's
 * layout is links into its virtual store) is the copy it points at, not another.
 */
export function packageCopies(roots: readonly string[], name: string): string[] {
    const copies = new Set<string>();
    for (const modules of roots) {
        for (const entry of readdirSync(modules, { recursive: true, encoding: 'utf8' })) {
            if (entry === `${name}/package.json` || entry.endsWith(`/node_modules/${name}/package.json`)) {
                copies.add(realpathSync(path.join(modules, path.dirname(entry))));
            }
        }
    }
    return [...copies];
}

/** One way of installing the tarballs: a manager at a pinned version, with one linker. */
export interface ManagerMode {
    /** Its project's folder name. */
    id: string;
    /** What the output calls it. */
    label: string;
    /** npx's arguments that run the manager, before the manager's own. */
    npx: readonly string[];
    /** The manager's arguments that install the project. */
    install: readonly string[];
    /** Whether Yarn's Plug'n'Play resolves packages, rather than node_modules folders. */
    plugAndPlay: boolean;
    /** Runs before the install, given a function that runs the manager in the project with its arguments. */
    beforeInstall?: (manager: (args: readonly string[]) => string) => void;
    /** Writes the manager's configuration into the project and returns the fields to add to its package.json. */
    configure(project: string, cache: string, overrides: Readonly<Record<string, string>>): Record<string, unknown>;
    /** The node_modules folders installed packages live in (none under Plug'n'Play). */
    modules(project: string): string[];
    /** Matches a line of the install's output that says a dependency or peer dependency went unmet. */
    complaint: RegExp;
}

/**
 * `undici-types`, which `@types/node` depends on and which happy-dom's types bring in, references Node's types
 * without declaring `@types/node`; only a layout where nothing is reachable but what a package declares shows it. The
 * fault is in that package, so the strict layouts extend its metadata, as each manager documents for such a fault.
 */
const PACKAGE_EXTENSIONS = { 'undici-types@*': { peerDependencies: { '@types/node': '*' } } };

/** Writes a JSON document under a .yaml name: YAML is a superset of JSON, so the manager reads it as it reads YAML. */
function writeYaml(file: string, document: Record<string, unknown>): void {
    writeFileSync(file, `${JSON.stringify(document, null, 4)}\n`);
}

function pnpmMode(isolated: boolean): ManagerMode {
    return {
        id: isolated ? 'pnpm-isolated' : 'pnpm',
        label: `pnpm ${PNPM_VERSION}${isolated ? ', isolated (no hoisting, virtual store outside the project)' : ''}`,
        npx: ['--yes', `pnpm@${PNPM_VERSION}`],
        install: ['install', '--ignore-scripts', '--reporter=append-only'],
        plugAndPlay: false,
        configure: (project, cache, overrides) => {
            writeYaml(path.join(project, 'pnpm-workspace.yaml'), {
                storeDir: path.join(cache, 'pnpm-store'),
                cacheDir: path.join(cache, 'pnpm-cache'),
                strictPeerDependencies: true,
                overrides,
                // pnpm's default layout lets a package reach the hidden hoisting folder and the project's own
                // node_modules, which hold what the project installed; outside the project, with hoisting off, a
                // package reaches only what it declares.
                ...(isolated ? { hoist: false, virtualStoreDir: virtualStore(project), packageExtensions: PACKAGE_EXTENSIONS } : {})
            });
            return {};
        },
        modules: (project) => [path.join(project, 'node_modules'), ...(isolated ? [virtualStore(project)] : [])],
        complaint: /\bWARN\b|peer/i
    };
}

function virtualStore(project: string): string {
    return `${project}-virtual-store`;
}

const yarnClassic: ManagerMode = {
    id: 'yarn-classic',
    label: `Yarn ${YARN_CLASSIC_VERSION}`,
    npx: ['--yes', `yarn@${YARN_CLASSIC_VERSION}`],
    install: ['install', '--non-interactive', '--no-progress', '--ignore-scripts'],
    plugAndPlay: false,
    // Yarn 1 unpacks a file: tarball into its cache's .tmp folder, in a folder named after the path as written, and
    // reuses that folder for whatever tarball later lies at the same path: an earlier run's build, installed as this
    // one's. The folder holds nothing else, so it is emptied before each install.
    beforeInstall: (manager) => {
        const cacheFolder = manager(['cache', 'dir']).trim().split('\n').at(-1) ?? '';
        if (!path.isAbsolute(cacheFolder)) throw new Error(`\`yarn cache dir\` printed "${cacheFolder}", which is not a folder`);
        rmSync(path.join(cacheFolder, '.tmp'), { recursive: true, force: true });
    },
    configure: (project, cache, overrides) => {
        // Yarn 1 takes its cache folder from the command line or a .yarnrc; the project's .yarnrc keeps it here.
        writeFileSync(path.join(project, '.yarnrc'), `cache-folder ${JSON.stringify(path.join(cache, 'yarn-classic'))}\n`);
        return { resolutions: overrides };
    },
    modules: (project) => [path.join(project, 'node_modules')],
    complaint: /^warning .*(peer|@tapeplot)/i
};

function yarnBerry(plugAndPlay: boolean): ManagerMode {
    return {
        id: plugAndPlay ? 'yarn-berry-pnp' : 'yarn-berry-node-modules',
        label: `Yarn ${YARN_BERRY_VERSION}, ${plugAndPlay ? "Plug'n'Play" : 'node-modules linker'}`,
        npx: ['--yes', '--package', `@yarnpkg/cli-dist@${YARN_BERRY_VERSION}`, 'yarn'],
        install: ['install'],
        plugAndPlay,
        configure: (project, cache, overrides) => {
            writeYaml(path.join(project, '.yarnrc.yml'), {
                nodeLinker: plugAndPlay ? 'pnp' : 'node-modules',
                enableGlobalCache: false,
                cacheFolder: path.join(cache, 'yarn-berry', 'cache'),
                globalFolder: path.join(cache, 'yarn-berry', 'global'),
                enableTelemetry: false,
                enableScripts: false,
                enableImmutableInstalls: false,
                // By default a package Plug'n'Play installs may still use what the project depends on without
                // declaring it; with no fallback, it reaches only what it declares.
                ...(plugAndPlay ? { pnpFallbackMode: 'none', packageExtensions: PACKAGE_EXTENSIONS } : {})
            });
            // An empty lockfile marks the project's root, so Yarn looks for no project in the folders above.
            writeFileSync(path.join(project, 'yarn.lock'), '');
            return { resolutions: overrides };
        },
        modules: (project) => (plugAndPlay ? [] : [path.join(project, 'node_modules')]),
        // YN0002: a peer dependency is missing; YN0060: one is met at a version it does not accept; YN0086: either.
        complaint: /YN0002|YN0060|YN0086/
    };
}

/** Every mode `bun run pack:check:managers` runs, in order. */
export const MANAGER_MODES: readonly ManagerMode[] = [pnpmMode(false), pnpmMode(true), yarnClassic, yarnBerry(false), yarnBerry(true)];

/** The folder the managers and their stores live in between runs, outside the repository. */
export function managerCache(): string {
    const cache = path.resolve(process.env.TAPEPLOT_PM_CACHE ?? path.join(os.tmpdir(), 'tapeplot-package-managers'));
    mkdirSync(cache, { recursive: true });
    const real = realpathSync(cache);
    if (`${real}${path.sep}`.startsWith(realpathSync(REPOSITORY_ROOT) + path.sep)) {
        throw new Error(`TAPEPLOT_PM_CACHE must lie outside the repository, and ${real} is inside it`);
    }
    return real;
}

/** The environment every manager runs in: the real Node first, and every home, cache and config folder in `cache`. */
function managerEnv(tools: NodeTools, cache: string): NodeJS.ProcessEnv {
    const env = Object.fromEntries(
        Object.entries(tools.env).filter(([key]) => !/^(npm|yarn|pnpm|corepack|bun)_/i.test(key) && key !== 'INIT_CWD')
    );
    const home = path.join(cache, 'home');
    const xdg = path.join(cache, 'xdg');
    for (const folder of [home, xdg]) mkdirSync(folder, { recursive: true });
    return {
        ...env,
        HOME: home,
        XDG_CACHE_HOME: path.join(xdg, 'cache'),
        XDG_CONFIG_HOME: path.join(xdg, 'config'),
        XDG_DATA_HOME: path.join(xdg, 'data'),
        XDG_STATE_HOME: path.join(xdg, 'state'),
        npm_config_cache: path.join(cache, 'npm'),
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false'
    };
}

/** A project one manager installed, and how to run commands in it. */
export interface ManagerProject {
    mode: ManagerMode;
    dir: string;
    /** Runs a command with the manager's Node: under Plug'n'Play through `yarn node`, otherwise plain Node. */
    node(args: readonly string[]): string;
    /** Runs a binary the project installed, through the manager. */
    manager(args: readonly string[]): string;
}

/**
 * Writes an outside project in `work/<mode id>` that depends on the tarballs and on React, its dependencies between
 * the packages sent to the tarballs too, and installs it with the mode's manager. Fails if the manager says a
 * dependency or peer went unmet.
 *
 * A tarball is named by its path relative to the project: Yarn 1 turns an absolute path in `resolutions` into a
 * relative one, and then takes the two spellings for two packages.
 */
export function installWithManager(
    mode: ManagerMode,
    work: string,
    cache: string,
    packages: readonly LibraryPackage[],
    tarballs: readonly string[]
): ManagerProject {
    const project = path.join(work, mode.id);
    cpSync(path.join(import.meta.dirname, 'pack-consumer'), project, { recursive: true });
    const tarballSpecs = Object.fromEntries(
        packages.map((library, i) => [library.manifest.name, `file:${path.relative(project, tarballs[i] ?? '')}`])
    );
    const outside = Object.fromEntries(OUTSIDE_PACKAGES.map((name) => [name, developmentVersion(name)]));
    const extra = mode.configure(project, cache, tarballSpecs);
    writeFileSync(
        path.join(project, 'package.json'),
        `${JSON.stringify(
            {
                name: `tapeplot-${mode.id}-consumer`,
                private: true,
                type: 'module',
                dependencies: {
                    ...tarballSpecs,
                    ...outside,
                    ...(mode.plugAndPlay ? { typescript: PNP_TYPESCRIPT_VERSION } : {})
                },
                ...extra
            },
            null,
            4
        )}\n`
    );
    const tools = nodeTools(work, 'bun run pack:check:managers');
    const env = managerEnv(tools, cache);
    const viaManager = (args: readonly string[]): string => run(tools.npx, [...mode.npx, ...args], { cwd: project, env });
    mode.beforeInstall?.(viaManager);
    const { stdout, stderr } = runForOutput(tools.npx, [...mode.npx, ...mode.install], { cwd: project, env });
    const complaints = `${stdout}\n${stderr}`.split('\n').filter((line) => mode.complaint.test(line));
    if (complaints.length > 0) throw new Error(`${mode.label} installed with complaints:\n  ${complaints.join('\n  ')}`);
    return {
        mode,
        dir: project,
        node: (args) => (mode.plugAndPlay ? viaManager(['node', ...args]) : run(tools.node, args, { cwd: project, env })),
        manager: viaManager
    };
}

/** What resolution.mjs reports. */
interface ResolutionReport {
    located: Record<string, string>;
    edges: [from: string, to: string, folder: string][];
    versions: Record<string, string>;
    hashes: Record<string, Record<string, string>>;
    copies: Record<string, string[]> | null;
}

function parseReport(printed: string): ResolutionReport {
    const parsed: unknown = JSON.parse(printed);
    const strings = (value: unknown): value is Record<string, string> =>
        isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');
    if (
        !isRecord(parsed) ||
        !strings(parsed.located) ||
        !strings(parsed.versions) ||
        !isRecord(parsed.hashes) ||
        !Object.values(parsed.hashes).every(strings) ||
        !Array.isArray(parsed.edges) ||
        !parsed.edges.every((edge) => Array.isArray(edge) && edge.length === 3 && edge.every((part) => typeof part === 'string')) ||
        !(
            parsed.copies === null ||
            (isRecord(parsed.copies) &&
                Object.values(parsed.copies).every((list) => Array.isArray(list) && list.every((entry) => typeof entry === 'string')))
        )
    ) {
        throw new Error(`resolution.mjs printed something other than its report: ${printed}`);
    }
    return parsed as unknown as ResolutionReport;
}

/**
 * Checks the tree a manager installed, as Node resolves it: every package installed at its version, each installed
 * file the tarball's, each package one copy, and every dependency and peer dependency found by the package that
 * declares it (no further: a strict layout fails here when a package uses one it does not declare) and found to be
 * the copy the project has, so web and react share the project's core, and React is one React.
 */
export function checkManagerTree(project: ManagerProject, packages: readonly LibraryPackage[], tarballs: readonly string[]): void {
    const fail = (problem: string): never => {
        throw new Error(`${project.mode.label}: ${problem}`);
    };
    const reactVersion = developmentVersion('react');
    const wantedVersions = new Map<string, string>([
        ...packages.map((library) => [library.manifest.name, library.manifest.version] as const),
        ['react', reactVersion],
        ['react-dom', developmentVersion('react-dom')]
    ]);
    const names = [...wantedVersions.keys()];
    const edges = [
        ...packages.flatMap(({ manifest }) =>
            [...Object.keys(manifest.dependencies), ...Object.keys(manifest.peerDependencies)]
                // Types-only peers have no code to resolve; the type-check finds them.
                .filter((dependency) => !dependency.startsWith('@types/'))
                .map((dependency) => [manifest.name, dependency] as const)
        ),
        ['react-dom', 'react'] as const
    ];
    const expectedHashes = new Map(
        packages.map((library, i) => {
            const files = new Map<string, string>();
            for (const [entry, contents] of readTarball(tarballs[i] ?? '')) {
                if (!entry.startsWith('package/')) throw new Error(`${tarballs[i]} holds ${entry}, outside its package/ folder`);
                files.set(entry.slice('package/'.length), createHash('sha256').update(contents).digest('hex'));
            }
            return [library.manifest.name, files] as const;
        })
    );
    const request = {
        packages: names,
        edges,
        files: Object.fromEntries([...expectedHashes].map(([name, files]) => [name, [...files.keys()]])),
        single: names
    };
    const report = parseReport(project.node(['resolution.mjs', JSON.stringify(request)]).trim());

    for (const [name, version] of wantedVersions) {
        if (report.versions[name] !== version) fail(`installed ${name}@${report.versions[name] ?? 'nothing'}, not ${version}`);
    }
    for (const [name, files] of expectedHashes) {
        for (const [file, hash] of files) {
            if (report.hashes[name]?.[file] !== hash) fail(`installed a ${name} whose ${file} differs from the tarball's`);
        }
    }
    for (const [from, to, folder] of report.edges) {
        if (folder !== report.located[to]) fail(`${from} resolves ${to} to ${folder}, and the project to ${report.located[to]}`);
    }
    for (const name of names) {
        const copies = report.copies?.[name] ?? packageCopies(project.mode.modules(project.dir), name);
        if (copies.length !== 1) fail(`installed ${copies.length} copies of ${name}: ${copies.join(', ') || 'none'}`);
    }
}

/**
 * Type-checks the consumer against what the manager installed, under "bundler" and "nodenext" resolution: with
 * `bun check` in a node_modules layout, with Yarn's patched TypeScript under Plug'n'Play.
 */
export function typeCheckWithManager(project: ManagerProject): void {
    for (const resolution of [[], ['--module', 'nodenext', '--moduleResolution', 'nodenext']]) {
        if (project.mode.plugAndPlay) project.manager(['tsc', '-p', 'tsconfig.json', ...resolution]);
        else run(BUN, ['check', '--no-pretty', '-p', 'tsconfig.json', ...resolution], { cwd: project.dir });
    }
}
