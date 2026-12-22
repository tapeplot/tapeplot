import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildLibrary } from './buildLibrary.ts';
import {
    isRecord,
    libraryPackages,
    readJsonObject,
    REPOSITORY_ROOT,
    type LibraryManifest,
    type LibraryPackage
} from './libraryPackages.ts';
import { nodeTools } from './packageManagers.ts';
import { inspectTarball, pack, step, workRoot } from './packing.ts';
import { readTarball } from './tarball.ts';

/*
 * Releasing @tapeplot/core, @tapeplot/web and @tapeplot/react to the npm registry (see docs/releasing.md).
 *
 * `bun run release:check` rehearses a release and changes nothing anywhere: it checks the working tree, the versions,
 * the registry and the npm account, builds and packs the packages with the pack check's code (packing.ts), and has npm
 * dry-run the publication of each tarball. While a manifest still says `"private": true`, the rehearsal packs a staged
 * copy of that package with the line removed, proves that copy's tarball holds the same files as the package's own,
 * byte for byte, but for that line, and says so.
 *
 * `bun run release:publish -- --confirm <version>` publishes, in dependency order, with npm's own prompts (two-factor
 * included) handed to the terminal. It refuses unless every rehearsal check passes and the release is ready: the
 * confirmed version is the manifests' one, no manifest is private and the changelog dates the version. Before each
 * package it checks that npm is still signed in, and after each it waits until the registry lists it. A run that stops
 * partway is finished by running it again, which publishes only what the registry does not have yet.
 *
 * A package held back from releases (`HELD_BACK` in libraryPackages.ts) is left out of both, which say so: it is neither
 * published nor looked up, but must have the release's version, as it pins its siblings.
 *
 * The decisions are the exported pure functions below, and everything that runs git or npm goes through a
 * ReleaseEnvironment, so release.test.ts can test them without either. npm is always pointed at the public registry
 * and runs on Node, never on the Bun that `bun run` puts in its place; this script never reads, writes or prints a
 * token or an .npmrc file.
 */

/** The branch releases are made from. */
export const RELEASE_BRANCH = 'main';
/** The npm organization that owns the @tapeplot scope. */
export const NPM_ORGANIZATION = 'tapeplot';
/** The registry every npm command here talks to, whatever the machine's configuration names. */
export const REGISTRY = 'https://registry.npmjs.org/';
/**
 * How long to wait for the registry to list a publication before the next one starts, how far apart to look, and how
 * often to say that the wait goes on. npm processes a package after accepting it, which can take several minutes.
 */
export const LISTING_TIMEOUT_MS = 15 * 60_000;
export const LISTING_INTERVAL_MS = 10_000;
export const LISTING_PROGRESS_MS = 60_000;

/** Has npm check its cached answers with the registry, so that an earlier "not found" is never repeated from its cache. */
const FRESH = '--prefer-online';

const CHANGELOG = 'CHANGELOG.md';
const PLAIN_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export type ReleaseOptions = { mode: 'check'; allowBranch: boolean; keep: boolean } | { mode: 'publish'; confirm: string };

/** Reads the command line: `check [--allow-branch] [--keep]` or `publish --confirm <version>`. */
export function parseReleaseArguments(args: readonly string[]): ReleaseOptions {
    const [mode, ...rest] = args.filter((arg) => arg !== '--');
    if (mode === 'check') {
        const unknown = rest.filter((arg) => arg !== '--allow-branch' && arg !== '--keep');
        if (unknown.length > 0) throw new Error(`release:check takes --allow-branch and --keep, and was given ${unknown.join(' ')}`);
        return { mode, allowBranch: rest.includes('--allow-branch'), keep: rest.includes('--keep') };
    }
    if (mode === 'publish') {
        const [flag, version, ...extra] = rest;
        if (flag !== '--confirm' || version === undefined || version.startsWith('-') || extra.length > 0) {
            throw new Error(
                `release:publish takes the version it is to publish and nothing else, \`bun run release:publish -- --confirm <version>\`, and was given ${rest.join(' ') || 'nothing'}`
            );
        }
        return { mode, confirm: version };
    }
    throw new Error(
        `Run \`bun run release:check\` or \`bun run release:publish -- --confirm <version>\` (scripts/release.ts was given ${args.join(' ') || 'nothing'})`
    );
}

/**
 * The version being released: the one every package has. Each package's dependency or peer dependency on a sibling
 * must name exactly that version, and it must be a plain MAJOR.MINOR.PATCH: a prerelease published like this would
 * become every user's `latest`.
 */
export function releaseVersion(manifests: readonly LibraryManifest[]): string {
    const versions = [...new Set(manifests.map((manifest) => manifest.version))];
    const [version] = versions;
    if (versions.length !== 1 || version === undefined) {
        throw new Error(
            `The packages must share one version, and say ${manifests.map((manifest) => `${manifest.name}@${manifest.version}`).join(', ')}: ` +
                'give them all the version being released'
        );
    }
    if (!PLAIN_VERSION.test(version)) {
        throw new Error(
            `${version} is not a plain MAJOR.MINOR.PATCH version: this script publishes to the "latest" tag, which a prerelease must not take`
        );
    }
    const names = new Set(manifests.map((manifest) => manifest.name));
    for (const manifest of manifests) {
        for (const [field, wanted] of [
            ['dependencies', manifest.dependencies],
            ['peerDependencies', manifest.peerDependencies]
        ] as const) {
            for (const [name, range] of Object.entries(wanted)) {
                if (names.has(name) && range !== version) {
                    throw new Error(`${manifest.name}'s ${field} name ${name}@${range}, and must name the release's version, ${version}`);
                }
            }
        }
    }
    return version;
}

