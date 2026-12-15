import { beforeAll, describe, expect, test } from 'bun:test';
import { prepareStory, shareStory, type SceneItem, type StoryShare, type TradeStory } from '@tapeplot/core';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import { darkTheme, StoryChart } from '../src/index';
import { installRecordingPath } from './recordingContext';
import { RecordingViewport, strings, writtenPrices } from './storyFixture';

/*
 * What a shared story's chart draws and writes, frame after frame: with prices indexed, every price is a percent from
 * the entry and none of the private story's prices is written anywhere; with the rules hidden, nothing of the evidence,
 * the rule lines or the strategy is drawn or written.
 */

beforeAll(installRecordingPath);

const INDEXED: StoryShare = { strategy: 'shown', rules: 'shown', prices: 'indexed' };
const HIDDEN: StoryShare = { strategy: 'hidden', rules: 'hidden', prices: 'real' };

/** Plays a shared story's chart from start to end, giving every frame's scenes, frame and lower panes' axis texts. */
function play(shared: TradeStory, visit: (items: readonly SceneItem[], frame: unknown, viewport: RecordingViewport) => void): void {
    const viewport = new RecordingViewport();
    const prepared = prepareStory(shared);
    const chart = new StoryChart(viewport, prepared, darkTheme);
    const { duration } = prepared.timeline;
    for (let time = 0; time <= duration; time += duration / 97) {
        const frame = chart.show(time);
        visit(
            [...viewport.scenes.values()].flatMap((scene) => scene?.items ?? []),
            frame,
            viewport
        );
    }
    chart.dispose();
}

describe('a story shared with indexed prices, played', () => {
    for (const name of STORY_NAMES) {
        test(`${name}: writes every price as a percent from the entry, and none of the private story's`, () => {
            const story = tradeStory(name);
            const prices = writtenPrices(story);
            const shared = shareStory(story, INDEXED);
            let flags = 0;
            play(shared, (items, frame, viewport) => {
                for (const text of [...strings(items), ...strings(frame)])
                    for (const token of text.match(/\d+\.\d+/g) ?? [])
                        if (prices.has(token)) throw new Error(`"${text}" writes ${token}, a price of the private story`);
                for (const item of items) {
                    if (item.kind !== 'ribbon') continue;
                    for (const flag of [item.entryFlag, item.exitFlag]) {
                        if (!flag) continue;
                        flags++;
                        expect(flag.text).toMatch(/^([LS] )?[+−]?\d+\.\d\d%$/);
                    }
                }
                for (const text of strings(items).filter((entry) => entry.startsWith('Stop ')))
                    expect(text).toMatch(/^Stop [+−]?\d+\.\d\d%$/);
                // A lower pane of amounts in price or of volume writes a percent on its axis; one of no unit, the value.
                for (const [k, pane] of (shared.panes ?? []).entries()) {
                    const format = viewport.panes[k + 1]!.scale.format;
                    if (format?.kind !== 'custom') throw new Error(`Lower pane ${pane.id} should write its own axis`);
                    expect(format.format(1.25)).toBe(pane.unit === 'unitless' ? '1.25' : '1.25%');
                }
            });
            expect(flags).toBeGreaterThan(0);
        });
    }
});

describe('a story shared with its rules and strategy hidden, played', () => {
    for (const name of STORY_NAMES) {
        test(`${name}: draws and writes nothing of the evidence, the rule lines or the strategy`, () => {
            const story = tradeStory(name);
            const shared = shareStory(story, HIDDEN);
            const kept = new Set([...(shared.series ?? []).map((entry) => entry.label), ...(shared.panes ?? []).map((pane) => pane.title)]);
            const words = [
                ...(story.evidence ?? []).flatMap((item) => [
                    item.label,
                    ...(item.detail === undefined ? [] : [item.detail]),
                    ...(item.lines ?? [])
                ]),
                ...(story.series ?? []).filter((entry) => entry.role === 'rule').map((entry) => entry.label),
                ...(story.strategy
                    ? [story.strategy.name, ...(story.strategy.exitRule === undefined ? [] : [story.strategy.exitRule])]
                    : [])
            ].filter((text): text is string => typeof text === 'string' && !kept.has(text));
            const ids = new Set([
                ...(story.evidence ?? []).map((item) => item.id),
                ...(story.series ?? []).filter((entry) => entry.role === 'rule').map((entry) => entry.id)
            ]);
            play(shared, (items, frame) => {
                const all = [...strings(items), ...strings(frame)].join('\n');
                for (const text of words) if (all.includes(text)) throw new Error(`"${text}" is shown with the rules and strategy hidden`);
                for (const item of items) if (ids.has(item.id)) throw new Error(`${item.id}, of the rules, is drawn`);
            });
        });
    }
});

describe("an indexed replay's last-price tag", () => {
    test('shows the last price alone: a change from the bar before would be a second percent read as the same', () => {
        for (const prices of ['real', 'indexed'] as const) {
            const viewport = new RecordingViewport();
            const chart = new StoryChart(viewport, prepareStory(shareStory(tradeStory('breakout'), { ...INDEXED, prices })), darkTheme);
            expect(viewport.behavior?.lastPriceChange).toBe(prices === 'indexed' ? 'none' : undefined);
            chart.dispose();
        }
    });
});
