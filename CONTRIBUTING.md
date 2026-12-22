# Contributing to Tapeplot

## Setting up

1. Install Bun 1.4.5 or later, and Google Chrome. The browser tests and the benchmark use the installed Chrome.
2. Clone the repository and run `bun install` at its root.

Nothing needs building. The tests, the type check and the playground (`bun run dev`, at `http://localhost:8090`) use
the packages' sources directly. [Working on Tapeplot](docs/development.md) describes the repository, the commands and
the playground.

## Checks

GitHub Actions checks packages on pull requests and pushes to main. For a pull request, it also
renders the base revision and the proposed change in Chrome on the same Mac. Review intentional visual
differences with a maintainer. You can run these checks locally before submitting a change.

- `bun run type-check`: no type errors in any project.
- `bun run lint`: no lint errors or warnings.
- `bun run format:check`: the formatting is clean. `bun fmt <files>` formats just yours.
- `bun test`: the unit tests, the boundary test, the API reports, the examples the documentation includes, and the
  documentation's links. If you change an example, change its copy in the documentation too; the test says where the
  two differ.
- `bun run pixels`: the pixel tests. They compare screenshots with baselines made on the maintainer's machine, and
  text renders differently elsewhere. So on your machine, first run `bun run pixels:update` on `main`, then apply your
  change, and compare. Don't commit baselines from your machine. Say in the pull request which pictures changed on
  purpose, and a maintainer re-records them.
- `bun run pack:check`, if you change the build, a package's manifest, or what a package exports. A change to the
  exports also needs `bun run api:report` and a changelog entry (see
  [The API reports](docs/development.md#the-api-reports)).

## Rules

1. `@tapeplot/core` uses no DOM APIs. Its tsconfig enforces it, and lint bans React there.
2. Everything drawn over the bars goes through the scene renderer.
3. No runtime dependencies. React and React DOM stay peer dependencies of `@tapeplot/react`, and
   React, React Native and `react-native-webview` of `@tapeplot/react-native`.
4. The packages ship their own styles and need no CSS framework.

The packages are layered: `@tapeplot/core` imports neither `@tapeplot/web` nor `@tapeplot/react`, `@tapeplot/web`
does not import `@tapeplot/react`, and packages import each other only by package name.

Also:

- Don't copy code from other projects. If a license allows reuse, credit it in [NOTICE](NOTICE).
- No real market data in fixtures, tests or baselines. Fixtures are generated or synthetic.

## License of contributions

Tapeplot is released under the [Apache License 2.0](LICENSE). A contribution you submit is accepted under that
license, as its section 5 provides, with no separate contributor agreement.