/** What git says about the checkout. */
export interface WorkingTree {
    /** The commit checked out. */
    commit: string;
    branch: string;
    /** Tracked files that differ from the commit, staged or not. */
    changed: readonly string[];
    /** Files git does not track (and does not ignore) inside the packages' folders, where they could enter the build. */
    untrackedInPackages: readonly string[];
}

/** Why the checkout cannot be released from; none when it can. `allowBranch` lets a rehearsal run off the release branch. */
export function workingTreeProblems(tree: WorkingTree, allowBranch: boolean): string[] {
    const problems: string[] = [];
    if (tree.branch !== RELEASE_BRANCH && !allowBranch) {
        problems.push(
            `The checkout is on ${tree.branch === 'HEAD' ? 'no branch' : tree.branch}, not ${RELEASE_BRANCH}: releases are made from ${RELEASE_BRANCH} ` +
                '(`bun run release:check -- --allow-branch` rehearses on another branch)'
        );
    }
    if (tree.changed.length > 0) {
        problems.push(`${tree.changed.length} tracked file(s) differ from the commit (${listed(tree.changed)}): commit or stash them`);
    }
    if (tree.untrackedInPackages.length > 0) {
        problems.push(
            `${tree.untrackedInPackages.length} untracked file(s) in the packages' folders could enter the build (${listed(tree.untrackedInPackages)}): ` +
                'commit, move or delete them'
        );
    }
    return problems;
}

function listed(items: readonly string[], shown = 5): string {
    return items.length <= shown ? items.join(', ') : `${items.slice(0, shown).join(', ')} and ${items.length - shown} more`;
}

/** The result of a command run to completion. */
export interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}

/** Reads `npm view <name> versions --json`: the versions the registry has, none when it has never heard of the package. */
export function publishedVersions(name: string, answer: CommandResult): string[] {
    const parsed = parseJson(answer.stdout);
    if (answer.status === 0) {
        // npm prints a lone version as a string, several as a list.
        if (typeof parsed === 'string') return [parsed];
        if (Array.isArray(parsed) && parsed.every((version) => typeof version === 'string')) return parsed;
        throw new Error(`npm view ${name} versions printed ${answer.stdout.trim() || 'nothing'}, which is not a list of versions`);
    }
    if (isRecord(parsed) && isRecord(parsed.error) && parsed.error.code === 'E404') return [];
    throw new Error(`npm could not say which versions of ${name} the registry has (status ${answer.status}):\n${answer.stderr.trim()}`);
}

/** Which packages the registry already has at the version, and which remain, each in publication order. */
export interface ReleasePlan {
    published: readonly string[];
    pending: readonly string[];
}

/**
 * Splits the packages, in publication order, into those the registry has at the version and those it lacks. The
 * published ones must come first: a package is only ever published after the ones it depends on.
 */
export function releasePlan(order: readonly string[], onRegistry: ReadonlyMap<string, readonly string[]>, version: string): ReleasePlan {
    const published = order.filter((name) => {
        const versions = onRegistry.get(name);
        if (versions === undefined) throw new Error(`The registry was not asked about ${name}`);
        return versions.includes(version);
    });
    const pending = order.filter((name) => !published.includes(name));
    if (published.some((name, i) => order[i] !== name)) {
        throw new Error(
            `The registry has ${published.map((name) => `${name}@${version}`).join(', ')} but not ${pending.join(', ')}, ` +
                `which must go out in the order ${order.join(', ')}: someone published out of order, and this script cannot continue from there`
        );
    }
    return { published, pending };
}

/** The rehearsal's view of the plan: a version the registry has, of any of the packages, can never be published again. */
export function rehearsalRegistryProblems(plan: ReleasePlan, version: string): string[] {
    if (plan.published.length === 0) return [];
    return [
        `The registry already has ${plan.published.map((name) => `${name}@${version}`).join(', ')}. A published version can never be ` +
            'replaced: give the packages a new version (docs/releasing.md). If a `release:publish` stopped partway, run it again ' +
            'from the same commit: it publishes only the packages not yet on the registry.'
    ];
}

/** Reads `npm org ls <organization> --json` and returns the account's role in it, refusing an account outside it. */
export function organizationRole(user: string, listing: CommandResult): string {
    if (listing.status !== 0) {
        throw new Error(`npm could not list the members of the ${NPM_ORGANIZATION} organization:\n${listing.stderr.trim()}`);
    }
    const members = parseJson(listing.stdout);
    const role = isRecord(members) ? members[user] : undefined;
    if (typeof role !== 'string') {
        throw new Error(
            `The npm account ${user} is not a member of the ${NPM_ORGANIZATION} organization, which owns the @tapeplot scope: ` +
                'sign in with `npm login` as a member who may publish'
        );
    }
    return role;
}

