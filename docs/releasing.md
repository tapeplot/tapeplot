# Releasing Tapeplot

This guide is for maintainers: how a version of `@tapeplot/core`, `@tapeplot/web` and `@tapeplot/react` goes to the
npm registry. Two commands do the work. `bun run release:check` rehearses a release and changes nothing anywhere;
`bun run release:publish` publishes. Both live in `scripts/release.ts`.

## Versions

The repository builds four packages at one version, and each depends on the others at exactly that version (see
[the internal entries](api.md#the-internal-entries)). A release publishes three of them together, even when only one
changed, and leaves out [the one held back](#packages-held-back). Versions are plain `MAJOR.MINOR.PATCH`. The release script refuses a prerelease such as `0.3.0-beta.1`,
which it would publish as every user's `latest`.

Until 1.0, as [Stability before 1.0](api.md#stability-before-10) says, a minor version may change or remove exports.
So before 1.0:

- raise the minor version (`0.3.0` to `0.4.0`) for a release that adds, changes or removes an export of a root
  entry, or changes what an export does in a way a user can see;
- raise the patch version (`0.3.0` to `0.3.1`) for a release that fixes bugs and leaves the API as the reports in
  `api/` record it.

A change to an internal entry alone needs neither: those entries are outside the promise, and the exact pins keep
every sibling at the version it was built with.

### Packages held back

`@tapeplot/react-native` is built, tested and packed with the others, and no release publishes it yet. Two things hold
it back, and both must change to release it:

- `HELD_BACK` in `scripts/libraryPackages.ts` names its folder, so both release commands leave it out and say so;
- its manifest says `"private": true`, so npm refuses it too. The build fails if a package held back does not say so.

It still takes the version of the release, as it pins its siblings to theirs. When it is to be published, take the
folder's name out of `HELD_BACK` and the line out of the manifest, and correct what the documentation says about npm.

## Who can release

Publishing needs an npm account that is a member of the `tapeplot` organization, which owns the `@tapeplot` scope,
with two-factor authentication on. npm's command-line sign-ins are short-lived, so run `npm login` right before
publishing, even if you signed in for the rehearsal. The release script never signs in, and never reads, writes or
prints a token or an `.npmrc` file; npm does all of that itself. It needs Node and npm on the `PATH`, and runs npm on
Node even under `bun run`, which would otherwise put Bun in Node's place.

## Releasing a version

1. **Set the version.** In each manifest (`packages/core`, `packages/web`, `packages/react` and
   `packages/react-native`), set `version`, and every dependency on a sibling (`"@tapeplot/core": "0.4.0"`), to the
   new version. The build refuses a pin that differs from the sibling's version.
2. **Date the changelog.** In [CHANGELOG.md](../CHANGELOG.md), head the version's entries with the version and the
   day of publication, `## 0.4.0 - 2027-03-02`, in place of `Unreleased` (`## 0.4.0 - Unreleased` or
   `## Unreleased`). An empty `## Unreleased` heading may stay above it; one that holds entries may not. Check that
   the entries list every change to the exports since the last release.
3. **Commit to `main`** through the usual review. Review the automated checks and run the release checks in
   [CONTRIBUTING.md](../CONTRIBUTING.md) on that commit yourself.
4. **Rehearse.** On a clean checkout of that commit, run `bun run release:check`.
5. **Publish.** Run `npm login`, then `bun run release:publish -- --confirm 0.4.0`, naming the version again.
6. **Tag** the commit the packages were built from, as the publication's last lines say:
   `git tag -a v0.4.0 -m "Tapeplot 0.4.0" <commit>`, then `git push origin v0.4.0`. A GitHub release for the tag
   can carry the version's changelog section.

### What the rehearsal checks

`bun run release:check` stops at the first check that fails, saying what to do. It checks that:

- the checkout is on `main`, no tracked file differs from the commit, and no untracked file sits in a package's folder,
  where it could enter the build (`bun run release:check -- --allow-branch` rehearses on another branch);
- the packages have one version, a plain `MAJOR.MINOR.PATCH`, and each pins its siblings to it;
- the registry has none of the three at that version;
- npm is signed in, as a member of the `tapeplot` organization;
- the packages build, pack and pass the tarball inspection of `bun run pack:check` (see
  [Packaging checks](development.md#packaging-checks)), with the same code;
- `npm publish --dry-run`, in dependency order (core, web, react), would send exactly each tarball, byte for byte, to
  `https://registry.npmjs.org/` under the `latest` tag with public access, and prints no warning.

It then prints, for each tarball, its name and version, how many files it holds, its packed and unpacked size, the
top level of its file list and its integrity hash, and lists anything `release:publish` would still refuse, such as a
changelog that still says `Unreleased`.

A manifest may say `"private": true` between releases, as a guard against publishing by accident. The rehearsal then
packs a staged copy of that package with the line removed, proves that the staged tarball holds the same files as
the package's own, byte for byte, but for that line, dry-runs the staged one, and says so. `release:publish` refuses
until the line is removed from each manifest and committed.

The work happens in a new folder under the system's temporary folder, or under `TAPEPLOT_PACK_DIR`, removed after a
pass unless `--keep` is given (`bun run release:check -- --keep`), and kept after a failure.

### What publishing does

`bun run release:publish -- --confirm <version>` refuses unless `--confirm` names the manifests' version, no manifest
is private, the checkout is a clean `main`, the changelog has a dated section for the version (the newest, with
entries) and no `Unreleased` section with entries, and every check of the rehearsal passes. It builds and packs again,
then publishes `@tapeplot/core`, `@tapeplot/web` and `@tapeplot/react`, in that order, with
`npm publish <tarball> --access public`. Before each, it checks that npm is still signed in. After each, it waits until
the registry lists the version, and only then starts the next one. npm processes a package after accepting it, often
for several minutes; the script checks every 10 seconds with `npm view`, for up to 15 minutes, and says about once a
minute that it is still waiting.

npm runs in the terminal, so its two-factor prompt reaches you. With a security key or passkey, npm prints a page on
npmjs.com to open (pressing Enter opens it in the browser), where you confirm with the key; with an authenticator
app, it asks for the one-time code. Expect one confirmation for each package, unless the page offers to skip
two-factor for the next few minutes and you accept.

## If a release stops partway

A published version can never be replaced, and its number can never be used again, even after the version is
removed from the registry. So when a publication stops after some packages are out, change neither the version nor
the code. The message says which packages are on the registry, which one npm accepted but the registry does not list
yet, and which were not published. Do what it says first (run `npm login` after an expired sign-in, wait for a package
that is not listed yet, or fix what made npm fail), then run the same `bun run release:publish -- --confirm <version>`
again from the same commit. It asks the registry first, checks that each package already out is the very tarball
this commit builds, and publishes only the rest, in order. If npm failed after sending a package, the registry may
have it after all; the re-run finds that out.

If the packages already out were built from another commit, the re-run refuses: check that commit out and run it
there.

## If a published version is wrong

Publish the fix as a new version. Then mark the faulty version with `npm deprecate <package>@<version> "<what to use
instead>"`, for each of the three packages, so that installing it warns. The registry allows removing a version only
in narrow cases, and never frees its number.
