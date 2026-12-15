import { beforeAll, describe, expect, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    type Bar,
    type PreparedCompanion,
    type PreparedStory,
    type SceneItem,
    type StoryBar,
    type TradeStory
} from '@tapeplot/core';
import { sceneExtent } from '@tapeplot/core/internal';
import { COMPANION_BARS, CompanionChart, darkTheme, REPLAY_BEHAVIOR, tradeRibbonStyle, withAlpha } from '../src/index';
import { STORY_LOOK } from '../src/replay/storyScene';
import { installRecordingPath } from './recordingContext';
import { aggregate, companionsChangedAfter, drawCalls, RecordingViewport, START, storyDocument, withCompanions } from './storyFixture';

beforeAll(installRecordingPath);

const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

const companionOf = (prepared: PreparedStory, id: string): PreparedCompanion => {
    const found = prepared.companions.find((entry) => entry.companion.id === id);
    if (!found) throw new Error(`No companion ${id}`);
    return found;
};

function chart(
    document: TradeStory,
    id: string,
    bars?: number
): { chart: CompanionChart; viewport: RecordingViewport; prepared: PreparedStory } {
    const prepared = prepareStory(parseTradeStory(document));
    const viewport = new RecordingViewport();
    return {
        chart: new CompanionChart(viewport, companionOf(prepared, id), darkTheme, bars === undefined ? {} : { bars }),
        viewport,
        prepared
    };
}

const toBar = (row: StoryBar): Bar => ({ time: row[0], open: row[1], high: row[2], low: row[3], close: row[4], volume: row[5] });

const byKind = <K extends SceneItem['kind']>(items: readonly SceneItem[], kind: K): Extract<SceneItem, { kind: K }>[] =>
    items.filter((item): item is Extract<SceneItem, { kind: K }> => item.kind === kind);

const sceneOf = (viewport: RecordingViewport): readonly SceneItem[] => viewport.scene?.items ?? [];

/** What a viewport shows: with no bars, nothing, whatever range it was last given. */
const shown = (viewport: RecordingViewport): unknown =>
    viewport.bars.length === 0 ? { ...(viewport.state() as object), range: null } : viewport.state();

