# Tapeplot agent guide

Tapeplot is an Apache 2.0 market chart library. Start with [contributor checks](CONTRIBUTING.md) and the [package map](docs/development.md).

## Protect the library

- Preserve unrelated files and changes. Use only synthetic data in tests, fixtures and pixel baselines. Never overwrite baselines to hide regressions or commit machine-specific baselines. Follow [pixel review](docs/development.md#pixel-tests) and flag intentional differences.
- Keep zero external runtime dependencies and self-contained styles. React and React DOM stay peers of `@tapeplot/react`. React, React Native and `react-native-webview` stay peers of `@tapeplot/react-native`.
- Keep public exports documented and frozen. Never hand-edit [API reports](api). For intentional changes, run `bun run api:report`, inspect the diff and update the changelog and docs per [API report rules](docs/development.md#the-api-reports).
- Import packages by name only. Examples and the site consume public entries only. Preserve deliberate violations in [negative fixtures](packages/boundary-fixtures) so [boundary tests](packages/boundary-fixtures/boundaryRules.test.ts) keep proving enforcement. Keep those fixtures excluded from normal lint, inventory and quality scans.

## Verification

1. Use Bun 1.4.5 or later. Run `bun install` and `bun run lint:install` once per clone. Check guide and hook setup with `bun run lint:doctor`. Preserve custom hooks and `core.hooksPath`. Follow installer chaining instructions if needed. Never bypass either hook.
2. Run focused tests with `bun test <path>`. Every contributor runs `bun run lint:changed <files...>` on owned files before handoff. Use `bun run lint:review <files...>` for structural deltas. Optional `bun run lint:advisory [paths|--all]` defaults to changed files.
3. The lead runs `bun run lint`, `bun run type-check`, `bun run format:check` and `bun test` before submission. The suite checks boundaries, API reports, examples and documentation links. Keep documentation examples in sync with [examples](examples). Report skipped checks and unrelated failures.
4. Run `bun run pixels` for visual checks with installed Chrome. Reuse the playground at port 8090, starting `bun run dev` only if needed. For changes to manifests, builds or exports run `bun run pack:check` to verify tarballs and offline consumption.

## Package responsibilities

- [Core](packages/core) owns bar storage, price scales, scene math and trade stories. No DOM, React or other Tapeplot imports. Change a shared scale rule here once for all renderers.
- [Web](packages/web) uses core for canvas rendering and tools. No React. Route overlays through `renderScene`.
- [React](packages/react) owns browser bindings and hooks. No React Native.
- [React Native](packages/react-native) keeps `src/` DOM-free with type-only imports from web. Its WebView `page/` uses web without React or React Native. See [native development](docs/development.md#the-react-native-package).

## Design and test

- Use searchable chart terms and explicit units. Distinguish anchor time in seconds, replay transition durations in milliseconds, bar indices, CSS pixels and backing-store pixels. Preserve public signatures.
- Apply SOLID where responsibilities vary. Keep scale calculations independent of canvas state and component lifecycles. Add abstractions for real variation. Avoid empty adapters, arbitrary file splits and compressed code. Explain non-obvious choices like rounding at fractional intervals next to the decision.
- Test observable behavior with small synthetic fixtures and independently calculated expectations. For scale changes, assert known prices at pane edges alongside round-trip tests so inverse bugs cannot cancel out.
- Preserve promise ordering and concurrency. Await or return required work and handle detached failures explicitly. Never add `void` to silence lint. Await async assertions including `.rejects` and `.resolves`.
- [Quality config](code-quality.json) defines general, UI and test limits. Keep the narrow eight-parameter `separatorSizes` exception for the [locked signature](api/tapeplot-core-internal.api.txt). Never broaden waivers or raise global limits. Use `bun fmt <files>` on owned paths only.
