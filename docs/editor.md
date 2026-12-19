# Saved charts and commands

A `ChartEditor` holds what one chart shows as plain JSON: its panes and studies, its drawings, and where it is looking.
Save it, send it or reopen it later, and the chart is the same. Every change is a command, so a toolbar, a keyboard
shortcut and an AI agent change a chart in the same way, and one undo history covers the layout and the drawings.

Use it for a chart people set up themselves. A chart your code decides is simpler with the viewport's own methods
([Charts and panes](charts.md)) or with `<Chart>` ([React](react.md)), and both stay as they are.

- `@tapeplot/core` has the editor, the parsers and the commands. They need no browser.
- `@tapeplot/web` draws an editor on a viewport with `bindChart`.
- `@tapeplot/react` draws one with `<EditorChart>`.

## Save and restore

This component opens with the chart saved last time, adds or removes a moving average, and saves on request.

<!-- example: examples/guides/editor-chart.tsx -->

```tsx
import { ChartEditor, parseChartState, type Bar, type ChartState, type Study, type StudyOutputs } from '@tapeplot/core';
import { DrawingTools, EditorChart, useEditorState } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import { useEffect, useState, type ReactNode } from 'react';
import { movingAverage } from '../getting-started/data';

const STORAGE_KEY = 'example-chart';

/** The studies this app can work out, by the `source` a layout names them with. Tapeplot works out none itself. */
const SOURCES: Readonly<Record<string, (bars: readonly Bar[], study: Study) => StudyOutputs>> = {
    average: (bars, { params }) => ({ value: movingAverage(bars, Number(params['length'])) }),
    volume: (bars) => ({ value: bars.map((bar) => bar.volume) })
};

/** A layout may come from anywhere, so a study this app cannot draw is refused with a reason. */
function checkStudy({ source, params }: Study): string | null {
    if (!Object.hasOwn(SOURCES, source)) return `has no source "${source}"`;
    const length = params['length'];
    if (source === 'average' && !(Number.isInteger(length) && Number(length) > 0)) return 'needs a length of 1 or more';
    return null;
}

const averageOf = (length: number): Study => ({
    id: `average-${length}`,
    name: `SMA ${length}`,
    source: 'average',
    params: { length },
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1.5 }],
    levels: []
});

/** A chart whose panes, studies, drawings and view are saved when the person asks, and are there when they come back. */
export function SavedChart({ bars }: { bars: readonly Bar[] }): ReactNode {
    const [editor] = useState(() => {
        const saved = localStorage.getItem(STORAGE_KEY);
        const state: Partial<ChartState> = saved === null ? {} : parseChartState(JSON.parse(saved));
        return new ChartEditor({ ...state, checkStudy });
    });
    const { pendingStudies, layout, canUndo } = useEditorState(editor);
    const studies = layout.panes.flatMap((pane) => pane.studies);

    // New bars leave every study without values, and each is worked out as soon as it has none.
    useEffect(() => editor.clearStudyData(), [editor, bars]);
    useEffect(() => {
        for (const study of editor.pendingStudies) editor.setStudyData(study, outputsOf(bars, study));
    }, [editor, bars, pendingStudies]);

    const toggleAverage = (): void =>
        editor.dispatch(
            studies.some(({ id }) => id === 'average-20')
                ? { type: 'removeStudy', id: 'average-20' }
                : { type: 'addStudy', study: averageOf(20), pane: 'main' }
        );
    return (
        <>
            <button onClick={toggleAverage}>SMA 20</button>
            <button disabled={!canUndo} onClick={() => editor.undo()}>
                Undo
            </button>
            <button onClick={() => localStorage.setItem(STORAGE_KEY, JSON.stringify(editor.state))}>Save</button>
            <EditorChart
                editor={editor}
                theme={darkTheme}
                barIntervalSeconds={60}
                timeZone="America/New_York"
                bars={bars}
                style={{ height: 480 }}
            >
                <DrawingTools />
            </EditorChart>
        </>
    );
}

function outputsOf(bars: readonly Bar[], study: Study): StudyOutputs {
    const source = SOURCES[study.source];
    if (!source) throw new Error(`No source "${study.source}"`);
    return source(bars, study);
}
```

