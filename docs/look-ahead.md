# How replay avoids look-ahead

A replay must never show what was not yet known at the moment on screen. This page explains how Tapeplot keeps to
that: the cursor that guards every read, how a forming bar is drawn, when each part of a story becomes known, and the
rules for companion charts. It ends with how this is tested. The fields named here are described in
[Trade story format](replay.md).

## The cursor

A `ReplaySource` holds everything a replay can show. `source.cursor(position)` gives a `ReplayCursor`, and its `view`
is the only way to read the source. Every read past the cursor throws, for example
`Bar 6 is after the replay's cursor, which shows 6`.

A position counts bars. `40.25` means bars 0 to 39 have closed and bar 40 is a quarter formed. A bar closes at its time
plus the interval. With `closesAtNextOpen` (as for companions), it closes where the next bar opens if that comes first.
`barCloses` works this out.

A cursor can also move by market time. `cursor.seekTime(time)` shows every bar closed by `time`, and, of the bar that
`time` falls in, the finer bars closed by then. The view's `cursorTime` is then `time`, and `formingOpen` is the open of
the bar it stands in, whether that bar is shown or not. `source.positionOf(time)` is the earliest position whose cursor
time is the latest one reached at or before `time`.

## The forming bar

A bar that has opened but not yet closed is drawn in one of two ways.

**From finer bars.** When the story gives finer bars that agree with the chart bar, the forming bar is the aggregate of
the finer bars that have closed. It appears once the first one has closed. Its open is the first finer bar's, and its
volume is theirs; nothing is scaled from the chart bar's own figures. The cursor's time is the close of the newest
finer bar. When the bar closes, it becomes the chart's own bar, official open, close and volume included. These can
differ from the finer bars by up to the tolerance.

**A decision inside a bar.** If a signal has a `decidedAt` time, the signal bar advances by market time. It uses
only finer bars closed by that time and checks their first open against the chart bar's open. Missing minutes
do not move the decision. Without matching observations the last closed price remains on screen. The decision
bar never follows an illustrative path. This applies to the ordinary player, blind play and exports.

For other bars on the main chart, whether a bar forms from finer bars is decided with all of its finer bars and its own open, high,
low and close (`agreement: "whole"` in `fitFinerBars`). With finer bars that cover the whole bar, that tells only that
the two feeds agree. With finer bars that stop before the bar closes, it also tells whether the rest of the bar stays
within the tolerance. So give the main chart finer bars for the whole of every bar that has them. A companion decides
differently (see [Companions](#companions)).

**Along a path.** Without such finer bars, the bar is drawn along a path through the whole bar and flagged
`illustrative`. A rising bar (close at or above open) goes open, low, high, close; a falling one goes open, high, low,
close; the path moves at a constant speed in price. Its high and low are the furthest reached so far, and its volume is
the whole bar's volume times the fraction played. A flat bar stays at its open. A source made with
`formsAlongPath: false` never draws a path: a bar without matching finer bars is absent until it closes.

## Known from

- An execution shows from its fill's time.
- Evidence shows from its `knownFrom` until its `supersededAt`. `knownFrom` defaults to the close of the bar that holds
  the item's latest time.
- A series value shows once its bar has closed.
- The outcome (result, R, MAE, MFE) shows from the exit.
- A chapter's caption is told once its last bar has closed (`chapterCaption`), since the default captions name a
  range's prices and the fills.
- The decision card shows from when its evidence is known.

## What it covers

The rule covers the bars, the forming bar, the price range used to fit the scale, series, items, companion bars, the
live result and the captions. Labels and the decision card are placed using only what the frame draws, so where they
go tells nothing of what comes next.

Drawings that are worked out from bars (a regression channel, an anchored VWAP, a position's outcome) read only the bars
the chart holds, which in a replay end at the cursor. See [Anchors and scales](drawings.md#anchors-and-scales).

The storyboard itself is the exception, on purpose. Chapter titles and times, the camera, and where the chapter badge
goes are written with hindsight. They decide only when and where to look, never what is shown.

## Companions

A companion bar is shown closed only once the cursor's time reaches its open plus its interval, or the next bar's
open when that comes first. Only a next open that the cursor has reached counts. Before it, the bar closes at its open
plus the interval or not at all, so nothing after the cursor is read (`closesAtNextOpen` on `ReplaySource`). At the
instant the next bar opens, the bar before shows closed, and the new one has opened with nothing of it shown.

A companion bar forms over `[open, min(open + interval, next open))`, and its finer bars are those inside that span.
The bar forming at the cursor is the aggregate of its finer bars that have closed by then. It is drawn from when the
first of them has closed, provided they start where the bar starts: the first finer bar opens within
`FINER_BAR_TOLERANCE` of the bar's own open (`agreement: "open"` in `fitFinerBars`). Both of these are known when the
bar opens. So whether the bar is drawn at a given time, and how, depends only on the companion bars closed by then, the
finer bars closed by then, and the bar's open. The bar's own high, low, close and volume, and finer bars that close
later, decide nothing.

A companion bar is never drawn along a path. A bar without such finer bars is absent until it closes. When it closes,
it becomes the companion's own bar, which may step away from the finer bars' aggregate (an auction print, or a later
correction). Give finer bars that really are the bar's constituents. The companion's scale, last-price tag, marks and
camera read only what is shown.

[Choosing a companion's interval and bars](replay.md#choosing-a-companions-interval-and-bars) explains how to give
intervals and finer bars that work with these rules.

## How it is tested

Property tests in the core rewrite everything after the cursor (bars, unclosed finer bars, fills, evidence, series and
the outcome) and check that nothing the replay shows changes. They also check that arriving at a moment backwards gives
the same view as arriving forwards. Seeded sweeps do the same over random stories with companions of awkward
intervals, gaps and missing finer bars, and over replay sessions. In the web package, tests compare what the viewport
is given and every draw call. Pixel tests compare the player's screenshots before and after the story is rewritten
past the cursor, at forming bars, decision cards, exits, open trades, companions and lower panes. In the React Native
package, tests play a story blind and rewrite what follows the cursor, then compare every message the page sends, every
draw call, and every word and label in the player.
