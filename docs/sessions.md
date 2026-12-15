# Session calendars

A session calendar says which part of the trading day each bar falls in (`pre`, `regular`, `post`, or closed), and
which trading day it belongs to. The canvas chart uses one to shade parts of the day and to draw a line where each
trading day starts:

- `createCanvasViewport({ …, sessions: { calendar, fills: { pre, post }, dayLine } })`, or
- the same object as `<Chart sessions>`. Its `calendar` is compared by identity, so keep it in a constant.

Kinds left out of `fills` are not shaded, and without `sessions` nothing is shaded. Shading is ignored when bars are a
day or longer, since every bar is then a trading day of its own. The calendar's time zone may differ from the time
axis's.

`usEquities()`, `alwaysOpen(zone)` and `cmeGlobex()` in `@tapeplot/core` shade sessions; `weeklySessions` makes
another.

- `usEquities()`: US stocks in New York time, Monday to Friday: pre-market from 04:00, regular from 09:30, after-hours
  from 16:00 to 20:00.
- `alwaysOpen(zone)`: every time is regular and trading days are calendar days in `zone`, for markets that never close
  and for data with no session structure.
- `cmeGlobex()`: the CME Globex week, from 18:00 Sunday to 17:00 Friday New York time, with a break from 17:00 to
  18:00 each weekday. CME's contract specifications give these hours (in Central Time, an hour earlier) for
  equity-index (E-mini S&P 500), crude oil, gold and 10-year Treasury note futures. All of it counts as regular
  trading. The trading day that opens at 18:00 is the next calendar day's, as the exchange dates it. It does not fit
  grains, which trade shorter hours with a morning break, or CME's "24/7 Metals".
- `weeklySessions({ timeZone, rules, tradingDayStartsAt? })`: a calendar built from a list of weekly sessions. Each
  rule gives a weekday (0 is Sunday), a start and an end in minutes after local midnight, and a kind (`pre`,
  `regular` or `post`). Every time no rule covers is closed. `tradingDayStartsAt` makes a trading day start that many
  minutes after midnight on the evening before, as a futures day does. It throws on a malformed or overlapping rule,
  rather than guess what was meant.

No calendar models holidays or early closes: a day with fewer bars draws fewer bars.