describe('a companion chart', () => {
    const document = withCompanions(storyDocument({ finer: true }));

    test('owns the view, measures the axis after every step, and shows its newest bars with the forming slot last', () => {
        const { chart: daily, viewport } = chart(document, 'daily');
        expect(viewport.behavior).toEqual(REPLAY_BEHAVIOR);
        expect(daily.bars).toBe(COMPANION_BARS);
        const frame = daily.show(at(20, 30));
        expect(frame).toEqual({ cursorTime: at(20, 30), closedBars: 12, forming: true, range: { from: -0.5, to: 12.5 } });
        expect(viewport.calls.at(-1)).toBe('measurePriceAxis');
        // Twelve days and the story's day as far as its bars have closed: twenty of them.
        expect(viewport.bars).toHaveLength(13);
        expect(viewport.bars.at(-1)).toEqual(toBar(aggregate(document.bars.slice(0, 20), START)));
        // A shorter camera, of the hourly bars.
        const { chart: hourly, viewport: hours } = chart(document, 'hourly', 6);
        expect(hourly.show(at(30, 10)).range).toEqual({ from: 0.5, to: 6.5 });
        expect(hours.range).toEqual({ from: 0.5, to: 6.5 });
        expect(hours.bars.at(-1)).toEqual(toBar(aggregate(document.bars.slice(24, 30), START + 2 * 3600)));
        expect(() => chart(document, 'daily', 1)).toThrow('A companion shows a whole number of 2 or more bars, got 1');
        expect(() => chart(document, 'daily', 7.5)).toThrow('got 7.5');
    });

    test('never draws a bar along a path: without bars that form it, the bar is absent until it closes', () => {
        const unformed = withCompanions(storyDocument({ finer: true }), { unformed: true });
        const { chart: daily, viewport } = chart(unformed, 'daily');
        for (const time of [at(0, 10), at(20, 30), at(59, 299)]) {
            expect(daily.show(time)).toMatchObject({ closedBars: 12, forming: false, range: { from: -0.5, to: 12.5 } });
            expect(viewport.bars).toHaveLength(12);
        }
        // The index forms from its own minutes, and only those closed: three minutes and a half into a quarter hour.
        const { chart: index, viewport: quarter } = chart(document, 'index');
        index.show(START + 900 + 210);
        const minutes = (document.companions![2]!.finerBars as { bars: StoryBar[] }).bars;
        expect(quarter.bars.at(-1)).toEqual(toBar(aggregate(minutes.slice(15, 18), START + 900)));
    });

    test('marks every fill on its own instrument, quietly, from when it is reached, and colors the exit by its result', () => {
        const { chart: hourly, viewport } = chart(document, 'hourly');
        hourly.show(at(31, 119));
        expect(sceneOf(viewport)).toEqual([]);
        hourly.show(at(31, 120));
        const style = tradeRibbonStyle(darkTheme);
        const entryPrice = document.executions[0]!.price;
        // The entry is in the story's third hour: the hour forming, slot 4 + 2.
        expect(byKind(sceneOf(viewport), 'marker')).toEqual([
            {
                kind: 'marker',
                id: 'execution-0',
                at: { index: 6, price: entryPrice },
                shape: 'circle',
                radius: STORY_LOOK.markRadius,
                fill: style.line
            }
        ]);
        expect(byKind(sceneOf(viewport), 'segment')).toEqual([
            {
                kind: 'segment',
                id: 'execution-0',
                from: { index: 6, price: entryPrice },
                to: { index: 6.5, price: entryPrice },
                stroke: withAlpha(style.line, STORY_LOOK.dimmed),
                width: 1,
                layer: 'below'
            }
        ]);
        // No labels: nothing on a companion competes with the story's own chart.
        expect(byKind(sceneOf(viewport), 'text')).toEqual([]);

        // After the exit the hairlines stop at it, the exit is in the color of its result, and it follows the cursor on.
        const after = hourly.show(at(59, 200));
        expect(after.closedBars).toBe(8);
        const markers = byKind(sceneOf(viewport), 'marker');
        expect(markers.map((marker) => marker.id)).toEqual(['execution-0', 'execution-3', 'execution-4', 'execution-5']);
        expect(markers.at(-1)!.fill).toBe(style.profit.fill);
        expect(markers.at(-1)!.at.index).toBe(7);
        for (const segment of byKind(sceneOf(viewport), 'segment')) expect(segment.to.index).toBe(7);
        // Stops are not fills.
        expect(markers.some((marker) => marker.id === 'execution-1')).toBe(false);
    });

    test('marks the entry and exit on another instrument with upright lines that take nothing from the price fit', () => {
        const { chart: index, viewport } = chart(document, 'index');
        for (const time of [at(31, 200), at(50, 30)]) {
            const frame = index.show(time);
            const segments = byKind(sceneOf(viewport), 'segment');
            expect(segments.map((segment) => segment.id)).toEqual(time > at(44, 240) ? ['execution-0', 'execution-5'] : ['execution-0']);
            const range = frame.range!;
            const shown = viewport.bars.slice(Math.max(0, Math.ceil(range.from - 0.5)), Math.floor(range.to + 0.5) + 1);
            const low = Math.min(...shown.map((bar) => bar.low));
            const high = Math.max(...shown.map((bar) => bar.high));
            for (const segment of segments) {
                expect(segment.from.index).toBe(segment.to.index);
                expect([segment.from.price, segment.to.price]).toEqual([low, high]);
            }
            // The entry was two minutes into the story's bar 31, in the index's quarter hour from 2:30 after its start.
            expect(segments[0]!.from.index).toBe(10);
            const extent = { min: 0, max: 0 };
            expect(sceneExtent(viewport.scene!, range.from - 0.5, range.to + 0.5, extent)).toBe(true);
            expect(extent).toEqual({ min: low, max: high });
        }
        expect(byKind(sceneOf(viewport), 'marker')).toEqual([]);
    });

    test('a frame is the same however it is reached: played forward, scrubbed back, or shown at once', () => {
        for (const id of ['daily', 'hourly', 'index']) {
            const played = chart(document, id);
            const times: number[] = [];
            for (let time = at(0); time <= at(60); time += 41) times.push(time);
            for (let k = 0; k < 40; k++) times.push(at(0) + Math.round((((k * 7919) % 1000) / 1000) * 18_000));
            for (const time of times) {
                const frame = played.chart.show(time);
                const fresh = chart(document, id);
                expect(fresh.chart.show(time)).toEqual(frame);
                expect(shown(played.viewport)).toEqual(shown(fresh.viewport));
            }
            const forward = chart(document, id);
            for (let time = at(0); time <= at(60); time += 41) forward.chart.show(time);
            expect(forward.viewport.calls.filter((call) => call === 'setBars').length).toBe(1);
        }
    });

    test('takes its scene off on dispose, and refuses to draw after', () => {
        const { chart: daily, viewport } = chart(document, 'daily');
        daily.show(at(40));
        daily.setTheme(darkTheme);
        expect(viewport.calls).toContain('setTheme');
        daily.dispose();
        expect(viewport.scene).toBeNull();
        expect(() => daily.show(at(41))).toThrow('This companion chart has been disposed');
    });
});

