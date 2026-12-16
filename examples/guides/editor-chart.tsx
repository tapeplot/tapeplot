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

    // Every study is worked out again for new bars, and one that is new or changed as soon as it is.
    useEffect(() => {
        for (const study of editor.layout.panes.flatMap((pane) => pane.studies)) editor.setStudyData(study, outputsOf(bars, study));
    }, [editor, bars]);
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
