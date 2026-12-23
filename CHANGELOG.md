# Changelog

Every change to what the packages export or do is listed here, in the format of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Until 1.0, a minor version may change or remove exports,
and each such change is listed here (see [docs/api.md](docs/api.md)).

## 0.6.1 - 2026-12-23

### Added

- An exit may be at a price of 0, for an instrument that expired worthless, such as an option or a warrant. A long that
  exits there results in −100% and a short in +100%. The entry, scale-ins, partial exits and stops still need a price
  above 0. A story shared with indexed prices takes an exit at exactly 0 however far below its bar it is, and a
  `{ price }` in a story's text may be 0.

### Fixed

- The price axis of a trade story, in the player and in exported images and clips, has no labels below 0 unless a bar
  shown is below 0.

- A trade story takes an execution exactly at the end of a bar that no bar directly follows, such as an exit filled at
  the session's close. `parseTradeStory` refused it as not inside any bar. The execution is on the bar that ends and
  shows once that bar has closed. One at the shared edge of two bars stays on the later bar. Evidence, signals and
  decisions still have to fall inside a bar.

## 0.6.0 - 2026-12-22

### Added

- Nine drawing tools, which makes twenty: extended line, horizontal ray, arrow, polyline, ellipse, regression channel,
  Andrews pitchfork, Fibonacci extension and text note. `DrawingTool` and `Drawing` have a member for each, and the new
  option types are `ExtendedLineOptions`, `HorizontalRayOptions`, `ArrowOptions`, `PolylineOptions`, `EllipseOptions`,
  `RegressionChannelOptions`, `PitchforkOptions` and `TextNoteOptions`. See [Drawings](docs/drawings.md).
- A polyline takes up to 500 points. A double click, Enter, or a click or tap on its last point finishes it.
- A regression channel fits its line and bands to the bars the chart holds, so in a replay it never uses a bar after the
  cursor.