const HEADING = /^## (.*?)\s*$/;
const UNRELEASED = /^\[?unreleased\]?$/i;
const DATED_RELEASE = /^\[?([^\]\s]+)\]? - (\d{4}-\d{2}-\d{2})$/;
const VERSION_FIRST = /^\[?(\d+\.\d+\.\d+[^\]\s]*)\]?/;
/** A link definition, which Keep a Changelog puts after the last section: not an entry. */
const LINK_DEFINITION = /^\[[^\]]+\]:\s/;

/**
 * Why the changelog is not ready to release the version; none when it is. It must have a section `## <version> -
 * <YYYY-MM-DD>` (the version may be in brackets), the newest release in the file, with entries under it, and no
 * `## Unreleased` section that still holds entries.
 */
export function changelogProblems(text: string, version: string): string[] {
    const sections: { title: string; entries: number }[] = [];
    for (const line of text.split(/\r?\n/)) {
        const heading = HEADING.exec(line);
        if (heading !== null) sections.push({ title: heading[1] ?? '', entries: 0 });
        else if (line.trim() !== '' && !LINK_DEFINITION.test(line)) {
            const current = sections.at(-1);
            if (current !== undefined) current.entries += 1;
        }
    }
    const problems: string[] = [];
    if (sections.some(({ title, entries }) => UNRELEASED.test(title) && entries > 0)) {
        problems.push(`${CHANGELOG}'s Unreleased section still holds entries: move them under \`## ${version} - YYYY-MM-DD\``);
    }
    const releases = sections.filter(({ title }) => VERSION_FIRST.test(title));
    const mine = releases.filter(({ title }) => VERSION_FIRST.exec(title)?.[1] === version);
    const [section] = mine;
    if (section === undefined) {
        problems.push(
            `${CHANGELOG} has no section for ${version}: head its entries \`## ${version} - YYYY-MM-DD\`, with the release's date`
        );
        return problems;
    }
    if (mine.length > 1) problems.push(`${CHANGELOG} has ${mine.length} sections for ${version}`);
    const date = DATED_RELEASE.exec(section.title)?.[2];
    if (date === undefined || DATED_RELEASE.exec(section.title)?.[1] !== version) {
        problems.push(`${CHANGELOG}'s heading "## ${section.title}" must read \`## ${version} - YYYY-MM-DD\`, with the release's date`);
    } else if (!isCalendarDate(date)) {
        problems.push(`${CHANGELOG}'s heading for ${version} gives ${date}, which is not a date`);
    }
    if (section.entries === 0) problems.push(`${CHANGELOG}'s section for ${version} holds no entries`);
    if (releases[0] !== section) problems.push(`${CHANGELOG}'s section for ${version} must be the first release in the file, the newest`);
    return problems;
}

function isCalendarDate(date: string): boolean {
    const parsed = new Date(`${date}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

/** What `release:publish` refuses for; none when everything but the rehearsal's own checks is ready. */
export function publishRefusals(state: {
    confirm: string;
    version: string;
    privateManifests: readonly string[];
    treeProblems: readonly string[];
    changelogProblems: readonly string[];
}): string[] {
    const refusals: string[] = [];
    if (state.confirm !== state.version) {
        refusals.push(`--confirm says ${state.confirm}, and the packages are at ${state.version}: confirm the version being published`);
    }
    if (state.privateManifests.length > 0) {
        refusals.push(
            `${state.privateManifests.join(', ')} still say "private": true: remove that line from each manifest and commit it ` +
                'before publishing'
        );
    }
    return [...refusals, ...state.treeProblems, ...state.changelogProblems];
}

/** Removes a manifest's `"private": true,` line, leaving every other byte as it is: what a release commit does. */
export function liftPrivate(manifestText: string, file: string): string {
    const lines = manifestText.match(/^[ \t]*"private": true,\r?\n/gm) ?? [];
    if (lines.length !== 1) {
        throw new Error(
            `${file} must say \`"private": true,\` on one line of its own, followed by another field, for the rehearsal to lift it`
        );
    }
    const lifted = manifestText.replace(/^[ \t]*"private": true,\r?\n/m, '');
    const parsed: unknown = JSON.parse(lifted);
    if (!isRecord(parsed) || 'private' in parsed) throw new Error(`${file}: its "private" line is not the manifest's own field`);
    return lifted;
}

/**
 * How a staged tarball differs from the package's own beyond its lifted `"private"` line; none when it holds the same
 * files, byte for byte, but for that line.
 */
export function stagedDifferences(own: ReadonlyMap<string, Buffer>, staged: ReadonlyMap<string, Buffer>): string[] {
    const problems: string[] = [];
    for (const file of own.keys()) if (!staged.has(file)) problems.push(`the staged tarball lacks ${file}`);
    for (const [file, contents] of staged) {
        const original = own.get(file);
        if (original === undefined) problems.push(`the staged tarball adds ${file}`);
        else if (file === 'package/package.json') {
            if (contents.toString('utf8') !== liftPrivate(original.toString('utf8'), file)) {
                problems.push('the staged package.json differs from the package\'s own by more than its "private" line');
            }
        } else if (!contents.equals(original)) problems.push(`the staged ${file} differs from the package's own`);
    }
    return problems;
}

/** Lines in npm's output that are warnings. */
export function npmWarnings(output: string): string[] {
    return output.split(/\r?\n/).filter((line) => /^npm warn/i.test(line));
}

