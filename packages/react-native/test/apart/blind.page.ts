import { afterEach, describe, expect, test } from 'bun:test';
import { shareStory, STORY_PRICE_BASIS, type TradeStory } from '@tapeplot/core';
import { BLIND_WORDS } from '@tapeplot/core/internal';
import { tradeStory, type StoryName } from '../../../playground/fixtures/tradeStories';
import { PageChannel } from '../../page/channel';
import { ChartPage } from '../../page/chartPage';
import { companionPlaces } from '../../page/companions';
import { FrameReader } from '../../src/frames';
import { TapeplotSession, type StoryOptions } from '../../src/session';
import { decided, rewrittenAfter, tradeWords } from '../blindStories';
import { outcome } from '../fixtures';
import { holdPageTime, pageSize, resizePage, takeDrawn } from './canvas';

// Blind play and companions through the whole bridge: the app's session, and the page with the real library in it. The proofs that
// nothing is told too soon read every message the page sends, and every call it makes on a canvas.

const settled = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let open: TapeplotSession | null = null;
afterEach(() => {
    open?.dispose();
    open = null;
    Object.assign(pageSize, { width: 390, height: 600 });
});

/** A story on a page, with every message the page sends written down. */
async function play(story: TradeStory, options: StoryOptions) {
    open?.dispose();
    const session = new TapeplotSession();
    open = session;
    const errors: Error[] = [];
    session.onError((error) => errors.push(error));
    const container = document.getElementById('chart')!;
    container.replaceChildren();
    takeDrawn();
    const said: string[] = [];
    const reader = new FrameReader();
    const { page: number } = session.snapshot();
    const channel: PageChannel = new PageChannel(
        {
            postMessage: (frame) => {
                const text = reader.read(frame);
                if (text !== null) said.push(text);
                session.receive(number, frame);
            }
        },
        (request) => page.handle(request)
    );
    const page = new ChartPage(container, channel);
    const opened = session.openStory(story, options);
    session.connect(number, (frame) => channel.receive(frame));
    channel.ready();
    return { session, errors, said, opened, container, replay: () => session.snapshot().replay! };
}

const STORIES: readonly StoryName[] = ['breakout', 'finer', 'decided', 'daily', 'index', 'panes', 'losing'];

