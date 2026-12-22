# The public API

## Entry points

Import each package from its root. `@tapeplot/core` and `@tapeplot/web` also have an internal entry, for Tapeplot's
own packages. Nothing else in a package can be imported: its `exports` field names only the entries and
`package.json`.

| Import            | What it holds                                                                   |
| ----------------- | ------------------------------------------------------------------------------- |
| `@tapeplot/core`  | Trade stories, saved charts, drawings, scenes and price-scale math. No DOM.     |
| `@tapeplot/web`   | The canvas renderer, drawing tools, replay, PNG and MP4 export, and the themes. |
| `@tapeplot/react` | React components and hooks, the drawing controls and the trade-story player.    |

`@tapeplot/react-native` has one entry, its root. It is not on npm yet, and the stability promise starts with its first
release (see [React Native](react-native.md)).

Each name is exported by one package only, the one that defines it: `@tapeplot/react` does not pass on what it uses
from `@tapeplot/web`, nor `@tapeplot/web` what it uses from `@tapeplot/core`. Every export of a root has a doc comment
saying what it is, in what units, what it returns and when it throws.

The root resolves to `dist/index.js` and `dist/index.d.ts`. The `tapeplot-source` condition points it at
`src/index.ts` instead, for an app that runs a checkout of this repository rather than a published package (see
[Developing against a checkout](development.md#developing-against-a-checkout)). It changes where the same exports
come from, not what they are.

## The internal entries

`@tapeplot/core/internal` holds what only Tapeplot's own packages and tests use from the core, and
`@tapeplot/web/internal` the same for the web package. They are outside the stability promise below: any version may
change or remove anything in them, without a changelog entry. Don't import them from your app.

An internal entry shares its package's modules with the root: a class or an error imported through one is the same
class as through the other, and `instanceof` holds across them. The entries resolve as the roots do: to
`dist/internal.js` and `dist/internal.d.ts`, or with the `tapeplot-source` condition to `src/internal.ts`.

Because the packages use each other's internal entries, they are released together at one version. Each depends on the
others at exactly that version (`"@tapeplot/core": "1.2.3"`, never a range). So a package always runs with the
siblings it was built and tested with. Install them all at one version: an app that asks for another version of one
gets a second copy of it, whose classes are not the first copy's.

## Stability before 1.0

Until 1.0, a minor version may change or remove exports, and every such change is listed in the
[changelog](../CHANGELOG.md). What the roots export is the API: the names, their kinds and their declarations as the
reports show them.

### Errors

The error classes (`TradeStoryError`, `DrawingDocumentError`, `ChartStateError`, `ReplaySessionError`,
`StoryExportError`), their `path` and their `reason` are part of the API: test for them with `instanceof` and read those fields. The message is written
for people and may change in any version, so don't match its text.

- `path` names the field a document, command or stored session was refused for, as `document.drawings[2].anchors[0]`.
- `StoryExportError.reason` says why `exportStoryStill` or `exportStoryClip` could not make an export in this
  environment: `fonts` (a font the story uses is not loaded), `format` (a format the export is not made in),
  `canvas` (no canvas, or no 2D context), `image` (the browser could not encode the PNG) or `codec` (no H.264 encoder
  for the clip, or the encoder failed). A failure of the browser's own is kept as the error's `cause`. A new reason is
  an API change, listed in the changelog.
- An export stopped by its `signal` rejects with the signal's own `reason`, as the platform's APIs do: an `AbortError`
  `DOMException` unless the caller aborted with another value. It is not wrapped in a `StoryExportError`.
- A function given an argument outside what its doc comment allows throws an `Error` saying so. That is a mistake in
  the calling code, not a condition to handle, and its class is not part of the API.

### Shared values are frozen

Every object or array a package exports, such as `EMPTY_DRAWING_DOCUMENT`, the themes, `ENGLISH_CHART_WORDS`,
`REPLAY_BEHAVIOR`, `STORY_FORMATS` and the chrome tables, is frozen all the way down and typed read-only, so that no
caller can change it for every other. To change one, copy it: `{ ...darkTheme, ...blueOrangeDark }`. Functions that
take such a value accept a read-only one.

### Units

- Market time is `UnixSeconds`: whole seconds since 1970 in UTC.
- Bar intervals are in seconds, and a parameter that takes one says so in its name (`intervalSeconds`,
  `chartIntervalSeconds`).
- Play time is `PlayMs`: milliseconds from the start of a story's storyboard (0) to its end
  (`ReplayTimeline.duration`). A player's clock, a seek, a frame drawn and an exported still all measure it, and a
  parameter that takes it is named `playMs`. A length of play (a chapter's `playMs` and `holdMs`, a camera's
  `transitionMs`, a clip's `durationMs`) is in milliseconds too, its name ending in `Ms`.
- Positions and sizes on screen are in CSS pixels unless a name says otherwise.

### Known inconsistencies

These may change in a later minor version; each change will be listed in the changelog.

- `formatPrice(options, price)` takes its options first, while `priceChangeText(from, to, options)` (in the core's
  internal entry) takes them last.
- `readDrawing` checks one drawing and throws as the `parse*` functions (`parseDrawingDocument`, `parseTradeStory`,
  `parseReplaySession`) do, but is named `read*`.
- Functions that make something are named `create*` (`createCanvasViewport`), `build*` (`buildScene`) or `new*`
  (`newDrawingId`), with no rule between them.
- Some functions take positional booleans, whose meaning a call does not show: `barCloses(times, intervalSeconds,
  atNextOpen)` and `ReplayTimeline.positionAt(playMs, chapterSteps)`, for example.

Each entry's exports are recorded in a report under [`api/`](../api), which a test keeps in step with the code.
