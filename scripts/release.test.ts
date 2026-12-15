import { describe, expect, test } from 'bun:test';
import type { LibraryManifest } from './libraryPackages.ts';
import {
    asksForAuthentication,
    changelogProblems,
    checkPublishedMatch,
    dryRun,
    dryRunMismatches,
    formatBytes,
    liftPrivate,
    npmAccount,
    npmWarnings,
    organizationRole,
    parseDryRun,
    parseReleaseArguments,
    partialPublishMessage,
    publishedVersions,
    publishInOrder,
    publishingTargetProblems,
    publishRefusals,
    readRegistry,
    readWorkingTree,
    rehearsalRegistryProblems,
    releasePlan,
    releaseVersion,
    stagedDifferences,
    tarballFacts,
    tarballShape,
    VERIFY_ATTEMPTS,
    workingTreeProblems,
    type CommandResult,
    type ReleaseEnvironment,
    type TarballFacts
} from './release.ts';

/*
 * The decisions of scripts/release.ts, with git and npm stood in for: nothing here runs either, reaches the registry
 * or publishes anything.
 */

const ORDER = ['@tapeplot/core', '@tapeplot/web', '@tapeplot/react'];

function manifest(name: string, version: string, dependencies: Record<string, string> = {}): LibraryManifest {
    return { name, version, dependencies, peerDependencies: {}, entries: [], files: ['dist'] };
}

const MANIFESTS = [
    manifest('@tapeplot/core', '0.1.0'),
    manifest('@tapeplot/web', '0.1.0', { '@tapeplot/core': '0.1.0' }),
    manifest('@tapeplot/react', '0.1.0', { '@tapeplot/core': '0.1.0', '@tapeplot/web': '0.1.0' })
];

const ok = (stdout = ''): CommandResult => ({ status: 0, stdout, stderr: '' });
const failed = (stderr: string, stdout = ''): CommandResult => ({ status: 1, stdout, stderr });
const NOT_FOUND = failed('npm error code E404', JSON.stringify({ error: { code: 'E404', summary: 'Not Found' } }));

/** A stand-in for git and npm: `answer` replies to each captured command, `publish` to each real publication. */
function environment(
    answer: (tool: 'git' | 'npm', args: readonly string[]) => CommandResult,
    publish: (args: readonly string[]) => number = () => 0
): ReleaseEnvironment & { calls: string[]; published: string[]; waits: number; lines: string[] } {
    const record = {
        calls: [] as string[],
        published: [] as string[],
        waits: 0,
        lines: [] as string[]
    };
    return Object.assign(record, {
        git: (args: readonly string[]) => {
            record.calls.push(`git ${args.join(' ')}`);
            return answer('git', args);
        },
        npm: (args: readonly string[]) => {
            record.calls.push(`npm ${args.join(' ')}`);
            return answer('npm', args);
        },
        npmInteractive: (args: readonly string[]) => {
            record.calls.push(`npm (terminal) ${args.join(' ')}`);
            const status = publish(args);
            if (status === 0) record.published.push(args[1] ?? '');
            return status;
        },
        wait: () => {
            record.waits += 1;
        },
        log: (line: string) => {
            record.lines.push(line);
        }
    });
}

function tarball(
    name: string,
    files: Record<string, string> = { 'package/package.json': '{}', 'package/dist/index.js': 'x' }
): TarballFacts {
    const entries = new Map(Object.entries(files).map(([file, text]) => [file, Buffer.from(text)]));
    return tarballFacts(
        name,
        '0.1.0',
        `/work/${name.replace('@tapeplot/', 'tapeplot-')}-0.1.0.tgz`,
        Buffer.from(`tarball of ${name}`),
        entries
    );
}

const TARBALLS = ORDER.map((name) => tarball(name));

