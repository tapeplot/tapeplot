import { beforeAll, describe, expect, test } from 'bun:test';
import { prepareStory, shareStory, storyDecision, type PreparedStory, type StoryDecision, type TradeStory } from '@tapeplot/core';
import { generated } from '../../core/test/generatedStory';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import { BlindStoryChart, CompanionChart, darkTheme } from '../src/index';
import { installRecordingPath } from './recordingContext';
import { RecordingViewport } from './storyFixture';

/*
 * What a blind replay hands its viewport, frame after frame up to the decision: the story's bars as far as the decision
 * and the chapter's badge, and nothing else. No series, no pane, no fill, no evidence, no result, and no bar or part of
 * a bar formed after the decision; the companions' bars without the trade's marks.
 */

beforeAll(installRecordingPath);

const STORIES: readonly { name: string; story: TradeStory }[] = [
    ...STORY_NAMES.map((name) => ({ name, story: tradeStory(name) })),
    ...Array.from({ length: 12 }, (_, seed) => ({ name: `generated ${seed + 1}`, story: generated(seed + 1) })),
    {
        name: 'breakout, indexed',
        story: shareStory(tradeStory('breakout'), { strategy: 'hidden', rules: 'hidden', prices: 'indexed' })
    }
];

const decided = (prepared: PreparedStory): StoryDecision => {
    const decision = storyDecision(prepared);
    if (decision === null) throw new Error('The story cannot be played blind');
    return decision;
};

/** Play times forwards every 37 ms, then a few back and forth, and the end. */
function playTimes(decision: StoryDecision): number[] {
    const { duration } = decision.timeline;
    const times: number[] = [];
    for (let time = 0; time <= duration; time += 37) times.push(time);
    times.push(duration, duration / 3, duration * 0.9, 0, duration);
    return times;
}

describe('a blind replay on a viewport', () => {
    test('hands it the bars up to the decision and the badge, and nothing of the trade, in every frame', () => {
        let frames = 0;
        for (const { name, story } of STORIES) {
            const prepared = prepareStory(story);
            const decision = decided(prepared);
            const viewport = new RecordingViewport();
            const chart = new BlindStoryChart(viewport, prepared.source, decision, darkTheme);
            const reference = prepared.source.cursor(0);
            for (const time of playTimes(decision)) {
                for (const steps of [false, true]) {
                    const frame = chart.show(time, steps);
                    frames++;
                    const where = `${name} at ${time} ms${steps ? ', reduced motion' : ''}`;
                    if (frame.position > decision.position) throw new Error(`${where}: at ${frame.position}, past the decision`);
                    if (frame.cursorTime > decision.time) throw new Error(`${where}: its cursor is after the decision`);
                    // The bars handed are exactly the view's at that position: nothing formed later.
                    reference.seek(frame.position);
                    const view = reference.view;
                    expect(viewport.bars.length).toBe(view.length);
                    for (const [i, bar] of viewport.bars.entries()) {
                        const own = view.bar(i);
                        if (bar.time !== own.time || bar.high !== own.high || bar.low !== own.low || bar.close !== own.close) {
                            throw new Error(`${where}: bar ${i} is not the view's`);
                        }
                        if (bar.time > decision.time) throw new Error(`${where}: bar ${i} opens after the decision`);
                    }
                    // Its scene: the chapter's badge, a number, and nothing else.
                    for (const item of viewport.scene?.items ?? []) {
                        if (item.kind !== 'text' || item.id !== 'chapter-badge' || !/^\d+$/.test(item.text)) {
                            throw new Error(`${where}: draws a ${item.kind} that is not the chapter's badge`);
                        }
                    }
                    expect(frame.caption).toBe(decision.timeline.chapters[frame.chapter]!.lead ?? '');
                }
            }
            // No series, no area for the result, no lower pane: the viewport holds the price pane alone.
            expect([name, viewport.series.length, viewport.panes.length]).toEqual([name, 0, 1]);
            expect(viewport.calls.filter((call) => call.startsWith('addPane'))).toEqual([]);
            chart.dispose();
            expect(viewport.scene).toBeNull();
        }
        expect(frames).toBeGreaterThan(1000);
    });

    test('ends where the story stands at the decision, so the ordinary replay carries on from the same bars', () => {
        for (const { name, story } of STORIES) {
            const prepared = prepareStory(story);
            const decision = decided(prepared);
            const blind = new RecordingViewport();
            new BlindStoryChart(blind, prepared.source, decision, darkTheme).show(decision.timeline.duration);
            const cursor = prepared.source.cursor(0);
            cursor.seek(prepared.timeline.positionAt(decision.timeline.duration));
            const bars = Array.from({ length: cursor.view.length }, (_, i) => ({ ...cursor.view.bar(i) }));
            expect([name, blind.bars]).toEqual([name, bars]);
            expect(blind.range).toEqual(prepared.timeline.cameraAt(decision.timeline.duration));
        }
    });

    test('takes the behavior of its prices: an indexed one shows the level alone on its tag', () => {
        const indexed = prepareStory(shareStory(tradeStory('breakout'), { strategy: 'shown', rules: 'shown', prices: 'indexed' }));
        const viewport = new RecordingViewport();
        new BlindStoryChart(viewport, indexed.source, decided(indexed), darkTheme);
        expect(viewport.behavior.lastPriceChange).toBe('none');
    });

    test('refuses a time past its end and draws nothing once disposed', () => {
        const prepared = prepareStory(tradeStory('breakout'));
        const chart = new BlindStoryChart(new RecordingViewport(), prepared.source, decided(prepared), darkTheme);
        // A time past the blind storyboard's end stands at the decision.
        expect(chart.show(1e9).position).toBe(decided(prepared).position);
        chart.dispose();
        expect(() => chart.show(0)).toThrow('disposed');
    });
});

describe("a blind replay's companions", () => {
    test("draw their bars and none of the trade's marks, even at the decision itself", () => {
        for (const name of ['daily', 'index'] as const) {
            const prepared = prepareStory(tradeStory(name));
            const decision = decided(prepared);
            expect(prepared.companions.length).toBeGreaterThan(0);
            for (const companion of prepared.companions) {
                const blind = new RecordingViewport();
                const chart = new CompanionChart(blind, companion, darkTheme);
                // From the start to the decision, and at the first fill's own time, past it.
                const entry = prepared.story.executions[0]!.time;
                for (const time of [prepared.bars[0]!.time, decision.time, entry, entry + 600]) {
                    chart.show(time, false);
                    expect([name, time, blind.scene?.items ?? []]).toEqual([name, time, []]);
                }
                // With the trade, the same moment past the entry draws its mark.
                chart.show(entry + 600);
                expect((blind.scene?.items ?? []).length).toBeGreaterThan(0);
            }
        }
    });
});
