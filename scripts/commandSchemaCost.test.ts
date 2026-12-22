import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { REPOSITORY_ROOT } from './libraryPackages.ts';

/*
 * The JSON Schema of the commands is long, so an app that does not ask for it must not carry any of it. This bundles
 * entries that import the core and reads from the bundler how much of each source went in. (`bun run pack:check` looks
 * for it again in what Vite makes of the packed packages.)
 */

const CORE = path.join(REPOSITORY_ROOT, 'packages/core/src/index.ts');
/** The sources that are there for the schema alone. */
const SCHEMA_SOURCES = ['chartCommandSchema.ts', 'drawingSchema.ts', 'jsonSchema.ts'];

/** The bytes each core source adds to a bundle of `code`, by file name, for those that add any. */
async function bytesOf(code: string): Promise<Map<string, number>> {
    const entry = path.join(REPOSITORY_ROOT, 'entry.ts');
    const { outputs, metafile } = await Bun.build({ entrypoints: [entry], files: { [entry]: code }, minify: true, metafile: true });
    if (outputs.length !== 1 || !metafile)
        throw new Error(`The bundler wrote ${outputs.length} files, and one was expected with its metafile`);
    const inputs = Object.values(metafile.outputs).flatMap((output) => Object.entries(output.inputs));
    return new Map(
        inputs.filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([file, { bytesInOutput }]) => [path.basename(file), bytesInOutput])
    );
}

describe('the schema of the commands', () => {
    test('adds nothing to a bundle that uses the editor and the parsers without it', async () => {
        const bytes = await bytesOf(`import { ChartEditor, parseChartCommand, parseDrawingDocument } from ${JSON.stringify(CORE)};
            console.log(new ChartEditor(), parseChartCommand, parseDrawingDocument);`);
        expect(bytes.get('chartCommands.ts')).toBeGreaterThan(1000);
        expect(SCHEMA_SOURCES.filter((file) => bytes.has(file))).toEqual([]);
    });

    test('is in one that asks for it', async () => {
        const bytes = await bytesOf(`import { chartCommandSchema } from ${JSON.stringify(CORE)}; console.log(chartCommandSchema());`);
        expect(SCHEMA_SOURCES.filter((file) => !bytes.has(file))).toEqual([]);
    });
});