- `finishPolyline()` on a chart's drawings (`ChartDrawings`) finishes the polyline being placed, for a button of your own.
- `DrawingView.space` takes the pane whose coordinates to give, and gives the selected drawing's without one, as before.
- The toolbar has buttons for a regression channel's deviations and a text note's size.
- `<DrawingManager>` takes `paneName`, the heading of each pane's drawings, for panes whose ids are not names.
- `chartCommandSchema()` in `@tapeplot/core` gives the JSON Schema (draft 2020-12) of every chart command and action, with
  a description of each field, to generate a form, a client or a remote control from. `chartCommandToolSchema()` gives it
  in the shape a tool for an AI agent needs. Both take a list of command types to describe only some.
  `JsonSchema`, `ChartCommandToolSchema` and `ChartCommandType` are their types. An app that imports neither function
  carries none of it. See [A schema for agents and remote controls](docs/editor.md#a-schema-for-agents-and-remote-controls).
- `@tapeplot/react-native` shows charts and trade-story replays in a React Native app, with native controls, companion
  charts and blind play ([React Native](docs/react-native.md)). It is in the repository but not on npm: releases leave
  it out for now.

Drawings saved by 0.5 load unchanged and the document stays version 1. Readers of 0.5 and earlier refuse a whole document
that holds one of the new tools, with an error that names it. Upgrade every reader before saving them.

### Changed

- The rail at the left ends above the time axis, with the floating toolbar too, and its tools scroll when the chart is
  too short for all the buttons. A shade shows that there is more past an edge. Magnet, keep drawing, hide all and remove
  all do not scroll: they stay in view under the tools, or beside them in a short chart. Beside docked controls, a rail
  along the top is one row whose tools scroll sideways instead of wrapping.
- `drawingToolAllowed` returns false for a regression channel on an indicator pane, as for position and anchored VWAP.
- `DrawingTextEditRequest`, `<CalloutEditor>` and the toolbar's Edit text serve text notes as well as callouts.
- Code that switches over every `DrawingTool`, or keeps a `Record<DrawingTool, ...>`, needs the nine new tools.

### Fixed

- The selected drawing's toolbar is hidden while a tool is armed. The floating one covered part of the chart, and a click
  there did not place the point.
- A drawing or a pan ends where the finger or the mouse was released, even when the browser reported no movement there
  first. Drawings could end short in an Android WebView with slow frames.

## 0.5.0 - 2026-12-19

### Added

- `<DrawingManager>` and `DrawingManagerProps` in `@tapeplot/react` list drawings by pane, including hidden ones.
  Select, lock, hide, reorder or delete a drawing and undo or redo with the chart's own history.
- `DrawingEditor.commandDocument` gives controls the document the next command will use, including pending edits
  when a host controls the chart.
- `BarStyle` adds hollow candles and OHLC bars alongside the default filled candles. Set `behavior.barStyle` on a
  viewport or React chart, or `Frame.barStyle` when rendering a frame. A saved chart uses `ChartLayout.barStyle`
  and the undoable `setBarStyle` command.
- Draw on named indicator panes with `addPane(weight, id)`, `<Pane id>`, or a saved layout's pane ids.
  `DrawingPane`, `DrawingSpace` and `createDrawing` support the stable addresses made by `indicatorPane(id)`.
  `drawingToolAllowed` identifies the two price-only tools, position and anchored VWAP.
- `PaneContents.drawingPane` identifies the pane for renderers. `FrameDrawings` accepts additional `PaneDrawings`
  so one frame can show drawings on multiple scales.

Existing price drawings and layouts keep their version 1 JSON. Readers before 0.5 cannot load a document containing
an indicator drawing or a layout using a new bar style.

### Changed

- Placement and measuring gestures remember their pane. `DrawingEditor.shownDrawings(space)` returns drawings
  for that pane. Switching owners clears the selection and any unfinished gesture or text edit.
- Hiding a drawing clears its selection. Locking or hiding one during a drag discards the unfinished change.
- The docked toolbar waits for a visible drawing before offering Duplicate and Edit text. Other controls remain
  available while bars load or an indicator pane is absent. When the toolbar would block a drawing near the bottom
  of the chart, it moves to the top if there is room.

### Fixed

- Drawing labels keep their own font measurements when the axes use the same canvas between frames.
- Resizing a chart past the docking threshold no longer triggers a resize observer loop warning.

## 0.4.1 - 2026-12-17

### Fixed

- A replay decision inside a bar now uses the actual close times of the finer bars. Missing minutes could previously
  show a later price during blind play. If no reliable price has arrived, the chart keeps the last closed bar.
  Blind play is unavailable if there is no price yet.

## 0.4.0 - 2026-12-16

### Added

- **Saved charts**: `ChartEditor` holds a chart's panes, studies, drawings and view as plain JSON, to save and open again.
  `parseChartState`, `parseChartLayout` and `parseChartView` read it back and throw a `ChartStateError` that names the
  first wrong field. See [Saved charts and commands](docs/editor.md).
- **Commands**: every change to a layout or a drawing is a JSON command for `ChartEditor.dispatch`, with one undo history
  for both. `parseChartCommand` checks one on its own. Actions move the view, select a drawing, arm a tool and show the
  crosshair.
- **Study values**: `pendingStudies` lists the studies that need values, `setStudyData` gives them and refuses ones
  worked out for settings that have since changed, and `setStudyValue` changes one bar. `clearStudyData` forgets them all
  when the bars are replaced.
- `bindChart` in `@tapeplot/web` draws an editor on a viewport, and `<EditorChart>`, `<EditorPane>`, `useChartEditor` and
  `useEditorState` do in React. `<Chart>` is unchanged.
- `CanvasViewportHandle` gains `showsAll()` and `slotCount()`.
- `DrawingEditor.setOwner` hands a chart's drawing document and history to something larger (`DrawingOwner`).

### Changed

- `PaneResize` has a new field, `done`. `paneResize` is reported once more when a separator's drag ends, with `done` true.

### Fixed

- A line that is flat but for rounding, such as 100 and 100.00000000000003, froze the page. It is now drawn as a flat line
  is, and a price scale too narrow or too wide for a double to label has no labels.
- `setVisibleRange` and `fitAll` end a glide under way. A view set just after a flick was carried away by it.

## 0.3.0 - 2026-12-15

### Added

- **Touch**: `ViewportBehavior` gains `touchPageScroll`, on by default. A finger's swipe up or down over a chart scrolls
  the page; a sideways one pans, two fingers pinch, and a finger held still shows the crosshair, which then follows it
  every way. Drags from a price axis, a separator or the selected drawing stay the chart's.
- **Drawings**: a press and drag with a finger draws a line, and a tap of any length places a point. The chart takes
  every touch while a tool is armed. `FingerPlacement` is the finger's part of the `placing` gesture.
- **Drawings**: a magnifier over the finger while it places a point or drags a handle. It is on the screen only, never
  in `captureFrame()` or an export.
- **Drawing on phones**: the selected drawing's toolbar has a `docked` layout: one row of finger-sized buttons along the
  bottom of the chart, with the drawing's look in a panel that Style opens, and Done to finish. `layout` on
  `<DrawingTools>` and `<DrawingToolbar>` is `'auto'`, `'floating'` or `'docked'` (`DrawingToolbarLayout`).
- `<DrawingPrompt>`: one line that says how to place an armed tool's next point, with a Cancel button. `<DrawingTools>`
  shows it where the layout is docked; `prompt={false}` leaves it out.
- `DRAWING_CHROME` gains `dockedButton`, `dockedBelow` and `dockedFontSize`.

### Changed

- **Touch**: a chart no longer takes a finger's swipe up or down, and a one-finger drag no longer moves a price scale set
  by hand up or down. Set `touchPageScroll: false` for both as they were.
- **Drawings**: with a tool armed, a one-finger drag draws instead of panning the chart; two fingers still pan and zoom.
- **Drawings**: a finger or pen held still on a drawing it has taken, or while a tool is armed, no longer turns into the
  crosshair, so a slow drag moves the drawing.
- `Gesture`'s `placing` kind has a new field, `finger`; `points` are still the points placed for good.
- The layout is `'auto'` by default, so the toolbar is now docked where the primary pointer is a finger or the chart is
  narrower than 480 pixels. `layout="floating"` keeps the bar by the drawing everywhere.
- The floating toolbar ends with a Close button, and Escape in the toolbar closes it. The chart has the keyboard's focus
  after Close, Done or Delete.
- The drawing controls show their hover colors only where the primary pointer can hover, so a tapped button does not stay
  lit.
- The text of `DRAWING_CONTROLS_STYLE` changed. If your Content-Security-Policy allows it by hash, work the hash out again.

## 0.2.0 - 2026-12-15

### Changed

- **Trade stories**: the default storyboard holds long enough to read what a chapter ends on. A decision card known only
  at the signal bar's close showed for 0.6 seconds; it now shows for up to 5. Typical replays and clips are several
  seconds longer. `STORYBOARD` gains `readMsPerCharacter`, `captionReadMs` and `cardReadMs`, and its `setupPauseMs` is 1500.
- **Blind play**: a blind replay ends as it reaches the decision, without the hold that follows it; the ordinary replay
  carries on into that hold, with the decision card up.

## 0.1.0 - 2026-12-15

First public release.

### Added

- **Charts**: candles, line, area, histogram and range series, levels, stacked panes, and linear, log and percent
  price scales on a Canvas 2D context (`createCanvasViewport`), with linked charts (`linkCharts`).
- **Themes**: a dark and a light theme, and blue-orange presets for red-green color blindness.
- **React**: `<Chart>` with pane, series and level components, live data feeds, hooks, legend chips and a readout tape.
- **Drawings**: eleven drawing tools, saved as a JSON document (`parseDrawingDocument`), with undo and redo, and
  `<DrawingTools>` in React.
- **Trade stories**: a JSON format for a trade and its market (`parseTradeStory`), replayed without look-ahead by
  `<StoryPlayer>`, with companion charts and replay sessions.
- **Sharing and blind play**: `shareStory` for links, and `<StoryPlayer blind>` for a quiz up to the decision.
- **Export**: PNG stills (`exportStoryStill`) and H.264 MP4 clips (`exportStoryClip`), on the page or in a worker.
- **Content Security Policy**: `DRAWING_CONTROLS_STYLE` and a `nonce` prop for the drawing controls' one `<style>`
  element.
- **Accessibility**: an accessible name, a description and keyboard read-out for every chart, with replaceable words
  (`ENGLISH_CHART_WORDS`).
- **Session calendars**: US equities, CME Globex, always open, and `weeklySessions` for your own.
