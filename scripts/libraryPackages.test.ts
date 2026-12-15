import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { libraryPackages, publishingFieldProblems, readJsonObject } from './libraryPackages.ts';

/*
 * What each library package's manifest tells the registry about it: license, author, repository, site, issues, public
 * access and keywords. The pack check holds the manifest inside each tarball to the same rules; this test holds the
 * repository's, so that a wrong field fails `bun test` before anything is packed.
 */

describe('the manifests say what the registry shows', () => {
    for (const library of libraryPackages()) {
        test(library.manifest.name, () => {
            expect(publishingFieldProblems(readJsonObject(path.join(library.dir, 'package.json')), library.folder)).toEqual([]);
        });
    }

    test('a manifest without them is refused field by field', () => {
        expect(publishingFieldProblems({ license: 'Apache-2.0', keywords: ['chart', 'Chart', 'chart'] }, 'core')).toEqual([
            '"author" must be "Meteoric, LLC", and is missing',
            '"repository" must be {"type":"git","url":"git+https://github.com/tapeplot/tapeplot.git","directory":"packages/core"}, and is missing',
            '"homepage" must be "https://tapeplot.dev", and is missing',
            '"bugs" must be {"url":"https://github.com/tapeplot/tapeplot/issues"}, and is missing',
            '"publishConfig" must be {"access":"public"}, and is missing',
            '"keywords" must be a list of distinct lowercase words (letters, digits and hyphens)'
        ]);
    });
});