describe('until the call', () => {
    for (const name of STORIES)
        test(`${name}: the messages and the drawing are the same whatever comes after the cursor`, async () => {
            const story = tradeStory(name);
            const { duration } = decided(story).decision.timeline;
            for (const share of [0, 0.35, 0.8, 1]) {
                const last = duration * share;
                const watch = async (one: TradeStory): Promise<{ said: string[]; drawn: unknown }> => {
                    const time = holdPageTime();
                    try {
                        const { session, said, opened, errors } = await play(one, { blind: true });
                        await time.until(opened);
                        time.run();
                        for (const at of [last / 3, last]) {
                            await time.until(session.seek(at));
                            time.run();
                        }
                        await time.until(session.picture());
                        expect(errors).toEqual([]);
                        return { said, drawn: takeDrawn() };
                    } finally {
                        time.release();
                    }
                };
                const real = await watch(story);
                const other = await watch(rewrittenAfter(story, last));
                expect(real.said.length).toBeGreaterThan(5);
                expect(other.said).toEqual(real.said);
                expect(real.drawn).not.toEqual([]);
                expect(other.drawn).toEqual(real.drawn);
            }
        }, 30_000);

    test('the proof sees a story that differs before the cursor', async () => {
        const story = tradeStory('daily');
        const { duration } = decided(story).decision.timeline;
        const told = async (one: TradeStory): Promise<string[]> => {
            const { session, said, opened } = await play(one, { blind: true });
            await opened;
            await session.seek(duration);
            await session.picture();
            return said;
        };
        expect(await told(rewrittenAfter(story, duration / 2))).not.toEqual(await told(story));
    });

    test('no message has a word or a price of the trade, stepping bar by bar and at the question', async () => {
        const story = tradeStory('daily');
        const { decision } = decided(story);
        const { session, said, opened, replay } = await play(story, { blind: true });
        await opened;
        while (!replay().blind!.asking) await session.step(1);
        await settled(450);
        await expect(session.picture('portrait')).rejects.toThrow('until the viewer of a blind replay has made the call');
        await expect(session.seek(decision.timeline.duration * 5)).resolves.toBeUndefined();
        expect(replay().time).toBe(decision.timeline.duration);
        const all = said.join('\n');
        const words = tradeWords(story);
        expect(words.length).toBeGreaterThan(5);
        for (const word of [...words, 'Long', 'Short']) expect(all).not.toContain(word);
        expect(replay()).toMatchObject({
            playing: false,
            headline: { text: 'Blind' },
            facts: ['Hidden until your call'],
            decision: null,
            readings: [],
            blind: { asking: true, call: null, text: null }
        });
        // The chart and its companion are both read out.
        expect(session.snapshot().description).toContain('DEMO · 1D');
    });

    test('indexed prices are written from the decision, and nowhere as a percent from the entry', async () => {
        const shared = shareStory(
            { ...tradeStory('losing'), privacy: 'private' },
            { strategy: 'shown', rules: 'shown', prices: 'indexed' }
        );
        const { session, said, opened, replay } = await play(shared, { blind: true });
        await opened;
        expect(replay().basis).toBe(STORY_PRICE_BASIS.decision);
        await session.seek(session.snapshot().story!.duration);
        await settled(450);
        expect(said.join('')).not.toContain(STORY_PRICE_BASIS.entry);
        // The axis and the words start at the decision's own price.
        expect(session.snapshot().description).toMatch(/last close [+−]?0\.00%/);
        await session.makeCall('pass');
        expect(replay().basis).toBe(STORY_PRICE_BASIS.entry);
    });

    test('a chapter has its title once the replay has come to it, and none ends after the decision', async () => {
        const story = tradeStory('breakout');
        const { duration } = decided(story).decision.timeline;
        const { session, opened } = await play(story, { blind: true });
        await opened;
        const titles = (): string[] => session.snapshot().story!.marks.map(({ title }) => title);
        expect(titles().filter((title) => title !== '')).toEqual(['Setup']);
        expect(session.snapshot().story!.duration).toBe(duration);
        await session.seek(duration);
        expect(titles()).toEqual(['Setup', 'Signal']);
        await session.seek(0);
        expect(titles()).toEqual(['Setup', 'Signal']);
    });
});

describe('the call', () => {
    test('is made at the decision, tells everything and plays on, and can be taken back', async () => {
        const story = tradeStory('breakout');
        const { prepared, decision } = decided(story);
        const { session, errors, opened, replay } = await play(story, { blind: true, speed: 2 });
        await opened;
        const first = session.snapshot().description;
        await expect(session.makeCall('long')).rejects.toThrow('once the replay has come to the decision');
        await expect(session.replayBlind()).rejects.toThrow('Only a blind replay whose call was made');
        await session.seek(decision.timeline.duration);
        await session.makeCall('short');
        expect(session.snapshot().story).toMatchObject({ duration: prepared.timeline.duration });
        expect(session.snapshot().story!.marks.every(({ title }) => title !== '')).toBe(true);
        expect(replay()).toMatchObject({
            playing: true,
            speed: 2,
            blind: { asking: false, call: 'short', text: 'You chose short. The trade was long.' }
        });
        expect(replay().time).toBeGreaterThanOrEqual(decision.timeline.duration);
        await expect(session.makeCall('long')).rejects.toThrow('There is no call to make');
        await session.pause();
        await session.seek(prepared.timeline.duration);
        expect(replay().blind!.text).toMatch(/^You chose short\. The trade was long: [+−]\d+\.\d\d%\.$/);
        expect(replay().facts.length).toBeGreaterThan(2);
        expect((await session.picture('portrait').catch((error: Error) => error.message)).toString()).not.toContain('blind');
        await session.replayBlind();
        expect(replay()).toMatchObject({ playing: true, headline: { text: 'Blind' }, blind: { asking: false, call: null, text: null } });
        // At once, not when the next description is due: the last one told of bars after the decision.
        expect(session.snapshot().description).toBe(first);
        expect(errors).toEqual([]);
    });

    test('a story that cannot be played blind is refused in words, or played as usual', async () => {
        const base = tradeStory('unsignaled');
        const entry = base.executions[0]!;
        // In on the first bar, with nothing before it to show.
        const { signal: _signal, evidence: _evidence, series: _series, ...rest } = base;
        const story = {
            ...rest,
            bars: base.bars.filter(([time]) => time + base.interval.seconds > entry.time)
        } as TradeStory;
        const refused = await play(story, { blind: true });
        expect(await outcome(refused.opened)).toMatchObject({
            state: 'failed',
            error: { name: 'StoryBlindError', message: BLIND_WORDS.unavailable }
        });
        expect(refused.session.snapshot()).toMatchObject({ showing: 'nothing', story: null, replay: null });
        const usual = await play(story, { blind: true, blindFallback: 'play' });
        await usual.opened;
        expect(usual.replay().blind).toBeNull();
        expect(usual.replay().name.length).toBeGreaterThan(2);
    });
});

