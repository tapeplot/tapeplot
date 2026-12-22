# Working on Tapeplot

This guide is for contributors: how the repository is laid out, the rules the code keeps, the commands, and the
playground. [CONTRIBUTING.md](../CONTRIBUTING.md) lists the checks a change must pass.

| Directory                    | Package           | What it holds                                                                  |
| ---------------------------- | ----------------- | ------------------------------------------------------------------------------ |
| `packages/core`              | `@tapeplot/core`  | Trade stories, drawings, scenes, bar storage and price-scale math. No DOM.     |
| `packages/web`               | `@tapeplot/web`   | The canvas renderer, drawing tools, replay, export and the themes.             |
| `packages/react`             | `@tapeplot/react` | React components and hooks, the drawing controls and the story player.         |
| `packages/react-native`      | held back         | The chart page for a WebView, and React Native components around it.           |
| `packages/playground`        | not published     | Demo pages, the benchmark and the pixel tests. May import every package.       |
| `packages/site`              | not published     | The site at tapeplot.dev, built to static files from the public entries alone. |
| `packages/boundary-fixtures` | not published     | Files that break one rule each, and the test that proves the rules fire.       |
| `examples`                   | not published     | The code the documentation includes, compiled and run by `bun test`.           |
| `examples-native`            | not published     | An Expo app that runs `@tapeplot/react-native`, installed on its own.          |

## Rules

1. `@tapeplot/core` uses no DOM APIs. Its tsconfig has no DOM library, so `window` and `document` do not compile, and
   lint bans React and React DOM imports there.
2. Everything drawn over the bars goes through the scene renderer (`renderScene`).
3. No runtime dependencies. React and React DOM stay peer dependencies of `@tapeplot/react`, and React, React Native
   and `react-native-webview` of `@tapeplot/react-native`. No package gains another dependency.
4. The packages ship their own styles and need no CSS framework.

The packages are layered:

- `@tapeplot/core` imports neither `@tapeplot/web` nor `@tapeplot/react`.
- `@tapeplot/web` imports `@tapeplot/core` and does not import `@tapeplot/react` or React.
- `@tapeplot/react-native` has two sides. The app's (`src/`) uses no DOM and takes only types from `@tapeplot/web`. The
  chart page's (`page/`) uses `@tapeplot/web` and no React; the build puts it in the package as a document.
- Packages import each other only by package name, never by a path into another package's source.

The examples and the site use the public entries only, never an internal entry, and the site imports no package's
files and no playground fixture.

Lint enforces the imports above, and `bun test` runs the boundary test, which proves on the files in
`packages/boundary-fixtures` that the layering rules fire and that the core's tsconfig refuses the DOM. Those files
are left out of the normal lint run so that `bun run lint` stays clean.

## Commands

Run `bun install` once after cloning (Bun 1.4.5 or later). The browser tests and the benchmark drive the Google Chrome
installed on your machine, so install Chrome first; no browser download is needed.

- `bun run dev` serves the playground at `http://localhost:8090`. `TAPEPLOT_PLAYGROUND_PORT` names another port, for
  a second checkout (a git worktree, say) whose server and browser tests must not meet the first one's. The browser
  tests reuse whatever server answers at the playground's address.
- `bun run type-check` checks the Vite config and the build scripts, each package, the playground, the site and the
  examples.
