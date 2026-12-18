# Testing in other browsers

What the test suites run in, and what they do not:

- **Chrome**, the Google Chrome installed on the machine: the pixel suite (`bun run pixels`: screenshots compared exactly with
  the stored baselines, and the browser tests of gestures, the player, the drawings, the exports and Chrome's
  accessibility tree), and the benchmark. The unit tests run in Bun, under happy-dom where they need a page.
- **Firefox and WebKit**, Playwright's own builds: the same pixel suite under a stated tolerance (below), the exports
  inside a worker, and WebKit at two device pixels to the CSS pixel.
- **The Android System WebView**: a check of loading, pixel density, touch gestures and replay that runs on a device or an
  emulator (below).
- **Touches** made by the browser itself, which scroll the page or cancel the pointer, only in Chrome
  (`touch.pw.ts`) and the Android WebView: no test can send them to Firefox or WebKit, where the pages get the pointer
  events a touch screen gives instead.
- **Separate checks** covered [VoiceOver in Safari](accessibility.md#voiceover-in-safari) on macOS and touch in
  Mobile Safari in the iOS 27.2 Simulator and on an iPhone. We haven't measured performance on a physical Android phone.

## Other browsers

`bun run pixels:browsers` runs every pixel test in Playwright's own Firefox and WebKit builds (install them once
with `bunx playwright install firefox webkit`). The pages, the server and every assertion are those of
`bun run pixels`, and screenshots are compared with the same Chrome baselines, which this command never writes: it
refuses `--update-snapshots`.

If Firefox exits with "Could not find profile folder" on macOS (as it can when the terminal was started by another app), give it a writable home folder: `mkdir -p /tmp/ffhome && CFFIXED_USER_HOME=/tmp/ffhome bun run pixels:browsers --project=firefox`. The pictures are the same.

Engines place and anti-alias text a little differently, so a screenshot is compared under a tolerance, set in
`packages/playground/pixel/playwright.browsers.config.ts`:

- A pixel counts as different when its color is more than 0.2 from the baseline's on Playwright's scale of 0 to 1.
  That ignores anti-aliasing and small color shifts (a line of `#A18CF2` in place of `#B18CF2` passes); Chrome's
  exact suite is the one that catches those.
- No pixel may differ, except in a screenshot the browser's project has an allowance for: the number of pixels it
  was measured to differ by, the same on every run. They are text one pixel higher or lower than Chrome puts it
  (WebKit moves all text drawn on its middle line, so nearly every screenshot has one there), and diagonal edges.
  A change that moves any more pixels fails: measured against `panes-day`, `scene-day-dark` and `chrome-ribbons`, a
  missing line series, a pane a few pixels taller, a series in the wrong color (blue drawn coral), price labels
  clipped by a narrower axis, a scene label one letter short and a trade flag one letter short all fail in both
  engines. A color of about the same lightness (the blue line drawn teal or violet) is within the color tolerance
  and passes here; Chrome's exact suite catches it.
- The story player's pictures are compared whole in Chrome alone: its result, caption and controls are HTML text up to
  68 pixels high, which each engine rasterizes its own way by thousands of pixels. Every engine compares the player's
  chart (`<name>-chart.png`, its decision card masked), under the same allowances.
- WebKit draws the font stack's `ui-monospace` in SF Mono, which Chrome and Firefox do not know; SF Mono is wider and
  widens the price axis, so in WebKit the pages are given Menlo first, as Chrome draws them (`pixelTest.ts`).

After a change that moves text in Chrome, update the baselines with `bun run pixels:update` and then the counts in
the allowances, from what `bun run pixels:browsers` reports.

A third project, `webkit-2x`, opens representative pages at two device pixels to the CSS pixel in WebKit with its
own fonts and checks only that each draws without an error and gives every chart canvas a backing store of twice its
CSS size. `worker.pw.ts` draws one frame with `renderFrame` on the page and inside a worker on an `OffscreenCanvas`
and requires the two to be identical in every engine. The one exception is Chrome, which keeps drawing a font
that a worker used before the font loaded in its fallback font, so a worker should load its fonts before it first draws.

## Checking in the Android WebView

`bun run android:check` runs the charts in the Android System WebView, the browser inside Android apps, on a phone
or an emulator. It is not part of `bun test` or `bun run pixels`, because it needs a device. It builds a
one-activity app holding a full-screen WebView (`packages/playground/android/shell/`, built by `buildShell.ts` with
the SDK's own tools, no Gradle; the package, its classes and its throwaway signing key go to the git-ignored
`android/build/`), installs it, maps the playground's port onto the device with `adb reverse`, and connects
Playwright to the WebView's DevTools socket. Then it checks, printing a PASS or FAIL line for each and exiting
non-zero if any fails:

- each pixel page loads with no console or page error, `devicePixelRatio` is the screen density over 160, and every
  canvas's backing store is its CSS size times that ratio, to the nearest pixel;
- through touch events: a one-finger drag pans by exactly its distance over the slot width, with no glide after a
  finger held still; a 3x pinch triples the slot width and keeps the bar under the fingers, and the reverse pinch
  restores the view; a pinch cannot zoom out past every bar; a vertical drag on the chart scrolls the page and does not
  move the chart, and with `touchPageScroll` off does neither; a vertical drag on the price axis stretches the scale and
  does not scroll; a held finger shows the crosshair, which follows it every way without the page scrolling and goes
  when it lifts; dragging a separator moves height between the two panes beside it; with a tool armed, a press and drag
  draws a line, a slow tap places a point and a pinch places nothing, none of them scrolling the page; a tap on a marker
  reports `itemClick` with the marker's id.
- in the embedded story player, tapping Play advances the replay and tapping Pause stops it.

It prints the WebView's user agent and device pixel ratio. An emulator draws without a graphics processor (the
check boots one with SwiftShader), so on an emulator it proves the charts are correct there, not that they are fast.

Prerequisites: the Android SDK with platform-tools, build-tools, a platform and, to boot an AVD, the emulator, found
at `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `~/Library/Android/sdk`, the newest build-tools and platform installed being
used; a JDK (17 or later) for `javac` and `keytool`, from `JAVA_HOME` or `PATH`. Anything missing stops the run with
a message saying what and how to get it.

```sh
bun run android:check                              # on the one device or emulator attached (ANDROID_SERIAL picks among several)
bun run android:check --avd <avd-name>             # boots that AVD headless for the run, unless it is already running
```

It stops an emulator it booted, the shell app, and removes the port mappings it added, on failure and Control-C
too; an emulator that was already running is left running.