/**
 * The story with everything after `time` changed: its bars and finer bars not closed by then (each bar made again from
 * the minutes changed), later fills, and every companion bar and finer bar not closed by then.
 */
function changedAfter(document: TradeStory, time: number): TradeStory {
    const scale = (price: number): number => Math.round(price * 3 * 100) / 100;
    const scaled = (bar: StoryBar): StoryBar => [bar[0], scale(bar[1]), scale(bar[2]), scale(bar[3]), scale(bar[4]), bar[5] * 7];
    const finer = document.finerBars!;
    const minutes = finer.bars.map((bar) => (bar[0] + finer.intervalSeconds <= time ? bar : scaled(bar)));
    const bars = document.bars.map((bar) =>
        aggregate(
            minutes.filter((minute) => minute[0] >= bar[0] && minute[0] < bar[0] + 300),
            bar[0]
        )
    );
    return {
        ...document,
        bars,
        finerBars: { intervalSeconds: finer.intervalSeconds, bars: minutes },
        executions: document.executions.map((execution) =>
            execution.time > time ? { ...execution, price: scale(execution.price) } : execution
        ),
        companions: companionsChangedAfter(document, time),
        outcome: document.executions.some((execution) => execution.kind === 'exit' && execution.time <= time) ? document.outcome! : {}
    };
}

describe('no look-ahead in what a companion chart draws', () => {
    for (const unformed of [false, true]) {
        test(`changing everything after the cursor changes nothing given to the viewport or drawn (${unformed ? 'a day its bars do not form' : 'formed'})`, () => {
            const document = withCompanions(storyDocument({ finer: true }), { unformed });
            const prepared = prepareStory(parseTradeStory(document));
            const { timeline } = prepared;
            let compared = 0;
            for (let time = 0; time <= timeline.duration; time += 397) {
                const cursorTime = prepared.source.cursor(timeline.positionAt(time)).view.cursorTime;
                const changed = changedAfter(document, cursorTime);
                for (const id of ['daily', 'hourly', 'index']) {
                    const original = chart(document, id, 12);
                    const other = chart(changed, id, 12);
                    expect(other.chart.show(cursorTime)).toEqual(original.chart.show(cursorTime));
                    expect(shown(other.viewport)).toEqual(shown(original.viewport));
                    expect(drawCalls(other.viewport.scene, other.viewport.bars)).toEqual(
                        drawCalls(original.viewport.scene, original.viewport.bars)
                    );
                    compared++;
                }
            }
            expect(compared).toBe(3 * (Math.floor(timeline.duration / 397) + 1));
        });
    }

    test('the changed story is changed: after the cursor, its bars, fills and companions differ', () => {
        const document = withCompanions(storyDocument({ finer: true }));
        const changed = changedAfter(document, at(20, 90));
        expect(changed.bars[19]).toEqual(document.bars[19]!);
        expect(changed.bars[20]).not.toEqual(document.bars[20]!);
        expect(changed.companions![0]!.bars.at(-1)).not.toEqual(document.companions![0]!.bars.at(-1)!);
        expect(changed.companions![2]!.bars.at(-1)).not.toEqual(document.companions![2]!.bars.at(-1)!);
        expect(changed.executions[0]!.price).not.toBe(document.executions[0]!.price);
    });
});
