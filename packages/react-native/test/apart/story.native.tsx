import { describe, expect, test } from 'bun:test';
import { darkTheme } from '@tapeplot/web';
import { act } from 'react';
import { tradeStory } from '../../../playground/fixtures/tradeStories';
import type { ReplayReport, StoryMark } from '../../src/protocol';
import { markPassed, StoryScrubber } from '../../src/scrubber';
import { nextSpeed } from '../../src/storyControls';
import { StoryPlayer } from '../../src/storyPlayer';
import { loadPage, mount } from './mount';
import { control, device, one, press } from './nativeStandIn';

const marks: StoryMark[] = [
    { time: 0, kind: null, title: 'Setup' },
    { time: 1000, kind: null, title: 'Entry' },
    { time: 3000, kind: null, title: 'Exit' }
];

const replay: ReplayReport = {
    time: 1500,
    playing: false,
    speed: 1,
    chapter: 1,
    caption: 'Bought at 100.',
    name: ['DEMO', '5m'],
    basis: null,
    headline: { text: '+0.5R', color: '#00ff00' },
    facts: ['Held 5m'],
    decision: { role: 'rule', label: 'Break of the range', detail: null, lines: ['Close over 100'] },
    readings: [{ title: 'RSI', value: '61', color: '#ffffff' }]
};

const story = tradeStory('breakout');

describe('the story player', () => {
    test('opens the story, writes what the replay says and works its controls', async () => {
        const passed: string[] = [];
        const screen = await mount(<StoryPlayer story={story} autoPlay onMark={({ title }) => void passed.push(title)} />);
        const page = await loadPage();
        expect(page.last('openStory').params).toMatchObject({ playing: true, reducedMotion: false, speed: 1 });
        for (const label of ['Play', 'One bar back', 'One bar forward']) expect(control(label)['disabled']).toBe(true);
        await act(async () => {
            page.event('story', { duration: 4000, marks, label: 'DEMO trade replay' });
            page.event('replay', replay);
        });
        for (const words of [
            'DEMO · 5m',
            '+0.5R',
            'Held 5m',
            '2. Entry',
            'Bought at 100.',
            'Break of the range',
            'Close over 100',
            'RSI 61',
            '1×'
        ])
            expect(screen.text()).toContain(words);
        const said = (type: 'replay'): unknown => page.last(type).params;
        await press('Play');
        expect(said('replay')).toEqual({ action: 'play' });
        await act(async () => page.event('replay', { ...replay, playing: true }));
        await press('Pause');
        expect(said('replay')).toEqual({ action: 'pause' });
        await press('One bar forward');
        expect(said('replay')).toEqual({ action: 'step', direction: 1 });
        await press('Speed 1 times');
        expect(said('replay')).toEqual({ action: 'setSpeed', speed: 2 });
        await act(async () => page.event('replay', { ...replay, time: 4000 }));
        expect(control('One bar forward')['disabled']).toBe(true);

        const scrubber = one('View', ({ accessibilityRole }) => accessibilityRole === 'adjustable');
        expect(scrubber['accessibilityValue']).toEqual({ text: 'Chapter 2 of 3, Entry' });
        await act(async () =>
            (scrubber['onAccessibilityAction'] as (event: unknown) => void)({ nativeEvent: { actionName: 'decrement' } })
        );
        expect(said('replay')).toEqual({ action: 'seek', time: 3000 });
        expect(passed).toEqual(['Exit']);
        await screen.unmount();
    });

    test("follows the device's wish for less motion unless told otherwise", async () => {
        device.reducedMotion = true;
        const screen = await mount(<StoryPlayer story={story} />);
        const page = await loadPage();
        expect(page.last('openStory').params).toMatchObject({ reducedMotion: true });
        await screen.render(<StoryPlayer story={story} reducedMotion={false} />);
        expect(page.last('setReducedMotion').params).toEqual({ reduced: false });
        expect(page.types.filter((type) => type === 'openStory')).toHaveLength(1);
        device.reducedMotion = false;
        await screen.unmount();
    });
});

describe('the scrubber', () => {
    test('the mark passed is the last one the finger went over, either way', () => {
        const over = (from: number, to: number): string | undefined => markPassed(marks, from, to)?.title;
        expect(over(0, 999)).toBeUndefined();
        expect(over(0, 1000)).toBe('Entry');
        expect(over(1000, 1000)).toBeUndefined();
        expect(over(1000, 1500)).toBeUndefined();
        expect(over(500, 4000)).toBe('Exit');
        expect(over(4000, 500)).toBe('Entry');
        expect(over(1500, 1000)).toBe('Entry');
        expect(over(10, 0)).toBe('Setup');
    });

    test('follows the finger, ticks at each mark once and says when it is held', async () => {
        const sought: number[] = [];
        const ticks: string[] = [];
        const held: boolean[] = [];
        const screen = await mount(
            <StoryScrubber
                duration={4000}
                time={0}
                marks={marks}
                theme={darkTheme}
                onSeek={(time) => void sought.push(Math.round(time))}
                onMark={({ title }) => void ticks.push(title)}
                onScrub={(scrubbing) => void held.push(scrubbing)}
            />
        );
        const touch = (handler: string, x: number): Promise<void> =>
            act(async () => {
                const track = one('View', ({ accessibilityRole }) => accessibilityRole === 'adjustable');
                // The scrubber is 20 points from the screen's edge.
                (track[handler] as (event: unknown) => void)({ nativeEvent: { locationX: x, pageX: x + 20, layout: { width: 418 } } });
            });
        await touch('onLayout', 0);
        // 400 points of track after the thumb's own width, ten milliseconds each.
        await touch('onResponderGrant', 9 + 50);
        for (const x of [90, 120, 130, 900]) await touch('onResponderMove', 9 + x);
        await touch('onResponderRelease', 9 + 900);
        expect(sought).toEqual([500, 900, 1200, 1300, 4000]);
        expect(ticks).toEqual(['Entry', 'Exit']);
        expect(held).toEqual([true, false]);
        await screen.unmount();
    });
});

test('speeds go round', () => {
    expect([0.5, 1, 2, 4, 3].map(nextSpeed)).toEqual([1, 2, 4, 0.5, 4]);
});
