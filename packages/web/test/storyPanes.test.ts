import { beforeAll, describe, expect, test } from 'bun:test';
import { LABEL_GAP, labelHeight, labelLeft, labelTop, labelWidth, TEXT_FONT_SIZES, storyValueText } from '@tapeplot/core/internal';
import {
    parseTradeStory,
    prepareStory,
    type SceneItem,
    type TextItem,
    type TradeStory,
    storyPaneValueText,
    storyReadingText
} from '@tapeplot/core';
import { darkTheme, STORY_PANES, StoryChart, storyPaneWeight, withAlpha } from '../src/index';
import { STORY_LABEL_PRIORITY, STORY_LOOK } from '../src/replay/storyScene';
import { installRecordingPath } from './recordingContext';
import { changedAfter, drawCalls, RecordingViewport, storyDocument, withPanes } from './storyFixture';

beforeAll(installRecordingPath);

function chart(document: TradeStory): { chart: StoryChart; viewport: RecordingViewport } {
    const viewport = new RecordingViewport();
    return { chart: new StoryChart(viewport, prepareStory(parseTradeStory(document)), darkTheme), viewport };
}

const VEIL = withAlpha(darkTheme.bg, STORY_LOOK.spotlightVeil);

/** The items of a pane's scene with an id. */
const byId = (viewport: RecordingViewport, pane: number, id: string): SceneItem[] =>
    (viewport.scenes.get(pane)?.items ?? []).filter((item) => 'id' in item && item.id === id);

const seriesStyle = (viewport: RecordingViewport, index: number) => viewport.series[index + 1]!.style;

/** The play time at the end of chapter `index`, in its hold. */
function endOf(document: TradeStory, index: number): number {
    const timeline = prepareStory(parseTradeStory(document)).timeline;
    return timeline.chapterStart(index + 1) - 1;
}