describe('the command line', () => {
    test('check takes --allow-branch and --keep, and publish takes --confirm and a version', () => {
        expect(parseReleaseArguments(['check'])).toEqual({ mode: 'check', allowBranch: false, keep: false });
        expect(parseReleaseArguments(['check', '--', '--allow-branch', '--keep'])).toEqual({
            mode: 'check',
            allowBranch: true,
            keep: true
        });
        expect(parseReleaseArguments(['publish', '--', '--confirm', '0.1.0'])).toEqual({ mode: 'publish', confirm: '0.1.0' });
    });

    test('anything else is refused', () => {
        expect(() => parseReleaseArguments([])).toThrow('release:check');
        expect(() => parseReleaseArguments(['check', '--force'])).toThrow('--force');
        expect(() => parseReleaseArguments(['publish'])).toThrow('--confirm <version>');
        expect(() => parseReleaseArguments(['publish', '--confirm'])).toThrow('--confirm <version>');
        expect(() => parseReleaseArguments(['publish', '--confirm', '--allow-branch'])).toThrow('--confirm <version>');
        expect(() => parseReleaseArguments(['publish', '--confirm', '0.1.0', '--allow-branch'])).toThrow('--confirm <version>');
    });
});

describe('the version', () => {
    test('is the one all three packages share, with every sibling pinned to it', () => {
        expect(releaseVersion(MANIFESTS)).toBe('0.1.0');
    });

    test('is refused when the packages disagree', () => {
        expect(() => releaseVersion([MANIFESTS[0] ?? manifest('a', '0'), manifest('@tapeplot/web', '0.1.1')])).toThrow('share one version');
    });

    test('is refused when a pin names another version', () => {
        expect(() =>
            releaseVersion([manifest('@tapeplot/core', '0.2.0'), manifest('@tapeplot/web', '0.2.0', { '@tapeplot/core': '0.1.0' })])
        ).toThrow("@tapeplot/web's dependencies name @tapeplot/core@0.1.0");
    });

    test('is refused when it is a prerelease, which would become "latest"', () => {
        expect(() => releaseVersion([manifest('@tapeplot/core', '0.2.0-beta.1')])).toThrow('MAJOR.MINOR.PATCH');
    });
});

describe('the working tree', () => {
    const clean = { commit: 'abc123', branch: 'main', changed: [], untrackedInPackages: [] };

    test('is ready when clean on main', () => {
        expect(workingTreeProblems(clean, false)).toEqual([]);
    });

    test('must be on main, unless a rehearsal allows another branch', () => {
        expect(workingTreeProblems({ ...clean, branch: 'feature' }, false)).toEqual([expect.stringContaining('on feature, not main')]);
        expect(workingTreeProblems({ ...clean, branch: 'HEAD' }, false)).toEqual([expect.stringContaining('on no branch')]);
        expect(workingTreeProblems({ ...clean, branch: 'feature' }, true)).toEqual([]);
    });

    test('must have no changed tracked file, and no untracked file in the packages', () => {
        expect(workingTreeProblems({ ...clean, changed: ['CHANGELOG.md'] }, true)).toEqual([expect.stringContaining('CHANGELOG.md')]);
        expect(workingTreeProblems({ ...clean, untrackedInPackages: ['packages/core/src/x.ts'] }, true)).toEqual([
            expect.stringContaining('packages/core/src/x.ts')
        ]);
    });

    test('is read from git', () => {
        const git = environment((_, args) => {
            if (args[0] === 'rev-parse') return ok(args[1] === 'HEAD' ? 'abc123\n' : 'main\n');
            if (args[0] === 'status') return ok(' M CHANGELOG.md\nM  packages/core/package.json\n');
            return ok('packages/web/src/new.ts\n');
        });
        expect(readWorkingTree(git, ['packages/core', 'packages/web'])).toEqual({
            commit: 'abc123',
            branch: 'main',
            changed: ['CHANGELOG.md', 'packages/core/package.json'],
            untrackedInPackages: ['packages/web/src/new.ts']
        });
        expect(git.calls).toContain('git ls-files --others --exclude-standard -- packages/core packages/web');
    });
});