describe('companions', () => {
    test('go in a row where each has room, else in a stack as tall as fits, else nowhere', () => {
        expect(companionPlaces(0, { width: 1000, height: 1000 })).toBeNull();
        expect(companionPlaces(2, { width: 800, height: 500 })).toEqual({ arrangement: 'row', height: 140 });
        expect(companionPlaces(1, { width: 390, height: 600 })).toEqual({ arrangement: 'row', height: 140 });
        expect(companionPlaces(2, { width: 390, height: 600 })).toEqual({ arrangement: 'column', height: 140 });
        expect(companionPlaces(2, { width: 390, height: 357 })).toEqual({ arrangement: 'column', height: 91 });
        expect(companionPlaces(2, { width: 390, height: 333 })).toBeNull();
    });

    test('are fitted to their size from the first frame, not only once the replay moves', async () => {
        const drawnAt = async (moves: boolean): Promise<unknown> => {
            const { session, opened } = await play(tradeStory('daily'), { time: 1000 });
            await opened;
            // Once drawn, a chart has its size, whatever it had before.
            await settled(20);
            if (moves) {
                await session.seek(2000);
                await session.seek(1000);
            }
            await settled(20);
            takeDrawn();
            await session.picture();
            return takeDrawn();
        };
        expect(await drawnAt(false)).toEqual(await drawnAt(true));
    });

    test('and the chart are fitted again when the device is turned, paused as they are', async () => {
        const wide = { width: 700, height: 640 };
        const drawnAfter = async (turns: boolean): Promise<unknown> => {
            Object.assign(pageSize, turns ? { width: 390, height: 640 } : wide);
            const { session, opened, errors } = await play(tradeStory('daily'), { time: 1000 });
            await opened;
            await settled(20);
            if (turns) resizePage(wide);
            await settled(40);
            takeDrawn();
            await session.picture();
            expect(errors).toEqual([]);
            return takeDrawn();
        };
        expect(await drawnAfter(true)).toEqual(await drawnAfter(false));
    });

    test('are drawn under the chart and read out, are hidden and shown, and say when there is no room', async () => {
        const { session, opened, container, errors } = await play(tradeStory('index'), {});
        await opened;
        const charts = (): number => container.querySelectorAll('canvas').length;
        const { companions } = session.snapshot();
        expect(companions).toMatchObject({ shown: true, room: true });
        expect(companions!.titles).toHaveLength(2);
        const withCompanions = charts();
        await session.seek(session.snapshot().story!.duration);
        await settled(450);
        for (const title of companions!.titles) {
            expect(container.textContent).toContain(title);
            expect(session.snapshot().description).toContain(title);
        }
        await session.setCompanionsShown(false);
        expect(session.snapshot().companions).toMatchObject({ shown: false, room: true });
        expect(charts()).toBeLessThan(withCompanions);
        expect(session.snapshot().description).not.toContain(companions!.titles[0]!);
        await session.setCompanionsShown(true);
        expect(charts()).toBe(withCompanions);
        expect(errors).toEqual([]);
        pageSize.height = 200;
        const small = await play(tradeStory('index'), {});
        await small.opened;
        expect(small.session.snapshot().companions).toMatchObject({ shown: true, room: false });
        await small.session.setCompanionsShown(false);
        expect(small.session.snapshot().companions).toMatchObject({ shown: false, room: false });
        const none = await play(tradeStory('breakout'), {});
        await none.opened;
        expect(none.session.snapshot().companions).toBeNull();
    });
});
