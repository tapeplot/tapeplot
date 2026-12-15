# Playing a story

`<StoryPlayer>` (`@tapeplot/react`) plays a trade story bar by bar. This page covers the player's props and keys,
replay sessions, the default storyboard, and the `@tapeplot/web` pieces underneath for playing a story without React.
The story's fields are in [Trade story format](replay.md), and what a replay may show at each moment is in
[How replay avoids look-ahead](look-ahead.md).

## The player

`<StoryPlayer story={story} theme={darkTheme} />` plays a `TradeStory` or a `PreparedStory`. It shows:

- the result above the chart, in Space Grotesk 700 at 68px: "Flat" before the entry, the percent while the trade is
  held, and the final result from the exit. Beside it are P&L (in a private story), R, MAE, MFE and the time held.
- the chapter's numbered caption under the chart.
- a strip with play and pause, a chip for each chapter, a slider and the clock.

Tapeplot loads no fonts. If you want Space Grotesk, load it yourself; otherwise the player falls back to the system's
sans-serif (`STORY_FONT_FAMILY`). See [Fonts](look.md#fonts).

### Layouts

`layout` is one of:

- `full` (the default): everything above. Its chapter chips stay on one line, so it needs a box at least as wide as
  they are: about 500 pixels for the default storyboard's six chapters, more for more or longer chapters. In a
  narrower box the chips run past the right edge.
- `embedded`: 800 by 500, with play, the slider, the clock and captions, and no chips. When the transport row gets too
  narrow, the slider shrinks and the clock shows only the time played, so the controls stay on one line down to a
  phone's width. Use it for narrow boxes.
- `preview`: 1200 by 630, a still of the end for sharing. It shows the result, the fills, the chart, the story's
  `summary` and your `attribution`, and no controls.

Lower panes take the same share of the chart in every layout. Each has a title chip at its top-left corner with its
title and its first series' value.

The decision card stands beside its evidence, in whichever pane that is. A card may not fit over the chart: it may be
wider or taller than its pane, or cover more than `STORY_CHROME.cardMaxShare` of it. Then it is docked between the
chart and the caption instead, and the chart gives up the height. The dock shows the card's kind and label, then as
much of the detail and lines as fits. A screen reader always reads the whole card.

### Clock and control

The player can run three ways:

- **On its own clock** (the default). `autoPlay` starts it.
- **On a shared driver.** `driver` plays it on a `ReplayDriver` that you own, which any number of players can share.
  The clock is then yours, so `autoPlay` and `reducedMotion` do nothing; call `driver.play()` and
  `driver.setReducedMotion()` instead.
- **Controlled.** `time` (and `playing`) set what it shows, and its controls call `onSeek` and `onPlayingChange`.

`onFrame` reports each `StoryFrame`. `reducedMotion` overrides the page's `prefers-reduced-motion` setting. With a
controlled time, it says whether your clock steps by chapters.

### Speed

A control after the clock cycles through 0.5×, 1×, 2× and 4× (`STORY_SPEEDS`).

- Without `speed`, the player keeps its own speed. On its own clock, the speed carries over to the next story. On a
  shared driver, the driver's speed is used, so every player on it plays at that speed.
- With `speed`, the speed is yours: the clock plays at it, and the control and keys only call `onSpeedChange`.
- With a controlled `time`, you play the time, so the speed only shows on the control and is reported.

Reduced motion still steps chapter by chapter, at the chosen speed. The live region announces each change ("Speed
2×").

### Companions

A story's `companions` are shown as small charts under the story's chart:

- In `full`, they form a row of 180-pixel charts, each with a title chip naming its instrument and interval. They stack
  in a column when each would get less than 280 pixels. The player grows by their height.
- In `embedded`, they show only when the chart area is tall enough for the story's chart to keep 240 pixels above a
  140-pixel row, and each companion gets 280 pixels. That is not the case at the layout's own 800 by 500, but it is
  if you make the player taller.
- In `preview`, they are never shown.

The crosshair follows the time across the story's chart and its companions. A control after the speed shows and hides
them. `companionsShown` and `onCompanionsShownChange` control it (shown by default), and `companionBars` sets how many
bars each shows.

### Keys

With the player or anything in it focused:

| Key         | Does                                                                              |
| ----------- | --------------------------------------------------------------------------------- |
| Space, K    | Play or pause                                                                     |
| Left, Right | Step a bar back or forward, and pause                                             |
| Shift+Left  | Go to the start of the chapter, or of the one before if within 0.8 s of its start |
| Shift+Right | Go to the next chapter                                                            |
| Home, End   | Go to the start or the end                                                        |
| 1 to 9      | Go to that chapter                                                                |
| `>`, `<`    | Play faster or slower, from 0.5× to 4×                                            |

The player stops the page from acting on a key only when it answers that key, so the page never scrolls under it. It
ignores Up and Down, digits past its chapters, and keys with Alt, Control or Command. Space and Enter on a focused
button press that button once.

### Accessibility

The player is a region named after the instrument. The controls are named buttons, and the current chapter's chip has
`aria-current`. The slider has a label and announces the time and chapter. Focus rings show for the keyboard only. A
polite live region announces each new chapter and its caption when it is told, never each bar. Every text reads at
4.5:1 or better in both themes and the blue-orange presets.

The header wraps between its items, never inside one, and a strategy name too long for its line is cut with an
ellipsis (its full text is in its title). The player takes no part in the page's scroll anchoring, so a caption that
changes height moves nothing.

## Replay sessions

A `ReplaySession` (`@tapeplot/core`) records where a replay stands, so that you can save it and open the replay there
later: `{ version: 1, time, speed }`.

- `time` is the market time at the replay's cursor, in whole Unix seconds (rounded down). Because it is market time,
  a session still applies when the story is made again with another storyboard.
- `speed` is from `REPLAY_SESSION_SPEED.min` to `.max` (0.001 to 1000). That is far beyond the player's 0.5 to 4, so
  a value outside it means the stored value is corrupt.

Three functions work with sessions:

- `parseReplaySession(value)` checks a stored value and returns it. Otherwise it throws a `ReplaySessionError` naming
  the field, such as `session.speed must be from 0.001 to 1000, got 0`. It refuses any version but 1 and any other
  field.
- `replaySession(prepared, playMs, speed)` is the session at a play time (a `PlayMs`, milliseconds from the start of
  the storyboard). It throws for a speed outside `REPLAY_SESSION_SPEED`.
- `restoreReplaySession(prepared, session)` gives `{ applies: true, time, speed }`, where `time` is the earliest play
  time at which the cursor stands at the session's time. For a time outside what the story plays, it gives
  `{ applies: false, reason: 'before' | 'after', first, last }`; it never moves the session to the nearest end.

The player stores nothing itself:

- `initialSession` opens the player's own clock, paused, at the session's time and speed (`autoPlay` is ignored). It
  applies on mount and for each new story. A session that does not apply throws, so check a stored one with
  `restoreReplaySession` first. With a controlled `speed`, the session's speed goes to `onSpeedChange`.
- With a shared `driver` or a controlled `time`, the clock is yours, and the player refuses a session. Restore your
  clock with `restoreReplaySession`, then `driver.seek` and `driver.setSpeed`. A preview refuses a session too.
- `onSession` receives the session whenever the replay comes to rest or is changed by anything but time passing:
  pause, end, seek, step or speed. While playing, it is called at most every 2 seconds, so a tab closed mid-play loses
  at most that. It is also called on unmount and on the page's `pagehide`, if the session changed since the last call.
  It is never called with the session the player opened on, nor in a preview.
- A story's sessions go only to the `onSession` given with that story. If the player gets another story and another
  callback in one render, it reports the last session of the old story to the old callback.

<!-- example: examples/guides/replay-session.tsx -->

```tsx
import { parseReplaySession, restoreReplaySession, type PreparedStory, type ReplaySession } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Where the viewer left this story, if it was saved and still applies to it. */
function savedSession(prepared: PreparedStory, key: string): ReplaySession | undefined {
    const stored = localStorage.getItem(key);
    if (stored === null) return undefined;
    // Throws a ReplaySessionError naming the field when the stored value is not a session.
    const session = parseReplaySession(JSON.parse(stored));
    return restoreReplaySession(prepared, session).applies ? session : undefined;
}

/** A player that opens where the viewer left the story, and saves where it stands as it plays. */
export function ResumingPlayer({ prepared, storageKey }: { prepared: PreparedStory; storageKey: string }): ReactNode {
    const opening = savedSession(prepared, storageKey);
    return (
        <StoryPlayer
            story={prepared}
            theme={darkTheme}
            {...(opening ? { initialSession: opening } : {})}
            onSession={(session) => localStorage.setItem(storageKey, JSON.stringify(session))}
        />
    );
}
```

## The default storyboard

A story without a `storyboard` is told in chapters made from the trade by `defaultStoryboard`:

| Chapter   | Plays                                                                                |
| --------- | ------------------------------------------------------------------------------------ |
| `setup`   | The bars before the signal: the setup range if the story has one, else up to 20 bars |
| `signal`  | The signal bar                                                                       |
| `wait`    | "Until entry": the bars between the signal and the entry bar, when there are any     |
| `entry`   | The entry bar                                                                        |
| `holding` | The bars while the trade is held                                                     |
| `exit`    | The exit bar                                                                         |
| `after`   | Up to 20 bars after the exit                                                         |

Empty chapters are left out. An open trade's holding chapter runs to the last bar, with no exit or after chapter.
When two events fall on one bar, one chapter tells both: "Entry and exit", "Signal and entry", or "Signal, entry and
exit". A typical trade plays in about 25 to 30 seconds. `STORYBOARD` holds the timings and the camera's settings.

**The signal.** The signal bar is the bar before the entry, unless the story's `signal` names another. A decision made
while its bar was forming (`decidedAt`) stops the signal chapter there, so the bar is never shown complete at the
decision. `signal: null` plays no signal chapter, and the setup runs to the entry.

**Context.** Every bar before the setup is context: closed and on screen when the replay opens, but never played. Only
a trade entered on the first or second bar opens on an empty chart. Time 0 is the start of the first chapter, which is
where the slider's zero and Home go.

**The camera** shows 60 bars, with 10 empty slots to the right of the cursor, and reaches back to 8 bars before the
setup. It glides between chapters. It never shows empty slots before the first bar; with fewer bars than its span, the
bars widen to fill the pane.

**Captions and spotlights.** `prepareStory` writes each chapter's caption from the story: the range, the strategy and
its rules, the entry and stop, the exit rule and price. It sets each spotlight (the setup range, the rules, the entry
and stop, the exit) and the signal's decision card. Then it applies what the story's `defaultChapters` say. The signal
chapter lights every rule known by the start of the entry bar, including rule series. So a rule such as "close above
EMA 21" lights its line and its reading without any storyboard of your own. Each chapter's number is drawn beside the
last bar closed when it starts, wherever it covers nothing else.

**Time to read.** A caption made from the story shows once its chapter's bars have closed, and a decision card once its
evidence is known, which for a signal is often the moment the chapter ends. So a chapter that ends on something new to
read holds longer: 45 ms a character, up to 2.5 seconds for a caption, or up to 5 seconds with a card, counting the time
the card was already up. The setup holds for 1.5 seconds in every story, so a blind replay's length tells nothing. A
chapter of your own `storyboard` holds for its `pauseMs`.

## `StoryChart` and `ReplayDriver`

Without React, `@tapeplot/web` plays a story on a viewport you made with `createCanvasViewport`.

`new StoryChart(viewport, prepared, theme)` draws a prepared story at a play time. `show(playMs)` returns a `StoryFrame` with the frame's `time`,
`position`, `chapter`, `caption`, `cursorTime`, `result`, `illustrative`, `card` and `panes`. You cannot pan or zoom a
replay (`REPLAY_BEHAVIOR`). In a frame:

- Rule evidence is drawn in the accent color, solid. Context is muted and dashed.
- A spotlight veils everything else and takes its labels. The bars after the exit are veiled too.
- A spotlight lights the series it names, and the series of a reading it names. A lit line is drawn over the veil in
  its role's style.
- Each series is named at the right-hand end of what is drawn of it: only the lit ones under a spotlight, and every
  one, quietly, at rest.
- The story's `panes` are added under the price pane and share part of its height, so the chart's own size never
  changes (`STORY_PANES`). `dispose` takes them off again.
- The result is shaded as an area from the average entry price to the current price.

Labels are placed in a fixed order of priority, each at the first free place among its options. The trade's flags
come first and are never moved. The decision card is placed before the labels. It keeps off the bars of the chapter
playing, the newest bars, and every lit mark and label, and above all off the trade's own flags and fills.
`decisionCardPlacement` and `decisionCardFits` expose this layout. `StoryChart.keepClear(boxes)` tells each pane what is
drawn over it, so labels keep off it.

`new CompanionChart(viewport, companion, theme, { bars })` draws a `PreparedCompanion` at a market time.
`show(cursorTime)`, given the story frame's `cursorTime`, returns a `CompanionFrame`. Its camera shows the newest
`COMPANION_BARS` (40) slots by default, the last being the bar forming at the cursor. On the story's instrument, each
fill reached is a quiet mark at its price. On another instrument, the entry and the exit are thin upright lines. It
draws no labels.

A `ReplayClock` (`@tapeplot/core`) keeps the play time, given `now`. A `ReplayDriver` (`@tapeplot/web`) runs one on
animation frames:

- It asks for a frame only while playing and while the page is visible, and pauses while the page is hidden.
- Under reduced motion (the page's `prefers-reduced-motion`, or the `reducedMotion` option), it plays a whole chapter
  at a time. It shows the chapter's end at once, holds it for the chapter's length, then shows the next. The camera
  does not glide.
- After `dispose()`, it asks for nothing and throws on use.

Two charts share a clock by sharing one driver. Each draws the same play time through its own storyboard, so they
play, pause and seek together.

Sharing a story and playing it blind are covered in [Sharing and blind play](sharing.md), and exporting a still or a
clip in [Exporting a story](exporting.md).
