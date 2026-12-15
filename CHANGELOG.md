# Changelog

Every change to what the packages export or do is listed here, in the format of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Until 1.0, a minor version may change or remove exports,
and each such change is listed here (see [docs/api.md](docs/api.md)).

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
