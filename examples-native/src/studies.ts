import type { Bar, Study, StudyOutputs } from '@tapeplot/core';
import type { TapeplotSession } from '@tapeplot/react-native';
import { averageAt, movingAverage } from '../../examples/getting-started/data';

const LENGTH = 20;

/** A 20-bar average of the closes, which the app works out: Tapeplot draws studies and computes none. */
export const AVERAGE: Study = {
    id: 'average',
    name: `SMA ${LENGTH}`,
    source: 'average',
    params: { length: LENGTH },
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1.5 }],
    levels: []
};

export const VOLUME: Study = {
    id: 'volume',
    name: 'Volume',
    source: 'volume',
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'orchid', width: 1 }],
    levels: []
};

const SOURCES: Readonly<Record<string, { all(bars: readonly Bar[]): number[]; last(bars: readonly Bar[]): number }>> = {
    average: { all: (bars) => movingAverage(bars, LENGTH), last: (bars) => averageAt(bars, bars.length - 1, LENGTH) },
    volume: { all: (bars) => bars.map((bar) => bar.volume), last: (bars) => bars.at(-1)?.volume ?? Number.NaN }
};

function sourceOf(study: Study): (typeof SOURCES)[string] {
    const source = SOURCES[study.source];
    if (!source) throw new Error(`The app has no source "${study.source}"`);
    return source;
}

/** Works out every value of the studies the chart asks about. */
export function fillStudies(studies: readonly Study[], session: TapeplotSession): void {
    for (const study of studies) {
        const outputs: StudyOutputs = { value: sourceOf(study).all(session.bars()) };
        session.watch(session.setStudyData(study, outputs));
    }
}

/** Follows a live bar with each study's value at it. */
export function followStudies(session: TapeplotSession): void {
    const bars = session.bars();
    const { chart } = session.snapshot();
    if (!chart || bars.length === 0) return;
    const waiting = new Set(chart.pendingStudies);
    for (const study of chart.state.layout.panes.flatMap((pane) => pane.studies)) {
        if (waiting.has(study.id)) continue;
        session.watch(session.setStudyValue(study.id, bars.length - 1, { value: sourceOf(study).last(bars) }));
    }
}