- `bun test` runs the unit tests, the boundary test, the API reports, the examples and the documentation's links.
- `bun run lint` and `bun run lint:fix` run Oxlint with the boundary rules.
- `bun run format:check` checks the formatting of `.oxfmtrc.json`. `bun fmt <files>` formats just the files you name.
- `bun run pixels` compares chart screenshots with the baselines in `packages/playground/pixel/baselines/`, and
  `bun run pixels:update` records new ones. See [Pixel tests](#pixel-tests).
- `bun run pixels:browsers` runs the same pixel suite in Firefox and WebKit (see
  [Other browsers](browsers.md#other-browsers)). It is not part of `bun run pixels` or `bun test`.
- `bun run bench` runs the benchmark in Chrome and writes `packages/playground/bench/results/latest.json`.
  `bun run bench <mode> …` runs some modes only and writes `results/partial.json`. See [The benchmark](benchmark.md).
- `bun run android:check` runs the charts in the Android System WebView on a device or an emulator (see
  [Checking in the Android WebView](browsers.md#checking-in-the-android-webview)).
- `bun run build`, `bun run pack:check`, `bun run pack:check:npm` and `bun run pack:check:managers` build and check the
  packages (see [Building the packages](#building-the-packages)).
- `bun run api:report` rewrites the API reports (see [The API reports](#the-api-reports)).
- `bun run site:dev`, `bun run site:build` and `bun run site:browser` serve, build and test the site (see
  [`packages/site`](../packages/site/README.md)).
- `bun run release:check` rehearses a release and `bun run release:publish` makes one (see
  [Releasing Tapeplot](releasing.md)).

GitHub Actions checks the types, lint, formatting, unit tests, API reports, documentation and package installs
on pull requests and pushes to main. Pull requests also compare screenshots from the base and proposed
revisions on the same Mac. The workflow has read-only permissions and cannot publish a release.

## Pixel tests

`bun run pixels` compares screenshots with baselines made on the maintainer's machine. Text renders differently
elsewhere, so on your machine first run `bun run pixels:update` on `main`, then apply your change, and compare. Don't
commit baselines from your machine. Say in the pull request which pictures changed on purpose, and a maintainer
re-records them.

Both commands start the playground server unless one is already running.

## Tests

- Unit tests run in Bun, under happy-dom where they need a page. Property tests and seeded sweeps check that a replay
  shows nothing after its cursor (see [How replay avoids look-ahead](look-ahead.md#how-it-is-tested)).
- The examples in `examples/` are compiled under the packages' strict settings and run in a happy-dom page whose canvas
  records what is drawn. The test checks that every code sample in the documentation is an exact copy of an example
  (`<!-- example: path -->`) or a quotation of the source (`<!-- quoted from: path -->`). Change both together.
- The documentation test also checks every relative link and anchor in the Markdown files.
- Browser tests (`*.pw.ts`) run in Chrome through Playwright: gestures, the story player, drawings, exports in a
  worker, and Chrome's accessibility tree.

## The playground

With `bun run dev` running, open `http://localhost:8090/packages/playground/pixel/renderer.html` to try the renderer:
drag, scroll to zoom, flick. The same folder has a page for each area: `panes.html` (panes, scales and session
shading), `linked.html` (two linked charts), `compare.html` (a second instrument on a percent scale), `react.html` (the
same chart through `@tapeplot/react`), `chrome.html` (tags, levels, bands and ribbons), `drawings.html`, `story.html`
(the fixture stories in the player), `storyExport.html` (each export format) and `access.html` (to try with a screen
reader). Each page reads its options from the query string; see the page's source.

Open `drawings.html?case=manager` in that folder to try the drawing manager alongside a chart. Choose the price
style, draw on price or RSI, remove and restore RSI, then use Undo in the manager. Add `&theme=light` for a light chart.

Every page's data is generated. Real market data never enters the repository (see
[The benchmark](benchmark.md#benchmark-on-real-data) for drawing real data kept outside it). No pixel page loads a web
font, so the pages name the story's fonts after fonts macOS has (Helvetica Neue for Space Grotesk, Menlo for
JetBrains Mono).

## The React Native package

React Native is not installed in this repository. `packages/react-native/types/` declares the part of it the package
uses, and the tests run the components on a stand-in. [`examples-native`](../examples-native/README.md) has the real one:
run its type check after changing the package, and the app itself after changing the page, the canvas or the gestures.
Anything a system does (ending a WebView's process, a list taking a touch, a screen reader) shows only there.

The messages between the two sides are in `src/protocol.ts`. Both sides are built together, so a change to a message
needs no older form kept. Raise `PROTOCOL_VERSION` when a message changes meaning.

## Building the packages

Nothing needs a build to develop. The tests, the type check, the playground, the pixel tests and the benchmark all
read `packages/*/src` (through the tsconfig `paths` and the Vite aliases), and `scripts/sourceResolution.test.ts`
fails if any of them starts reading a build. The build is for installing the packages elsewhere.

`bun run build` writes each package's `dist/` (ignored by git); [Installing and building](building.md) says what it
holds. Bun writes the JavaScript, and `tsc` from `typescript` 7.0.2 (the version `bun check` matches) writes the
declarations, checking each package against the declarations of the packages built before it. Relative imports in
the declarations get `.js` extensions, which `node16` and `nodenext` resolution need. The build fails if a bundle
would carry anything but the package's own sources (which happens when a package imports one it does not declare),
if JSX is compiled for development, or if a manifest pins a sibling to anything but its exact version. It prints the
package sizes; update the table in [Installing and building](building.md#package-sizes) when they change. Each
package's `prepack` script refuses to pack a missing build or one older than the sources.

### Packaging checks

`bun run pack:check` builds, packs the packages and proves that a project outside the repository can use them:

- It inspects each tarball: only `dist/`, `package.json`, `README.md`, `LICENSE` and `NOTICE`; the Apache License 2.0
  unmodified; no test, playground or source file; and no import in a built file that names a path on this machine, a
  source path, a file not in the tarball, or an undeclared package.
- It installs them with React into a fresh project from Bun's cache, with no network.
- It type-checks a consumer stricter than the library (`skipLibCheck` off, `exactOptionalPropertyTypes` on) under both
  `bundler` and `nodenext` resolution, and compares the packed declarations with the API reports.
- It runs the consumer: a story parsed, a canvas chart drawn and a React chart rendered under happy-dom, and an object
  and an error made through an internal entry found to be instances of the classes the root exports.
- It bundles the consumer with Vite (each package from its `dist/` entry, one copy of React), and checks the
  `tapeplot-source` condition in Bun, Vite and TypeScript.
- It installs `@tapeplot/react-native` into a project of its own beside stand-ins for React Native, type-checks a
  consumer, and renders it once to see that the chart page is in the package.

It works in a new folder under the system's temporary folder (`TAPEPLOT_PACK_DIR` names another, which must have no
`node_modules` above it), removed after a pass unless `--keep` is given. On a fresh machine, a frozen install can lack
the registry manifests for the offline install. Run the “Prepare the offline consumer cache” step in
[Checks](../.github/workflows/checks.yml) once to cache those dependencies.

`bun run pack:check:npm` does the same with npm, and also runs a consumer under Node.

`bun run pack:check:managers` also installs the tarballs with pnpm, Yarn 1 and Yarn 4, at the versions
[Installing and building](building.md#package-managers) names, each run through npx with nothing installed globally.
Their stores, caches and a `HOME` of their own live in `TAPEPLOT_PM_CACHE` (by default `tapeplot-package-managers`
in the system's temporary folder), kept between runs. The first run needs the network. In each project, it asks Node
where each package and each declared dependency and peer resolves from, and fails on a second copy, a version other
than the pinned one, or an installed file that differs from the tarball's. pnpm isolated and Yarn's Plug'n'Play
(with `pnpFallbackMode: none`) let a package reach only what it declares, so they catch an undeclared dependency. In
both, the check declares `@types/node` as a peer of `undici-types`, which happy-dom's types bring in and which
references Node's types without declaring them; that fault is not in these packages.

### Developing against a checkout

To change the library and see the change in an app at once, the app can run the packages from the sources of a
checkout instead of an installed build. Each package's entries (its root, and `./internal` in core and web) have three
conditions: `tapeplot-source` points at `src/index.ts` (or `src/internal.ts`), `types` at `dist/index.d.ts`, and
`default` at `dist/index.js`. An installed package resolves to its build; the sources are not in the tarballs.

1. Clone this repository (for example beside the app) and run `bun install` in it.
2. Depend on its packages through a `link:` dependency or a workspace, and turn on the `tapeplot-source` condition:
    - Vite: `resolve: { conditions: ['tapeplot-source', ...defaultClientConditions] }`. `defaultClientConditions` is
      exported by `vite`; setting `conditions` replaces the defaults.
    - Bun: `bun --conditions=tapeplot-source <file>` and `bun test --conditions tapeplot-source`.
    - TypeScript: `"customConditions": ["tapeplot-source"]`.

    Mapping the three package names, and only those, to `packages/core/src/index.ts`, `packages/web/src/index.ts` and
    `packages/react/src/index.ts` in Vite's `resolve.alias` and in the `paths` of the app's tsconfig files does the
    same without the condition.

3. If the checkout lies outside the app's folder, let Vite serve it: add it to `server.fs.allow` next to
   `searchForWorkspaceRoot(process.cwd())`.
4. Load one copy of React. React and React DOM are peer dependencies, but the checkout has a copy of its own in
   `node_modules` for its own tests, and a bare import in the library's source resolves from beside that source. Two
   copies break every hook.
    - Vite: `resolve.dedupe: ['react', 'react-dom']`.
    - Bun (`bun test` and `bun <file>`): a preload that registers a Bun plugin whose `onLoad` matches the checkout's
      copies of `react`, `react-dom` and `scheduler`, and returns the app's module of the same path
      (`{ exports: await import(appFile), loader: 'object' }`). Register it in the app's `bunfig.toml` both as the
      top-level `preload` (for `bun <file>`) and under `[test]` (`bun test` reads only that one). On Bun 1.4.5 nothing
      else works: a plugin's `onResolve` is called only for the entry file, and `--preserve-symlinks`,
      `NODE_PRESERVE_SYMLINKS`, `NODE_PATH` and the app's tsconfig `paths` do not reach files outside the app.
    - TypeScript: identical versions of `@types/react` and `@types/react-dom` in both repositories are read once. Keep
      React and its types at the same versions on both sides.

## The schema of the commands

`chartCommandSchema` is written beside the parsers, in `packages/core/src/chartCommandSchema.ts` and `drawingSchema.ts`,
and three things keep the two from saying different things:

- The lists of names and the limits are the constants the parsers use.
- Each object's fields are checked against the type its parser returns, so a field that is missing, extra, or optional in
  only one of the two is a type error.
- `packages/core/test/chartCommandSchema.test.ts` gives both thousands of commands made from the schema, and the same
  commands with one thing changed, and fails when one takes what the other refuses. It also fails when a parser looks for a
  field the schema does not name. The rules only the chart can check are listed there and in
  [Saved charts and commands](editor.md#what-the-schema-does-not-check); change both together.

**A new drawing tool** needs an entry in `toolSchemas` in `drawingSchema.ts`: what it is, what its anchors mark, and a
description of each option. Without the entry the type check fails, and so does every test that asks for the schema,
naming the tool. Its number of anchors (`drawingAnchorLimits`, which the parser uses too), its name and the panes it may
be on are read from `drawingDocument.ts`. Export the list or limit an option keeps to from there, for the parser and the
schema to share. `everyTool` in `packages/core/test/drawingFixtures.ts` needs a drawing of the tool. The agreement tests
then make more from its schema.

## The API reports

What each entry exports is checked in, one file per entry, in [`api/`](../api):

- `api/tapeplot-core.api.txt`
- `api/tapeplot-core-internal.api.txt`
- `api/tapeplot-web.api.txt`
- `api/tapeplot-web-internal.api.txt`
- `api/tapeplot-react.api.txt`
- `api/tapeplot-react-native.api.txt`

A report lists every export of the entry, sorted by name. Each is under a line giving its name and kind, with its
declaration as a user's editor sees it: read from the declarations the build writes, with comments, private class
members and declarations marked `@internal` left out. An internal entry's report leaves out what its root exports.
After the exports come the declarations they are built from but do not export (a constant a type is computed from,
for example), so that a change to one shows up too.

`bun test` fails when the sources export something the reports do not show, or show it differently, and names each
export added, removed or changed. It also fails when:

- a public declaration names a type the entry does not export, since a user could not then write that type;
- a package passes on another package's export;
- a root's declaration needs another package's internal entry;
- an export of a root has no doc comment;
- an exported object or array, in any entry, is not frozen all the way down.

`bun run pack:check` makes the same comparison against the declarations inside the packed tarballs.

To change the API:

1. Change the exports or the declarations.
2. Run `bun run api:report`, which rewrites the reports from the sources. It refuses, and writes nothing, while a
   public declaration names a type the entry does not export.
3. Commit the reports with the change, so that the difference in `api/` is reviewed as a change to what users can
   import, and add the change to the changelog.

Never edit a report by hand. The next `bun run api:report` writes over it, and the test compares it with the sources,
not with what was typed.
