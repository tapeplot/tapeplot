import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/*
 * Run by `bun run pack:check:managers` in each project a package manager installed, with the Node that manager runs
 * code with (`yarn node` under Plug'n'Play): reports where Node's resolution finds each package from the project and
 * from each package that depends on another, the installed version, and the SHA-256 of each installed file, so the
 * check can tell one copy of a package from two and an installed file from a stale cached one. Under Plug'n'Play it
 * also lists every package location Yarn's map holds for a name. The request is the JSON in the first argument:
 * { packages: string[], edges: [from, to][], files: { [name]: string[] }, single: string[] }.
 */

const request = JSON.parse(process.argv[2] ?? 'null');
if (request === null || typeof request !== 'object') throw new Error('resolution.mjs takes a JSON request as its argument');

const pnp = process.versions.pnp === undefined ? null : createRequire(path.join(process.cwd(), 'package.json'))('pnpapi');

/** A package folder as one string per copy: Plug'n'Play's virtual folders of one package are the same package. */
function identity(folder) {
    if (pnp === null) return realpathSync(folder);
    return path.resolve(pnp.resolveVirtual(folder) ?? folder);
}

/** The folder of `name` as resolution finds it from `importer`'s folder, as resolved (virtual folders kept). */
function locate(importer, name) {
    try {
        return path.dirname(createRequire(path.join(importer, 'package.json')).resolve(`${name}/package.json`));
    } catch (error) {
        throw new Error(`${name} cannot be resolved from ${importer}: ${error.message}`, { cause: error });
    }
}

const folders = new Map(request.packages.map((name) => [name, locate(process.cwd(), name)]));
const located = Object.fromEntries([...folders].map(([name, folder]) => [name, identity(folder)]));
const edges = request.edges.map(([from, to]) => {
    const folder = folders.get(from);
    if (folder === undefined) throw new Error(`The request has an edge from ${from}, which it does not list`);
    return [from, to, identity(locate(folder, to))];
});
const versions = Object.fromEntries(
    [...folders].map(([name, folder]) => [name, JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8')).version])
);
const hashes = Object.fromEntries(
    Object.entries(request.files).map(([name, files]) => [
        name,
        Object.fromEntries(
            files.map((file) => [
                file,
                createHash('sha256')
                    .update(readFileSync(path.join(folders.get(name), file)))
                    .digest('hex')
            ])
        )
    ])
);
const copies =
    pnp === null
        ? null
        : Object.fromEntries(
              request.single.map((name) => [
                  name,
                  [
                      ...new Set(
                          pnp
                              .getAllLocators()
                              .filter((locator) => locator.name === name)
                              .map((locator) => identity(pnp.getPackageInformation(locator).packageLocation))
                      )
                  ]
              ])
          );

console.log(JSON.stringify({ located, edges, versions, hashes, copies }));
