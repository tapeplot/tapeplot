import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { API_FOLDER, apiReport, currentSurfaces, reportFile, unnamedTypes, unnamedTypesMessage } from './apiSurface.ts';
import { REPOSITORY_ROOT } from './libraryPackages.ts';

/*
 * `bun run api:report`: writes the API of each entry point of each library package to api/<entry>.api.txt from its
 * sources, through the declarations the build would write (see apiSurface.ts and docs/api.md). Commit the reports with
 * the change that altered them; `bun test` fails while they differ from the sources. An exported declaration that names
 * a type no entry of the package exports is refused, and no report is written.
 */

const surfaces = currentSurfaces();
const refused = surfaces.filter((surface) => unnamedTypes(surface).length > 0);
if (refused.length > 0) {
    console.error(`${refused.map(unnamedTypesMessage).join('\n\n')}\n\nNo report was written.`);
    process.exit(1);
}
mkdirSync(API_FOLDER, { recursive: true });
for (const surface of surfaces) {
    const file = reportFile(surface.specifier);
    const report = apiReport(surface);
    const unchanged = existsSync(file) && readFileSync(file, 'utf8') === report;
    if (!unchanged) writeFileSync(file, report);
    console.log(`${path.relative(REPOSITORY_ROOT, file)}: ${surface.entries.length} exports, ${unchanged ? 'unchanged' : 'written'}`);
}
