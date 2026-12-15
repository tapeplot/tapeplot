import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REPOSITORY_ROOT } from './libraryPackages.ts';
import { PNP_TYPESCRIPT_VERSION, PNPM_VERSION, YARN_BERRY_VERSION, YARN_CLASSIC_VERSION } from './packageManagers.ts';

/*
 * docs/building.md says which package managers `bun run pack:check:managers` installs the packages with, at which
 * versions; a version changed in the check and not in the documentation would make it claim what was not tested.
 */

test('the documentation names the package-manager versions the check pins', () => {
    const building = readFileSync(path.join(REPOSITORY_ROOT, 'docs/building.md'), 'utf8').replaceAll(/\s+/g, ' ');
    for (const named of [
        `pnpm ${PNPM_VERSION}`,
        `Yarn ${YARN_CLASSIC_VERSION}`,
        `Yarn ${YARN_BERRY_VERSION}`,
        `TypeScript ${PNP_TYPESCRIPT_VERSION.split('.')[0]}`
    ]) {
        expect(building).toContain(named);
    }
});
