import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { libraryPackages, runsInReactNative } from './libraryPackages.ts';

/*
 * The `prepack` script of each library package: packing (and so publishing) a package whose dist/ is missing or older
 * than its sources fails here, instead of producing a tarball without a build or with a stale one. Run `bun run build`
 * at the repository root first; `bun run pack:check` does.
 */

const dir = process.cwd();
const packages = libraryPackages();
const library = packages.find((candidate) => candidate.dir === dir);
if (library === undefined) throw new Error(`${dir} is not one of the library packages`);
const required = library.manifest.entries.flatMap(({ stem }) => [`dist/${stem}.js`, `dist/${stem}.js.map`, `dist/${stem}.d.ts`]);
const missing = required.filter((file) => !existsSync(path.join(dir, file)));
if (missing.length > 0) {
    throw new Error(`${dir} has no build (${missing.join(', ')} missing): run \`bun run build\` at the repository root before packing`);
}

// The React Native package's build also holds its chart page, made of its own page/ and of the packages it depends on.
const sources = runsInReactNative(library)
    ? [
          'src',
          'page',
          ...packages
              .filter(({ manifest }) => manifest.name in library.manifest.dependencies)
              .map(({ dir: used }) => path.relative(dir, path.join(used, 'src')))
      ]
    : ['src'];
// The build writes every entry at once; the oldest of them dates it.
const builtAt = Math.min(...library.manifest.entries.map(({ stem }) => statSync(path.join(dir, `dist/${stem}.js`)).mtimeMs));
const newer = sources
    .flatMap((source) => readdirSync(path.join(dir, source), { recursive: true, encoding: 'utf8' }).map((name) => path.join(source, name)))
    .filter((name) => statSync(path.join(dir, name)).mtimeMs > builtAt);
if (newer.length > 0) {
    throw new Error(
        `${dir}/dist is older than ${newer[0]}${newer.length > 1 ? ` and ${newer.length - 1} more` : ''}: run \`bun run build\` ` +
            'at the repository root before packing'
    );
}
