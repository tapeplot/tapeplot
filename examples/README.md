# Examples

The code the documentation shows. Every runnable code sample in the guides and READMEs is an exact copy of a file here, and
`bun test` compiles each file under the packages' strict TypeScript settings and runs it in a simulated page.

| Folder                               | What it holds                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| [`quick-start`](quick-start)         | The README's quick start, and longer versions in plain TypeScript and React.               |
| [`getting-started`](getting-started) | Each step of [Getting started](../docs/getting-started.md), and a page that runs them all. |
| [`guides`](guides)                   | The examples the other guides show.                                                        |
| [`packages`](packages)               | The examples in each package's README.                                                     |
| [`test`](test)                       | The tests that compile and run the examples and check the documentation.                   |

The data is synthetic: a seeded generator in [`getting-started/data.ts`](getting-started/data.ts) makes the same bars
on every run.

## Running them

From the repository's root, after `bun install`:

- `bun test examples` compiles and runs every example, and checks that the documentation's copies match.
- `bun run dev`, then open `http://localhost:8090/examples/getting-started/index.html`, runs the getting-started page
  in the browser. Its export step needs two font files; [Getting started](../docs/getting-started.md#7-exporting-a-still)
  says where to get them and where to put them.

The examples import the packages by name (`@tapeplot/core`, `@tapeplot/web`, `@tapeplot/react`), so you can copy one
into your own project as it is.
