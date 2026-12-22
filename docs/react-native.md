# React Native

`@tapeplot/react-native` shows Tapeplot charts and trade-story replays in an iOS or Android app, with native controls
around them. It is not on npm yet: a release leaves it out until the maintainers decide otherwise (see
[Packages held back](releasing.md#packages-held-back)). Until then, use it from a checkout, as the example app in
[`examples-native`](../examples-native/README.md) does.

There is no second renderer. A `TapeplotCanvas` holds a WebView with one page that comes inside the package: the canvas
renderer of `@tapeplot/web`, with nothing around the chart. The app drives it through a `TapeplotSession`, with the same
[chart commands](editor.md), chart state and [trade stories](replay.md) as on the web. The buttons, sheets, scrubber and
words are React Native views.

## Installing

The package needs `react` 19.2, `react-native` 0.85 and `react-native-webview` 14 or later, which your app provides.
It has no native code of its own, and it asks for no other module: haptics and Android's share sheet are callbacks you
may give it. `react-native-webview` does have native code, so an Expo app needs a build that includes it.

## A chart

<!-- quoted from: examples-native/src/chartScreen.tsx -->

```tsx
            <DrawingToolbar session={session} />
            <TapeplotChart
                session={session}
                bars={bars}
                barIntervalSeconds={INTERVAL}
                timeZone="America/New_York"
                instrument="DEMO"
                interval="5 minute"
                onPendingStudies={fillStudies}
                onError={showError}
                style={{ flex: 1 }}
            />
```

`TapeplotChart` opens a chart with its props. A new `bars` array replaces the bars, and changing the interval, the time
zone, a label or `state` opens the chart again. Give it a `session` to drive it from outside; without one it has its
own.

- **Live bars**: `session.updateBar(bar)` adds a bar or changes the newest one. It renders nothing in React. Bars that
  come within 16 ms of each other cross to the page together.
- **Commands**: `session.dispatch(command)` takes every [chart command and action](editor.md), such as `addStudy`,
  `armTool` and `undo`.
- **Studies**: Tapeplot computes none. `onPendingStudies` says which studies need values, and `session.setStudyData`
  gives them:

<!-- quoted from: examples-native/src/studies.ts -->

```ts
/** Works out every value of the studies the chart asks about. */
export function fillStudies(studies: readonly Study[], session: TapeplotSession): void {
    for (const study of studies) {
        const outputs: StudyOutputs = { value: sourceOf(study).all(session.bars()) };
        session.watch(session.setStudyData(study, outputs));
    }
}
```

- **Saving**: `onStateChange` is called with the chart's state after its layout or drawings change. Pass a saved state
  as `state` to open the chart as it was.
- **Reading**: `useTapeplotSnapshot(session)` keeps a component up to date with the layout, the undo history, the armed
  tool and the selection.

### Drawing

`DrawingToolbar` is one row above or below the chart. It opens a sheet of the twenty [drawing tools](drawings.md), and has
undo and redo. While a tool is armed, the row says what to touch next and puts the tool down.

- **Polyline**: tap each point, then press Finish, or tap the last point again.
- **The selected drawing**: Style opens a sheet with its color, line width and dash, the options its tool has, and its
  lock, the same as on the web toolbar. Copy and Delete are beside it.
- **Text**: a callout or a text note asks for its text as it is placed. Edit text opens it again.
- **Panes**: a tool draws on the pane it is first touched on. Position, anchored VWAP and the regression channel need
  price bars, so they place nothing on an indicator pane.

`tools` limits the sheet to the tools you name. `DrawingSheet` and `DrawingStyleSheet` are the two sheets alone, for
buttons of your own. `session.finishPolyline()`, `session.editText()`, `session.duplicateSelection()` and
`session.removeSelection()` do what the buttons do, and `snapshot().chart.placed` counts the points placed so far.

## A replay

<!-- quoted from: examples-native/src/replayScreen.tsx -->

```tsx
        <StoryPlayer
            session={session}
            story={story}
            blind={blind}
            onMark={() => {
                Haptics.selectionAsync().catch(showError);
            }}
            onError={showError}
            style={{ flex: 1 }}
        >
```

`StoryPlayer` plays a [trade story](replay.md): the result in large type, the chart, the chapter's caption and decision,
and the controls (play and pause, a bar back and forward, the speed, and a scrubber with a mark at each chapter).
`onMark` is called as a finger carries the scrubber over a mark; play a haptic tick there. The player follows the
device's setting for reduced motion unless you give `reducedMotion`.

On Android, the scrubber's track ends short of the screen's edges, so that a drag from the thumb at either end scrubs
and does not go back. It keeps the thumb's touch area 40 points from each edge, the widest strip a person can give the
back gesture. A margin you give the player counts toward that, so one that already holds the scrubber clear costs it
nothing. React Native cannot tell whether the device uses gestures or buttons, so the scrubber does this on every
Android device. On iOS it uses its whole width.

### Playing a story blind

With `blind`, the player hides the trade and plays up to the moment it was decided. It then asks for the viewer's call
(long, short or pass) and plays on, with the call beside the result. These are the web player's own
[rules](sharing.md#playing-a-story-blind), run by the same code: what is hidden, where it stops, and which stories
cannot be played blind.

- `onCall(call)` reports the call, and `onCall(null)` that the viewer chose to play it blind again. Nothing is stored.
- A story that cannot be played blind is refused in words, with nothing else shown. `blindFallback="play"` plays it as
  usual.
- With a session of your own, `session.openStory(story, { blind: true })` opens it, `session.makeCall(call)` makes the
  call, and `session.replayBlind()` starts again. `snapshot().replay.blind` says where it stands. `openStory` rejects
  with a `StoryBlindError` for a story that cannot be played blind.

Until the call, the page tells the app only what the replay has come to. The snapshot, the captions, the chart's
description and a picture of the screen hold nothing of the trade and nothing after the cursor, and a chapter's title is
empty until it is reached. A composed picture (`picture('portrait')`) shows the trade, so it is refused until then. The
length of the blind part is known, as the scrubber needs it. The story itself is in your app, which gave it to the
player: blind play is a courtesy to the viewer, not a secret.

### Companions

A story's [companions](replay.md#companions) are drawn under its chart, on the same clock and with the same crosshair:
side by side when each has 280 points, else in a stack. Where they would leave the story's chart too little height, none
is drawn. A button beside the speed shows and hides them. `companionsShown` and `onCompanionsShownChange` control it,
and `companionBars` sets how many bars each shows. The chart's description covers them too, and `session.picture()`
shows them; the composed stills do not, as on the web.

### Its parts

`StoryResult`, `StoryCaption`, `StoryControls` and `StoryScrubber` are the same parts on their own, for a layout of
yours around a `TapeplotCanvas`.

## Opening without a wait

Loading the page takes most of the time a first chart needs (see [What it costs](#what-it-costs)). Mount a
`TapeplotCanvas` before you need it, and its page loads with nothing open:

- `const session = useTapeplotSession()` makes a session that ends with the component.
- `<TapeplotCanvas session={session} />` holds its page.
- `session.openChart(options)` or `session.openStory(story)` then opens at once, and opening another replaces it on the
  same page. `session.close()` leaves the page loaded.

A WebView belongs to the view that holds it. If that view goes and another shows the session, a new page loads and is
given the chart again. So keep the canvas mounted, and change what is around it.

## Gestures in a list

A sideways pan and a pinch are the chart's. A vertical swipe that starts on it scrolls the list around it, as on the
web (`behavior.touchPageScroll`). With a drawing tool armed, every touch is the chart's.

On Android the canvas keeps the list from taking the chart's touches. On iOS, turn the list's scrolling off while a
touch is the chart's, or a pan that wanders up can move both. This works on both platforms:

<!-- quoted from: examples-native/src/listScreen.tsx -->

```tsx
        <ScrollView scrollEnabled={!touching} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
```

with `onTouching={setTouching}` on the chart. `keyboardShouldPersistTaps` lets the first tap on the callout editor's
buttons through.

## Pictures and sharing

`session.picture()` resolves with a PNG of the chart as it is drawn, in base64, with its size and a description. For a
replay, `session.picture('portrait')` and the other [export formats](exporting.md) make the composed still. That still
needs the story's fonts; Tapeplot ships none, so give the page yours first with `session.setFonts`.

`sharePicture(picture, { title })` opens the share sheet. React Native's own sheet cannot share a picture on Android, so
there you give it a `share` that writes the file, for example with `expo-file-system` and `expo-sharing`:

<!-- quoted from: examples-native/src/share.ts -->

```ts
async function shareFile(picture: ChartPicture, title: string): Promise<void> {
    const file = new File(Paths.cache, 'chart.png');
    await file.write(picture.base64, { encoding: 'base64' });
    await Sharing.shareAsync(file.uri, { mimeType: 'image/png', dialogTitle: title });
}
```

Without one, `sharePicture` rejects on Android and says so. MP4 clips are not available here.

## Theme, text size and safe areas

`theme` is `dark`, `light`, `system` (the default, which follows the device) or a [theme](look.md) of your own. The
native controls wear the same colors.

The chart's text follows the device's font size, up to 1.6 times; `maxTextScale` changes the limit and `textScale` sets
the size outright. Everything on the chart grows together, so larger text leaves room for fewer bars.

`insets` keeps the chart out of the safe area of a screen it fills. The background still reaches the edges.

## Errors

- A method that returns a promise rejects with what went wrong in the page: a `ChartPageError` whose `name` is the
  library's error, such as `ChartStateError` or `TradeStoryError`.
- It rejects with a `ChartPageLostError` when the page went away before it answered. Whether the request was carried out
  is then unknown. Opening a chart or a story, and `setBars`, wait for the next page instead.
- An opening that another one replaced rejects with a `ChartClosedError`.
- What no promise reports, such as a live bar the chart refused, goes to `onError`. While nobody listens, the error is
  thrown to the platform's own handler.
- `session.watch(promise)` sends a promise's failure to `onError`, for a call nobody waits for. It leaves out a page
  that went away and a replaced opening, which are not failures of yours.

## When the system ends the page

iOS and Android may end a WebView's process at any time, most often while the app is in the background. The session then
loads a new page and opens what was there: the bars with every live one since, the layout, the drawings, the view, the
fonts and the look, or the replay at the time and speed it had, still blind or with the call that was made.
`snapshot().status` is `restoring` meanwhile.

- Studies are pending again, so `onPendingStudies` asks for their values.
- The undo history and an unfinished drawing are lost.
- A page that goes away four times within a minute is not loaded again: the status is `failed` and `onError` is told.
  `session.reload()` tries again.

While the app is in the background, a replay stops and live bars wait. Both go on when it returns. A page that does not
answer within five seconds of the return is taken for dead and replaced.

A session made by `useTapeplotSession`, or by a component, ends when that component unmounts. It then holds no bars, and
its WebView is gone. End one you made with `new TapeplotSession()` yourself, with `dispose()`.

## Security

The page works with no network, and it can reach none:

- Its Content-Security-Policy starts from `default-src 'none'`, and allows the page's one script and one style sheet by
  their hash. It may load no address, frame, font file or image.
- The WebView opens no other address, has no file access, storage or cookies, and opens no window.
- The app never sends it script. Every message is data with a protocol version, read field by field on both sides. A
  message with an unknown field, a wrong type or another version is refused with an error.
- `debuggable` lets the developer tools look in. Leave it off in a release.

## Screen readers

The chart is one element, an image to VoiceOver and TalkBack, read as your `accessibilityLabel` followed by the chart's
[description](accessibility.md) of what is in view. The page inside is hidden from them, so nothing is read twice. The
description is brought up to date shortly after the chart changes. Reading bar by bar with keys, as on the web, is not
available, so `behavior.keyboard` is off unless you turn it on.

Every control has a name and is at least 44 points on each side. The scrubber is an adjustable control that goes from
chapter to chapter.

## What it costs

The module holds the page, so it is large: 528 KiB, or 490 KiB minified (161 KiB gzipped).

Bars cross the bridge as two lists of numbers, with times as differences, which takes 38% of the text of JSON objects
(3.1 MiB against 8.2 MiB for 100,000 bars). Long messages go in parts of 256 Ki characters. The compact form saves
memory and copying, not time spent on JSON.

The example app's Cost screen measured these in release builds, on a simulator and an emulator on one Mac. No phone was
measured. Expect a phone to differ.

| Median of 5                                 | iOS Simulator (iPhone 17, iOS 27.3) | Android emulator (API 37) |
| ------------------------------------------- | ----------------------------------- | ------------------------- |
| New page, until a chart of 500 bars is open | 1,480 ms                            | 198 ms                    |
| The same on a page already loaded           | 3.9 ms                              | 28 ms                     |
| Replace 1,000 bars                          | 1.8 ms                              | 22 ms                     |
| Replace 10,000 bars                         | 8.2 ms                              | 65 ms                     |
| Replace 100,000 bars                        | 82 ms                               | 309 ms                    |
| The smallest request and its answer         | 0.3 ms                              | 23 ms                     |

A replacement is timed from the call until the page has the bars, before it draws them.

## What it does not do

- The drawing manager and MP4 clips are only in the web and React packages.
- The chart takes the whole page. Panes come from the chart's layout, not from React children.
- `StoryPlayer` stacks its parts, so on a phone held sideways they are taller than the screen. For that layout, put its
  parts beside a `TapeplotCanvas`, or the player in a scroll view with a height of its own.
- Text on the chart is drawn by the WebView, so it uses the system's fonts until you give it others with `setFonts`.
