import { afterEach, expect, test } from 'bun:test';
import type { StoryCall, TradeStory } from '@tapeplot/core';
import { BLIND_WORDS } from '@tapeplot/core/internal';
import type { Window } from 'happy-dom';
import { act, isValidElement } from 'react';
import { tradeStory, type StoryName } from '../../../playground/fixtures/tradeStories';
import { PageChannel } from '../../page/channel';
import { ChartPage } from '../../page/chartPage';
import { TapeplotSession } from '../../src/session';
import { StoryPlayer, type StoryPlayerProps } from '../../src/storyPlayer';
import { rewrittenAfter, tradeWords } from '../blindStories';
import { holdPageTime, installCanvas } from './canvas';
import { mount } from './mount';
import { all, control, device, one, press } from './nativeStandIn';

// The player over the real page, with the real library in it: what a person sees and a screen reader reads, while it plays blind.

installCanvas(window as unknown as Window);
const time = holdPageTime();

/** Every word, label, value and color of the app's own views, and everything a screen reader was told to say. */
function shown(): string {
    const views = ['View', 'Text', 'Pressable', 'WebView', 'Modal', 'ScrollView'].flatMap((name) =>
        all(name).map((props) => ({ name, props }))
    );
    // An element among a view's children is a view of its own here.
    return JSON.stringify([views, device.announced], (_key, value: unknown) => (isValidElement(value) ? undefined : value));
}

/** Runs what the page has waiting, up to its next description. */
const settle = (): Promise<void> => act(async () => time.run());

let close: (() => Promise<void>) | null = null;
afterEach(async () => close?.());

/** Mounts a player on a page of its own, in place of the one before. */
async function open(props: StoryPlayerProps) {
    await close?.();
    device.announced.length = 0;
    const session = new TapeplotSession();
    const errors: Error[] = [];
    const screen = await mount(<StoryPlayer {...props} session={session} onError={(error) => void errors.push(error)} />);
    close = async () => {
        close = null;
        // In an app the page goes with its WebView; here a replay it plays would go on.
        await act(async () => session.close());
        await screen.unmount();
        session.dispose();
    };
    const { onMessage } = one('WebView');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const channel: PageChannel = new PageChannel(
        { postMessage: (frame) => (onMessage as (event: unknown) => void)({ nativeEvent: { data: frame } }) },
        (request) => page.handle(request)
    );
    const page = new ChartPage(container, channel);
    const { frames } = device.webViews.at(-1)!;
    frames.push = (frame: string) => {
        channel.receive(frame);
        return frames.length;
    };
    await act(async () => channel.ready());
    await settle();
    return { session, errors, screen };
}

/** Steps a blind player bar by bar to the question, and gives what it showed at each and where it was. */
async function stepThrough(story: TradeStory): Promise<{ time: number; shown: string }[]> {
    const { session, errors } = await open({ story, blind: true });
    const steps: { time: number; shown: string }[] = [];
    const note = (): void => void steps.push({ time: session.snapshot().replay!.time, shown: shown() });
    note();
    while (!session.snapshot().replay!.blind!.asking) {
        await press('One bar forward');
        await settle();
        note();
    }
    expect(errors).toEqual([]);
    return steps;
}

for (const name of ['daily', 'decided', 'panes'] satisfies StoryName[])
    test(`${name}: nothing a person sees or hears before the call depends on what comes after the cursor`, async () => {
        const story = tradeStory(name);
        const real = await stepThrough(story);
        expect(real.length).toBeGreaterThan(2);
        const words = tradeWords(story);
        expect(words.length).toBeGreaterThan(2);
        for (const step of real) for (const word of words) expect(step.shown).not.toContain(word);
        for (const at of [0, Math.floor(real.length / 2), real.length - 1]) {
            const other = await stepThrough(rewrittenAfter(story, real[at]!.time));
            for (let i = 0; i <= at; i++) expect(other[i]).toEqual(real[i]!);
        }
    }, 20_000);

test('it asks for the call, tells the trade once it is made, and plays blind again', async () => {
    const calls: (StoryCall | null)[] = [];
    const { session, errors, screen } = await open({ story: tradeStory('daily'), blind: true, onCall: (call) => void calls.push(call) });
    expect(one('View', ({ accessibilityRole }) => accessibilityRole === 'summary')['accessibilityLabel']).toBe(
        `DEMO · 5m. ${BLIND_WORDS.hiddenResult}`
    );
    expect(screen.text()).not.toContain(BLIND_WORDS.question);
    await act(async () => session.seek(session.snapshot().story!.duration));
    expect(screen.text()).toContain(BLIND_WORDS.question);
    expect(device.announced).toEqual([BLIND_WORDS.asked]);
    expect(control('One bar forward')['disabled']).toBe(true);
    await press(BLIND_WORDS.calls.short);
    await act(async () => session.pause());
    expect(calls).toEqual(['short']);
    expect(screen.text()).toContain('You chose short.');
    expect(screen.text()).not.toContain(BLIND_WORDS.question);
    expect(device.announced.at(-1)).toContain('You chose short.');
    await press(BLIND_WORDS.againName);
    expect(calls).toEqual(['short', null]);
    expect(device.announced.at(-1)).toBe(BLIND_WORDS.restarted);
    expect(screen.text()).not.toContain('You chose');
    expect(errors).toEqual([]);
});

test('a story that cannot be played blind shows nothing of the trade, and is no error', async () => {
    const { signal: _signal, evidence: _evidence, series: _series, ...rest } = tradeStory('unsignaled');
    const entry = rest.executions[0]!;
    const story: TradeStory = { ...rest, bars: rest.bars.filter(([time]) => time + rest.interval.seconds > entry.time) };
    const { errors, screen } = await open({ story, blind: true });
    expect(screen.text()).toBe(`DEMO · 5m${BLIND_WORDS.unavailable}`);
    expect(all('WebView')).toEqual([]);
    expect(errors).toEqual([]);
});

test('the companions have a button where there are some, which a host may keep the state of', async () => {
    const asked: boolean[] = [];
    const first = await open({ story: tradeStory('daily') });
    expect(control('Companion charts')['accessibilityState']).toMatchObject({ selected: true });
    await press('Companion charts');
    expect(first.session.snapshot().companions).toMatchObject({ shown: false });
    expect(control('Companion charts')['accessibilityState']).toMatchObject({ selected: false });
    const kept = await open({
        story: tradeStory('daily'),
        companionsShown: false,
        onCompanionsShownChange: (next) => void asked.push(next)
    });
    expect(kept.session.snapshot().companions).toMatchObject({ shown: false, room: true });
    await press('Companion charts');
    expect(asked).toEqual([true]);
    expect(kept.session.snapshot().companions).toMatchObject({ shown: false });
    await open({ story: tradeStory('breakout') });
    expect(all('Pressable', (props) => props['accessibilityLabel'] === 'Companion charts')).toEqual([]);
});
