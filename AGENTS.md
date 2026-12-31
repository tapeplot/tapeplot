# Tapeplot Engineering Guide

Tapeplot is an Apache License 2.0 chart library for market data with zero runtime dependencies. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/development.md](docs/development.md) for contributor details.

## Package Layering & Invariants

1. **Zero runtime dependencies**: React and React DOM remain peer dependencies of `@tapeplot/react`; React, React Native, and `react-native-webview` remain peer dependencies of `@tapeplot/react-native`.
2. **Strict package boundaries**:
    - `@tapeplot/core` (`packages/core`): pure logic and math, no DOM APIs, no React, imports no other Tapeplot package.
    - `@tapeplot/web` (`packages/web`): canvas renderer and tools, imports `@tapeplot/core`, no React.
    - `@tapeplot/react` (`packages/react`): browser React bindings, no React Native.
    - `@tapeplot/react-native` (`packages/react-native`): `src/` uses no DOM and only type imports from `@tapeplot/web`; `page/` uses `@tapeplot/web` with no React/React Native.
    - Packages import each other only by package name, never by source file paths.
3. **Public API & docs sync**: Root package exports are tracked in [api/](api). Keep root exports documented and frozen; never edit API reports by hand (regenerate with `bun run api:report`).
4. **Synthetic fixtures only**: Never commit real market data in fixtures, tests, or pixel baselines. Never overwrite pixel baselines (`bun run pixels:update`) to mask a visual regression.
5. **Negative boundary fixtures**: `packages/boundary-fixtures/**` intentionally violates layering and DOM rules so `packages/boundary-fixtures/boundaryRules.test.ts` can prove enforcement works. Those fixtures are excluded from normal lint, inventory, and quality scans.

## Code Quality Limits

**Promise handling.** When fixing `no-floating-promises`, preserve ordering and concurrency. Await or return required work. Join independent operations with `Promise.all` when appropriate. Only detach work that can safely outlive the caller and handle rejection explicitly, either inside the task or with `.catch(...)`. Never add `void` just to silence lint. It does not handle errors. Always await async test assertions, including `.rejects` and `.resolves`.

Enforced by [code-quality.json](code-quality.json) and `scripts/code-quality/`:

| Metric                       | General (`core`, `web`, RN non-TSX, `scripts`, `playground`, `site`, `examples`) | UI (`packages/react/**`, `packages/react-native/src/**/*.tsx`, RN hooks) | Tests (`**/test/**`, `*.test.*`, `*.dom.*`, `*.pw.*`, `*.native.*`, `*.page.*`) |
| ---------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| File lines                   | <= 1,000                                                                         | <= 500                                                                   | 2x profile                                                                      |
| File bytes                   | <= 48 KiB (49,152 B)                                                             | <= 32 KiB (32,768 B)                                                     | 2x profile                                                                      |
| Component lines              | —                                                                                | <= 250                                                                   | 2x profile                                                                      |
| Hook lines                   | —                                                                                | <= 150                                                                   | 2x profile                                                                      |
| Function / method lines      | <= 150                                                                           | <= 60                                                                    | 2x profile                                                                      |
| Parameters                   | <= 7                                                                             | <= 5                                                                     | same as profile                                                                 |
| Nesting depth                | <= 4                                                                             | <= 4                                                                     | same as profile                                                                 |
| Cyclomatic complexity        | <= 20                                                                            | <= 15                                                                    | same as profile                                                                 |
| Combined length + complexity | forbid >= 120 lines & >= 15 cx                                                   | forbid >= 120 lines & >= 15 cx                                           | same as profile                                                                 |
| Class size / direct methods  | <= 800 lines, <= 50 methods                                                      | <= 800 lines, <= 50 methods                                              | same as profile                                                                 |
| Max line width               | —                                                                                | <= 140 chars (source files)                                              | formatter (`printWidth: 140`)                                                   |
| Inline suppressions          | 0 disallowed directives                                                          | 0 disallowed directives                                                  | 0 disallowed directives                                                         |

Narrow locked-API exception: `packages/core/src/paneLayout.ts` (`separatorSizes`, line 108, `max-params: 8`) is documented in [code-quality.json](code-quality.json) because its positional signature is locked by [api/tapeplot-core-internal.api.txt](api/tapeplot-core-internal.api.txt). Do not add broad waivers or raise global limits.

## Commands

Run `bun install` once after cloning, then install the local pre-push hook:

```sh
bun run lint:install
```

`lint:install` installs `.git/hooks/pre-push` idempotently. By default, if a custom `core.hooksPath` or an unmanaged `.git/hooks/pre-push` hook already exists, `lint:install` leaves it untouched, prints newline-preserving chaining instructions, and exits non-zero so the gate is never silently skipped. To chain an unmanaged `.git/hooks/pre-push` automatically, run `bun run lint:install -- --chain`, which moves the existing hook to `.git/hooks/pre-push.local` (refusing if `pre-push.local` already exists) and installs a managed wrapper that streams exact push stdin through a temporary file to both hooks and propagates failures from either. The gate validates the actual outgoing commit snapshot (using an isolated temporary worktree and private `GIT_INDEX_FILE` when the working tree is dirty or pushing a non-HEAD ref), handles multiple refs, new branches, and config changes, and ignores tags and deletions.

Key verification commands:

- `bun run lint:changed <files>`: Fast pre-handoff gate — strict Oxlint, hard quality limits, UI line widths, structural checks, and `bun fmt --check`. **Run this on every file you create or modify before handoff.**
- `bun run lint`: Strict whole-project Oxlint + whole-project hard limits + changed-source formatting check.
- `bun run lint:review [files]`: Non-blocking JSON structural review with deltas vs `HEAD` and advisory hotspots.
- `bun run check:code-quality`: Advisory target report and git history growth check.
- `bun run lint:inventory`: Machine-readable JSON inventory of all Oxlint and structural findings across the eligible working tree (exits nonzero on any finding or scan error).
- `bun run lint:inventory:structural`: Machine-readable JSON structural inventory across the eligible working tree (exits nonzero on any finding or scan error).
- `bun run type-check`: Type-checks all workspace TypeScript projects.
- `bun run format:check`: Checks repository formatting (`bun fmt <files>` formats specific files).
- `bun test`: Runs unit tests, boundary tests, API report checks, doc example checks, doc link checks, and quality guardrail tests.
- `bun run pack:check`: Builds, packs, inspects tarballs, and validates offline package consumption.
