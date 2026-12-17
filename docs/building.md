# Installing and building

## Installing

The three packages are on the npm registry:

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

The built entries for the 0.4.1 candidate, each with the chunks it imports. Another package's code is excluded.

| Entry                     | its module and chunks | gzipped  | minified  | minified and gzipped |
| ------------------------- | --------------------- | -------- | --------- | -------------------- |
| `@tapeplot/core`          | 358.2 KiB             | 85.7 KiB | 207.7 KiB | 66.7 KiB             |
| `@tapeplot/core/internal` | 377.1 KiB             | 90.4 KiB | 213.4 KiB | 70.3 KiB             |
| `@tapeplot/web`           | 321.8 KiB             | 80.4 KiB | 184.9 KiB | 62.9 KiB             |
| `@tapeplot/web/internal`  | 223.6 KiB             | 56.3 KiB | 126.5 KiB | 44.1 KiB             |
| `@tapeplot/react`         | 154.7 KiB             | 35.4 KiB | 83.7 KiB  | 27.4 KiB             |

Your bundler keeps only what you import from each, so these are upper bounds. `@tapeplot/react` imports both internal
entries, so a React app's bundle draws on them too. The tarballs are larger (509.5, 353.7 and 154.1 KiB packed)
because their source maps embed the sources.

To build the packages from a checkout, or to run them from source in your app, see
[Working on Tapeplot](development.md#building-the-packages).