describe('the registry', () => {
    test('reads a list of versions, a lone version, and a package it has never had', () => {
        expect(publishedVersions('a', ok('["0.1.0","0.2.0"]'))).toEqual(['0.1.0', '0.2.0']);
        expect(publishedVersions('a', ok('"0.1.0"'))).toEqual(['0.1.0']);
        expect(publishedVersions('a', NOT_FOUND)).toEqual([]);
    });

    test('refuses any other answer', () => {
        expect(() => publishedVersions('a', failed('npm error network'))).toThrow('could not say which versions of a');
        expect(() => publishedVersions('a', ok(''))).toThrow('not a list of versions');
        expect(() => publishedVersions('a', ok('{"x":1}'))).toThrow('not a list of versions');
    });

    test('nothing out: everything is pending, and the rehearsal goes ahead', () => {
        const plan = releasePlan(ORDER, new Map(ORDER.map((name) => [name, ['0.0.1']])), '0.1.0');
        expect(plan).toEqual({ published: [], pending: ORDER });
        expect(rehearsalRegistryProblems(plan, '0.1.0')).toEqual([]);
    });

    test('a partial release: the first ones are out, the rest pending, and the rehearsal refuses', () => {
        const plan = releasePlan(
            ORDER,
            new Map([
                ['@tapeplot/core', ['0.1.0']],
                ['@tapeplot/web', []],
                ['@tapeplot/react', []]
            ]),
            '0.1.0'
        );
        expect(plan).toEqual({ published: ['@tapeplot/core'], pending: ['@tapeplot/web', '@tapeplot/react'] });
        expect(rehearsalRegistryProblems(plan, '0.1.0')).toEqual([expect.stringContaining('already has @tapeplot/core@0.1.0')]);
    });

    test('out of order cannot be continued', () => {
        expect(() =>
            releasePlan(
                ORDER,
                new Map([
                    ['@tapeplot/core', []],
                    ['@tapeplot/web', ['0.1.0']],
                    ['@tapeplot/react', []]
                ]),
                '0.1.0'
            )
        ).toThrow('published out of order');
    });

    test('is asked about every package', () => {
        const npm = environment((_, args) => (args[1] === '@tapeplot/core' ? ok('"0.0.1"') : NOT_FOUND));
        expect(readRegistry(npm, ORDER)).toEqual(
            new Map([
                ['@tapeplot/core', ['0.0.1']],
                ['@tapeplot/web', []],
                ['@tapeplot/react', []]
            ])
        );
        expect(() => releasePlan(ORDER, new Map(), '0.1.0')).toThrow('was not asked about @tapeplot/core');
    });
});

describe('the npm account', () => {
    test('must be signed in and a member of the organization', () => {
        const member = environment((_, args) => (args[0] === 'whoami' ? ok('maintainer\n') : ok('{"maintainer":"owner"}')));
        expect(npmAccount(member)).toEqual({ user: 'maintainer', role: 'owner' });
        expect(member.calls).toEqual(['npm whoami', 'npm org ls tapeplot --json']);
    });

    test('is refused when signed out or outside the organization', () => {
        expect(() => npmAccount(environment(() => failed('npm error code ENEEDAUTH')))).toThrow('npm login');
        expect(() => organizationRole('stranger', ok('{"maintainer":"owner"}'))).toThrow('not a member of the tapeplot organization');
        expect(() => organizationRole('stranger', failed('npm error 403'))).toThrow('could not list the members');
    });
});

