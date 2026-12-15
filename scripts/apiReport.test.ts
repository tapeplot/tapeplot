import { describe, expect, test } from 'bun:test';
import {
    currentSurfaces,
    internalReferences,
    passedOnExports,
    reportMismatch,
    undocumentedExports,
    undocumentedExportsMessage,
    unnamedTypes,
    unnamedTypesMessage
} from './apiSurface.ts';

/*
 * The API of every entry point of every library package is checked in under api/ (see docs/api.md). This fails when
 * the sources export something the report does not show, or show it differently, so that a change to the API is always
 * a visible change to a reviewed file; `bun run api:report` updates the reports. It also fails when an exported
 * declaration names a type the package does not export, which a user could then not write; when a package passes on
 * another's export, as each name is exported only by the package that defines it; and, for the root entries the
 * stability promise covers, when an export has no doc comment or a declaration needs another package's internal entry.
 */

const surfaces = currentSurfaces();

describe('the API', () => {
    for (const surface of surfaces) {
        test(`of ${surface.specifier} matches its checked-in report`, () => {
            const mismatch = reportMismatch(surface);
            if (mismatch !== null) throw new Error(mismatch);
        });

        test(`of ${surface.specifier} names only types it exports`, () => {
            if (unnamedTypes(surface).length > 0) throw new Error(unnamedTypesMessage(surface));
            expect(surface.entries.length).toBeGreaterThan(0);
        });

        test(`of ${surface.specifier} passes on no other package's export`, () => {
            expect(passedOnExports(surface)).toEqual([]);
        });

        if (surface.root) {
            test(`of ${surface.specifier} documents every export`, () => {
                if (undocumentedExports(surface).length > 0) throw new Error(undocumentedExportsMessage(surface));
            });

            test(`of ${surface.specifier} needs no internal entry`, () => {
                expect(internalReferences(surface)).toEqual([]);
            });
        }
    }
});
