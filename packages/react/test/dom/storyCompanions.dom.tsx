import { afterEach, describe, expect, test } from 'bun:test';
import { cameraRange, parseTradeStory, prepareStory, ReplayClock, type PreparedStory, type StoryBar } from '@tapeplot/core';
import { COMPANION_BARS, darkTheme, lightTheme, ReplayDriver, type ReplayDriverHost, type StoryFrame } from '@tapeplot/web';
import { act } from 'react';
import { companionArrangement, companionRegionHeight, STORY_COMPANIONS } from '../../src/storyCompanions';
import { StoryPlayer, type StoryPlayerProps } from '../../src/index';
import type { FakeViewport } from './fakeViewport';
import { fakeFactory, mount, outside, type Mounted } from './harness';

const START = 1_704_205_800;
const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

function aggregate(bars: readonly StoryBar[], time: number): StoryBar {
    return [
        time,
        bars[0]![1],
        Math.max(...bars.map((bar) => bar[2])),
        Math.min(...bars.map((bar) => bar[3])),
        bars.at(-1)![4],
        bars.reduce((sum, bar) => sum + bar[5], 0)
    ];
}

/** A long trade on 30 five-minute bars, in on 16 and out on 22, with its own instrument by the hour and an index by five minutes. */
function story(): PreparedStory {
    const bars: StoryBar[] = Array.from({ length: 30 }, (_, i) => {
        const base = i < 15 ? 100 + (i % 3) * 0.2 : 100 + (i - 14) * 0.3;
        return [at(i), base, base + 0.4, base - 0.3, base + 0.1, 1000 + i];
    });
    const hours: StoryBar[] = [
        [START - 7200, 98, 99.2, 97.8, 99, 9000],
        [START - 3600, 99, 100.1, 98.7, 99.9, 9000],
        ...[0, 1, 2].map((h) => aggregate(bars.slice(h * 12, h * 12 + 12), START + h * 3600))
    ];
    const index: StoryBar[] = Array.from({ length: 30 }, (_, i) => [at(i), 4700 + i, 4701.5 + i, 4699 + i, 4700.5 + i, 0]);
    return prepareStory(
        parseTradeStory({
            version: 1,
            instrument: { label: 'DEMO' },
            interval: { seconds: 300, label: '5m' },
            timeZone: 'UTC',
            side: 'long',
            origin: 'system',
            bars,
            executions: [
                { kind: 'entry', time: at(16, 60), price: 100.6 },
                { kind: 'exit', time: at(22, 120), price: 102.5 }
            ],
            companions: [
                {
                    id: 'hourly',
                    instrument: { label: 'DEMO' },
                    interval: { seconds: 3600, label: '1h' },
                    relation: 'own',
                    bars: hours,
                    finerBars: 'story'
                },
                { id: 'index', instrument: { label: 'INDEX', decimals: 1 }, interval: { seconds: 300 }, relation: 'other', bars: index }
            ],
            privacy: 'shared'
        })
    );
}

const prepared = story();
const { timeline } = prepared;

/** The fake viewport a chart labeled so draws on. */
function chartOf(factory: ReturnType<typeof fakeFactory>, label: string): FakeViewport {
    const found = factory.live().filter((viewport) => viewport.options.label?.startsWith(label));
    if (found.length !== 1) throw new Error(`Expected one live chart labeled ${label}, found ${found.length}`);
    return found[0]!;
}

/** The range a companion shows at a cursor time, worked out from its source. */
function expectedRange(id: string, cursorTime: number): { from: number; to: number } {
    const companion = prepared.companions.find((entry) => entry.companion.id === id)!;
    const cursor = companion.source.cursor(0);
    cursor.seekTime(cursorTime);
    return cameraRange({ span: COMPANION_BARS, room: 1 }, cursor.view.closedBars);
}

async function player(
    props: Partial<StoryPlayerProps> = {}
): Promise<{ view: Mounted; region: HTMLElement; factory: ReturnType<typeof fakeFactory>; frames: StoryFrame[] }> {
    const factory = fakeFactory();
    const frames: StoryFrame[] = [];
    const view = await mount(
        <StoryPlayer
            story={prepared}
            theme={darkTheme}
            createViewport={factory.create}
            onFrame={(frame) => frames.push(frame)}
            {...props}
        />
    );
    return { view, region: view.container.querySelector<HTMLElement>('section')!, factory, frames };
}

const toggle = (region: HTMLElement): HTMLButtonElement | null =>
    region.querySelector<HTMLButtonElement>('button[aria-label="Companion charts"]');

