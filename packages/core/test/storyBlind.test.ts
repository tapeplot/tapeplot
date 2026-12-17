import { describe, expect, test } from 'bun:test';
import { STORY_NAMES, tradeStory } from '../../playground/fixtures/tradeStories';
import {
    parseTradeStory,
    prepareStory,
    shareStory,
    storyCallText,
    storyDecision,
    storyDecisionPosition,
    type PreparedStory,
    type StoryDecision,
    type TradeStory
} from '../src/index';
import { storyPosition } from '../src/storyReplay';
import { EXIT_RULE, generated, RULE_WORDS, STRATEGY_NAME } from './generatedStory';

/*
 * Where a blind replay stops and what it plays up to there: proved over the playground's stories and stories made at
 * random (some with storyboards of their own, some with finer bars), private, shared and indexed.
 */

const SHARED = { strategy: 'hidden', rules: 'hidden', prices: 'indexed' } as const;
const STORIES: readonly { name: string; story: TradeStory }[] = [
    ...STORY_NAMES.map((name) => ({ name, story: tradeStory(name) })),
    ...Array.from({ length: 24 }, (_, seed) => ({ name: `generated ${seed + 1}`, story: generated(seed + 1) })),
    ...Array.from({ length: 8 }, (_, seed) => ({ name: `generated ${seed + 1}, indexed`, story: shareStory(generated(seed + 1), SHARED) })),
    { name: 'breakout, indexed', story: shareStory(tradeStory('breakout'), SHARED) }
];

const decided = (prepared: PreparedStory): StoryDecision => {
    const decision = storyDecision(prepared);
    if (decision === null) throw new Error('The story cannot be played blind');
    return decision;
};

/** Every 13 ms of the blind replay, the first instants inside every bar it plays, and every chapter's end. */
function playTimes(decision: StoryDecision): number[] {
    const { timeline } = decision;
    const times: number[] = [];
    for (let time = 0; time <= timeline.duration; time += 13) times.push(time);
    for (let bar = Math.ceil(timeline.start); bar < timeline.end; bar++) {
        for (const into of [1e-7, 1e-3, 0.37, 0.999]) times.push(timeline.timeOf(bar + into));
    }
    for (const [k, start] of timeline.starts.entries()) times.push(start, start + timeline.playMs[k]!);
    times.push(timeline.duration);
    return times;
}

