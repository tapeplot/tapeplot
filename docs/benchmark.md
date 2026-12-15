# The benchmark

`bun run bench` opens `packages/playground/bench/bench.html` in the installed Chrome, with its frame-rate cap off so a
frame takes as long as its work, and pans a chart of 200,000 generated one-minute bars across views of 300 bars, 5,000
bars and all of them, at CPU slowdowns 1 and 4 (4 is a rough stand-in for a mid-range phone). Each mode draws one kind
of picture: `bars` the bars alone; `merged`, `labels` and `ribbons` 10,000 to 100,000 markers, labeled markers and trade
ribbons; `panes` an indicator chart with panes; `sessions` session shading; `lines` a chart without bars, of two lines
with points on different slots; `replay` a trade story's replay, the cursor moving a quarter of a bar each frame;
`drawings` 200 drawings over 5,000 bars, with the time it takes to find the drawing under the pointer. It prints the
median frame time of each view and writes every row to `packages/playground/bench/results/latest.json`
(`results/partial.json` when only some modes are named). The playground's server is started for the run unless one is
running.

The figures are those of the machine that ran it and are not stated here as a property of the library; `latest.json`
records when it ran.

## Benchmark on real data

The benchmark can also draw real bars with a real backtest's trades on them, which cluster unlike generated
marks. Real market and trading data never enter this repository: keep the file outside it and give its absolute
path at run time.

```sh
bun run bench --data /absolute/path/to/data.json                                  # every mode, then the real-data rows
bun run bench --data /absolute/path/to/data.json realBars realLabels realRibbons  # the real-data rows only
```

The real-data rows are measured like the generated-data rows (300 bars, 5,000 bars and all bars in view, at CPU
slowdowns 1 and 4): `realBars` the bars alone, `realLabels` a labeled entry and exit arrow per trade, `realRibbons` a
trade ribbon per trade. The run prints the file's bars and trades, the trades outside the bars (counted and listed, not
drawn) and, per row, the markers in each view. Its results go to `packages/playground/bench/results/real-data.json`,
which git ignores, never to `latest.json`.

The file is one JSON object, checked field by field (an error names the field and its index):

```json
{
    "format": "tapeplot-bench-data",
    "version": 1,
    "barIntervalSeconds": 60,
    "bars": [[1704205800, 100, 100.05, 99.95, 99.99, 5147]],
    "trades": [{ "side": "long", "entryTime": 1704206100, "entryPrice": 99.91, "exitTime": 1704207120, "exitPrice": 99.95, "profit": 4 }]
}
```

- `bars`: one row per bar, `[time, open, high, low, close, volume]`, in strictly ascending time order; `time` is
  the bar's open in whole seconds since the Unix epoch (UTC).
- `trades`: `side` is `"long"` or `"short"`; times in whole Unix seconds, the exit at or after the entry; `profit`
  (fees included, in the account's currency) is optional and labels the exit arrow. A time lands on the bar
  that contains it; a trade entering before the first bar or exiting after the last bar closes is not drawn.

`packages/playground/bench/sample/synthetic-sample.json` is a small generated file in this format, with no real
data, for the unit test and for trying the command: its bars are the playground's `syntheticBars`, scaled to open at
100, and its trades enter and exit at their bars' closes. The example above is its first bar and its first trade.
`bun packages/playground/bench/sample/syntheticSample.ts` regenerates it (format it with `bun fmt` afterwards).