describe('the changelog', () => {
    const entries = '### Added\n\n- Charts.\n';

    test('is ready with a dated section for the version, first, and no Unreleased entries', () => {
        expect(changelogProblems(`# Changelog\n\nIntro.\n\n## 0.1.0 - 2026-12-15\n\n${entries}`, '0.1.0')).toEqual([]);
        expect(
            changelogProblems(
                `# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2027-01-04\n\n${entries}\n## [0.1.0] - 2026-12-15\n\n${entries}\n[0.2.0]: https://example.com\n`,
                '0.2.0'
            )
        ).toEqual([]);
    });

    test('refuses an Unreleased section holding entries', () => {
        expect(changelogProblems(`## Unreleased\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('Unreleased section still holds entries'),
            expect.stringContaining('no section for 0.1.0')
        ]);
        expect(changelogProblems(`## Unreleased\n\n- More.\n\n## 0.1.0 - 2026-12-15\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('Unreleased section still holds entries')
        ]);
    });

    test('refuses a section without a date, or with an impossible one', () => {
        expect(changelogProblems(`## 0.1.0\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('must read `## 0.1.0 - YYYY-MM-DD`')
        ]);
        expect(changelogProblems(`## 0.1.0 - 2026-02-30\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('2026-02-30, which is not a date')
        ]);
    });

    test('refuses an empty section, a second one, and one below a newer release', () => {
        expect(changelogProblems('## 0.1.0 - 2026-12-15\n\n', '0.1.0')).toEqual([expect.stringContaining('holds no entries')]);
        expect(changelogProblems(`## 0.1.0 - 2026-12-15\n\n${entries}\n## 0.1.0 - 2026-12-14\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('2 sections for 0.1.0')
        ]);
        expect(changelogProblems(`## 0.2.0 - 2027-01-04\n\n${entries}\n## 0.1.0 - 2026-12-15\n\n${entries}`, '0.1.0')).toEqual([
            expect.stringContaining('must be the first release')
        ]);
    });
});

describe('what release:publish refuses', () => {
    const ready = { confirm: '0.1.0', version: '0.1.0', privateManifests: [], treeProblems: [], changelogProblems: [] };

    test('nothing, when everything is ready', () => {
        expect(publishRefusals(ready)).toEqual([]);
    });

    test('another version than the manifests', () => {
        expect(publishRefusals({ ...ready, confirm: '0.1.1' })).toEqual([expect.stringContaining('--confirm says 0.1.1')]);
    });

    test('a private manifest, and every problem of the tree and the changelog', () => {
        expect(
            publishRefusals({ ...ready, privateManifests: ['@tapeplot/web'], treeProblems: ['tree'], changelogProblems: ['changelog'] })
        ).toEqual([expect.stringContaining('@tapeplot/web still say "private": true'), 'tree', 'changelog']);
    });
});

describe('lifting "private" for a rehearsal', () => {
    const text = '{\n    "name": "@tapeplot/core",\n    "private": true,\n    "license": "Apache-2.0"\n}\n';

    test('removes the line and nothing else', () => {
        expect(liftPrivate(text, 'package.json')).toBe('{\n    "name": "@tapeplot/core",\n    "license": "Apache-2.0"\n}\n');
    });

    test('refuses a manifest without the line, or with it twice', () => {
        expect(() => liftPrivate('{\n    "name": "x"\n}\n', 'package.json')).toThrow('"private": true');
        expect(() =>
            liftPrivate('{\n    "a": { "x": 1 },\n    "private": true,\n    "private": true,\n    "b": 1\n}\n', 'package.json')
        ).toThrow('"private": true');
    });

    test("accepts a staged tarball that differs from the package's own only by that line", () => {
        const own = new Map([
            ['package/package.json', Buffer.from(text)],
            ['package/dist/index.js', Buffer.from('code')]
        ]);
        const staged = new Map([
            ['package/package.json', Buffer.from(liftPrivate(text, 'package.json'))],
            ['package/dist/index.js', Buffer.from('code')]
        ]);
        expect(stagedDifferences(own, staged)).toEqual([]);
        expect(stagedDifferences(own, new Map([...staged, ['package/dist/index.js', Buffer.from('other')]]))).toEqual([
            "the staged package/dist/index.js differs from the package's own"
        ]);
        expect(stagedDifferences(own, new Map([...staged, ['package/package.json', Buffer.from(text)]]))).toEqual([
            expect.stringContaining('by more than its "private" line')
        ]);
        expect(stagedDifferences(own, new Map([...staged, ['package/extra.js', Buffer.from('')]]))).toEqual([
            'the staged tarball adds package/extra.js'
        ]);
        expect(stagedDifferences(own, new Map([['package/package.json', Buffer.from(liftPrivate(text, 'package.json'))]]))).toEqual([
            'the staged tarball lacks package/dist/index.js'
        ]);
    });
});