describe('the decision a blind replay stops at', () => {
    test('the bar before the entry: where its default signal chapter stops, the entry bar opening', () => {
        const prepared = prepareStory(tradeStory('breakout'));
        const decision = decided(prepared);
        expect(decision.position).toBe(prepared.entryBar);
        const signal = prepared.timeline.chapters.find((chapter) => chapter.kind === 'signal')!;
        expect(signal.to).toBe(decision.position);
    });

    test('it stops as it reaches the decision, so how long the card there holds is not told', () => {
        const prepared = prepareStory(tradeStory('breakout'));
        const { timeline } = decided(prepared);
        const signal = prepared.chapters.findIndex((chapter) => chapter.kind === 'signal');
        expect(prepared.timeline.holdMs[signal]).toBeGreaterThan(0);
        expect(timeline.holdMs.at(-1)).toBe(0);
        expect(timeline.duration).toBe(prepared.timeline.starts[signal]! + prepared.timeline.playMs[signal]!);
    });

    test('a decision made while its bar formed: that moment, inside the bar, where the signal chapter stops', () => {
        const prepared = prepareStory(tradeStory('decided'));
        const decision = decided(prepared);
        const times = Float64Array.from(prepared.bars, (bar) => bar.time);
        const at = storyPosition(times, prepared.story.interval.seconds, prepared.story.signal!.decidedAt!);
        expect(decision.position).toBe(at);
        expect(Number.isInteger(decision.position)).toBe(false);
        expect(prepared.timeline.chapters.find((chapter) => chapter.kind === 'signal')!.to).toBe(at);
        expect(decision.timeline.chapters.at(-1)!.to).toBe(at);
    });

    test('the decision uses closed minutes by time, even with gaps or an official close from a different feed', () => {
        const story = tradeStory('decided');
        const { time, decidedAt } = story.signal!;
        const minutes = story.finerBars!.bars.filter(([t]) => t >= time && t < time + 300);
        const previous = story.bars.find(([t]) => t === time - 300)![4];
        const cases = [
            { bars: minutes, price: minutes[2]![4] },
            { bars: minutes.slice(0, 3), price: minutes[2]![4] },
            { bars: [minutes[0]!, minutes[2]!, minutes[4]!], price: minutes[2]![4] },
            { bars: minutes.slice(3), price: previous },
            { bars: [], price: previous }
        ];
        for (const { bars, price } of cases) {
            const { finerBars: _, ...without } = story;
            const prepared = prepareStory(
                parseTradeStory({
                    ...without,
                    ...(bars.length ? { finerBars: { intervalSeconds: 60, bars } } : {})
                })
            );
            const decision = decided(prepared);
            expect(decision.time).toBe(decidedAt!);
            expect(decision.price).toBe(price);
            const view = prepared.source.cursor(decision.position).view;
            expect(view.illustrative).toBe(false);
            expect(view.lastClose()).toBe(price);
            expect(prepared.source.positionOf(decidedAt!)).toBe(decision.position);
        }
    });

    test('an incompatible opening price keeps the last confirmed price, or rules out blind play on the first bar', () => {
        const story = tradeStory('plain');
        for (const index of [0, 1]) {
            const time = story.bars[index]![0];
            const prepared = prepareStory(
                parseTradeStory({
                    ...story,
                    signal: { time, decidedAt: time + 60 },
                    finerBars: { intervalSeconds: 60, bars: [[time, 10, 12, 9, 11, 100]] }
                })
            );
            expect(storyDecisionPosition(prepared)).toBeGreaterThan(prepared.timeline.start);
            const decision = storyDecision(prepared);
            if (index === 0) expect(decision).toBeNull();
            else expect(decision?.price).toBe(story.bars[0]![4]);
        }
    });

    test('a short calendar bar cannot run into the following bar and rewind when playback reaches its open', () => {
        const story = tradeStory('plain');
        const time = story.bars[1]![0];
        const next = story.bars[2]![0];
        const { source } = prepareStory(
            parseTradeStory({
                ...story,
                interval: { ...story.interval, seconds: story.interval.seconds * 2 },
                signal: { time, decidedAt: time + 60 }
            })
        );
        const cursor = source.cursor(1.75);
        expect(cursor.view.cursorTime).toBe(next);
        cursor.seek(2);
        expect(cursor.view.cursorTime).toBe(next);
    });

    test('changing prices after the decision cannot change the last frame, including its indexed basis', () => {
        const story = tradeStory('decided');
        const { time, decidedAt } = story.signal!;
        const late = story.finerBars!.bars.filter(([t]) => t >= decidedAt! && t < time + 300);
        for (const indexed of [false, true]) {
            const frame = (fourthClose: number, high: number) => {
                const doc = parseTradeStory({
                    ...story,
                    bars: story.bars.map(([t, o, h, l, c, v]) => [t, o, t === time ? high : h, l, c, v]),
                    finerBars: {
                        intervalSeconds: 60,
                        bars: late.map(([t, o, h, l, c, v]) => [t, o, h, l, t === decidedAt ? fourthClose : c, v])
                    }
                });
                const prepared = prepareStory(indexed ? shareStory(doc, SHARED) : doc);
                const decision = decided(prepared);
                const cursor = prepared.source.cursor(0);
                return [
                    decision.time,
                    decision.price,
                    ...[0.2, 0.5, 1].map((part) => {
                        cursor.seek(Math.floor(decision.position) + part * (decision.position % 1));
                        const { view } = cursor;
                        expect(view.cursorTime).toBeLessThanOrEqual(decidedAt!);
                        return [view.length, view.cursorTime, view.bar(view.length - 1)];
                    })
                ];
            };
            expect(frame(183, 183.11)).toEqual(frame(182.9, 192));
        }
    });

    test('no signal recorded: the entry bar opening, where the entry chapter starts', () => {
        const prepared = prepareStory(tradeStory('unsignaled'));
        const decision = decided(prepared);
        expect(decision.position).toBe(prepared.entryBar);
        expect(prepared.timeline.chapters.find((chapter) => chapter.kind === 'entry')!.from).toBe(decision.position);
        expect(decision.timeline.chapters.map((chapter) => chapter.kind)).toEqual(['setup']);
    });

    test('with the default storyboard it is always the signal chapter stop, else the entry chapter start', () => {
        for (const { name, story } of STORIES) {
            if (story.storyboard) continue;
            const prepared = prepareStory(story);
            const { chapters } = prepared.timeline;
            const signal = chapters.find((chapter) => chapter.kind === 'signal');
            const entry = chapters.find((chapter) => chapter.kind === 'entry')!;
            expect([name, decided(prepared).position]).toEqual([name, signal ? signal.to : entry.from]);
        }
    });

    test('a story whose replay shows nothing before the decision cannot be played blind', () => {
        const base = tradeStory('plain');
        const firstBar = base.bars[0]![0];
        // Entered on the first bar with no signal: the replay starts at the decision.
        const first = prepareStory(
            parseTradeStory({
                ...base,
                signal: null,
                executions: base.executions.map((execution, i) => (i === 0 ? { ...execution, time: firstBar + 1 } : execution))
            })
        );
        expect(storyDecisionPosition(first)).toBe(0);
        expect(storyDecision(first)).toBeNull();
        // A storyboard of its own that starts at the decision, or ends before it.
        const entryBar = prepareStory(base).entryBar;
        const open = (bar: number): number => base.bars[bar]![0];
        const own = (from: number, to: number): PreparedStory =>
            prepareStory(
                parseTradeStory({
                    ...base,
                    storyboard: { chapters: [{ title: 'Only', caption: 'Bars.', from: open(from), to: open(to), durationMs: 1000 }] }
                })
            );
        expect(storyDecision(own(entryBar, entryBar + 3))).toBeNull();
        expect(storyDecision(own(2, entryBar - 2))).toBeNull();
        expect(storyDecision(own(2, entryBar))).not.toBeNull();
    });

    test('a chapter of its own running past the decision is cut there at its own pace, its caption left for its lead', () => {
        const base = tradeStory('plain');
        const entryBar = prepareStory(base).entryBar;
        const open = (bar: number): number => base.bars[bar]![0];
        const prepared = prepareStory(
            parseTradeStory({
                ...base,
                storyboard: {
                    chapters: [
                        { title: 'Before', caption: 'Quiet.', from: open(2), to: open(entryBar - 5), durationMs: 3000, pauseMs: 400 },
                        {
                            title: 'Through',
                            caption: 'Long at the high, out higher.',
                            lead: 'Watch the range.',
                            from: open(entryBar - 5),
                            to: open(entryBar + 5),
                            durationMs: 4000,
                            pauseMs: 900
                        },
                        { title: 'After', caption: 'Done.', from: open(entryBar + 5), to: open(entryBar + 8), durationMs: 1000 }
                    ]
                }
            })
        );
        const decision = decided(prepared);
        expect(decision.position).toBe(entryBar);
        const [first, cut] = decision.timeline.chapters;
        expect(decision.timeline.chapters).toHaveLength(2);
        expect(first).toMatchObject({ title: 'Before', caption: '', pauseMs: 400 });
        expect(cut).toMatchObject({ title: 'Through', caption: 'Watch the range.', lead: 'Watch the range.', to: entryBar });
        expect(cut!.pauseMs).toBeUndefined();
        expect(cut!.pace).toEqual({ durationMs: 2000 });
        expect(decision.timeline.duration).toBe(3000 + 400 + 2000);
        expect(prepared.timeline.positionAt(decision.timeline.duration)).toBe(entryBar);
    });

    test('the call is stated plainly, with the result only once it is locked', () => {
        expect(storyCallText('long', 'long', '+0.85%')).toBe('You chose long. The trade was long: +0.85%.');
        expect(storyCallText('short', 'long', '+0.85%')).toBe('You chose short. The trade was long: +0.85%.');
        expect(storyCallText('pass', 'short', '−0.40%')).toBe('You passed. The trade was short: −0.40%.');
        expect(storyCallText('long', 'short', null)).toBe('You chose long. The trade was short.');
    });
});

