# The Tapeplot site

The one-page site served at <https://tapeplot.dev>. It is not published to npm. Its charts are drawn by the packages in
this repository, imported by their public entries alone (`@tapeplot/core`, `@tapeplot/web` and `@tapeplot/react`), on
synthetic bars from the getting-started guide's seeded generator ([`examples/getting-started/data.ts`](../../examples/getting-started/data.ts)).

## Running and building

Run these from the repository's root, after `bun install`:

- `bun run site:dev` serves the site at `http://localhost:8091`, with the packages as source, so a change shows on the
  next reload.
- `bun run site:build` builds it into `packages/site/dist`: `index.html`, `404.html`, the scripts and the style sheet
  under `assets/` with a hash in each name, and the files of [`public/`](public) as they are (`robots.txt`,
  `sitemap.xml`, `_headers`, `favicon.svg` and the link preview `og.png`).
- `bun run site:browser` builds the site, serves `dist/` with the headers of `_headers`, and checks the page in the
  installed Chrome at 1280 by 800 and 375 by 812: no console error, no request to another origin, the three charts
  drawn, and the story playing and pausing.
- `bun run site:image` makes `public/og.png` again with the library's still export (see
  [Exporting a story](../../docs/exporting.md)). Run it after a change to the story or to the export, and commit the
  file. The repository carries no font files, so it names the story's fonts after fonts macOS has, as the playground's
  export page does.

`bun test` checks the built page: the files a static host needs, the text, links and meta tags in the HTML, nothing
loaded from another origin, the policy in `_headers`, and the facts the page states against the README and the docs.

## Deploying

The site is static files. Any static host serves it with build command `bun run site:build` and output directory
`packages/site/dist`. `_headers` is in the format Cloudflare Pages reads: a Content-Security-Policy that allows this
origin's own scripts, style sheets and images and the hash of the drawing controls' style sheet, `nosniff`, a referrer
policy, and long cache lifetimes for the hashed files under `assets/` only. A host that does not read `_headers` needs
the same headers set its own way.
