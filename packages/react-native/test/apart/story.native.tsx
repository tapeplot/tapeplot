import { describe, expect, test } from 'bun:test';
import { darkTheme } from '@tapeplot/web';
import { act } from 'react';
import { tradeStory } from '../../../playground/fixtures/tradeStories';
import type { ReplayReport, StoryMark } from '../../src/protocol';
import { clearEnds } from '../../src/backGesture';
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
    readings: [{ title: 'RSI', value: '61', color: '#ffffff' }],
    blind: null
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

/** Lays the scrubber out at this width. */
const layOut = (width: number): Promise<void> =>
    act(async () => {
        const { onLayout } = one('View', (props) => props['onLayout'] !== undefined);
        (onLayout as (event: unknown) => void)({ nativeEvent: { layout: { width } } });
    });

/** A finger on it, `x` points from the left edge of what takes touches, which is 20 points from the screen's. */
const touch = (handler: string, x: number): Promise<void> =>
    act(async () => {
        const track = one('View', ({ accessibilityRole }) => accessibilityRole === 'adjustable');
        (track[handler] as (event: unknown) => void)({ nativeEvent: { locationX: x, pageX: x + 20 } });
    });

describe('the ends of the scrubber', () => {
    const ends = (left: number, right: number): unknown => clearEnds({ left, right, window: 400 }, 9);

    test('keep the touch area of the thumb out of the widest back gesture strip', () => {
        const edge = { clear: 40, thumb: 62 };
        expect(ends(0, 400)).toEqual({ left: edge, right: edge });
        expect(ends(12, 388)).toEqual({ left: { clear: 28, thumb: 50 }, right: { clear: 28, thumb: 50 } });
        // Whatever is around it counts: the middle of the thumb is as far from the edge of the screen.
        for (const inset of [0, 5, 12, 30, 40, 50])
            expect(inset + clearEnds({ left: inset, right: 400, window: 400 }, 9).left.thumb).toBe(62);
    });

    test('take nothing where the screen around it already keeps it clear', () => {
        const free = { clear: 0, thumb: 9 };
        expect(ends(53, 347)).toEqual({ left: free, right: free });
        expect(ends(60, 400)).toEqual({ left: free, right: { clear: 40, thumb: 62 } });
    });

    test('are kept clear in full while its place is not known, or its screen slides in', () => {
        const edge = { clear: 40, thumb: 62 };
        expect(clearEnds(null, 9)).toEqual({ left: edge, right: edge });
        expect(ends(200, 600)).toEqual({ left: edge, right: edge });
        expect(ends(-100, 300)).toEqual({ left: edge, right: edge });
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
        await layOut(418);
        // 400 points of track after the thumb's own width, ten milliseconds each.
        await touch('onResponderGrant', 9 + 50);
        for (const x of [90, 120, 130, 900]) await touch('onResponderMove', 9 + x);
        await touch('onResponderRelease', 9 + 900);
        expect(sought).toEqual([500, 900, 1200, 1300, 4000]);
        expect(ticks).toEqual(['Entry', 'Exit']);
        expect(held).toEqual([true, false]);
        // Where the finger lifts counts, though no move was reported there; where the system takes the touch away does not.
        sought.length = 0;
        await touch('onResponderGrant', 9 + 100);
        await touch('onResponderRelease', 9 + 300);
        await touch('onResponderGrant', 9 + 100);
        await touch('onResponderTerminate', 9 + 200);
        expect(sought).toEqual([1000, 3000, 1000]);
        await screen.unmount();
    });
});

test('on Android the scrubber takes touches between the strips only, and still goes from end to end', async () => {
    device.os = 'android';
    device.place = { x: 12, width: 366 };
    const sought: number[] = [];
    const screen = await mount(
        <StoryScrubber duration={1000} time={0} marks={[]} theme={darkTheme} onSeek={(time) => void sought.push(Math.round(time))} />
    );
    await layOut(366);
    const { style } = one('View', ({ accessibilityRole }) => accessibilityRole === 'adjustable');
    expect(style).toMatchObject({ left: 28, right: 28 });
    // The thumb starts 22 points into what takes touches, and ends 22 points before its end, 310 points on.
    await touch('onResponderGrant', 22 + 133);
    for (const x of [22 + 266, 310, 0]) await touch('onResponderMove', x);
    expect(sought).toEqual([500, 1000, 0]);
    await screen.unmount();
    device.os = 'ios';
    device.place = { x: 0, width: 390 };
});

test('speeds go round', () => {
    expect([0.5, 1, 2, 4, 3].map(nextSpeed)).toEqual([1, 2, 4, 0.5, 4]);
});
