import path from 'node:path';

/** The site's folder, packages/site. */
export const SITE_DIR = import.meta.dirname;
/** The repository's root. */
export const REPOSITORY_DIR = path.resolve(SITE_DIR, '../..');
/** Where `bun run site:build` writes the static files. */
export const SITE_DIST = path.join(SITE_DIR, 'dist');
/** The pages the build makes, by name. */
export const SITE_PAGES = { index: path.join(SITE_DIR, 'index.html'), notFound: path.join(SITE_DIR, '404.html') } as const;
/** The development server's port (`bun run site:dev`); the playground has 8090. */
export const SITE_DEV_PORT = 8091;
/** The port the browser test serves the built files on, with the headers of `_headers`. */
export const SITE_TEST_PORT = 8092;
/** The address the site is served at. */
export const SITE_ORIGIN = 'https://tapeplot.dev';