describe('the tarball summary', () => {
    test('shows the top level of the file list', () => {
        expect(tarballShape(['package.json', 'dist/a.js', 'LICENSE', 'dist/b.js', 'README.md', 'NOTICE', 'dist/x/c.d.ts'])).toBe(
            'LICENSE, NOTICE, package.json, README.md, dist/ (3 files)'
        );
    });

    test('measures in bytes, KiB and MiB', () => {
        expect([formatBytes(38), formatBytes(478_000), formatBytes(1_907_842)]).toEqual(['38 B', '466.8 KiB', '1.82 MiB']);
    });

    test('records what npm will be compared with', () => {
        const facts = tarball('@tapeplot/core');
        expect(facts.files).toEqual(['dist/index.js', 'package.json']);
        expect(facts.unpackedBytes).toBe(3);
        expect(facts.shasum).toMatch(/^[0-9a-f]{40}$/);
        expect(facts.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    });
});

describe("npm's dry run", () => {
    const [core = tarball('@tapeplot/core')] = TARBALLS;
    const report = {
        id: `${core.name}@0.1.0`,
        name: core.name,
        version: '0.1.0',
        size: core.packedBytes,
        unpackedSize: core.unpackedBytes,
        shasum: core.shasum,
        integrity: core.integrity,
        files: core.files.map((path) => ({ path, size: 1, mode: 420 }))
    };
    const NOTICE = 'npm notice Publishing to https://registry.npmjs.org/ with tag latest and public access (dry-run)\n';
    const answer = (stdout: string, stderr = NOTICE): ReleaseEnvironment => environment(() => ({ status: 0, stdout, stderr }));

    test('is read whether or not npm keys it by the name', () => {
        expect(parseDryRun(JSON.stringify({ [core.name]: report })).shasum).toBe(core.shasum);
        expect(parseDryRun(JSON.stringify(report)).files).toEqual(core.files);
        expect(() => parseDryRun('{}')).toThrow('printed no file list');
    });

    test('must send exactly the tarball, to the public registry, under latest, publicly', () => {
        expect(dryRun(answer(JSON.stringify({ [core.name]: report })), core).name).toBe(core.name);
        expect(dryRunMismatches({ ...parseDryRun(JSON.stringify(report)), shasum: '0' }, core)).toEqual([
            expect.stringContaining("npm's shasum")
        ]);
        expect(dryRunMismatches({ ...parseDryRun(JSON.stringify(report)), files: ['package.json'] }, core)).toEqual([
            expect.stringContaining("npm's files")
        ]);
        expect(publishingTargetProblems(NOTICE.replace('latest', 'next').replace('public access', 'restricted access'))).toEqual([
            'npm would publish under the tag next, not latest',
            'npm would publish with restricted access, not public'
        ]);
        expect(publishingTargetProblems('')).toEqual([expect.stringContaining('did not say where')]);
    });

    test('fails on any npm warning', () => {
        const warning = 'npm warn publish npm auto-corrected some errors in your package.json when publishing.\n';
        expect(npmWarnings(`npm notice x\n${warning}`)).toEqual([warning.trim()]);
        expect(() => dryRun(answer(JSON.stringify(report), `${warning}${NOTICE}`), core)).toThrow('npm warned: npm warn publish');
    });

    test('stops when npm asks for authentication', () => {
        expect(asksForAuthentication('Authenticate your account at:\nhttps://www.npmjs.com/auth/cli/abc')).toBe(true);
        expect(asksForAuthentication('npm notice This operation requires a one-time password.')).toBe(true);
        expect(asksForAuthentication(NOTICE)).toBe(false);
        expect(() =>
            dryRun(
                environment(() => failed('This operation requires a one-time password.')),
                core
            )
        ).toThrow('asked for authentication during the dry run');
    });

    test('is a dry run, public, with no scripts', () => {
        const npm = environment(() => ({ status: 0, stdout: JSON.stringify(report), stderr: NOTICE }));
        dryRun(npm, core);
        expect(npm.calls).toEqual([`npm publish ${core.file} --dry-run --json --access public --ignore-scripts`]);
    });
});

describe('publishing', () => {
    /** A registry that shows each package once it is published, after `lag` more questions. */
    function registry(fail: string | null = null, lag = 0) {
        const out = new Set<string>();
        let asked = 0;
        const npm = environment(
            (_, args) => {
                const id = args[1] ?? '';
                if (args[0] !== 'view') return failed('unexpected');
                if (!out.has(id)) return NOT_FOUND;
                asked += 1;
                return asked > lag ? ok(`${id.slice(id.lastIndexOf('@') + 1)}\n`) : NOT_FOUND;
            },
            (args) => {
                const file = args[1] ?? '';
                const facts = TARBALLS.find((candidate) => candidate.file === file);
                if (facts === undefined || facts.name === fail) return 1;
                out.add(`${facts.name}@${facts.version}`);
                asked = 0;
                return 0;
            }
        );
        return npm;
    }

    test('goes out in order, each on the registry before the next, with npm in the terminal', () => {
        const npm = registry();
        publishInOrder(npm, TARBALLS, []);
        expect(npm.published).toEqual(TARBALLS.map(({ file }) => file));
        expect(npm.calls.filter((call) => call.startsWith('npm (terminal)'))).toEqual(
            TARBALLS.map(({ file }) => `npm (terminal) publish ${file} --access public --ignore-scripts`)
        );
        expect(npm.calls.indexOf('npm view @tapeplot/core@0.1.0 version')).toBeLessThan(
            npm.calls.indexOf(`npm (terminal) publish ${TARBALLS[1]?.file} --access public --ignore-scripts`)
        );
    });

    test('waits for the registry to show a publication', () => {
        const npm = registry(null, 2);
        publishInOrder(npm, TARBALLS, []);
        expect(npm.waits).toBe(TARBALLS.length * 2);
    });

    test('stops at the first failure, saying what is out and how to finish', () => {
        const npm = registry('@tapeplot/web');
        expect(() => publishInOrder(npm, TARBALLS, [])).toThrow(
            partialPublishMessage(
                'npm publish @tapeplot/web@0.1.0 failed (status 1).',
                '0.1.0',
                ['@tapeplot/core'],
                ['@tapeplot/web', '@tapeplot/react']
            )
        );
        expect(npm.published).toEqual([TARBALLS[0]?.file]);
    });

    test('stops when the registry never shows a publication', () => {
        const npm = registry(null, VERIFY_ATTEMPTS);
        expect(() => publishInOrder(npm, TARBALLS, [])).toThrow('still did not show it');
        expect(npm.published).toEqual([TARBALLS[0]?.file]);
    });

    test('after a partial release, publishes only the rest, and checks the ones out are this build', () => {
        const [core = tarball('@tapeplot/core'), ...rest] = TARBALLS;
        const npm = registry();
        publishInOrder(npm, rest, [core.name]);
        expect(npm.published).toEqual(rest.map(({ file }) => file));

        const same = environment(() => ok(`${core.integrity}\n`));
        checkPublishedMatch(same, [core]);
        expect(same.calls).toEqual(['npm view @tapeplot/core@0.1.0 dist.integrity']);
        expect(() =>
            checkPublishedMatch(
                environment(() => ok('sha512-other\n')),
                [core]
            )
        ).toThrow('check out the commit it was published from');
    });

    test('says how to finish after a partial release', () => {
        const message = partialPublishMessage('cause', '0.1.0', ['@tapeplot/core'], ['@tapeplot/web', '@tapeplot/react']);
        expect(message).toContain('On the registry at 0.1.0: @tapeplot/core.');
        expect(message).toContain('Not published: @tapeplot/web, @tapeplot/react.');
        expect(message).toContain('bun run release:publish -- --confirm 0.1.0');
        expect(message).toContain('publishes only the packages not yet there');
    });
});
