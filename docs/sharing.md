# Sharing and blind play

You share a story through a copy made for the purpose. `shareStory` always removes the money and the position's size,
and on request the strategy's name, the rules and the real prices. You play a story blind with the same player and one
prop. The [Getting started](getting-started.md#5-sharing-with-sizes-and-money-removed) guide does both.

## Sharing a story

`shareStory(story, { strategy, rules, prices })` makes the copy a link may show, and records those settings in it as
`share`. Every option must be given; none defaults to showing more.

### Always removed

Every share has no `resultMoney`, no evidence `meta`, and no position size: each fill's `quantity` becomes a share of
the entry fill's, which is 1.

The outcome is worked out from the private story first and kept. So the shared story ends on the same result, R,
excursions and holding time. While it plays, its result, its average-entry line and its header follow the position as
it was built, so nothing jumps at the exit.

**How the position was built relative to its first fill is shown.** A scale-in of half the entry reads as 0.5, and a
trim of three quarters as 0.75. The result of a scale-in gives that ratio away anyway, since its weighting can be
solved from the fills and the result. Hiding the shares would only make the replay wrong. Absolute size and money stay
hidden.

### `strategy: 'hidden'`

The shared story has no `strategy`. No text, id or custom evidence name that names the strategy survives: its name or
exit rule, three letters or more. An optional text that names it is dropped, and a required one gets a plain word. An
id or name that names it is renamed, along with every reference to it.

Both sides are compared in lower case, with their typed parts written out, and with every run of characters that are
not letters or digits read as one space. So "Zephyr-breakout", "ZEPHYR BREAKOUT" with a non-breaking space, and an exit
rule whose number is a typed part all match.

The parser never sees the strategy's name, so it cannot check this. If you build a shared document yourself, you must.

### `rules: 'hidden'`

The shared story keeps nothing of why the trade was taken:

- no evidence at all, context evidence included;
- no series with the `rule` role, and no pane left with no series;
- no caption of yours for the setup and signal chapters;
- no decision card anywhere.

Series with the `context` role stay. They are the market as the story would show it anyway, such as a moving average
or volume. If you count one as part of a rule, give it the `rule` role.

The other chapters' captions (`wait`, `entry`, `holding`, `exit`, `after`) stay as you wrote them. If they restate a
rule in words, remove them before sharing.

The `summary` is shown in every share, whatever is hidden. Do not put the rule or the strategy in it if those may be
hidden.

### `prices: 'indexed'`

Every price is indexed to 100 at the entry's fill, and the player writes each as a signed percent from the entry. That
covers the axis, the last-price tag, flags, level labels, readings, the header's "Open from … · Now …", the preview's
fills and every caption.

The player says so once, in every layout: "Prices: % from entry" ends the header's name line (`PreparedStory.priceBasis`,
`STORY_PRICE_BASIS`), and describes the player's region. Without it, a bare "+0.62%" on a flag would read as a result.
Played blind, it reads "Prices: % from decision" until the call. In running text, a price says it too: "Out at +0.62%
from entry", "Long, stop −0.34% from entry." The entry's own price (0.00%) is not stated.

Other values change as follows:

- **Amounts in price**, such as a `price` pane's values or an `{ amount }` part, scale with the bars and read as
  percents of the entry's price.
- **Values with no unit** stay as they are.
- **Volume** becomes a share of the largest volume the story holds for its instrument, at 100. That counts its bars,
  finer bars, same-instrument companions and every value in volume. The shape stays and the numbers go. Beside a daily
  companion, the story's own bars read only a few each.
- **Finer bars** that do not agree with their bars, which the replay leaves aside, are left out.
- **Companions**: one of the story's instrument scales with it. One of another instrument is indexed to 100 at its own
  price at the entry: the open of its bar holding the entry or, with the entry in a gap after a bar has closed, that
  bar's close.