describe("a story's lower panes", () => {
    test('are added under the price pane, sharing STORY_PANES.share of the height, a fixed range kept, and taken off on dispose', () => {
        const { chart: story, viewport } = chart(withPanes(storyDocument()));
        const weight = storyPaneWeight(2);
        expect(viewport.paneWeights()).toEqual([1, weight, weight]);
        expect((2 * weight) / (1 + 2 * weight)).toBeCloseTo(STORY_PANES.share[2]!, 9);
        const paneFormat = { kind: 'custom', format: storyPaneValueText };
        expect(viewport.panes[1]!.scale).toEqual({ format: paneFormat, range: { min: 0, max: 100 } });
        expect(viewport.panes[2]!.scale).toEqual({ format: paneFormat });
        expect([50, 0.25, 0.002, 0.1 + 0.2, -0.0000001, 999, 8596, 1_250_000].map(storyPaneValueText)).toEqual([
            '50',
            '0.25',
            '0.002',
            '0.3',
            '0',
            '999',
            '8.6K',
            '1.3M'
        ]);
        // The result's area first, then the story's series: the average and the EMA on the price pane, RSI and volume below.
        expect(viewport.series.map((entry) => [entry.kind, entry.pane])).toEqual([
            ['area', 0],
            ['line', 0],
            ['line', 0],
            ['line', 1],
            ['histogram', 2]
        ]);
        story.dispose();
        expect(viewport.calls.filter((call) => call.startsWith('removePane'))).toEqual(['removePane 2', 'removePane 1']);
        expect(viewport.series.every((entry) => entry.removed)).toBe(true);
        expect(() => storyPaneWeight(3)).toThrow('A story chart lays out 1 to 2 lower panes, not 3');
    });

    test('a chapter lighting readings lifts their lines over the veil in every pane, marks them on their lines and names them', () => {
        const document = withPanes(storyDocument());
        const { chart: story, viewport } = chart(document);
        const frame = story.show(endOf(document, 1));
        expect(frame.chapter).toBe(1);
        const [average, ema, rsi, volume] = [0, 1, 2, 3].map((k) => seriesStyle(viewport, k));
        expect(ema).toMatchObject({ color: darkTheme.accent, width: STORY_LOOK.ruleLine, overSceneBands: true });
        expect(rsi).toMatchObject({ overSceneBands: true });
        expect(average).not.toHaveProperty('overSceneBands');
        expect(volume).not.toHaveProperty('overSceneBands');
        // A veil in every pane.
        for (const pane of [0, 1, 2]) {
            expect(viewport.scenes.get(pane)!.items.some((item) => item.kind === 'band' && item.fill === VEIL)).toBe(true);
        }
        const values = (id: string) => document.series!.find((entry) => entry.id === id)!.values;
        // Each reading is a mark centered on its line at its bar, its label beside it, to the right first.
        const emaAt = { index: 30, price: values('ema')[30] };
        expect(byId(viewport, 0, 'cross')).toMatchObject([
            { kind: 'marker', at: emaAt, radius: STORY_LOOK.markRadius, fill: darkTheme.accent },
            {
                kind: 'text',
                at: emaAt,
                text: `Close above EMA 8 ${storyValueText(document.bars[30]![4])} · rule`
            }
        ]);
        expect(byId(viewport, 0, 'cross')[0]).not.toHaveProperty('label');
        expect(byId(viewport, 0, 'cross')[1]).toMatchObject({ placement: 'right', priority: STORY_LABEL_PRIORITY.evidence });
        const rsiAt = { index: 30, price: values('rsi')[30] };
        expect(byId(viewport, 1, 'oversold')).toMatchObject([
            { kind: 'marker', at: rsiAt },
            { kind: 'text', at: rsiAt }
        ]);
        // A level in a lower pane is named at its line's right end, after a reading there, its start under the title;
        // then before its end, then over, under or on the line, sliding from its end to its start.
        expect(byId(viewport, 1, 'thirty')).toMatchObject([
            { kind: 'segment', from: { index: -0.5, price: 30 }, to: { index: 30.5, price: 30 }, layer: 'above', stroke: darkTheme.accent },
            {
                kind: 'text',
                text: 'RSI 30 · rule',
                at: { index: 30, price: 30 },
                placement: 'right',
                fallbacks: [
                    { placement: 'above' },
                    { placement: 'below' },
                    { at: { index: -0.5, price: 30 }, placement: 'right' },
                    { placement: 'left' },
                    { placement: 'above', slideTo: -0.5 },
                    { placement: 'below', slideTo: -0.5 },
                    { placement: 'center', slideTo: -0.5 }
                ],
                priority: STORY_LABEL_PRIORITY.lowerLevel
            }
        ]);
        expect(STORY_LABEL_PRIORITY.lowerLevel).toBeLessThan(STORY_LABEL_PRIORITY.evidence);
        expect(STORY_LABEL_PRIORITY.lowerLevel).toBeGreaterThan(STORY_LABEL_PRIORITY.series);
        // The lit lines end at their readings, which name them; the unlit ones are not named.
        expect(frame.position).toBe(31);
        for (const [pane, id] of [
            [0, 'ema'],
            [1, 'rsi'],
            [0, 'average'],
            [2, 'volume-bars']
        ] as const) {
            expect(byId(viewport, pane, id)).toEqual([]);
        }
        // The card stands on the RSI reading in its pane.
        expect(frame.card).toMatchObject({ index: 30, price: values('rsi')[30], pane: 1 });
        expect(frame.card!.evidence.id).toBe('oversold');
        // The title chips' values: each pane's first series on its newest bar.
        const closed = Math.floor(frame.position);
        expect(frame.panes).toEqual([
            { id: 'rsi-pane', pane: 1, title: 'RSI 14', value: storyPaneValueText(values('rsi')[closed - 1]!), color: darkTheme.accent },
            {
                id: 'volume-pane',
                pane: 2,
                title: 'Volume',
                value: storyPaneValueText(values('volume-bars')[closed - 1]!),
                color: darkTheme.muted
            }
        ]);
    });

    test('a lit line not ending at a reading is named at its end, after evidence', () => {
        const base = withPanes(storyDocument());
        const chapters = base.storyboard!.chapters.map((chapter) =>
            chapter.title === 'Holding' ? { ...chapter, spotlight: ['ema'] } : chapter
        );
        const document: TradeStory = { ...base, storyboard: { chapters } };
        const { chart: story, viewport } = chart(document);
        story.show(endOf(document, 3));
        expect(seriesStyle(viewport, 1)).toMatchObject({ overSceneBands: true });
        expect(seriesStyle(viewport, 2)).not.toHaveProperty('overSceneBands');
        expect(byId(viewport, 0, 'ema')).toMatchObject([
            { kind: 'text', text: 'EMA 8 · rule', placement: 'right', priority: STORY_LABEL_PRIORITY.series }
        ]);
        expect(byId(viewport, 1, 'rsi')).toEqual([]);
        // The readings, out of the spotlight, are dimmed and unlabeled.
        expect(byId(viewport, 0, 'cross')).toMatchObject([{ kind: 'marker', fill: withAlpha(darkTheme.accent, STORY_LOOK.dimmed) }]);
    });

    test('at rest every line keeps its own style and is named at its end, after the badge; the forming value is its end', () => {
        const document = withPanes(storyDocument({ finer: true }));
        const { chart: story, viewport } = chart(document);
        const timeline = prepareStory(parseTradeStory(document)).timeline;
        // Inside the holding chapter, a bar forming from its minutes.
        const frame = story.show(timeline.chapterStart(3) + 1234);
        expect(frame.chapter).toBe(3);
        expect(viewport.series.slice(1).some((entry) => 'overSceneBands' in entry.style)).toBe(false);
        const forming = Math.floor(frame.position);
        expect(frame.position % 1).not.toBe(0);
        const ema = document.series!.find((entry) => entry.id === 'ema')!;
        expect(byId(viewport, 0, 'ema')).toMatchObject([
            { kind: 'text', at: { index: forming, price: ema.formingValues![forming] }, priority: STORY_LABEL_PRIORITY.seriesAtRest }
        ]);
        expect(byId(viewport, 0, 'average')).toMatchObject([{ kind: 'text', text: 'Average · context' }]);
        expect(byId(viewport, 2, 'volume-bars')).toMatchObject([{ kind: 'text', text: 'Volume · context' }]);
        expect(STORY_LABEL_PRIORITY.seriesAtRest).toBeLessThan(STORY_LABEL_PRIORITY.badge);
        expect(STORY_LABEL_PRIORITY.series).toBeLessThan(STORY_LABEL_PRIORITY.evidence);
    });

    test('a lit regime is lifted out of the veil in every pane', () => {
        const base = withPanes(storyDocument());
        const chapters = base.storyboard!.chapters.map((chapter) =>
            chapter.title === 'Holding' ? { ...chapter, spotlight: ['trend'] } : chapter
        );
        const document: TradeStory = { ...base, storyboard: { chapters } };
        const { chart: story, viewport } = chart(document);
        story.show(endOf(document, 3));
        for (const pane of [0, 1, 2]) {
            const veils = viewport.scenes.get(pane)!.items.filter((item) => item.kind === 'band' && item.fill === VEIL);
            // The regime runs from bar 33 to the last bar shown, 43: the veil stops at its start and starts again after it.
            expect(veils).toHaveLength(2);
            expect(veils[0]).toMatchObject({ toIndex: 32.5 });
            expect(veils[1]).toMatchObject({ fromIndex: 43.5 });
        }
    });
});

