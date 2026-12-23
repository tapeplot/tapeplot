# Installing and building

## Installing

The three packages are on the npm registry (`@tapeplot/react-native` is [not yet](react-native.md)):

```sh
npm install @tapeplot/core @tapeplot/web                                  # charts without React
npm install @tapeplot/core @tapeplot/web @tapeplot/react react react-dom  # with React 19.2 or later
```

Install the packages you import, all at the same version. Each package depends on the others at exactly its own
version, so mixing versions installs a second copy (see [The internal entries](api.md#the-internal-entries)).
TypeScript users of `@tapeplot/react` also add `@types/react`.

Your app must load one copy of React: two copies break every hook. Tapeplot loads no fonts; see
[Fonts](look.md#fonts).

### Package managers

Installs are tested with Bun and npm, and with pnpm 12.29.0, Yarn 1.22.22 and Yarn 4.19.0. pnpm is tested in its
default layout and isolated (no hoisting). Yarn 4 is tested with the node-modules linker and with Plug'n'Play. Under
each, the packages install with their exact versions met, with one copy of each package and of React. A consumer
type-checks against every entry, and Node imports all three packages and runs the core.

Under Plug'n'Play, type-check with TypeScript 6, which Yarn patches to read its dependency map; TypeScript 7 finds no
package there. Other versions of these managers, Yarn 2 and 3, Deno, and bundlers other than Vite have not been
tested.

### Modules and bundlers

- Each package is ES modules only, and ships TypeScript declarations that type-check under `bundler` and `nodenext`
  module resolution.
- None has a runtime dependency outside these packages, and none has a style sheet to import.
- Every module is free of side effects at import, and each manifest says `"sideEffects": false`, so a bundler keeps
  only what you import.

## What the build contains

Each package's `dist/` holds:

- an ES module for each entry: `index.js`, plus `internal.js` in `@tapeplot/core` and `@tapeplot/web` (see
  [The internal entries](api.md#the-internal-entries));
- the code those entries share, in `chunk-<hash>.js` files, so a class is one class whichever entry it is imported
  through;
- a linked source map for each file, which embeds the package's own sources;
- TypeScript declarations (`index.d.ts`, `internal.d.ts` and the files they import). Declarations marked `@internal`
  are left out.

No package carries another's code. `@tapeplot/web` imports `@tapeplot/core`, and `@tapeplot/react` imports both and
React.

## Package sizes

The table shows each built entry in 0.6.1 with the chunks it imports. It excludes code from other packages.

| Entry                     | its module and chunks | gzipped  | minified  | minified and gzipped |
| ------------------------- | --------------------- | -------- | --------- | -------------------- |
| `@tapeplot/core`          | 408.3 KiB             | 98.5 KiB | 241.6 KiB | 77.6 KiB             |
| `@tapeplot/core/internal` | 406.1 KiB             | 96.7 KiB | 230.4 KiB | 76.1 KiB             |
| `@tapeplot/web`           | 329.7 KiB             | 81.1 KiB | 189.2 KiB | 63.9 KiB             |
| `@tapeplot/web/internal`  | 226.6 KiB             | 56.2 KiB | 127.8 KiB | 44.3 KiB             |
| `@tapeplot/react`         | 169.2 KiB             | 38.0 KiB | 89.6 KiB  | 29.0 KiB             |

Your bundler keeps only what you import from each, so these are upper bounds: only an app that imports the
[command schema](editor.md#a-schema-for-agents-and-remote-controls) carries it, for one. `@tapeplot/react` imports both
internal entries, so a React app's bundle draws on them too. The tarballs are larger (568.3, 360.2 and 164.3 KiB packed)
because their source maps embed the sources.

To build the packages from a checkout, or to run them from source in your app, see
[Working on Tapeplot](development.md#building-the-packages).
