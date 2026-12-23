# Trade story format

A trade story is one JSON document that holds a trade and the market around it. This page lists every field.
[Playing a story](story-player.md) shows how to play one, and [How replay avoids look-ahead](look-ahead.md) explains
what a replay may show at each moment. The [Getting started](getting-started.md#4-a-trade-story-from-bars-and-fills)
guide builds a story from bars and fills.

## The story document

`parseTradeStory(json)` (`@tapeplot/core`) checks a document and returns it as a `TradeStory`. If a field is wrong, it
throws a `TradeStoryError` whose message starts with the path of the first wrong field, for example
`story.executions[2].quantity is 50, but 100 is open; the exit closes all of it`. It refuses any version but `1`, and
any field the format does not name. Times are whole Unix seconds, and a time must fall inside a bar. Only an
[execution](#executions) may also be exactly at a bar's end.

```json
{
    "version": 1,
    "instrument": { "label": "DEMO", "decimals": 2 },
    "interval": { "seconds": 300, "label": "5m" },
    "timeZone": "America/New_York",
    "side": "long",
    "origin": "system",
    "bars": [
        [1704205800, 100, 101, 99.5, 100.5, 1000],
        [1704206100, 100.5, 101, 100, 100.2, 900],
        [1704206400, 100.4, 102, 100.3, 101.8, 2000],
        [1704206700, 101.8, 102.6, 101.2, 102.4, 1500],
        [1704207000, 102.4, 103.8, 101, 103.6, 1200],
        [1704207300, 103.6, 103.7, 102.9, 103, 800]
    ],
    "executions": [
        { "kind": "entry", "time": 1704206760, "price": 101.9, "quantity": 100 },
        { "kind": "stop", "time": 1704206760, "price": 100.9, "id": "initial-stop" },
        { "kind": "exit", "time": 1704207240, "price": 103.5, "quantity": 100 }
    ],
    "evidence": [
        {
            "id": "range",
            "type": "range",
            "role": "rule",
            "label": "Opening range",
            "from": 1704205800,
            "to": 1704206100,
            "high": 101,
            "low": 99.5
        },
        { "id": "volume", "type": "indicator", "role": "rule", "label": "Volume surge", "time": 1704206400, "value": 2000 },
        {
            "id": "prior-high",
            "type": "level",
            "role": "context",
            "label": "Prior high",
            "time": 1704205800,
            "price": 101,
            "knownFrom": 1704205800
        }
    ],
    "strategy": { "name": "Range breakout", "exitRule": "Trail under the last bar" },
    "outcome": { "resultMoney": 160 },
    "privacy": "private"
}
```

## The market

- `instrument`: `label` names the market. `decimals` (default 2) sets how its prices are written.
- `interval`: `seconds` is the length of one bar, and `label` is shown.
- `timeZone`: an IANA zone, such as `America/New_York`.
- `side`: `long` or `short`.
- `origin`: `system` when a strategy's rules took the trade, or `discretionary` when the trader did.
- `bars`: rows of `[time, open, high, low, close, volume]`, in ascending time.
- `finerBars` (optional): `{ intervalSeconds, bars }`, smaller bars inside the chart's bars. Each must lie inside a
  chart bar. With them, a bar that is still forming in the replay shows real prices. See
  [The forming bar](look-ahead.md#the-forming-bar).

A signal with `decidedAt` uses only finer bars closed by the decision, checking the open alone
(see [The forming bar](look-ahead.md#the-forming-bar)). For other bars, the following rule applies.

Finer bars need not add up to their chart bar exactly. A chart bar forms from its finer bars when their open, high,
low and close are each within a tolerance of its own: `FINER_BAR_TOLERANCE` (0.25% of the price), or the
`finerTolerance` option of `prepareStory`. Volume is not compared. An official daily bar, for example, opens and
closes at auction prices that can be a few cents from its minute bars, and it counts trades they leave out. A bar
whose finer bars are further off forms along an illustrative path instead.

## Executions

`executions` lists the trade's fills and stop moves, in time order:

- `entry`: the first fill. There is exactly one.
- `scaleIn` and `partialExit`: fills between the entry and the exit.
- `exit`: the last item in the list, if the trade is closed. Leave it out while the trade is open. Its price may be 0,
  for an instrument that expired worthless, such as an option or a warrant. Every other price is above 0.
- `stop`: moves the protective stop to `price`. The first stop on or before the entry bar is the initial stop.

A fill at the shared edge of two bars is on the later one. A fill exactly at the end of a bar that no bar directly
follows, such as one at the session's close, is on the bar that ends: it shows once that bar has closed.

Give `quantity` on every fill or on none. The exit must close exactly what is open. `id` defaults to `execution-`
followed by the execution's place in the list.

## Evidence

`evidence` says why the trade was taken. Each item has an `id`, a `label`, an optional `detail` and a `role`:

- `rule`: one of the strategy's own rules.
- `context`: anything around the trade that the rules did not use.

A discretionary story has no rules; the parser refuses them. Rules and context are drawn and labeled differently.

Each item has a `type`:

| Type         | Fields                                                           |
| ------------ | ---------------------------------------------------------------- |
| `level`      | `time`, `price`, optional `until` and `pane`                     |
| `range`      | `from`, `to`, `high`, `low`                                      |
| `pattern`    | `points`, a list of `{ time, price }`                            |
| `indicator`  | `time`, `value`, optional `seriesId`, `pane`, `price` and `unit` |
| `regime`     | `from`, optional `to`, `state`                                   |
| `confluence` | `time`, `items` (ids of other evidence), optional `price`        |
| `score`      | `time`, `value`, optional `max`                                  |
| `custom`     | `name`, `time`, optional `price`; for any other kind             |

An unknown type is refused. Every item may also have:

- `meta`: values of your own, which Tapeplot ignores.
- `lines`: 1 to `EVIDENCE_CARD_LINES` (6) short lines that the decision card lists under the detail, such as a
  checklist's items.
- `knownFrom`: when the item becomes known. It defaults to the close of the bar that holds the item's latest time, and
  it may not be earlier than that time.
- `supersededAt`: when the item stops being shown.

An `indicator` can be a reading on a line. With `seriesId`, its mark sits on that series' value, at the bar that holds
its `time`, in the series' pane. The series must have a value there: a closed value, or a forming value when
`knownFrom` falls while the bar forms. `price` is refused with `seriesId`. With `pane` and no series, the reading
stands at its `value` in that pane. When a spotlight lights such a reading, it lights its series too.

## Series and panes

`series` holds lines drawn over the bars. Each has:

- `id`, `label` and `role` (`rule` or `context`).
- `values`: one per bar, or `null` for no value. `formingValues` (optional) gives values for the forming bar.
- `knownFrom` and `supersededAt` (optional), for a snapshot such as a forecast.
- `pane` (optional): the lower pane it is drawn in. Without it, the series is drawn on the price pane.
- `kind`: `line` (the default) or `histogram`. A histogram draws bars from 0, and only a lower pane takes one.

`panes` (optional) lists up to `STORY_PANES_MAX` (2) panes under the price pane, top to bottom. Each is
`{ id, title, unit?, range? }`:

- `unit` says what the pane's values are measured in: `price` for amounts in the instrument's prices (a MACD, an
  ATR), `unitless` for values that prices do not move (an RSI), or `volume`. A story shared with indexed prices needs
  it.
- `range` (`{ min, max }`, with `max` above `min`) holds the pane's scale still, such as an RSI's 0 to 100. Without
  it, the pane fits what it shows.

Only `level` and `indicator` evidence and series can name a pane, and an unknown pane is refused. A `level` in a lower
pane is a value in that pane's units (any number). On the price pane, it is a price above 0. An `indicator` reading
that is on neither a series nor a lower pane may give its value's `unit` the same way, such as `unitless` for a ratio
of volumes or `price` for a range's width.

## Storyboard and signal

- `storyboard` (optional): `chapters` of `{ title, caption, lead?, from, to, durationMs | barsPerSecond, pauseMs?,
  spotlight?, card? }`, in time order, with no gaps between them. Without it, the
  [default storyboard](story-player.md#the-default-storyboard) is used.
    - `caption` is shown once the chapter's last bar has closed. `lead` shows while the chapter plays, and must tell
      nothing that is still to come.
    - `card` names the evidence whose decision card shows. The card is always part of the chapter's spotlight.
    - The first chapter may not start before the first bar has closed, unless it plays only that bar. So a replay never
      opens on an empty chart.
- `signal` (optional): the bar the trade was decided on. `time` falls inside that bar, at or before the entry's bar.
  `decidedAt` says when the decision was made, if it was made while the bar was still forming: after the bar opens,
  before it closes, and no later than the entry. Left out, the default storyboard plays the bar before the entry as
  the signal. `null` means no signal was recorded, and there is no signal chapter.
- `defaultChapters` (optional, refused with `storyboard`): your words for the default storyboard's chapters, by kind
  (`setup`, `signal`, `wait`, `entry`, `holding`, `exit`, `after`).
    - `caption` replaces the caption made from the story. It is shown once the chapter's bars have closed.
    - `card` names the evidence whose decision card shows while the chapter plays. It joins the chapter's spotlight.
    - `prepareStory` refuses a kind that the trade's storyboard does not tell, so nothing you wrote is dropped.
- `strategy` (optional): `name` and `exitRule`, used in the default captions.
- `summary` (optional): one line for the preview.

## Text

Labels, details, `lines`, a regime's `state`, series labels, pane titles, chapter titles, captions and leads,
`strategy` and `summary` are all `StoryText`. A `StoryText` is a string, or a list of parts in which numbers are typed
so that Tapeplot can write them:

- `{ price }`: a price of the story's instrument, 0 or more.
- `{ amount }`: a distance in its prices, such as a stop's.
- `{ volume }`.
- `{ number }`: a number with no unit, such as the 14 of "RSI 14".
- `{ percent }`.
- `{ time }`: written in the story's time zone. It shows the time of day on bars shorter than a day, and the date
  otherwise.

`["Close above ", { "price": 101.9 }]` reads "Close above 101.90" in a private story, and "Close above +0.42%" in one
shared with indexed prices.

A number part may also give:

- `decimals`: exactly that many, or `[least, most]` (trailing zeros past the least are left off), each 0 to 12. The
  number is then written in full, never abbreviated. `["x", { "number": 1.2, "decimals": 2 }]` reads "x1.20", and
  `{ "number": 12345, "decimals": 0 }` reads "12345" (by default it reads "12.3K").
- `grouping: true`: thousands set apart with commas, also in full. `{ "number": 184250, "grouping": true }` reads
  "184,250". Without `decimals`, it uses the part's usual decimals: the instrument's for a price or amount, none for a
  volume, and at most two for a number or percent.

A time part may give `style`: `time` ("09:40"), `date` ("2 Jan 2024") or `dateTime` ("2024-01-02 09:40"). With
`time` or `dateTime`, `seconds: true` adds seconds ("2024-01-02 09:40:30"). Without these options, the default format
is used.

In a story shared with indexed prices, a price, amount or volume becomes a percent with two decimals, like every
indexed figure. `shareStory` drops its `decimals` and `grouping`, which would hint at the real price. Numbers, percents
and times keep theirs. `prepareStory` writes every text out, so `PreparedStory.story` holds plain strings.

## Outcome

`outcome` (optional, and so is each field): `resultPercent`, `resultMoney`, `rMultiple`, `maePercent` (0 or below),
`mfePercent` (0 or above) and `holdingSeconds`. `storyOutcome` works out whatever is left out:

- **Result**: from the fills at the exit. With quantities, it is the profit over the money put in, and a private story
  also gets the profit as `resultMoney` (unless `resultPercent` is given alone). Without quantities, it is the move
  from the entry price.
- **MAE and MFE**: from the lowest low and highest high while the trade was open, and the fill prices, as a
  percentage of the entry price. A chart bar whose finer bars agree with it counts only the finer bars from the one
  holding the entry fill to the one holding the exit fill. So an entry in the middle of a day leaves out the morning.
  A chart bar without finer bars counts whole, but for an entry bar entered exactly at its end, which does not count.
- **R**: the result over the initial stop's distance.
- **Holding time**: from the entry to the exit, or to the last bar's close while the trade is open.

## Privacy

- `privacy`: `private` or `shared`. A shared story may hold no `resultMoney` and no evidence `meta`. Its quantities
  are shares of the entry fill's, which is exactly 1.
- `share` (shared stories only) states what the shared story shows. See
  [Sharing a story](sharing.md#sharing-a-story).

## Companions

`companions` (optional) are charts shown beside the story's chart and played on its clock. A companion is a chart of
a longer interval of the story's own instrument (a daily chart beside a five-minute story), or of another instrument
(an index). It is drawn at the story's cursor time, so it shows the market as it stood at the moment on screen and
nothing later. It carries its own bars, so a shared story stays whole.

```json
{
    "id": "daily",
    "instrument": { "label": "DEMO", "decimals": 2 },
    "interval": { "seconds": 86400, "label": "1D" },
    "relation": "own",
    "bars": [
        [1704119400, 99.1, 100.9, 98.7, 100.4, 5100000],
        [1704205800, 100, 103.8, 99.5, 103, 7600]
    ],
    "finerBars": "story"
}
```

- `id`: unique among the story's executions, evidence, series, companions and panes. A chapter's `spotlight` cannot
  name a companion.
- `instrument` and `interval`: as for the story. The title chip shows `label · interval.label`.
- `relation`: `own` for the story's instrument, whose interval must be longer than the story's; `other` for another
  instrument, whose interval must be at least the story's.
- `bars`: in ascending time. They must cover the story's first bar's open: the first opens at or before it, and the
  last closes after it. Each bar opens at least half its interval after the one before (`COMPANION_MIN_SPACING`).
  Bars closer than that are refused as a mistake, such as rows given twice or the wrong interval.
- `finerBars` (optional): `{ intervalSeconds, bars }`, shorter bars inside the companion's bars, sorted and not
  overlapping. Or `"story"`, for the story's own instrument only, to form the companion's bars from the story's bars;
  every story bar must then lie inside a companion bar.

A companion bar ends at its open plus `interval.seconds`, or where the next bar opens, whichever comes first. So bars
closer than the interval are bars of varying length, never overlapping ones. Bars further apart have a gap between
them.

### Choosing a companion's interval and bars

A companion bar shows as closed only once the cursor reaches its end (see
[Companions](look-ahead.md#companions) for the full rule). To make that work:

- **Give the longest length a bar can have as the interval.** A bar ends early where the next one opens, so calendar
  bars of varying length need no adjusting. Weeks dated at their Monday in New York are 167 or 169 hours long across a
  clock change, and 168 otherwise. Give `608400` (169 hours), so no week shows closed before it ends. With `604800`,
  the 169-hour week would show closed an hour before the next one opens. For calendar months, give 31 days
  (`2678400`), or an hour more where a 31-day month holds a clock change.
- **Know that a bar with no next bar closes late.** The last bar, or one before a missing bar, closes only at its open
  plus the interval. A 30-day month with no next month given shows closed a day after it ended: late, never early.
- **Give days that hold their sessions.** For a daily companion of an intraday story, give each day with
  `seconds: 86400`, opening at or before its session opens, so the story's bars of that day lie inside it. The trading
  date's 00:00 UTC always works, and so does local midnight.
- **Use `finerBars: "story"` for the story's own day.** The day then forms from the story's bars as they close.
  Sometimes the story's first bar of the day does not open at the day's open: an opening auction at another price, or
  a story that starts after the open. Then the day does not form from the story's bars, and it is absent until it
  closes. To show such a day
  forming, give it finer bars of the whole session.
- **Give finer bars from the bar's open, as far as the story needs.** A forming bar shows its finer bars up to the
  story's end and nothing after. Whole sessions are the safe choice. Finer bars that stop early are allowed.
- **Give the bars before the story's** that you want on screen. Nothing in a companion comes from anywhere else.

## Preparing a story

`prepareStory(story, { camera?, finerTolerance? })` makes a parsed story ready to play. The `PreparedStory` holds:

- `source`, a `ReplaySource` with the bars, finer bars, series and items. Each execution is known from its fill, and
  each item of evidence from its `knownFrom`.
- `chapters`, and `timeline`, the `ReplayTimeline` they make.
- `outcome`, with every field worked out.
- `finer`: how many of the replayed bars form from finer bars, and the largest difference between those and the
  chart's bars, as a fraction of the price. Use it to tell viewers how real the forming bars are.
  `source.finerSummary(from, to)` answers the same for any range of bars.
- `companions`: a `PreparedCompanion` for each companion. Each holds its bars, the bars it forms from, and a
  `ReplaySource` with the trade's marks (`CompanionMark`s). On the story's instrument, every fill is marked at its
  price. On another instrument, the entry and exit times are marked, the exit with its profit or loss.

`storyResultAt(story, time, price)` is the live result: `flat` before the entry, `open` while the trade is held (the
percent, and the average entry price it is measured from), and `closed` from the exit on.