/** Whether npm's output asks the person to authenticate: a one-time code, or a page to open for a security key. */
export function asksForAuthentication(output: string): boolean {
    return /one-time password|\botp\b|\/auth\/cli\/|authenticate your account|security key/i.test(output);
}

/** What a tarball is, as the summary and the dry run's comparison need it. */
export interface TarballFacts {
    name: string;
    version: string;
    file: string;
    packedBytes: number;
    unpackedBytes: number;
    /** The files, relative to the tarball's package/ folder, sorted. */
    files: readonly string[];
    /** SHA-1 of the tarball, in hex, as npm's "shasum". */
    shasum: string;
    /** SHA-512 of the tarball as a subresource-integrity string, as npm's "integrity". */
    integrity: string;
}

export function tarballFacts(
    name: string,
    version: string,
    file: string,
    contents: Buffer,
    entries: ReadonlyMap<string, Buffer>
): TarballFacts {
    return {
        name,
        version,
        file,
        packedBytes: contents.length,
        unpackedBytes: [...entries.values()].reduce((sum, entry) => sum + entry.length, 0),
        files: [...entries.keys()].map((entry) => entry.replace(/^package\//, '')).sort(),
        shasum: createHash('sha1').update(contents).digest('hex'),
        integrity: `sha512-${createHash('sha512').update(contents).digest('base64')}`
    };
}

/** The top level of a file list: its files by name, then each folder with how many files it holds. */
export function tarballShape(files: readonly string[]): string {
    const top: string[] = [];
    const folders = new Map<string, number>();
    for (const file of files) {
        const slash = file.indexOf('/');
        if (slash === -1) top.push(file);
        else folders.set(file.slice(0, slash), (folders.get(file.slice(0, slash)) ?? 0) + 1);
    }
    const shown = [...folders]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([folder, count]) => `${folder}/ (${count} file${count === 1 ? '' : 's'})`);
    return [...top.sort((a, b) => a.localeCompare(b)), ...shown].join(', ');
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/** What `npm publish --dry-run --json` reports it would send. */
export interface DryRunReport {
    name: string;
    version: string;
    size: number;
    unpackedSize: number;
    shasum: string;
    integrity: string;
    files: readonly string[];
}

/** Reads `npm publish --dry-run --json`, which npm 11 keys by the package's name and older npm does not. */
export function parseDryRun(stdout: string): DryRunReport {
    const parsed = parseJson(stdout);
    const values = isRecord(parsed) ? Object.values(parsed) : [];
    const report = isRecord(parsed) && 'id' in parsed ? parsed : values.length === 1 ? values[0] : undefined;
    const field = (key: string): unknown => (isRecord(report) ? report[key] : undefined);
    const text = (key: string): string => {
        const value = field(key);
        if (typeof value !== 'string') throw new Error(`npm publish --dry-run --json printed no "${key}":\n${stdout.trim()}`);
        return value;
    };
    const number = (key: string): number => {
        const value = field(key);
        if (typeof value !== 'number') throw new Error(`npm publish --dry-run --json printed no "${key}":\n${stdout.trim()}`);
        return value;
    };
    const files = field('files');
    if (!Array.isArray(files)) throw new Error(`npm publish --dry-run --json printed no file list:\n${stdout.trim()}`);
    return {
        name: text('name'),
        version: text('version'),
        size: number('size'),
        unpackedSize: number('unpackedSize'),
        shasum: text('shasum'),
        integrity: text('integrity'),
        files: files
            .map((entry: unknown) => {
                const filePath = isRecord(entry) ? entry.path : undefined;
                if (typeof filePath !== 'string')
                    throw new Error(`npm publish --dry-run --json listed a file with no path:\n${stdout.trim()}`);
                return filePath;
            })
            .sort()
    };
}

/** How npm's dry run differs from the tarball it was given; none when it would send exactly that tarball. */
export function dryRunMismatches(report: DryRunReport, tarball: TarballFacts): string[] {
    const compared: [string, unknown, unknown][] = [
        ['name', report.name, tarball.name],
        ['version', report.version, tarball.version],
        ['shasum', report.shasum, tarball.shasum],
        ['integrity', report.integrity, tarball.integrity],
        ['size', report.size, tarball.packedBytes],
        ['files', report.files.join('\n'), tarball.files.join('\n')]
    ];
    return compared
        .filter(([, said, actual]) => said !== actual)
        .map(([what, said, actual]) => `npm's ${what} is ${JSON.stringify(said)}, and the tarball's ${JSON.stringify(actual)}`);
}

/** The notice npm prints before a publication: where it publishes, under which tag, with which access. */
const PUBLISHING_NOTICE = /^npm notice Publishing to (\S+) with tag (\S+) and (\S+) access/m;

/** Why npm's account of where it would publish is wrong; none when it is the public registry, `latest`, public. */
export function publishingTargetProblems(stderr: string): string[] {
    const notice = PUBLISHING_NOTICE.exec(stderr);
    if (notice === null) return ['npm did not say where it would publish ("npm notice Publishing to … with tag … and … access")'];
    const [, registry, tag, access] = notice;
    return [
        ...(registry === REGISTRY ? [] : [`npm would publish to ${registry}, not ${REGISTRY}`]),
        ...(tag === 'latest' ? [] : [`npm would publish under the tag ${tag}, not latest`]),
        ...(access === 'public' ? [] : [`npm would publish with ${access} access, not public`])
    ];
}

/** Everything the release does to the world outside this process, so the tests can stand in for it. */
export interface ReleaseEnvironment {
    /** Runs git in the repository and returns what it did; a failure is returned, not thrown. */
    git(args: readonly string[]): CommandResult;
    /** Runs npm against REGISTRY with its output captured; a failure is returned, not thrown. */
    npm(args: readonly string[]): CommandResult;
    /** Runs npm against REGISTRY with the terminal handed to it, so its prompts reach the person; returns its exit status. */
    npmInteractive(args: readonly string[]): number;
    wait(milliseconds: number): void;
    /** Milliseconds on a clock that only goes forward. */
    now(): number;
    log(line: string): void;
}

/** Asks git about the checkout. */
export function readWorkingTree(environment: ReleaseEnvironment, packageFolders: readonly string[]): WorkingTree {
    const git = (args: readonly string[]): string[] => {
        const result = environment.git(args);
        if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed (status ${result.status}):\n${result.stderr.trim()}`);
        return result.stdout.split('\n').filter((line) => line.trim() !== '');
    };
    const [commit] = git(['rev-parse', 'HEAD']);
    const [branch] = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (commit === undefined || branch === undefined) throw new Error('git did not name the commit and branch checked out');
    return {
        commit: commit.trim(),
        branch: branch.trim(),
        changed: git(['status', '--porcelain=v1', '--untracked-files=no']).map((line) => line.slice(3)),
        untrackedInPackages: git(['ls-files', '--others', '--exclude-standard', '--', ...packageFolders])
    };
}

/** Asks the registry which versions it has of each package. */
export function readRegistry(environment: ReleaseEnvironment, names: readonly string[]): Map<string, string[]> {
    return new Map(names.map((name) => [name, publishedVersions(name, environment.npm(['view', name, 'versions', '--json', FRESH]))]));
}

/** Asks npm who is signed in: the account, or why there is none. */
function signedIn(environment: ReleaseEnvironment): { user: string } | { problem: string } {
    const whoami = environment.npm(['whoami', FRESH]);
    const user = whoami.stdout.trim();
    if (whoami.status === 0 && user !== '') return { user };
    return { problem: `npm is not signed in to ${REGISTRY} (npm whoami: ${whoami.stderr.trim() || `status ${whoami.status}`})` };
}

/** Asks npm who is signed in, and refuses an account outside the organization. */
export function npmAccount(environment: ReleaseEnvironment): { user: string; role: string } {
    const account = signedIn(environment);
    if ('problem' in account) {
        throw new Error(
            `${account.problem}: run \`npm login\` in a terminal, then run this again; this script never signs in or handles a token itself`
        );
    }
    const { user } = account;
    return { user, role: organizationRole(user, environment.npm(['org', 'ls', NPM_ORGANIZATION, '--json'])) };
}

/** Has npm dry-run the publication of a tarball, and fails unless it would send exactly that tarball, cleanly. */
export function dryRun(environment: ReleaseEnvironment, tarball: TarballFacts): DryRunReport {
    const result = environment.npm(['publish', tarball.file, '--dry-run', '--json', '--access', 'public', '--ignore-scripts']);
    const output = `${result.stdout}\n${result.stderr}`;
    if (asksForAuthentication(output)) {
        throw new Error(
            `npm asked for authentication during the dry run of ${tarball.name}, which should need none; nothing was sent. ` +
                `Stop and find out why before going on:\n${result.stderr.trim()}`
        );
    }
    if (result.status !== 0) throw new Error(`npm's dry run of ${tarball.name} failed (status ${result.status}):\n${result.stderr.trim()}`);
    const report = parseDryRun(result.stdout);
    failWith(
        [
            ...npmWarnings(result.stderr).map((line) => `npm warned: ${line}`),
            ...publishingTargetProblems(result.stderr),
            ...dryRunMismatches(report, tarball)
        ],
        `npm's dry run of ${tarball.name}`
    );
    return report;
}

/**
 * Before finishing a release that stopped partway, checks that each package already out is the tarball this checkout
 * builds: the rest are pinned to it, and must be built from the same code.
 */
export function checkPublishedMatch(environment: ReleaseEnvironment, published: readonly TarballFacts[]): void {
    for (const tarball of published) {
        const answer = environment.npm(['view', `${tarball.name}@${tarball.version}`, 'dist.integrity', FRESH]);
        const integrity = answer.stdout.trim();
        if (answer.status !== 0) {
            throw new Error(
                `npm could not read ${tarball.name}@${tarball.version}'s integrity (status ${answer.status}):\n${answer.stderr.trim()}`
            );
        }
        if (integrity !== tarball.integrity) {
            throw new Error(
                `The registry's ${tarball.name}@${tarball.version} (${integrity}) is not the tarball this checkout builds (${tarball.integrity}). ` +
                    'The packages not yet out are pinned to it: check out the commit it was published from, and run release:publish there'
            );
        }
    }
}

/** Where a publication that stopped partway stands. */
export interface PartialPublish {
    version: string;
    /** Why it stopped. */
    cause: string;
    /** What to do before running the command again, as the start of a sentence that goes on ", then run …". */
    remedy: string;
    /** The packages the registry lists at the version. */
    listed: readonly string[];
    /** The package npm accepted and the registry does not list yet, if that is why it stopped. */
    accepted?: string;
    /** The packages not published. */
    unpublished: readonly string[];
}

/** What to say when a publication stops partway: what is out, what is not, and how to finish. */
export function partialPublishMessage(stop: PartialPublish): string {
    return [
        stop.cause,
        '',
        `On the registry at ${stop.version}: ${stop.listed.join(', ') || 'none of the packages'}.`,
        ...(stop.accepted === undefined ? [] : [`Accepted by npm, but not listed by the registry yet: ${stop.accepted}.`]),
        ...(stop.unpublished.length === 0 ? [] : [`Not published: ${stop.unpublished.join(', ')}.`]),
        'A published version can never be replaced or published again, so change neither the version nor the code. ' +
            `${stop.remedy}, then run \`bun run release:publish -- --confirm ${stop.version}\` again from this same commit: it asks ` +
            'the registry first and publishes only the packages not yet there, in order.'
    ].join('\n');
}

/**
 * Waits until the registry lists a package npm has accepted, saying now and then that it is still waiting. It asks
 * with `npm view`, which reads the document an install resolves versions from; the registry's page for the single
 * version can answer minutes earlier. Returns undefined once it is listed, or npm's last answer when the time runs out.
 */
function waitForListing(environment: ReleaseEnvironment, id: string, version: string): CommandResult | undefined {
    const start = environment.now();
    const limit = LISTING_TIMEOUT_MS / 60_000;
    let nextProgress = LISTING_PROGRESS_MS;
    for (let first = true; ; first = false) {
        const answer = environment.npm(['view', id, 'version', FRESH]);
        if (answer.status === 0 && answer.stdout.trim() === version) return undefined;
        const elapsed = environment.now() - start;
        if (elapsed >= LISTING_TIMEOUT_MS) return answer;
        if (first) {
            environment.log(
                `npm accepted ${id}. Waiting for the registry to list it, which can take several minutes: checking every ` +
                    `${LISTING_INTERVAL_MS / 1000} s, for up to ${limit} minutes.`
            );
        } else if (elapsed >= nextProgress) {
            environment.log(`Still waiting for the registry to list ${id} (${Math.floor(elapsed / 60_000)} of up to ${limit} minutes).`);
            nextProgress = elapsed + LISTING_PROGRESS_MS;
        }
        environment.wait(LISTING_INTERVAL_MS);
    }
}

/**
 * Publishes the tarballs in order, each with npm's prompts in the terminal, and waits for the registry to list each
 * before the next. A sign-in can expire during that wait, so it is checked before every package. `out` names the
 * packages already published at this version. Stops at the first failure, saying which packages are out and how to
 * finish.
 */
export function publishInOrder(environment: ReleaseEnvironment, pending: readonly TarballFacts[], out: readonly string[]): void {
    const listed = [...out];
    for (const [i, { name, version, file }] of pending.entries()) {
        const id = `${name}@${version}`;
        const rest = pending.slice(i).map((tarball) => tarball.name);
        const account = signedIn(environment);
        if ('problem' in account) {
            throw new Error(
                partialPublishMessage({
                    version,
                    cause: `Stopped before publishing ${id}: ${account.problem}. This script never signs in or handles a token itself.`,
                    remedy: 'Run `npm login` in a terminal',
                    listed,
                    unpublished: rest
                })
            );
        }
        environment.log(`\nPublishing ${id}. npm asks for the second factor in this terminal, or names a page to open for it.`);
        const status = environment.npmInteractive(['publish', file, '--access', 'public', '--ignore-scripts']);
        if (status !== 0) {
            throw new Error(
                partialPublishMessage({
                    version,
                    cause:
                        `npm publish ${id} failed (status ${status}). If npm failed after sending the package, the registry may have it ` +
                        'after all; running the command again finds that out.',
                    remedy: 'Fix what stopped the release',
                    listed,
                    unpublished: rest
                })
            );
        }
        const unlisted = waitForListing(environment, id, version);
        if (unlisted !== undefined) {
            // "Not found" is what an unlisted package answers; anything else (the network, say) is worth reading.
            const complaint = /\bE404\b/.test(unlisted.stderr) ? '' : unlisted.stderr.trim();
            throw new Error(
                partialPublishMessage({
                    version,
                    cause:
                        `npm accepted ${id}, but the registry does not list it yet, after ${LISTING_TIMEOUT_MS / 60_000} minutes.` +
                        (complaint === '' ? '' : ` npm's last answer:\n${complaint}`),
                    remedy: `Wait until \`npm view ${id} version ${FRESH}\` prints ${version}`,
                    listed,
                    accepted: name,
                    unpublished: rest.slice(1)
                })
            );
        }
        listed.push(name);
        environment.log(`${id} is on the registry.`);
    }
}

/** Throws one error listing every problem, introduced by what they are about; does nothing when there are none. */
function failWith(problems: readonly string[], what: string): void {
    if (problems.length > 0) throw new Error(`${what}:\n  ${problems.join('\n  ')}`);
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

/** The environment of a real run: git in the repository, npm on Node against REGISTRY, and the terminal. */
function realEnvironment(work: string): ReleaseEnvironment {
    const tools = nodeTools(work, 'the release');
    // `bun run` sets npm_* variables of its own (its user agent, a local prefix), which npm would read as configuration.
    const env = Object.fromEntries(Object.entries(tools.env).filter(([key]) => !/^npm_/i.test(key)));
    const capture = (command: string, args: readonly string[], cwd: string): CommandResult => {
        const result = spawnSync(command, args, {
            cwd,
            env,
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        if (result.error) throw new Error(`Could not run ${command} ${args.join(' ')}: ${result.error.message}`);
        return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
    };
    return {
        git: (args) => capture('git', args, REPOSITORY_ROOT),
        npm: (args) => capture(tools.npm, [...args, '--registry', REGISTRY], work),
        npmInteractive: (args) => {
            const result = spawnSync(tools.npm, [...args, '--registry', REGISTRY], { cwd: work, env, stdio: 'inherit' });
            if (result.error) throw new Error(`Could not run npm ${args.join(' ')}: ${result.error.message}`);
            return result.status ?? -1;
        },
        wait: (milliseconds) => {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
        },
        now: () => performance.now(),
        log: (line) => console.log(line)
    };
}

/** A tarball to publish, with what is needed to report on it. */
interface PackedPackage {
    library: LibraryPackage;
    facts: TarballFacts;
    /** Whether its manifest's `"private"` was lifted in a staged copy for the rehearsal. */
    lifted: boolean;
}

/** The packages a release publishes, and the names of those held back from it. */
export function releasedPackages(all: readonly LibraryPackage[]): { released: LibraryPackage[]; heldBack: string[] } {
    return {
        released: all.filter((library) => !library.heldBack),
        heldBack: all.filter((library) => library.heldBack).map((library) => library.manifest.name)
    };
}

const heldBackNote = (names: readonly string[]): string => `Held back, and not part of this release: ${names.join(', ')}.`;

function isPrivate(library: LibraryPackage): boolean {
    return readJsonObject(path.join(library.dir, 'package.json')).private === true;
}

/**
 * Builds, packs and inspects the packages as the pack check does. With `lift` set, a private package is also
 * packed from a staged copy without its `"private"` line, which must hold its own tarball's files but for that line;
 * the staged tarball is the one returned.
 */
function buildAndPack(packages: readonly LibraryPackage[], work: string, lift: boolean): PackedPackage[] {
    step('Build the packages', buildLibrary);
    const own = step('Pack them', () => packages.map((library) => pack(library, path.join(work, 'tarballs'))));
    step('Inspect the tarballs', () => packages.forEach((library, i) => inspectTarball(library, own[i] ?? '', packages)));
    return packages.map((library, i) => {
        const tarball = own[i];
        if (tarball === undefined) throw new Error(`${library.manifest.name} was not packed`);
        if (!lift || !isPrivate(library)) {
            return { library, facts: factsOf(library, tarball), lifted: false };
        }
        const staged = step(`Pack ${library.manifest.name} from a staged copy without "private"`, () => {
            const stage = path.join(work, 'staged', library.folder);
            mkdirSync(stage, { recursive: true });
            for (const entry of library.manifest.files) cpSync(path.join(library.dir, entry), path.join(stage, entry), { recursive: true });
            const manifest = path.join(library.dir, 'package.json');
            writeFileSync(path.join(stage, 'package.json'), liftPrivate(readFileSync(manifest, 'utf8'), manifest));
            const file = pack(library, path.join(work, 'staged-tarballs'), stage);
            const differences = stagedDifferences(readTarball(tarball), readTarball(file));
            if (differences.length > 0) throw new Error(`${library.manifest.name}: ${differences.join('; ')}`);
            inspectTarball(library, file, packages);
            return file;
        });
        return { library, facts: factsOf(library, staged), lifted: true };
    });
}

function factsOf(library: LibraryPackage, file: string): TarballFacts {
    return tarballFacts(library.manifest.name, library.manifest.version, file, readFileSync(file), readTarball(file));
}

function summary(packed: readonly PackedPackage[], reports: ReadonlyMap<string, DryRunReport>): string {
    return packed
        .map(({ facts, lifted }) => {
            const report = reports.get(facts.name);
            return [
                `${facts.name}@${facts.version}${lifted ? ' (rehearsed with "private" lifted)' : ''}`,
                `  ${facts.files.length} files, ${formatBytes(facts.packedBytes)} packed, ${formatBytes(facts.unpackedBytes)} unpacked` +
                    (report === undefined ? ', already on the registry' : ', npm agrees'),
                `  ${tarballShape(facts.files)}`,
                `  ${facts.integrity}`
            ].join('\n');
        })
        .join('\n');
}

function rehearse(options: { allowBranch: boolean; keep: boolean }, work: string): void {
    const environment = realEnvironment(work);
    console.log(`Release rehearsal in ${work}: nothing is published, committed or changed.`);
    const all = libraryPackages();
    const { released: packages, heldBack } = releasedPackages(all);
    const names = packages.map((library) => library.manifest.name);
    const version = step('Read the versions', () => releaseVersion(all.map((library) => library.manifest)));
    const tree = step('Check the working tree', () => {
        const found = readWorkingTree(
            environment,
            all.map((library) => path.relative(REPOSITORY_ROOT, library.dir))
        );
        failWith(workingTreeProblems(found, options.allowBranch), 'The working tree is not ready');
        return found;
    });
    step(`Ask the registry for ${version}`, () => {
        failWith(rehearsalRegistryProblems(releasePlan(names, readRegistry(environment, names), version), version), 'The registry');
    });
    const account = step('Check the npm account', () => npmAccount(environment));
    const packed = buildAndPack(packages, work, true);
    const reports = new Map(
        packed.map(({ facts }) => [facts.name, step(`Dry-run publishing ${facts.name}`, () => dryRun(environment, facts))] as const)
    );

    const lifted = packed.filter((entry) => entry.lifted).map(({ facts }) => facts.name);
    const changelog = changelogProblems(readFileSync(path.join(REPOSITORY_ROOT, CHANGELOG), 'utf8'), version);
    const notes = [
        `Version ${version}, from ${tree.branch}${tree.branch === RELEASE_BRANCH ? '' : ' (allowed for this rehearsal only)'}; npm account ${account.user} (${account.role} of ${NPM_ORGANIZATION}).`,
        ...(heldBack.length > 0 ? [heldBackNote(heldBack)] : []),
        ...(lifted.length > 0
            ? [
                  `The "private" flag was lifted for this rehearsal only, in staged copies of ${lifted.join(', ')}: each tarball above holds ` +
                      'the package as committed, byte for byte, but for that line. The manifests themselves still say "private": true.'
              ]
            : []),
        ...publishRefusals({ confirm: version, version, privateManifests: lifted, treeProblems: [], changelogProblems: changelog }).map(
            (refusal) => `release:publish would still refuse: ${refusal}`
        )
    ];
    console.log(`\n${summary(packed, reports)}\n\n${notes.join('\n')}\n\nRelease rehearsal passed.`);
    if (options.keep) console.log(`Kept ${work}`);
    else rmSync(work, { recursive: true, force: true });
}

function publish(confirm: string, work: string): void {
    const environment = realEnvironment(work);
    const all = libraryPackages();
    const { released: packages, heldBack } = releasedPackages(all);
    const names = packages.map((library) => library.manifest.name);
    const version = releaseVersion(all.map((library) => library.manifest));
    const tree = readWorkingTree(
        environment,
        all.map((library) => path.relative(REPOSITORY_ROOT, library.dir))
    );
    failWith(
        publishRefusals({
            confirm,
            version,
            privateManifests: packages.filter(isPrivate).map((library) => library.manifest.name),
            treeProblems: workingTreeProblems(tree, false),
            changelogProblems: changelogProblems(readFileSync(path.join(REPOSITORY_ROOT, CHANGELOG), 'utf8'), version)
        }),
        'release:publish refuses'
    );
    console.log(`Publishing ${version} from ${tree.commit} (work folder ${work}).`);
    if (heldBack.length > 0) console.log(heldBackNote(heldBack));
    const plan = step(`Ask the registry for ${version}`, () => {
        const found = releasePlan(names, readRegistry(environment, names), version);
        if (found.pending.length === 0)
            throw new Error(
                `The registry already has all of ${names.join(', ')} at ${version}: nothing is left to publish. If the version has no tag ` +
                    'yet, tag the commit it was published from (docs/releasing.md)'
            );
        return found;
    });
    const account = step('Check the npm account', () => npmAccount(environment));
    const packed = buildAndPack(packages, work, false);
    const tarballs = packed.map(({ facts }) => facts);
    const out = tarballs.filter(({ name }) => plan.published.includes(name));
    const pending = tarballs.filter(({ name }) => plan.pending.includes(name));
    if (out.length > 0) {
        step(`Check that ${out.map(({ name }) => name).join(', ')}, already out, match this checkout`, () =>
            checkPublishedMatch(environment, out)
        );
    }
    const reports = new Map(
        pending.map((facts) => [facts.name, step(`Dry-run publishing ${facts.name}`, () => dryRun(environment, facts))] as const)
    );
    console.log(
        `\n${summary(packed, reports)}\n\nPublishing as ${account.user}: ${pending.map(({ name }) => `${name}@${version}`).join(', ')}.`
    );
    publishInOrder(environment, pending, plan.published);
    console.log(
        `\nPublished ${names.map((name) => `${name}@${version}`).join(', ')}. Tag the commit they were built from and push the tag:\n` +
            `  git tag -a v${version} -m "Tapeplot ${version}" ${tree.commit}\n  git push origin v${version}`
    );
    rmSync(work, { recursive: true, force: true });
}

if (import.meta.main) {
    let work: string | undefined;
    try {
        const options = parseReleaseArguments(process.argv.slice(2));
        work = mkdtempSync(path.join(workRoot(), 'tapeplot-release-'));
        if (options.mode === 'check') rehearse(options, work);
        else publish(options.confirm, work);
    } catch (error) {
        // A refusal before anything was built leaves the work folder empty, and nothing in it to inspect.
        const kept = work !== undefined && readdirSync(work).length > 0;
        if (work !== undefined && !kept) rmSync(work, { recursive: true, force: true });
        console.error(`\n${error instanceof Error ? error.message : String(error)}${kept ? `\n\nThe work folder is kept in ${work}` : ''}`);
        process.exit(1);
    }
}
