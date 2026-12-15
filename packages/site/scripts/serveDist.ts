import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { SITE_DIST, SITE_TEST_PORT } from '../paths.ts';
import { headersFor, parseHeadersFile } from './headersFile.ts';

/*
 * Serves the built site (dist/) as a static host would, for the browser test: `/` is index.html, a path with no file
 * gets 404.html with status 404, and every response carries the headers `_headers` gives its path, the Content-Security
 * -Policy included, so the test proves the page keeps to it.
 */

/** The content types of the files the build writes; a file of any other kind is an error. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8'
};

const headersPath = path.join(SITE_DIST, '_headers');
if (!existsSync(headersPath)) throw new Error(`${headersPath} is missing: run \`bun run site:build\` first`);
const rules = parseHeadersFile(readFileSync(headersPath, 'utf8'));

/** The file a path names inside dist/, or null when there is none. */
function fileFor(pathname: string): string | null {
    const file = path.join(SITE_DIST, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
    if (!file.startsWith(SITE_DIST + path.sep)) return null;
    return existsSync(file) && statSync(file).isFile() ? file : null;
}

const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const found = fileFor(pathname);
    const file = found ?? path.join(SITE_DIST, '404.html');
    const type = CONTENT_TYPES[path.extname(file)];
    if (type === undefined) throw new Error(`No content type for ${file}`);
    response.writeHead(found ? 200 : 404, { ...Object.fromEntries(headersFor(rules, pathname)), 'content-type': type });
    response.end(readFileSync(file));
});
server.listen(SITE_TEST_PORT, () => console.log(`Serving ${SITE_DIST} at http://localhost:${SITE_TEST_PORT}/`));