describe('what a blind replay plays, swept over every story', () => {
    test('never past the decision, no fill before it, the same frames as the story up to it', () => {
        let checked = 0;
        for (const { name, story } of STORIES) {
            const prepared = prepareStory(story);
            const decision = decided(prepared);
            const full = prepared.timeline;
            const blind = decision.timeline;
            const where = (detail: string): string => `${name}: ${detail}`;
            if (decision.position > prepared.entryBar) throw new Error(where(`decided at ${decision.position}, after the entry bar opens`));
            // Every fill (an entry, a stop, a scale-in, an exit) is at or after the decision; one at the very moment
            // is never drawn blind, as the blind chart draws no item at all.
            for (const execution of prepared.story.executions) {
                if (execution.time < decision.time) throw new Error(where(`a ${execution.kind} at ${execution.time}, before the decision`));
            }
            // The ordinary replay stands at the decision where the blind one ends.
            expect([name, full.positionAt(blind.duration)]).toEqual([name, decision.position]);
            const cursor = prepared.source.cursor(blind.start);
            for (const time of playTimes(decision)) {
                for (const steps of [false, true]) {
                    const position = blind.positionAt(time, steps);
                    if (position > decision.position) throw new Error(where(`at ${time} ms it stands at ${position}, past the decision`));
                    cursor.seek(position);
                    const view = cursor.view;
                    if (view.cursorTime > decision.time) throw new Error(where(`at ${time} ms its cursor is at ${view.cursorTime}`));
                    if (view.length > Math.ceil(decision.position)) throw new Error(where(`at ${time} ms it shows ${view.length} bars`));
                    checked++;
                }
                const position = blind.positionAt(time);
                const same = full.positionAt(time);
                if (Math.abs(position - same) > 1e-9)
                    throw new Error(where(`at ${time} ms it stands at ${position}, the story at ${same}`));
                const camera = blind.cameraAt(time);
                const story = full.cameraAt(time);
                if (Math.abs(camera.from - story.from) > 1e-9 || Math.abs(camera.to - story.to) > 1e-9) {
                    throw new Error(where(`at ${time} ms its camera differs from the story's`));
                }
                // The same chapter, but at the blind end, where the story's next chapter starts.
                if (time < blind.duration) expect([name, blind.chapterAt(time)]).toEqual([name, full.chapterAt(time)]);
            }
        }
        expect(checked).toBeGreaterThan(10_000);
    });

    test('its chapters tell nothing of the trade: titles and leads only, no card or spotlight', () => {
        for (const { name, story } of STORIES) {
            const prepared = prepareStory(story);
            const decision = decided(prepared);
            const fills = prepared.story.executions.map((execution) => prepared.price(execution.price));
            for (const chapter of decision.timeline.chapters) {
                expect([name, chapter.card, chapter.spotlight]).toEqual([name, undefined, undefined]);
                expect(chapter.caption).toBe(chapter.lead ?? '');
                const text = `${chapter.title} ${chapter.caption}`;
                for (const word of [STRATEGY_NAME, EXIT_RULE, ...RULE_WORDS, ...fills, 'Long', 'Short', 'long', 'short']) {
                    if (text.includes(word)) throw new Error(`${name}: blind chapter "${chapter.title}" says "${word}"`);
                }
            }
            // None of the chapters at or after the decision.
            expect(decision.timeline.chapters.length).toBeLessThan(prepared.timeline.chapters.length);
        }
    });

    test('indexed prices are written from the price at the decision, never from the entry', () => {
        for (const { name, story } of STORIES) {
            const prepared = prepareStory(story);
            const decision = decided(prepared);
            expect(decision.companionFormats).toHaveLength(prepared.companions.length);
            if (prepared.prices === 'real') {
                expect([name, decision.priceFormat, ...decision.companionFormats]).toEqual([
                    name,
                    null,
                    ...prepared.companions.map(() => null)
                ]);
                continue;
            }
            const format = decision.priceFormat;
            if (format?.kind !== 'custom') throw new Error(`${name}: an indexed blind replay needs a custom format`);
            expect(format.format(decision.price)).toBe('0.00%');
            // The entry, at the index's base: not written as zero unless it is the price at the decision.
            if (Math.abs(decision.price - 100) > 0.005) expect(format.format(100)).not.toBe('0.00%');
            expect(format.format(decision.price * 1.0123)).toBe('+1.23%');
        }
    });
});