- **Lower panes and readings with no unit** are left out, with what is drawn in them.
- **Numerals in text**: no string may hold a numeral (Unicode `\p{N}`), except the labels of the instrument, the
  interval and the companions, and the strategy's name. Those are labels you chose to show: "Quokka RSI14 Dip" keeps
  its 14. The exit rule is not exempt, since it states the rule and can state a price. An optional text holding a
  numeral is dropped, and a required one gets a plain word (`Level`, `Line`, …). Typed parts stay, converted. Ids and
  custom names holding numerals are renamed, along with every reference to them.

### What the parser checks

`parseTradeStory` checks that a shared document is consistent with its `share`. It cannot prove that the document
keeps to it. It refuses:

- `share` in a private story;
- `strategy` when the strategy is hidden;
- any evidence, `rule` series, pane with no series, or setup or signal caption when the rules are hidden;
- when prices are indexed, what a careless copy would show:
    - an entry price other than 100;
    - a pane, or an off-series reading, with no unit;
    - a fill more than `INDEXED_PRICE_TOLERANCE` (5%) outside the prices of its bar and the bar before (a stop filled
      across a gap lies between the two), except an exit at exactly 0, which is 0 on any index;
    - a same-instrument companion's bar more than 5% apart from the story's bars inside it (their ranges need only
      meet, since a weekly bar and a daily bar can come from different prints);
    - finer bars that do not agree with their bars as the replay takes them;
    - for each instrument, a volume above 100, or a largest volume other than 100 (or 0);
    - another instrument's price at the entry other than 100;
    - any string, id, custom name or spotlight reference that holds a numeral.

Each refusal's path names the field. The parser cannot prove that the prices were indexed: a document of other numbers
that agree with each other passes. Nor can it prove that a typed part is the kind it says, or that the strategy's name
is absent, which it never sees.

**If you must guarantee what a link shows, build the shared document yourself with `shareStory` from the private
story.** Never take one from a client, and require `share` to be present. A shared document without `share` reads as
everything shown, in real prices.

The 5% checks catch a price carelessly left in the instrument's own units. They do not trip on real data's noise:
feeds that disagree, odd-lot fills that move no bar, or a backtest's slippage. They cannot catch a real price left in
when that price is itself within 5% of 100.

`shareStory` succeeds on every story the parser accepts as private, for every setting, and its result parses. A seeded
sweep of noisy stories checks this, with companions moved, fills put outside their bars, and finer bars from another
feed, all by up to 4%. It leaves out the finer bars the replay leaves aside.

### Sharing again, and delays

A shared story may be shared again only as tightly or more tightly. `shareStory` throws on any setting that shows what
the story hides, and with the story's own settings gives the same story back.

