import { describe, expect, test } from 'bun:test';
import { PaneStack } from '../src/paneStack';
import { closesUp, lastReading } from '../src/seriesReadouts';
import { SlotAxis } from '../src/slotAxis';
import type { Bar } from '../src/types';

const flatBars: Bar[] = [
    { time: 100, open: 10, high: 11, low: 9, close: 10, volume: 1 },
    { time: 200, open: 10, high: 11, low: 9, close: 10, volume: 1 }
];

function barStack(): { panes: PaneStack; axis: SlotAxis } {
    const axis = new SlotAxis();
    const panes = new PaneStack(axis, 2, () => {});
    panes.setBars(flatBars);
    return { panes, axis };
}

describe('a flat bar under coloring by bar direction', () => {
    test('rises and falls by its close, and a close at the open is rising unless told it is falling', () => {
        expect(closesUp(10, 11, undefined)).toBe(true);
        expect(closesUp(10, 9, 'up')).toBe(false);
        expect(closesUp(10, 10, undefined)).toBe(true);
        expect(closesUp(10, 10, 'up')).toBe(true);
        expect(closesUp(10, 10, 'down')).toBe(false);
    });

    test('the last reading takes the color the setting gives a flat bar', () => {
        const { panes, axis } = barStack();
        const rising = panes.addHistogram(0, { colors: { by: 'barDirection', up: 'up', down: 'down' } });
        rising.setValues([1, 2]);
        const falling = panes.addHistogram(0, { colors: { by: 'barDirection', up: 'up', down: 'down', flat: 'down' } });
        falling.setValues([1, 2]);
        const [first, second] = panes.pane(0).series;
        expect(lastReading(first!, axis.candles)).toEqual({ value: 2, color: 'up' });
        expect(lastReading(second!, axis.candles)).toEqual({ value: 2, color: 'down' });
    });

    test('anything but up or down is refused, when added and when restyled', () => {
        const { panes } = barStack();
        expect(() => panes.addHistogram(0, { colors: { by: 'barDirection', up: 'u', down: 'd', flat: 'sideways' as never } })).toThrow(
            `colors a flat bar's column as "sideways"; use up or down`
        );
        const handle = panes.addHistogram(0, { colors: { by: 'barDirection', up: 'u', down: 'd' } });
        expect(() => handle.setStyle({ colors: { by: 'barDirection', up: 'u', down: 'd', flat: 0 as never } })).toThrow('use up or down');
    });
});

describe('a level’s id', () => {
    test('is kept with the level, and anything but a string is refused', () => {
        const { panes } = barStack();
        const handle = panes.addLevel(0, { price: 10, color: '#fff', style: 'solid', id: 'stop' });
        expect(panes.pane(0).levels[0]?.id).toBe('stop');
        expect(() => panes.addLevel(0, { price: 10, color: '#fff', style: 'solid', id: 7 as never })).toThrow(
            'has an id of type number; it must be a string'
        );
        expect(() => handle.update({ price: 10, color: '#fff', style: 'solid', id: null as never })).toThrow(
            'has an id of type object; it must be a string'
        );
        expect(panes.pane(0).levels).toHaveLength(1);
    });
});
