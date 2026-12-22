# Drawings

Draw on price and indicator panes with the same set of controls. Every canvas viewport exposes its tools through
`viewport.drawings`, a `ChartDrawings`. `@tapeplot/react` adds a tool rail, a toolbar for the selection, a text editor
and a [drawing manager](react.md#drawing-manager).

## The document

A drawing is a plain object in data space, never in pixels. It holds its tool, its anchors (`{ time, price }`), the bar
interval of the chart it was drawn on, a style (`color`, `width` 1 to 4, `dash`, `fill` 0 to 1), its tool's options,
and `locked` and `hidden`. Save the document as it is, and read one back with `parseDrawingDocument`. It checks every
field and throws a `DrawingDocumentError` naming the first wrong one (`document.drawings[2].anchors[0].time ...`). A
parsed document written out and read again is the same.

<!-- quoted from: packages/core/src/drawingDocument.ts -->

```ts
export interface DrawingDocument {
    readonly version: 1;
    /** In drawing order: the first is drawn at the bottom. */
    readonly drawings: readonly Drawing[];
}
```

| Tool                | Anchors                                                           | Options                                                             |
| ------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| `trendLine`         | two ends                                                          | `extendLeft`, `extendRight`, `measure`                              |
| `ray`               | start, a point it passes through                                  | `measure`                                                           |
| `extendedLine`      | two points it passes through                                      | `measure`                                                           |
| `horizontalLine`    | one (its price)                                                   | `axisLabel` (a price chip on the axis)                              |
| `horizontalRay`     | one (its start)                                                   | `axisLabel` (a price chip on the axis)                              |
| `verticalLine`      | one (its time)                                                    | `axisLabel` (a time chip on the axis)                               |
| `arrow`             | its tail, its tip                                                 | `measure`                                                           |
| `polyline`          | 2 to 500 points, in order                                         | none                                                                |
| `zone`              | two opposite corners                                              | `extendRight`                                                       |
| `ellipse`           | two opposite corners of its box                                   | none                                                                |
| `parallelChannel`   | two ends of one side, a point on the other                        | `extendLeft`, `extendRight`, `midline`                              |
| `regressionChannel` | its first bar, its last (their prices are not used)               | `deviations` (above 0, at most 10), `extendLeft`, `extendRight`     |
| `pitchfork`         | the handle, one side, the other side                              | `innerLines`                                                        |
| `fibRetracement`    | the move's start and end                                          | `levels` (`{ ratio, visible }`), `extendRight`, `labels`, `spacing` |
| `fibExtension`      | the move's start and end, where it pulled back to                 | `levels` (`{ ratio, visible }`), `extendRight`, `labels`, `spacing` |
| `position`          | entry, stop, target (stop and target share the right edge's time) | `outcome`                                                           |
| `anchoredVwap`      | one (its first bar)                                               | `label`                                                             |
| `ruler`             | two ends                                                          | none                                                                |
| `callout`           | the point it names, the text box's top-left                       | `text` (one or more lines)                                          |
| `textNote`          | the text's top-left                                               | `text` (one or more lines), `size` (`small`, `medium` or `large`)   |

**Older readers.** 0.5.0 and earlier had eleven tools, and a document they saved loads unchanged. The document is still
version 1, and a reader accepts only the tools it knows. So a reader of 0.5.0 or earlier refuses a whole document that
holds an extended line, horizontal ray, arrow, polyline, ellipse, regression channel, pitchfork, Fibonacci extension or
text note. It throws a `DrawingDocumentError` that names the tool (`document.drawings[3].tool must be one of ...`), and
never loads the rest with that drawing missing. Upgrade every reader before you save drawings made with these tools.

`createDrawing(tool, id, anchors, intervalSeconds, pane?)` makes one with the default style and options.

Every drawing has an `id`, unique in its document and at most 128 characters. The editor names each new drawing with
`newDrawingId()`: `tp-` and 20 random lowercase letters and digits from Web Crypto. So no other editor, tab or device
makes the same id, and a deleted drawing's id is never used again. If you merge a document edited in two places, you
can treat one id as one drawing.

Web Crypto is in every browser. Where it is absent, `newDrawingId` throws. There, or in a test that wants known ids,
make the `DrawingEditor` (or `ChartDrawings`) with your own generator, `{ newId }`. If it returns an id the document
already has, it is asked again.

### Indicator panes

The main pane always uses `'price'`, the default for existing drawings. Give a lower pane a stable id to enable drawing
there. Use `viewport.addPane(0.3, 'rsi')`, `<Pane id="rsi" weight={0.3}>`, or a [saved layout](editor.md#panes) with
that pane id. An unnamed lower pane continues to work as a display pane. Each id must be unique among the lower
panes, non-blank, at most 128 characters and different from `__proto__`.

For a drawing made in code, pass `indicatorPane('rsi')` from `@tapeplot/core` as the last argument to `createDrawing`.
The document stores `pane: "pane:rsi"`. An anchor at `{ time, price: 70 }` then marks 70 on the RSI scale. The first
point chooses the pane for the entire drawing. All panes share the time axis. Snapping to a bar's open, high, low or
close applies only on the main pane. Position, anchored VWAP and the regression channel require price bars, so
`drawingToolAllowed(tool, pane)` returns false for those three tools on an indicator pane.

Moving a pane moves its drawings with it. Removing a pane leaves its drawings in the document and in the manager.
They appear on the chart again when a pane with that id returns. Use a different id for an unrelated indicator.
Older documents load unchanged. Upgrade every reader to 0.5 or later before saving drawings on lower panes.

### Anchors and scales

- **Anchors on the time axis**. The axis gives every bar one slot and leaves out
  time when nothing trades, so lines are straight in slots and an anchor is drawn at its slot's center. On a chart of
  the interval it was drawn on, or a coarser one, an anchor sits on the bar that contains its time; on a finer chart, on
  the first bar that opens at or after it. Past the last bar, the axis carries on at the chart's interval with no
  calendar. A future anchor keeps its slot while no bar arrives. Once bars arrive, it sits on the bar holding its time,
  which across a close or a holiday is earlier than the slot it was drawn to. Before the first loaded bar, the axis runs
  back the same way, and nothing throws.
- **Straight on any scale**: each anchor is placed with the pane's own price-to-y, logarithmic on a log scale, and lines
  run straight between the placed points. Rays, extended lines and horizontal and vertical lines are clipped to the
  pane. A drawing with a price at or below zero on a log scale is not drawn.
- **Fibonacci levels**: `0, 0.236, 0.382, 0.5, 0.618, 0.786, 1` by default; level `r` is at `end + (start - end) * r`
  (equal steps of price). With `spacing: 'logPrice'` the steps are equal in the logarithm of price, which is how the
  levels fall evenly on a log scale. Each level's label is one piece, "ratio price". It sits left of the levels' left
  end, centered on its line, when the whole label fits in the pane there, and otherwise just inside the left end, above
  its line. Labels are placed 0 and 1 first, then in the order of the level list, and one that would overlap a label
  already kept is left out, so no two overlap.
- **Fibonacci extension**: the move from the first anchor to the second, laid off again from the third. Level `r` is at
  `pullback + (end - start) * r`, with `0, 0.382, 0.618, 1, 1.272, 1.618, 2.618` by default. The levels run from the
  second anchor to the third, or on to the pane's right edge with `extendRight`, which is on by default. Its spacing and
  labels work as a retracement's do.
- **Pitchfork** (Andrews): the median line starts at the first anchor and runs through the middle of the line between
  the other two. A line through each of those two runs parallel to it, and all three end at the pane's edge.
  `innerLines` adds a dashed line halfway to each side. The middle is taken on the screen, so on a log scale it is the
  middle of the log prices. Where the middle is on the first anchor itself there is no direction, and only the line
  between the other two is drawn.
- **Regression channel**: the least-squares line of the closes from the first anchor's bar to the second's, and a line
  `deviations` standard deviations above and below it (2 by default). The deviation is that of the closes from the line,
  over the number of bars. On a log scale the fit is of the logarithm of the closes, so the channel is straight there
  too. It reads the chart's bars, and so depends on its interval; a changed or new last bar costs one step. It never
  reads a bar the chart does not hold. During a replay the chart holds the bars up to the cursor, so a channel whose end
  is still to come is fitted to the bars so far, ends at the cursor, and grows as bars arrive. `extendRight` carries the
  same line on past the last bar. A first anchor outside the loaded bars draws nothing. Moving it, or one of its ends,
  moves it through time alone.
- **Ellipse**: it touches the four sides of the box between its anchors, and is found by its inside and its edge, not by
  the box's corners. Its handles are at the corners.
- **Arrow**: the head's tip is the second anchor. The head grows with the line's width. An arrow shorter
  than its head has a smaller one.
- **Position**: the outcome (`positionOutcome`) reads the bars from the entry bar to the right edge, never a bar before
  the entry or past the bars loaded. It is target first, stop first, neither (`open`, or `expired` once the bars reach
  the right edge), or `ambiguous` when one bar reaches both. A bar's high and low cannot say which came first, and the
  chart never guesses. The part that played out is tinted. The labels give the target and stop with their change, and
  R:R with the outcome.
- **Anchored VWAP**: the sum of typical price `(high + low + close) / 3` times volume over the sum of volume, from the
  anchor's bar on. It depends on the chart's bars, and so on its interval; a changed or new last bar costs one step.
  Where no volume has traded it has no value, and an anchor outside the loaded bars draws nothing. Its label ends at the
  line's last drawn point, or at the pane's right edge where the line runs on past it. It sits above or below the line,
  on the side with more room, clear of the line. A side that would leave the pane or cover the rows of the last-price
  tag gives way to the other. While the drawing is selected or under the pointer, its latest value also shows as a chip
  on the price axis, placed as a horizontal line's chip is. A resting chart keeps a quiet axis.
- **Ruler**: price change, percent, bars and elapsed time. Shift and a drag on an empty chart measure without leaving a
  drawing; the next press or Escape takes the measure away.
- **Text note**: multi-line text on the pane's background, with no box and no pointer, in one of three sizes.
- **Callout**: multi-line text in a box sized to it, with a line to the point it names.
- **Editing text**, a callout's or a text note's, is up to you: `onTextEditRequest` hands you the text and
  the box, and `commitText` or `cancelText` ends the edit.

## Changes and history

Every change is a command, applied with `drawings.apply(command)`: `add`, `update` (some fields), `remove`, `reorder`
or `replaceAll`. Each has an exact inverse, so undo and redo (`undo`, `redo`, `canUndo`, `canRedo`) put back exactly
what was there. One drag, one text edit and one placement are one step each; remove all is one step; history holds the
latest 100 steps, and a new change clears what could be redone. The selection is not history.

Uncontrolled (the default), the drawings own the document. Controlled (`setControlled(true)`), your app does. Each
change is proposed to `onDocumentChange`, and drawn once you pass that same document object back to `setDocument`. A
change made before you answer is worked out from the one proposed before it. `commandDocument` gives the document the
next command will act on, including unanswered proposals. `document` gives the one on screen. To decline a proposal,
pass a fresh copy of the document to keep. This clears pending changes and history. Passing the current object again
does nothing. `onSelectionChange`, `onToolChange`, `onSwitchesChange` and
`onEditingChange` report the rest.

## Using the tools

- **Placing**: arm a tool (`arm(tool)`, or the rail), then click its points, or press, drag and let go for the next
  point. A horizontal line, a horizontal ray, a vertical line, a VWAP and a text note take one point. A parallel channel
  takes three (the second sets the first side's end, the third the other side's offset), and so do a pitchfork and a
  Fibonacci extension. A polyline takes as many as you like, and every other tool two. A position's second point sets
  its right edge and target, with the stop at half that distance the other way. After a placement the pointer comes back
  unless `keepDrawing` is on. Escape drops the points placed, then disarms, then clears the selection. With a finger,
  see Touch below.
- **Finishing a polyline**: double-click its last point, click or tap the last point again, or press Enter. For a
  button of your own, `viewport.drawings.finishPolyline()` does what Enter does: it keeps the points placed and leaves
  out the one under the pointer. It needs two points, and the 500th ends it.
- **Magnet** (`magnet` switch) always snaps time to a slot. On the main pane it also snaps price to the nearest open,
  high, low or close of that bar within 12 CSS pixels. Ctrl or Cmd held turns it the other way for the gesture. Shift
  keeps a trend line, ray, extended line, arrow, ruler or channel side level, and a polyline's point level with the one
  before it.
- **Selecting and editing**: a press on a drawing selects it and drags it, and a handle drags its own point; a press
  anywhere else pans the chart as before. Wheel and pinch zoom while a tool is armed. A locked drawing can be selected
  but not moved; hidden drawings (and every drawing while `hideAll` is on) are neither drawn nor found. The drawing
  under the pointer is drawn a pixel heavier and sets the cursor (move, grab over a handle, crosshair while placing).
- **Reach**: a line is found within half its width plus 4 CSS pixels of a mouse or pen (10 for a finger), and a
  handle within 6 (22 for a finger).
- **Touch**: a tap on a drawing selects it, and a drag that starts on the selected drawing moves it. While a tool is
  armed the chart takes every touch, so the page does not scroll, and a finger places a point when it lifts, however
  long it was down:
    - The first point of a tool with two or more: press and drag to draw. The first point is where the finger landed and
      the second is under it as it lifts. A tap, or a drag that ends within 16 CSS pixels of where it began, places the
      first point alone, where the finger landed.
    - The only point of a tool with one, and every later point: the shape shows under the finger at once and follows it
      until it lifts.
    - A polyline ends when a finger lifts on its last point, within a finger's reach of it.
    - A second finger takes back what the first was placing, and the two pinch the chart; points placed before stay. The
      finger left after a pinch pans. A touch the browser cancels places nothing.
- **Magnifier**: while a finger places a point or drags a handle, a round magnifier shows the chart under it at twice
  the size, with a small crosshair at the exact point picked, snapped as it will be placed. It sits above the finger, or
  beside or below it where there is no room, and always inside the chart. It is on the screen only: `captureFrame()`
  and the exports never have it, and neither does a mouse or a pen.
- **Reading the state**: `drawings.state.tool` is the armed tool and, while its `gesture.kind` is `placing`,
  `gesture.points` are the points placed for good. What a finger still down would place is in `gesture.preview` and
  `gesture.finger`.
- **Keys** work while the chart has the focus, and never while the user types in an input, a text area or an editable
  element. A key the drawings use is not passed on, so it does not scroll the page:

    | Key                      | Does                                                      |
    | ------------------------ | --------------------------------------------------------- |
    | Delete, Backspace        | Removes the selected drawing                              |
    | Escape                   | Drops the points placed, disarms, or clears the selection |
    | Enter                    | Finishes a polyline with two points or more               |
    | Cmd/Ctrl+Z               | Undo                                                      |
    | Shift+Cmd/Ctrl+Z, Ctrl+Y | Redo                                                      |
    | Cmd/Ctrl+D               | Duplicates the selection, 12 pixels right and down        |
    | Arrows                   | Nudge by a slot or a price step; with Shift, by ten       |
    | Single letters           | Arm tools, only those you set with `setShortcuts`         |

## How they are drawn

Drawings are drawn over the bars and the scene and under the crosshair and the axis tags, and never change the
auto-scale. By default they take a neutral color ("pencil", `theme.muted`). The palette (`drawingColor`) has ink
(`theme.text`), blue, violet and pink, in shades for dark and light backgrounds, each at least 3:1 against the
background; any `#RRGGBB` works too. Fills are faint. Labels use the chart's label sizes, in the drawing's color where
it reads at 4.5:1, and in the theme's text color where it does not.

A label that can lie over the bars (a Fibonacci level's, an anchored VWAP's, a text note's) sits on the pane's
background at full strength, so nothing behind the text shows through. It has the scene labels' padding (3 CSS pixels at
the sides, 2 above and below) and no outline. Chips (a line's measure, a position's levels, the ruler) and callouts keep
their outlined boxes. The accent color marks only the selected drawing's handles. Labels of different drawings keep off
each other, the selected drawing's first; they are not laid out against the scene's labels and flags. A horizontal
line's price chip goes through the axis tag layout, after levels and before series; a vertical line's time chip goes on
the time axis, and one that would cover another is left out. The chips do not widen the price axis. A drawing wholly out
of view is passed over after a look at its anchors' slots.

## The controls in React

<!-- example: examples/guides/drawing-tools.tsx -->

```tsx
import { EMPTY_DRAWING_DOCUMENT, type Bar, type DrawingDocument } from '@tapeplot/core';
import { Chart, DrawingTools, MainPane } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';

/**
 * The drawing rail at the chart's left, the selected drawing's toolbar and the callout editor, with the document in the
 * app's state: each change is proposed to `onDocumentChange` and drawn once it comes back as `document`.
 */
export function ChartWithDrawings({ bars, saved }: { bars: readonly Bar[]; saved?: DrawingDocument }): ReactNode {
    const [document, setDocument] = useState<DrawingDocument>(saved ?? EMPTY_DRAWING_DOCUMENT);
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={bars} style={{ height: 480 }}>
            <MainPane />
            <DrawingTools document={document} onDocumentChange={setDocument} shortcuts={{ t: 'trendLine', h: 'horizontalLine' }} />
        </Chart>
    );
}
```

`<DrawingTools>` puts the rail (`rail="left"`, `"top"` or `"none"`), the toolbar, the prompt and the callout editor over
the chart. Leave `document` out for the chart to keep it (`defaultDocument` to start from); `tool` and `selection`
follow their props when given, and every change is reported. A chart made again keeps the document and switches. The
pieces work alone: `<DrawingRail drawings theme />` anywhere (outside a chart too), `<DrawingToolbar>`,
`<DrawingPrompt>` and `<CalloutEditor>` inside a `<Chart>`; `useChartDrawings()` gives the chart's `ChartDrawings` and
`useDrawings(drawings)` its state. Without React, build your own controls on `viewport.drawings` alone: `arm`,
`setSwitches`, `apply`, `undo`, `redo`, `duplicateSelection`, `removeSelection`, `selectionBounds` (to place a toolbar,
in chart CSS pixels) and `textEditRequest` / `onTextEditRequest` with `commitText` and `cancelText` (to put an editor
over a callout or a text note). The rail, the toolbar and the prompt share one `<style>` element; a page with a
Content-Security-Policy gives them its `nonce` or allows the element by hash (see [Content Security
Policy](react.md#content-security-policy)).

### The rail

The rail holds the pointer, the twenty tools, then the magnet, keep drawing, hide all and remove all. At the left it
ends above the time axis (above the docked row, when there is one). Where the chart is too short for every button the
tools scroll, by wheel, by finger or as the keyboard's focus moves along them, and a shade at an edge shows that there
is more past it. The last four buttons do not scroll and are always in view. They stand under the tools, or beside them
in a chart too short to show three tools above them. The smaller buttons need about 810 pixels of chart height to show all
at once.

Along the top (`rail="top"`) the tools wrap, except beside docked controls, where they are one row that scrolls sideways.
There too the last four stay in view, at the right.

A `<DrawingRail>` you place yourself has the size its buttons need, and takes `style`. Give a vertical one a `maxHeight`
and its tools scroll in it.

### The selected drawing's toolbar

The toolbar has two layouts, set with `layout` on `<DrawingTools>` or `<DrawingToolbar>`:

- **`floating`**: one bar by the drawing, with its colors, widths, dashes and options, then Lock, Duplicate, Delete and
  Close. It follows the drawing as the chart moves, and is hidden while the drawing is out of view.
- **`docked`** puts Style, Edit text (for a callout or a text note), Lock, Duplicate, Delete and **Done** in one row
  over the time axis. When the row would cover the selected drawing and there is space above it, the row moves to the
  top of the chart. It never wraps in a chart 320 pixels wide or more, and shows every button's name where there is
  room. Style opens a panel toward the inside of the chart with the colors, widths, dashes, options and a Fibonacci
  drawing's levels. A regression channel has buttons for 1, 2 and 3 deviations, and a text note for its size in place of
  widths and dashes. The panel scrolls in a short chart, and closes with Style, Escape or Done, or when another drawing
  is selected. Every button is at least 44 CSS pixels each way. The row stays while the drawing is out of view.
  Duplicate and Edit text become available when the drawing is visible on its pane.

`auto`, the default, docks the toolbar where the primary pointer is a finger (`pointer: coarse`) or the chart is
narrower than 480 pixels (`DRAWING_CHROME.dockedBelow`), and follows a change of either. A rail at the left keeps clear
of the row.

Neither shows while a tool is armed, so a click or tap on the chart always places a point. The drawing stays selected,
and its toolbar comes back when the tool is put down.

Done and Close clear the selection, and so does Escape in the toolbar (with the Style panel open, Escape closes the
panel first). After Done, Close or Delete, the chart has the keyboard's focus.

Where the chart reaches the edge of the window, the docked controls keep off the safe area there (a phone's home
indicator or notch). That needs `viewport-fit=cover` in the page's viewport `<meta>`, without which the browser keeps
the page off it. A chart elsewhere on the page gets no extra space.

### The prompt

While a tool is armed and the layout is docked, `<DrawingTools>` shows a `<DrawingPrompt>` in the toolbar's place: one
line that says how to place the next point ("Drag to draw a trend line", then "Tap the other end"), and **Cancel**,
which puts the tool down. Only Cancel takes the pointer, so you can draw through the rest of the line. The instruction
is a polite live region. `prompt={false}` leaves it out. Used alone, `<DrawingPrompt>` shows whenever a tool is armed,
whatever the layout.

The [Getting started](getting-started.md#3-drawing-tools-and-a-saved-document) guide builds a small toolbar on
`viewport.drawings` without React and saves the document in `localStorage`.