`storyShareableFrom(story, delaySeconds)` is the earliest time a story may be shared with a delay on its prices: the
latest close of any of its bars (its own, its finer bars, its companions') plus the delay. You compare it with the
current time.

### What sharing does not hide

- **The instrument and the times.** There is no option to hide the instrument. Its label is the one thing a viewer
  needs to read the chart, and the bars' shape, times and session give it away to anyone with the market's history. An
  option would promise a secrecy it cannot keep. A blind or quiz mode that leaves the label off is a courtesy to the
  viewer, not secrecy.
- **Real prices, from indexed ones**, for anyone who finds the instrument and the day. Indexing keeps a link from
  redistributing the prices; it does not make them unknowable.
- **What you write in words.** The parser can see a numeral (Unicode `\p{N}`), but not a number written as words in
  any script ("one eighty-three", 一百八十三), nor a rule told in a storyboard of your own. When you share with the rules
  hidden, write captions that do not tell them.
- **What a typed part says it is.** A part is trusted to be its kind. `{ number: 183.23 }` in an indexed story writes
  "183.23", since numbers are not indexed; only `{ price }` and `{ amount }` are.
- **The outcome's and the scores' figures.** `outcome` and a score's value carry whatever you put there.
- **A quantity or money stated in words**, with real prices. Only the fields are removed.
- **An offset time zone**, such as `+18:32`, which holds digits. The zone is the market's and is not checked for
  numerals.

## Playing a story blind

`<StoryPlayer blind onCall={...} />` plays a story as a quiz. The viewer watches the market up to the moment the trade
was decided, with nothing of the trade on screen. They make their own call (long, short or pass), and only then see
what happened.

Blind is a way of playing a story, not a kind of document. The same document plays blind or not, private, shared or
indexed. **It is a courtesy to the viewer, not a secret.** The whole story, outcome included, is on the viewer's
device, and anyone who looks at the page's data can read it. If the outcome must stay secret, send it only after the
call.

### The decision

`storyDecision(prepared)` (`@tapeplot/core`) finds the moment of the decision, and `storyDecisionPosition` its
position. It is:

- the story's `signal.decidedAt`, when the decision was made while its bar formed;
- else the close of the signal bar (by default the bar before the entry, which closes where the entry bar opens);
- else, with no signal or the signal on the entry bar itself, the entry bar's open.

It is never after the entry bar opens, nor after the entry, so every fill and stop comes at or after it. A fill at
that very moment is not drawn either. With the default storyboard, the decision is where the signal chapter stops, or
else where the entry chapter starts.

### What plays blind

`StoryDecision.timeline` holds the chapters that start before the decision. A chapter of your own storyboard that runs
past the decision is cut there. Each chapter shows its title, and its lead as its caption: a caption may say what the
chapter's end shows, but a lead tells nothing of what is to come. Up to its end, the blind timeline matches the story's
own, so the ordinary replay carries on from the decision.

If you write your own storyboard and offer blind replays, write the titles and leads of the chapters before the
decision so they do not give the trade away.

### Hidden until the call

- The side and the strategy's name. The header names the instrument and interval, and the result reads "Blind".
- The result and every fact under it.
- Every fill, stop, flag, evidence item, card, rule line, lower pane and spotlight. The chart is a `BlindStoryChart`,
  given the story's bars and nothing else.
- The trade's marks on the companions. They show their own bars up to the decision as context.
- The chapters after the decision, their chips and their number, and the story's length. The slider, the clock, the
  chapter keys and End cover the blind part only.

With indexed prices, the axis, the last-price tag and the crosshair read as a percent from the price at the decision
(`StoryDecision.priceFormat` and `companionFormats`), since a percent from the entry would place the entry.

### The call

At the decision the player stops and asks "Your call", with three buttons: Long, Short and Pass. They sit in a group
named by the question, in the caption's place under the chart, so they cover no bar in any layout. The live region
announces the question. The viewer may step back and look again; End returns to the question. With reduced motion,
play moves from chapter end to chapter end as usual, and the last one ends at the decision.

### After the call

The player continues as the ordinary player from the decision on: the side, fills, evidence, chapters and length
appear. The call stays beside the result to the end, stated plainly (`storyCallText`): "You chose short. The trade
was long." Once the result is final, it is added: "You chose short. The trade was long: +0.85%." No figure is invented
for the side not taken. "Replay blind" plays the story blind again from the start and forgets the call.

### In your app

- `onCall(call)` reports each call, and `onCall(null)` reports that the viewer started the blind replay again. The
  player stores nothing.
- While blind, the player does not restore `initialSession` (the blind replay opens at its start), and does not call
  `onSession` or `onFrame`. After the call they work as usual, from the decision on.
- Some stories cannot be played blind, and for them `storyDecision` returns null. One is a story entered on the first
  bar its replay plays, with no signal before it. Another is a story whose own storyboard starts at the decision or
  ends before it. The
  player says so and shows nothing else. With `blindFallback="play"`, it plays the story as an ordinary replay instead.
- A blind replay plays on the player's own clock. `blind` with a shared `driver`, a controlled `time` or the `preview`
  layout throws.