describe('no look-ahead in lower panes and lit lines', () => {
    for (const finer of [false, true]) {
        test(`changing everything after the cursor changes nothing in any pane (${finer ? 'finer bars' : 'path'})`, () => {
            const document = withPanes(storyDocument({ finer }));
            const timeline = prepareStory(parseTradeStory(document)).timeline;
            let compared = 0;
            for (let time = 0; time <= timeline.duration; time += 397) {
                const original = chart(document);
                const frame = original.chart.show(time);
                const changed = chart(changedAfter(document, frame.cursorTime, Math.floor(frame.position)));
                expect(changed.chart.show(time)).toEqual(frame);
                expect(changed.viewport.state()).toEqual(original.viewport.state());
                for (const pane of [0, 1, 2]) {
                    expect(drawCalls(changed.viewport.scenes.get(pane) ?? null, changed.viewport.bars)).toEqual(
                        drawCalls(original.viewport.scenes.get(pane) ?? null, original.viewport.bars)
                    );
                }
                compared++;
            }
            expect(compared).toBe(Math.floor(timeline.duration / 397) + 1);
        });
    }

    test("a lower pane's reading and its title chip write the value alike, to two decimals, as its axis abbreviates", () => {
        expect([82.455899, 66, 0.002345, 0.5, -0.125, 0, 999.996, 8596, -1234].map(storyReadingText)).toEqual([
            '82.46',
            '66',
            '0.0023',
            '0.5',
            '-0.13',
            '0',
            '1000',
            '8.6K',
            '-1.2K'
        ]);
        const base = withPanes(storyDocument());
        const shift = (value: number): number => value + 0.123456;
        const unrounded = {
            ...base,
            series: base.series!.map((entry) =>
                entry.id === 'rsi' ? { ...entry, values: entry.values.map((value) => (value === null ? null : shift(value))) } : entry
            ),
            evidence: base.evidence!.map((item) =>
                item.id === 'oversold' && item.type === 'indicator' ? { ...item, value: shift(item.value) } : item
            )
        };
        const { chart: story, viewport } = chart(unrounded);
        const frame = story.show(endOf(unrounded, 1));
        const rsi = unrounded.series.find((entry) => entry.id === 'rsi')!.values;
        const reading = byId(viewport, 1, 'oversold').find((item): item is TextItem => item.kind === 'text')!;
        expect(reading.text).toBe(`RSI ${storyReadingText(rsi[30]!)} · rule`);
        expect(reading.text).not.toContain('123456');
        const closed = Math.floor(frame.position);
        expect(frame.panes[0]!.value).toBe(storyReadingText(rsi[closed - 1]!));
        // The axis keeps its own writing, which does not round a tick away.
        expect(viewport.panes[1]!.scale.format).toEqual({ kind: 'custom', format: storyPaneValueText });
    });

    test("a card's frame names the lit marks and labels it keeps clear of, in every pane, around their anchors", () => {
        const document = withPanes(storyDocument());
        const { chart: story, viewport } = chart(document);
        const frame = story.show(endOf(document, 1));
        const clear = frame.card!.clear;
        // Each label as the layout first tries it, at its own place around its anchor.
        let labels = 0;
        for (const pane of [0, 1]) {
            for (const item of viewport.scenes.get(pane)!.items) {
                if (item.kind !== 'text') continue;
                labels++;
                const size = item.size ?? 'medium';
                const width = labelWidth(item.text.length * TEXT_FONT_SIZES[size] * 0.6);
                const height = labelHeight(size);
                const placement = item.placement ?? 'right';
                const gap = placement === 'center' ? 0 : (item.gap ?? LABEL_GAP);
                const left = labelLeft(placement, 0, gap, width);
                const top = labelTop(placement, 0, gap, height);
                expect(clear).toContainEqual({
                    pane,
                    index: item.at.index,
                    price: item.at.price,
                    left,
                    top,
                    right: left + width,
                    bottom: top + height
                });
            }
        }
        expect(labels).toBeGreaterThanOrEqual(3);
        // The lit readings' marks, by their radius, in their own panes.
        const values = (id: string) => document.series!.find((entry) => entry.id === id)!.values;
        const r = STORY_LOOK.markRadius;
        expect(clear).toContainEqual({ pane: 0, index: 30, price: values('ema')[30], left: -r, top: -r, right: r, bottom: r });
        expect(clear).toContainEqual({ pane: 1, index: 30, price: values('rsi')[30], left: -r, top: -r, right: r, bottom: r });
        // Nothing in the volume pane, where nothing is lit.
        expect(clear.some((entry) => entry.pane === 2)).toBe(false);
    });

    test('keeps the labels of each pane off the boxes it is given, until given others, laying a scene out again only on a change', () => {
        const document = withPanes(storyDocument());
        const { chart: story, viewport } = chart(document);
        const time = endOf(document, 1);
        story.show(time);
        expect([0, 1, 2].map((pane) => viewport.scenes.get(pane)!.keepClear)).toEqual([[], [], []]);
        const card = { left: 10, top: 20, right: 270, bottom: 300 };
        const chip = { left: 8, top: 6, right: 90, bottom: 30 };
        const before = [0, 1, 2].map((pane) => viewport.scenes.get(pane));
        story.keepClear([
            { pane: 0, ...card },
            { pane: 1, ...chip }
        ]);
        expect(viewport.scenes.get(0)!.keepClear).toEqual([card]);
        expect(viewport.scenes.get(1)!.keepClear).toEqual([chip]);
        // The volume pane's boxes did not change, so its scene is the same.
        expect(viewport.scenes.get(2)).toBe(before[2]!);
        expect(viewport.scenes.get(0)!.items).toEqual(before[0]!.items);
        // The same boxes again change nothing; the next frame keeps them.
        const laid = viewport.scenes.get(0);
        story.keepClear([
            { pane: 0, ...card },
            { pane: 1, ...chip }
        ]);
        expect(viewport.scenes.get(0)).toBe(laid!);
        story.show(time + 1);
        expect(viewport.scenes.get(0)!.keepClear).toEqual([card]);
        expect(viewport.scenes.get(1)!.keepClear).toEqual([chip]);
        // None given: none kept.
        story.keepClear([]);
        expect([0, 1, 2].map((pane) => viewport.scenes.get(pane)!.keepClear)).toEqual([[], [], []]);
        story.dispose();
        expect(() => story.keepClear([])).toThrow('disposed');
    });

    test('a frame with panes is the same however it is reached', () => {
        const document = withPanes(storyDocument({ finer: true }));
        const timeline = prepareStory(parseTradeStory(document)).timeline;
        const forward = chart(document);
        for (let time = 0; time <= timeline.duration; time += 211) forward.chart.show(time);
        const at = timeline.chapterStart(2) - 1;
        const back = forward.chart.show(at);
        const once = chart(document);
        expect(once.chart.show(at)).toEqual(back);
        expect(once.viewport.state()).toEqual(forward.viewport.state());
    });
});