## What is saved

`editor.state` is the whole chart. Its three parts can also be saved apart, to use one layout for every instrument, say,
while each keeps its own drawings:

| Part       | Holds                                                         | Changed by                         | Undo |
| ---------- | ------------------------------------------------------------- | ---------------------------------- | ---- |
| `layout`   | bar style, panes, their sizes, price scales and studies       | commands, and dragging a separator | yes  |
| `drawings` | the [drawing document](drawings.md#the-document)              | commands, and drawing on the chart | yes  |
| `view`     | the stretch of time shown, and price ranges dragged by a user | panning, zooming, and `setView`    | no   |

`parseChartState`, `parseChartLayout`, `parseChartView` and `parseDrawingDocument` read each back. They check every field
and refuse one they do not know, with a `ChartStateError` (or a `DrawingDocumentError`) naming the first wrong one, such as
`layout.panes[1].studies[0].series[0].width`. `CHART_LAYOUT_LIMITS` says how large a layout may be. `ChartEditor` makes the
same checks on what it is given.

`editor.load({ layout, view, drawings })` replaces the parts you pass, as for another instrument. Loading is not a step of
undo, and undo forgets its earlier steps for those parts only.

### Price bar style

Use `editor.dispatch({ type: 'setBarStyle', style: 'ohlc' })` to change how the main pane draws prices.
The editor owns this setting while bound, including in `<EditorChart>`. The [three styles](charts.md#price-bar-styles)
are `candles`, `hollowCandles` and `ohlc`. The editor saves the choice in `layout.barStyle` and leaves the field out
for ordinary candles, so earlier layouts open as before. A reader from before 0.5 rejects a layout with the new field.

### Panes

`layout.panes[0]` is the main pane, with the bars; it cannot be moved or removed. Each pane has an `id` of your choosing, a
`size` (`{ weight }`, its share of the height, or `{ height }` in CSS pixels), a price `scale`, and its `studies`, drawn in
order with the first at the bottom. A lower pane's id also identifies its [drawings](drawings.md#indicator-panes).
Moving a pane keeps them with it. Removing it keeps them in the document for when that id returns.

### Studies

A study is everything one indicator draws. Bollinger bands are one study with a band and a middle line, so they are added,
hidden and removed together.

<!-- quoted from: packages/core/src/chartLayout.ts -->

```ts
export interface Study {
    /** Unique within the layout. */
    readonly id: string;
    /** What a legend calls it, such as `SMA 20`. */
    readonly name: string;
    readonly source: string;
    readonly params: { readonly [key: string]: JsonValue };
    /** Whether it is kept but not drawn. */
    readonly hidden: boolean;
    /** In drawing order, the first at the bottom. */
    readonly series: readonly StudySeries[];
    readonly levels: readonly StudyLevel[];
}
```

Tapeplot calculates no indicators. `source` and `params` mean something to your app only: use them to say which indicator
it is and how it is set. `series` and `levels` say how to draw it, and each series names the `output` it draws.

### Colors

A color is a name or six-digit hex. Names follow the theme, so one layout suits the dark and the light theme: `ink`,
`neutral`, `blue`, `violet`, `pink`, `green`, `orchid`, `accent`, `up`, `down`, `pos` and `neg`. `colors` on `<EditorChart>` and
`bindChart` puts your own shades in their place. Anything filled has an `opacity` beside its color.

## Values

A layout never holds a study's values. `editor.pendingStudies` lists the studies on the chart that have none yet, or whose
`source`, `params` or outputs changed since they got theirs. Work them out and hand them over:

- `editor.setStudyData(study, outputs)` gives all of a study's values, as one value per bar or as `{ points }` with times.
  Pass the study you worked them out for. If it has changed or gone in the meantime, the values are out of date:
  nothing is drawn, and it returns `false`. The old line stays up until the new values arrive.
- `editor.setStudyValue(id, barIndex, values)` changes one bar, for live data. Only that study's series are touched.

Values must be ones a chart can draw. `setStudyData` throws for an infinite value, for points out of time order, and for a
`range` with one output by bar and the other as points.

When you replace the chart's bars, call `editor.clearStudyData()`. Every study is then pending, and so is one that undo
brings back later. Adding a bar at the end, or changing the last one, needs only `setStudyValue`.

`checkStudy` decides which studies your app accepts. It is called for every study that is new or changed, saved layouts
included. Return what is wrong, or null.

## Commands

`editor.dispatch(command)` makes one change and one step of undo:

| Command                                           | Does                                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| `addStudy` `{ study, pane, index? }`              | adds a study to a pane, on top unless `index` says where                |
| `addStudy` `{ study, newPane, paneIndex? }`       | adds it in a new pane, at the bottom unless `paneIndex` says where      |
| `updateStudy` `{ id, changes }`                   | changes some fields; `params`, `series` and `levels` are replaced whole |
| `updateSeries` `{ study, id, changes }`           | changes some fields of one series                                       |
| `moveStudy` `{ id, pane }` or `{ id, newPane }`   | moves it, with the same choices as `addStudy`                           |
| `removeStudy` `{ id }`                            | removes it                                                              |
| `addPane`, `updatePane`, `movePane`, `removePane` | the same for panes                                                      |
| `setBarStyle` `{ style }`                         | changes the [price bar style](#price-bar-style)                         |
| `replaceLayout` `{ layout }`                      | replaces the bar style and every pane, as a template does               |
| `drawings` `{ command }`                          | makes a [drawing command](drawings.md)                                  |
| `batch` `{ commands }`                            | makes up to 256 changes as one step                                     |

In `changes`, null takes an optional field off. A pane below the main one goes when its last study is removed or moved away.

A command that cannot be made throws a `ChartStateError` and changes nothing. In a batch, if one change fails none is made.
A command that leaves everything as it was is not a step of undo.

`dispatch` also takes actions, which are not steps of undo: `undo`, `redo`, `setView`, `selectDrawing`, `armTool` and
`showCrosshair`. The last three need a chart on screen and throw without one.

Commands and actions are plain JSON, so they can come from an agent, a test or another window. `dispatch` checks them in
full. `parseChartCommand` checks one without a chart, all but the fields in `changes`, which depend on what they change.

## Drawing an editor without React

`bindChart(viewport, editor, { theme })` draws the editor on a new viewport and keeps both in step: commands change the
chart, and what the user does on the chart goes to the editor. The editor then owns the chart's panes, series and drawings.
Bars, scenes and levels of your own still go on through the viewport; `binding.paneIndex(id)` says where a pane is now.

- Change the theme with `binding.setTheme(theme)`, so the layout's colors follow it.
- Call `binding.release()` before you destroy the viewport. This restores the viewport's original bar style.
  The editor keeps everything and can be drawn again.
- An editor draws one chart at a time.
- The view you load or set stays through new bars, a new size and a wider price axis, until someone moves the chart.
- On a chart of times, columns colored `barDirection` all take one color, that of a flat bar, since times have no direction.

## In React

`<EditorChart editor={editor}>` takes every prop of `<Chart>`. Inside it:

- `<EditorPane id="rsi">` draws your own levels, scene and HTML over the pane with that id, wherever the pane moves.
  Panes and series are the editor's, so `<Pane>`, `<MainPane>` and series components throw.
- `<DrawingTools>` works as usual without a `document`; its undo and redo cover the layout too.
- `useEditorState(editor)` gives the layout, the drawings, `canUndo`, `canRedo` and `pendingStudies`. It re-renders when one
  of them changes, and not for a pan or a live value. `useChartEditor()` gives the editor of the chart it is called in.

Outside React, `editor.onChange` is called for the layout, the drawings and the history, and `editor.onViewChange` for the
view, on every frame of a pan. Wait for a pause before you save the view.
