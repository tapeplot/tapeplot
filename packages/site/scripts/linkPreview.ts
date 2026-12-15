import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { SITE_DIR } from '../paths.ts';

/*
 * Makes the site's link preview, public/og.png, with the library's own still export: serves linkPreview.html on a
 * development server of its own (on a free port), opens it in the installed Chrome and saves the PNG the page makes.
 * Run with `bun run site:image` after a change to the story or the export, and commit the file.
 */

const OUTPUT = path.join(SITE_DIR, 'public', 'og.png');

const server = await createServer({
    configFile: path.join(SITE_DIR, 'vite.config.ts'),
    logLevel: 'warn',
    server: { port: 0, strictPort: false }
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
    const address = server.resolvedUrls?.local[0];
    if (address === undefined) throw new Error('The development server reported no address');
    const page = await browser.newPage();
    await page.goto(new URL('linkPreview.html', address).href);
    const made = await page.waitForFunction(() => window.linkPreview, undefined, { timeout: 30_000 });
    const result = (await made.jsonValue()) ?? { error: 'The page reported nothing' };
    if ('error' in result) throw new Error(`The link preview could not be made: ${result.error}`);
    writeFileSync(OUTPUT, Buffer.from(result.png, 'base64'));
    console.log(`Wrote ${path.relative(process.cwd(), OUTPUT)}`);
} finally {
    await browser.close();
    await server.close();
}