/** Gives every element the size asked for until the test ends: happy-dom lays nothing out. */
let restore: (() => void) | null = null;
function sizeElements(width: number, height: number): void {
    const prototype = window.HTMLElement.prototype;
    const widthWas = Object.getOwnPropertyDescriptor(prototype, 'clientWidth');
    const heightWas = Object.getOwnPropertyDescriptor(prototype, 'clientHeight');
    Object.defineProperty(prototype, 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(prototype, 'clientHeight', { configurable: true, get: () => height });
    restore = () => {
        if (widthWas) Object.defineProperty(prototype, 'clientWidth', widthWas);
        if (heightWas) Object.defineProperty(prototype, 'clientHeight', heightWas);
    };
}
afterEach(() => {
    restore?.();
    restore = null;
});

describe("the story player's companions", () => {
    test('lay out in a row where each gets its width, in a column when narrow, only with room embedded, never in a preview', () => {
        const { minWidth, gap, height, embeddedChartMin } = STORY_COMPANIONS;
        expect(companionArrangement('full', 2, null)).toBe('row');
        expect(companionArrangement('full', 2, { width: 0, height: 0 })).toBe('row');
        expect(companionArrangement('full', 2, { width: 2 * minWidth + gap, height: 300 })).toBe('row');
        expect(companionArrangement('full', 2, { width: 2 * minWidth + gap - 1, height: 300 })).toBe('column');
        expect(companionArrangement('full', 0, { width: 2000, height: 900 })).toBe('hidden');
        expect(companionArrangement('embedded', 2, null)).toBe('hidden');
        const tall = embeddedChartMin + gap + height.embedded;
        expect(companionArrangement('embedded', 2, { width: 768, height: tall })).toBe('row');
        expect(companionArrangement('embedded', 2, { width: 768, height: tall - 1 })).toBe('hidden');
        expect(companionArrangement('embedded', 3, { width: 768, height: tall })).toBe('hidden');
        // At the embedded layout's own 800 by 500 the chart's area is shorter than that.
        expect(tall).toBeGreaterThan(300);
        expect(companionArrangement('preview', 2, { width: 2000, height: 2000 })).toBe('hidden');
        expect(companionRegionHeight('row', 2, 'full')).toBe(gap + height.full);
        expect(companionRegionHeight('column', 2, 'full')).toBe(gap + 2 * height.full + gap);
        expect(companionRegionHeight('hidden', 2, 'full')).toBe(0);
    });

    test('show under the chart with title chips, drawn at the story’s cursor time, and the player grows to hold them', async () => {
        const time = timeline.timeOf(20.5);
        const { view, region, factory, frames } = await player({ time });
        const group = region.querySelector<HTMLElement>('[data-tapeplot-companions]')!;
        expect(group.getAttribute('data-tapeplot-companions')).toBe('row');
        expect(group.getAttribute('aria-label')).toBe('Companion charts');
        expect(group.textContent).toBe('DEMO · 1hINDEX · 5m');
        expect(region.style.height).toBe(`${720 + STORY_COMPANIONS.gap + STORY_COMPANIONS.height.full}px`);
        const cursorTime = frames.at(-1)!.cursorTime;
        for (const [label, id] of [
            ['DEMO · 1h', 'hourly'],
            ['INDEX · 5m', 'index']
        ] as const) {
            const viewport = chartOf(factory, label);
            expect(viewport.visibleRange()).toEqual(expectedRange(id, cursorTime));
            expect(viewport.behavior().wheel).toBe(false);
        }
        // Their price axes write prices with their instruments' decimals.
        expect(chartOf(factory, 'INDEX').options.priceDecimals).toBe(1);
        // The crosshair follows the time from the story's chart to its companions.
        const main = chartOf(factory, 'DEMO price chart');
        await outside(() => main.pointer({ pane: 0, x: 500, y: 10 }));
        expect(chartOf(factory, 'INDEX').linkedTime).not.toBeNull();
        expect(chartOf(factory, 'DEMO · 1h').linkedTime).not.toBeNull();
        await view.unmount();
    });

    test('a control shows and hides them, announced; controlled, it only asks the host', async () => {
        const { view, region, factory } = await player({ time: 0 });
        const button = toggle(region)!;
        expect(button.getAttribute('aria-pressed')).toBe('true');
        act(() => button.click());
        expect(region.querySelector('[data-tapeplot-companions]')).toBeNull();
        expect(toggle(region)!.getAttribute('aria-pressed')).toBe('false');
        expect(region.style.height).toBe('720px');
        expect(factory.live()).toHaveLength(1);
        expect(region.querySelector('[aria-live="polite"]')!.textContent).toBe('Companion charts hidden');
        act(() => toggle(region)!.click());
        expect(region.querySelector('[data-tapeplot-companions]')).not.toBeNull();
        expect(region.querySelector('[aria-live="polite"]')!.textContent).toBe('Companion charts shown');
        await view.unmount();

        const asked: boolean[] = [];
        const controlled = await player({ time: 0, companionsShown: false, onCompanionsShownChange: (shown) => asked.push(shown) });
        expect(controlled.region.querySelector('[data-tapeplot-companions]')).toBeNull();
        act(() => toggle(controlled.region)!.click());
        expect(asked).toEqual([true]);
        expect(controlled.region.querySelector('[data-tapeplot-companions]')).toBeNull();
        await controlled.view.unmount();
    });

    test('made again and drawn in one render when the theme, their bar count and the time change together', async () => {
        const time = timeline.timeOf(20.5);
        const { view, factory, frames } = await player({ time });
        const later = timeline.timeOf(24.5);
        await view.render(
            <StoryPlayer
                story={prepared}
                theme={lightTheme}
                time={later}
                companionBars={10}
                createViewport={factory.create}
                onFrame={(frame) => frames.push(frame)}
            />
        );
        expect(view.caught).toEqual([]);
        // Each companion is a new chart of ten bars, drawn at the new time.
        const cursorTime = frames.at(-1)!.cursorTime;
        for (const [label, id] of [
            ['DEMO · 1h', 'hourly'],
            ['INDEX · 5m', 'index']
        ] as const) {
            const companion = prepared.companions.find((entry) => entry.companion.id === id)!;
            const cursor = companion.source.cursor(0);
            cursor.seekTime(cursorTime);
            expect(chartOf(factory, label).visibleRange()).toEqual(cameraRange({ span: 10, room: 1 }, cursor.view.closedBars));
        }
        await view.unmount();
    });

    test('stack in a column when the player is narrow; embedded only where there is room; none in a preview', async () => {
        sizeElements(400, 600);
        const narrow = await player({ time: 0 });
        expect(narrow.region.querySelector('[data-tapeplot-companions]')!.getAttribute('data-tapeplot-companions')).toBe('column');
        expect(narrow.region.style.height).toBe(`${720 + companionRegionHeight('column', 2, 'full')}px`);
        await narrow.view.unmount();
        restore?.();

        const small = await player({ time: 0, layout: 'embedded' });
        expect(small.region.querySelector('[data-tapeplot-companions]')).toBeNull();
        expect(toggle(small.region)).toBeNull();
        await small.view.unmount();

        sizeElements(768, 420);
        const tall = await player({ time: 0, layout: 'embedded', style: { height: 640 } });
        expect(tall.region.querySelector('[data-tapeplot-companions]')!.getAttribute('data-tapeplot-companions')).toBe('row');
        expect(toggle(tall.region)).not.toBeNull();
        await tall.view.unmount();

        const preview = await player({ layout: 'preview' });
        expect(preview.region.querySelector('[data-tapeplot-companions]')).toBeNull();
        expect(preview.factory.live()).toHaveLength(1);
        await preview.view.unmount();
    });

    test('follow every way of playing: a shared driver, the player’s own clock, and a controlled time', async () => {
        const host: Partial<ReplayDriverHost> = {
            now: () => 0,
            requestFrame: () => 0,
            cancelFrame: () => {},
            document: null,
            reducedMotionQuery: null
        };
        const driver = new ReplayDriver(new ReplayClock(timeline.duration), { host });
        const shared = await player({ driver });
        await outside(() => driver.seek(timeline.timeOf(25)));
        expect(chartOf(shared.factory, 'INDEX').visibleRange()).toEqual(expectedRange('index', shared.frames.at(-1)!.cursorTime));
        await shared.view.unmount();
        driver.dispose();

        const own = await player();
        act(() => {
            own.region.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        });
        const end = own.frames.at(-1)!.cursorTime;
        expect(end).toBe(at(30));
        expect(chartOf(own.factory, 'DEMO · 1h').visibleRange()).toEqual(expectedRange('hourly', end));
        await own.view.unmount();

        const controlled = await player({ time: timeline.timeOf(12) });
        await controlled.view.render(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                time={timeline.timeOf(18)}
                createViewport={controlled.factory.create}
                onFrame={(frame) => controlled.frames.push(frame)}
            />
        );
        expect(chartOf(controlled.factory, 'INDEX').visibleRange()).toEqual(expectedRange('index', controlled.frames.at(-1)!.cursorTime));
        await controlled.view.unmount();
    });
});
