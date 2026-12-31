import { describe, expect, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    ReplayClock,
    shareStory,
    STORY_PRICE_BASIS,
    type PreparedStory,
    type StoryBar,
    type TradeStory,
    storyReadingText
} from '@tapeplot/core';
import {
    blueOrangeDark,
    blueOrangeLight,
    darkTheme,
    lightTheme,
    MIN_TEXT_CONTRAST,
    ReplayDriver,
    type ChartTheme,
    type StoryFrame,
    type ReplayDriverHost,
    STORY_CHROME
} from '@tapeplot/web';
import { contrastRatio } from '@tapeplot/web/internal';
import { act, type ReactNode } from 'react';
import { keyTarget, speedKey, stepSpeed } from '../../src/storyPlayer';
import { STORY_SPEEDS, StoryPlayer, type StoryPlayerProps } from '../../src/index';
import { fakeFactory, mount, outside, type Mounted } from './harness';

const START = 1_704_205_800;
const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

/** A long trade on 30 five-minute bars: a range over 5-14, in on 16, out on 22. */
function story(changes: Record<string, unknown> = {}): PreparedStory {
    const bars: StoryBar[] = Array.from({ length: 30 }, (_, i) => {
        const base = i < 15 ? 100 + (i % 3) * 0.2 : 100 + (i - 14) * 0.3;
        return [at(i), base, base + 0.4, base - 0.3, base + 0.1, 1000 + i];
    });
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
                { kind: 'stop', time: at(16, 60), price: 99.8 },
                { kind: 'exit', time: at(22, 120), price: 102.5 }
            ],
            evidence: [
                {
                    id: 'range',
                    type: 'range',
                    role: 'rule',
                    label: 'Range',
                    detail: 'Ten bars inside a band.',
                    from: at(5),
                    to: at(14),
                    high: 100.8,
                    low: 99.7
                }
            ],
            strategy: { name: 'Breakout', exitRule: 'Two bars against' },
            summary: 'Breakout long held 30 minutes',
            privacy: 'shared',
            ...changes
        })
    );
}

const prepared = story();
const { timeline } = prepared;

async function player(props: Partial<StoryPlayerProps> = {}): Promise<{ view: Mounted; region: HTMLElement }> {
    const factory = fakeFactory();
    const view = await mount(<StoryPlayer story={prepared} theme={darkTheme} createViewport={factory.create} {...props} />);
    const region = view.container.querySelector<HTMLElement>('section');
    if (!region) throw new Error('No player');
    return { view, region };
}

const resultText = (region: HTMLElement): string | null | undefined => region.querySelector('[data-tapeplot-result]')?.textContent;

function key(region: HTMLElement, name: string, shift = false): void {
    act(() => {
        region.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, shiftKey: shift, bubbles: true, cancelable: true }));
    });
}

describe('the story player', () => {
    test('shows Flat before the entry, the result while held, and locks it at the exit', async () => {
        const { view, region } = await player({ time: timeline.timeOf(15) });
        expect(resultText(region)).toBe('Flat');
        await view.render(
            <StoryPlayer story={prepared} theme={darkTheme} time={timeline.timeOf(20)} createViewport={fakeFactory().create} />
        );
        const held = region.ownerDocument.querySelector('[data-tapeplot-result]')!;
        expect(held.getAttribute('data-tapeplot-result')).toBe('open');
        const exitTime = timeline.timeOf(23);
        const factory = fakeFactory();
        await view.render(<StoryPlayer story={prepared} theme={darkTheme} time={exitTime} createViewport={factory.create} />);
        const locked = view.container.querySelector('[data-tapeplot-result]')!;
        expect(locked.getAttribute('data-tapeplot-result')).toBe('closed');
        expect(locked.textContent).toBe('+1.89%');
        await view.render(<StoryPlayer story={prepared} theme={darkTheme} time={timeline.duration} createViewport={factory.create} />);
        expect(view.container.querySelector('[data-tapeplot-result]')!.textContent).toBe('+1.89%');
        await view.unmount();
    });

    test('controlled, its controls ask the host to play and to seek', async () => {
        const seeks: number[] = [];
        const plays: boolean[] = [];
        const { view, region } = await player({
            time: 0,
            playing: false,
            onSeek: (time) => seeks.push(time),
            onPlayingChange: (playing) => plays.push(playing)
        });
        const play = region.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!;
        act(() => play.click());
        expect(plays).toEqual([true]);
        const chips = Array.from(region.querySelectorAll<HTMLButtonElement>('button[aria-label^="Chapter"]'));
        expect(chips.map((chip) => chip.getAttribute('aria-label'))).toEqual(
            timeline.chapters.map((chapter, i) => `Chapter ${i + 1}: ${chapter.title}`)
        );
        expect(chips[0]!.getAttribute('aria-current')).toBe('step');
        act(() => chips[2]!.click());
        expect(seeks).toEqual([timeline.chapterStart(2)]);
        const slider = region.querySelector<HTMLInputElement>('input[type="range"]')!;
        expect(region.querySelector(`label[for="${slider.id}"]`)?.textContent).toBe('Replay position');
        expect(slider.max).toBe(String(Math.round(timeline.duration)));
        await view.unmount();
    });

    test('answers its keys: space plays, arrows step a bar, shift and an arrow a chapter, Home and End, and digits', async () => {
        const seeks: number[] = [];
        const plays: boolean[] = [];
        // Well into the holding chapter, so shift and the left arrow go back to its start.
        const time = timeline.timeOf(20.5);
        const { view, region } = await player({
            time,
            playing: false,
            onSeek: (next) => seeks.push(next),
            onPlayingChange: (next) => plays.push(next)
        });
        key(region, ' ');
        expect(plays).toEqual([true]);
        key(region, 'ArrowRight');
        key(region, 'ArrowLeft');
        key(region, 'ArrowRight', true);
        key(region, 'ArrowLeft', true);
        key(region, 'Home');
        key(region, 'End');
        key(region, '2');
        key(region, '9');
        key(region, 'x');
        const holding = timeline.chapterAt(time);
        expect(seeks).toEqual([
            timeline.timeOf(21),
            timeline.timeOf(20),
            timeline.chapterStart(holding + 1),
            timeline.chapterStart(holding),
            0,
            timeline.duration,
            timeline.chapterStart(1)
        ]);
        expect(keyTarget('ArrowLeft', true, timeline.chapterStart(holding) + 100, timeline)).toBe(timeline.chapterStart(holding - 1));
        await view.unmount();
    });

    test('announces each new chapter once, and its caption when told, not each bar', async () => {
        const factory = fakeFactory();
        const at = (position: number) => (
            <StoryPlayer story={prepared} theme={darkTheme} time={timeline.timeOf(position)} createViewport={factory.create} />
        );
        const view = await mount(at(16));
        const live = view.container.querySelector('[aria-live="polite"]')!;
        expect(live.textContent).toBe('');
        const entry = timeline.chapterAt(timeline.timeOf(16.5));
        const chapter = timeline.chapters[entry]!;
        await view.render(at(16.5));
        expect(live.textContent).toBe(`Chapter ${entry + 1} of ${timeline.chapters.length}: ${chapter.title}. ${chapter.lead}`);
        await view.render(at(16.7));
        expect(live.textContent).toBe(`Chapter ${entry + 1} of ${timeline.chapters.length}: ${chapter.title}. ${chapter.lead}`);
        // The fill's price is told once the entry bar has closed, and not before.
        expect(view.container.textContent).not.toContain('Long at 100.60');
        await view.render(at(17));
        expect(live.textContent).toBe('Long at 100.60, stop 99.80.');
        expect(view.container.textContent).toContain('Long at 100.60, stop 99.80.');
        await view.unmount();
    });

    test('lays out as embedded without chips, and as a still preview with no controls', async () => {
        const embedded = await player({ layout: 'embedded', time: 0 });
        expect(embedded.region.style.width).toBe('800px');
        expect(embedded.region.style.height).toBe('500px');
        expect(embedded.region.querySelectorAll('button[aria-label^="Chapter"]').length).toBe(0);
        expect(embedded.region.querySelector('button[aria-label="Play"]')).not.toBeNull();
        expect(embedded.region.querySelector('input[type="range"]')).not.toBeNull();
        await embedded.view.unmount();
        const preview = await player({ layout: 'preview', attribution: <span>Made with a host</span> });
        expect(preview.region.style.width).toBe('1200px');
        expect(preview.region.style.height).toBe('630px');
        expect(preview.region.querySelectorAll('button, input').length).toBe(0);
        expect(preview.region.textContent).toContain('Breakout long held 30 minutes');
        expect(preview.region.textContent).toContain('Made with a host');
        expect(preview.region.textContent).toContain('Long 100.60 → 102.50');
        expect(resultText(preview.region)).toBe('+1.89%');
        await preview.view.unmount();
    });

    test("shows the chapter's decision card beside its evidence while the chapter holds", async () => {
        const { view, region } = await player({ time: timeline.timeOf(16) });
        const card = region.querySelector<HTMLElement>('[data-tapeplot-card]');
        if (!card) throw new Error('No decision card');
        expect(card.getAttribute('role')).toBe('note');
        expect(card.textContent).toBe('RuleRangeTen bars inside a band.');
        await view.render(
            <StoryPlayer story={prepared} theme={darkTheme} time={timeline.timeOf(17)} createViewport={fakeFactory().create} />
        );
        expect(view.container.querySelector('[data-tapeplot-card]')).toBeNull();
        await view.unmount();
    });

    test("titles each lower pane at its top-left corner with its first series' value, and stands a card on a reading there", async () => {
        const rsi = Array.from({ length: 30 }, (_, i) => (i < 2 ? null : 40 + i));
        const paned = story({
            panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 0, max: 100 } }],
            series: [{ id: 'rsi', label: 'RSI 14', role: 'rule', pane: 'rsi-pane', values: rsi }],
            evidence: [
                {
                    id: 'range',
                    type: 'range',
                    role: 'rule',
                    label: 'Range',
                    detail: 'Ten bars inside a band.',
                    from: at(5),
                    to: at(14),
                    high: 100.8,
                    low: 99.7
                },
                {
                    id: 'oversold',
                    type: 'indicator',
                    role: 'rule',
                    label: 'RSI',
                    detail: 'Turned up.',
                    time: at(15),
                    value: rsi[15]!,
                    seriesId: 'rsi'
                }
            ],
            storyboard: {
                chapters: [
                    { title: 'Signal', caption: 'The turn.', from: at(14), to: at(16), durationMs: 1000, pauseMs: 1000, card: 'oversold' }
                ]
            }
        });
        const factory = fakeFactory();
        const hold = paned.timeline.starts[0]! + paned.timeline.playMs[0]! + paned.timeline.holdMs[0]! / 2;
        const view = await mount(<StoryPlayer story={paned} theme={darkTheme} time={hold} createViewport={factory.create} />);
        const viewport = factory.live()[0]!;
        const sizes = viewport.paneSizes();
        expect(sizes).toHaveLength(2);
        const titleBox = view.container.querySelector<HTMLElement>('[data-tapeplot-story-pane="rsi-pane"]');
        if (!titleBox) throw new Error('No pane title');
        expect(titleBox.style.top).toBe(`${viewport.paneTop(1) - viewport.paneTop(0)}px`);
        expect(titleBox.style.height).toBe(`${sizes[1]!.height}px`);
        // Bar 16 forms, and the series has no forming value: the newest is bar 15's.
        expect(titleBox.textContent).toBe(`RSI 14${rsi[15]}`);
        const card = view.container.querySelector<HTMLElement>('[data-tapeplot-card]');
        if (!card) throw new Error('No decision card');
        expect(card.textContent).toBe('RuleRSITurned up.');
        // The card keeps off the reading in the lower pane and the room its label takes.
        const coordinates = viewport.coordinates(1);
        const x = coordinates.indexToX(15)!;
        const y = viewport.paneTop(1) - viewport.paneTop(0) + coordinates.priceToY(rsi[15]!)!;
        const room = STORY_CHROME.cardReadingRoom;
        const left = Number.parseFloat(card.style.left);
        const top = Number.parseFloat(card.style.top);
        const across = Math.min(left + STORY_CHROME.cardWidth, x + room.x) - Math.max(left, x - room.x);
        const down = Math.min(top + card.offsetHeight, y + room.y) - Math.max(top, y - room.y);
        expect(across <= 0 || down <= 0).toBe(true);
        // The reading's line is lit, over the veil, named for the chart's description, and the lower pane has a scene of
        // its own.
        expect(viewport.calls).toContain(
            `#2.setStyle(${JSON.stringify({ color: darkTheme.accent, width: 1.5, overSceneBands: true, name: 'RSI 14' })})`
        );
        expect(viewport.calls.some((call) => call.startsWith('setScene(1, '))).toBe(true);
        await view.unmount();
    });

    test("lists a card's lines under its detail, on the chapter the host puts it on", async () => {
        const carded = story({
            evidence: [
                {
                    id: 'checklist',
                    type: 'custom',
                    name: 'checklist',
                    role: 'context',
                    label: 'Checklist',
                    detail: '3 of 4 checks passed.',
                    lines: ['Passed: Trend up', 'Failed: Gap too wide', '+2 more checks'],
                    time: at(15),
                    knownFrom: at(16)
                }
            ],
            defaultChapters: { entry: { card: 'checklist' } }
        });
        const index = carded.chapters.findIndex((chapter) => chapter.kind === 'entry');
        const hold = carded.timeline.starts[index]! + carded.timeline.playMs[index]! + carded.timeline.holdMs[index]! / 2;
        const { view, region } = await player({ story: carded, time: hold });
        const card = region.querySelector<HTMLElement>('[data-tapeplot-card]');
        if (!card) throw new Error('No decision card');
        expect([...card.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
            'Passed: Trend up',
            'Failed: Gap too wide',
            '+2 more checks'
        ]);
        expect(card.textContent).toBe('ContextChecklist3 of 4 checks passed.Passed: Trend upFailed: Gap too wide+2 more checks');
        await view.unmount();
    });

    test("keeps its card off the chapter's lit readings and labels in every pane, and the story's labels off the card", async () => {
        const rsi = Array.from({ length: 30 }, (_, i) => (i < 2 ? null : 40.123456 + i));
        const ema = Array.from({ length: 30 }, (_, i) => (i < 3 ? null : 100 + i * 0.1));
        const lit = story({
            panes: [{ id: 'rsi-pane', title: 'RSI 14', range: { min: 0, max: 100 } }],
            series: [
                { id: 'ema', label: 'EMA 3', role: 'rule', values: ema },
                { id: 'rsi', label: 'RSI 14', role: 'rule', pane: 'rsi-pane', values: rsi }
            ],
            evidence: [
                {
                    id: 'cross',
                    type: 'indicator',
                    role: 'rule',
                    label: 'Close above EMA 3',
                    time: at(9),
                    value: ema[9]!,
                    seriesId: 'ema'
                },
                { id: 'strong', type: 'indicator', role: 'rule', label: 'RSI', time: at(9), value: rsi[9]!, seriesId: 'rsi' },
                { id: 'ninety', type: 'level', role: 'rule', label: 'RSI 90', time: at(0), price: 90, pane: 'rsi-pane' },
                {
                    id: 'conditions',
                    type: 'custom',
                    name: 'setup-checks',
                    role: 'rule',
                    label: 'Setup checks',
                    detail: 'Every check held.',
                    time: at(9),
                    price: 101
                }
            ],
            storyboard: {
                chapters: [
                    {
                        title: 'Signal',
                        caption: 'The turn.',
                        from: at(8),
                        to: at(10),
                        durationMs: 1000,
                        pauseMs: 1000,
                        card: 'conditions',
                        spotlight: ['cross', 'strong', 'ninety', 'conditions']
                    }
                ]
            }
        });
        const factory = fakeFactory();
        const hold = lit.timeline.starts[0]! + lit.timeline.playMs[0]! + lit.timeline.holdMs[0]! / 2;
        let frame: StoryFrame | null = null;
        const view = await mount(
            <StoryPlayer story={lit} theme={darkTheme} time={hold} createViewport={factory.create} onFrame={(next) => (frame = next)} />
        );
        const viewport = factory.live()[0]!;
        const card = view.container.querySelector<HTMLElement>('[data-tapeplot-card]');
        if (!card || !frame) throw new Error('No decision card');
        const shown: StoryFrame = frame;
        expect(card.getAttribute('role')).toBe('note');
        const box = {
            left: Number.parseFloat(card.style.left),
            top: Number.parseFloat(card.style.top),
            right: Number.parseFloat(card.style.left) + STORY_CHROME.cardWidth,
            bottom: Number.parseFloat(card.style.top) + 120
        };
        // The marks and labels of both panes, each where the layout first tries it.
        const clear = shown.card!.clear;
        expect(new Set(clear.map((entry) => entry.pane))).toEqual(new Set([0, 1]));
        expect(clear).toContainEqual(expect.objectContaining({ pane: 0, index: 9, price: ema[9]! }));
        for (const entry of clear) {
            const coordinates = viewport.coordinates(entry.pane);
            const x = coordinates.indexToX(entry.index)!;
            const y = viewport.paneTop(entry.pane) - viewport.paneTop(0) + coordinates.priceToY(entry.price)!;
            const across = Math.min(box.right, x + entry.right) - Math.max(box.left, x + entry.left);
            const down = Math.min(box.bottom, y + entry.bottom) - Math.max(box.top, y + entry.top);
            expect(across <= 0 || down <= 0).toBe(true);
        }
        // The price pane's labels keep off the card where it floats.
        const kept = viewport.sceneOf(0)!.keepClear;
        expect(kept).toHaveLength(1);
        for (const edge of ['left', 'top', 'right', 'bottom'] as const) expect(kept[0]![edge]).toBeCloseTo(box[edge], 6);
        // The chip writes the reading as its label does.
        const title = view.container.querySelector<HTMLElement>('[data-tapeplot-story-pane="rsi-pane"]')!;
        expect(title.textContent).toBe(`RSI 14${storyReadingText(rsi[9]!)}`);
        await view.unmount();
    });

    test("keeps its card off the trade's own flag and labels, turned back at the pane's edge as the layout turns a flag", async () => {
        const carded = story({
            evidence: [
                {
                    id: 'checklist',
                    type: 'custom',
                    name: 'checklist',
                    role: 'context',
                    label: 'Checklist at entry',
                    detail: '3 of 4 checks passed.',
                    time: at(16),
                    knownFrom: at(16, 60),
                    price: 100.6
                }
            ],
            defaultChapters: { entry: { card: 'checklist' } }
        });
        const index = carded.chapters.findIndex((chapter) => chapter.kind === 'entry');
        const hold = carded.timeline.starts[index]! + carded.timeline.playMs[index]! + carded.timeline.holdMs[index]! / 2;
        const factory = fakeFactory();
        let frame: StoryFrame | null = null;
        const view = await mount(
            <StoryPlayer story={carded} theme={darkTheme} time={hold} createViewport={factory.create} onFrame={(next) => (frame = next)} />
        );
        const viewport = factory.live()[0]!;
        const card = view.container.querySelector<HTMLElement>('[data-tapeplot-card]');
        if (!card || !frame) throw new Error('No decision card');
        const shown: StoryFrame = frame;
        const left = Number.parseFloat(card.style.left);
        const top = Number.parseFloat(card.style.top);
        const box = { left, top, right: left + STORY_CHROME.cardWidth, bottom: top + 120 };
        const own = shown.card!.clear.filter((entry) => entry.trade);
        expect(own.filter((entry) => entry.flips)).toHaveLength(1);
        const width = viewport.paneSizes()[0]!.width;
        for (const entry of own) {
            const coordinates = viewport.coordinates(entry.pane);
            const x = coordinates.indexToX(entry.index)!;
            const y = coordinates.priceToY(entry.price)!;
            const turned = entry.flips && (x + entry.left < 0 || x + entry.right > width);
            const from = turned ? x - entry.right : x + entry.left;
            const across = Math.min(box.right, from + entry.right - entry.left) - Math.max(box.left, from);
            const down = Math.min(box.bottom, y + entry.bottom) - Math.max(box.top, y + entry.top);
            expect(across <= 0 || down <= 0).toBe(true);
        }
        await view.unmount();
    });

    test('docks a card too big to float over the chart under it, whole for a screen reader', async () => {
        const carded = story({
            evidence: [
                {
                    id: 'checklist',
                    type: 'custom',
                    name: 'checklist',
                    role: 'context',
                    label: 'Checklist',
                    detail: '3 of 4 checks passed.',
                    lines: ['Passed: Trend up', 'Failed: Gap too wide', '+2 more checks'],
                    time: at(15),
                    knownFrom: at(16)
                }
            ],
            defaultChapters: { entry: { card: 'checklist' } }
        });
        const index = carded.chapters.findIndex((chapter) => chapter.kind === 'entry');
        const hold = carded.timeline.starts[index]! + carded.timeline.playMs[index]! + carded.timeline.holdMs[index]! / 2;
        // A card taller than the chart's panes, 600 pixels between them.
        const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
            configurable: true,
            get(this: HTMLElement) {
                return this.dataset.tapeplotCard === undefined ? 0 : 700;
            }
        });
        try {
            const factory = fakeFactory();
            const view = await mount(<StoryPlayer story={carded} theme={darkTheme} time={hold} createViewport={factory.create} />);
            const region = view.container.querySelector<HTMLElement>('section')!;
            const docked = region.querySelector<HTMLElement>('[data-tapeplot-card="docked"]');
            if (!docked) throw new Error('No docked card');
            // Between the chart and the caption.
            expect(docked.previousElementSibling?.hasAttribute('data-tapeplot-story-chart')).toBe(true);
            // One note, the docked one, with the whole card; the floating one is only measured, unseen and unread.
            const notes = [...region.querySelectorAll<HTMLElement>('[role="note"]')];
            expect(notes).toEqual([docked.querySelector<HTMLElement>('[role="note"]')!]);
            expect(notes[0]!.getAttribute('aria-label')).toBe('Decision: Checklist');
            expect(notes[0]!.textContent).toBe('ContextChecklist3 of 4 checks passed.Passed: Trend upFailed: Gap too wide+2 more checks');
            const measured = region.querySelector<HTMLElement>('[data-tapeplot-card="measure"]')!;
            expect(measured.getAttribute('aria-hidden')).toBe('true');
            expect(measured.style.visibility).toBe('hidden');
            // What does not fit in the dock is out of sight only (here, with no room measured, the detail and the lines).
            for (const part of ['detail', 'lines']) {
                const element = notes[0]!.querySelector<HTMLElement>(`[data-part="${part}"]`)!;
                expect(element.style.position).toBe('absolute');
                expect(element.style.width).toBe('1px');
            }
            // A docked card covers nothing, so the labels keep off nothing.
            expect(factory.live()[0]!.sceneOf(0)!.keepClear).toEqual([]);
            await view.unmount();
        } finally {
            if (own) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', own);
            else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
        }
    });

    test('two players given one driver move together, and the driver outlives them', async () => {
        // A page whose frames never come: the players draw on the driver's changes alone.
        const pending: (() => void)[] = [];
        const host: Partial<ReplayDriverHost> = {
            now: () => 0,
            requestFrame: (callback) => pending.push(callback),
            cancelFrame: () => {},
            document: null,
            reducedMotionQuery: null
        };
        const driver = new ReplayDriver(new ReplayClock(timeline.duration), { host });
        const factory = fakeFactory();
        const view = await mount(
            <>
                <StoryPlayer story={prepared} theme={darkTheme} driver={driver} createViewport={factory.create} />
                <StoryPlayer story={prepared} theme={lightTheme} driver={driver} layout="embedded" createViewport={factory.create} />
            </>
        );
        await outside(() => driver.seek(timeline.timeOf(20)));
        const results = Array.from(view.container.querySelectorAll('[data-tapeplot-result]')).map((element) => element.textContent);
        expect(results.length).toBe(2);
        expect(results[0]).toBe(results[1]);
        expect(results[0]).not.toBe('Flat');
        await view.unmount();
        expect(driver.disposed).toBe(false);
        driver.dispose();
    });
});

/** A page whose frames never come, so a driver moves only when told to. */
function stillDriver(): ReplayDriver {
    const host: Partial<ReplayDriverHost> = {
        now: () => 0,
        requestFrame: () => 0,
        cancelFrame: () => {},
        document: null,
        reducedMotionQuery: null
    };
    return new ReplayDriver(new ReplayClock(timeline.duration), { host });
}

const speedButton = (region: HTMLElement): HTMLButtonElement => {
    const button = region.querySelector<HTMLButtonElement>('button[aria-label^="Speed"]');
    if (!button) throw new Error('No speed control');
    return button;
};

const liveText = (region: HTMLElement): string | null | undefined => region.querySelector('[aria-live="polite"]')?.textContent;

describe("the story player's speed", () => {
    test('steps through 0.5×, 1×, 2× and 4×: the control goes round, the keys stop at the ends', () => {
        expect(STORY_SPEEDS).toEqual([0.5, 1, 2, 4]);
        expect(stepSpeed(1, 1, true)).toBe(2);
        expect(stepSpeed(4, 1, true)).toBe(0.5);
        expect(stepSpeed(4, 1)).toBe(4);
        expect(stepSpeed(0.5, -1)).toBe(0.5);
        expect(stepSpeed(0.5, -1, true)).toBe(4);
        // A speed between two listed goes to the nearer listed one that way.
        expect(stepSpeed(3, 1)).toBe(4);
        expect(stepSpeed(3, -1)).toBe(2);
        expect(() => stepSpeed(0, 1)).toThrow("A replay's speed must be a positive number, got 0");
        expect([speedKey('>'), speedKey('<'), speedKey('.'), speedKey('k')]).toEqual([1, -1, null, null]);
    });

    test('with the time controlled, keeps its own speed, reports each change and announces it', async () => {
        const speeds: number[] = [];
        const { view, region } = await player({ time: 0, onSpeedChange: (speed) => speeds.push(speed) });
        const button = speedButton(region);
        expect(button.getAttribute('aria-label')).toBe('Speed 1×');
        expect(button.textContent).toBe('1×');
        expect(liveText(region)).toBe('');
        act(() => button.click());
        expect(speeds).toEqual([2]);
        expect(speedButton(region).textContent).toBe('2×');
        expect(liveText(region)).toBe('Speed 2×');
        key(region, '>');
        key(region, '>');
        key(region, '<');
        key(region, '<');
        key(region, '<');
        key(region, '<');
        expect(speeds).toEqual([2, 4, 2, 1, 0.5]);
        expect(liveText(region)).toBe('Speed 0.5×');
        // Keys with a modifier are the page's.
        act(() => {
            region.dispatchEvent(new window.KeyboardEvent('keydown', { key: '>', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(speeds).toEqual([2, 4, 2, 1, 0.5]);
        await view.unmount();
    });

    test("a controlled speed is the clock's: the control only asks the host, and the shared clock plays at it", async () => {
        const driver = stillDriver();
        const speeds: number[] = [];
        const factory = fakeFactory();
        const view = await mount(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                driver={driver}
                speed={2}
                onSpeedChange={(speed) => speeds.push(speed)}
                createViewport={factory.create}
            />
        );
        const region = view.container.querySelector<HTMLElement>('section')!;
        expect(driver.clock.speed).toBe(2);
        act(() => speedButton(region).click());
        expect(speeds).toEqual([4]);
        expect(driver.clock.speed).toBe(2);
        expect(speedButton(region).textContent).toBe('2×');
        await view.render(
            <StoryPlayer
                story={prepared}
                theme={darkTheme}
                driver={driver}
                speed={4}
                onSpeedChange={(speed) => speeds.push(speed)}
                createViewport={factory.create}
            />
        );
        expect(driver.clock.speed).toBe(4);
        expect(liveText(region)).toBe('Speed 4×');
        await view.unmount();
        driver.dispose();
    });

    test('players sharing a driver share its speed, and a speed set on the driver shows on each', async () => {
        const driver = stillDriver();
        const factory = fakeFactory();
        const view = await mount(
            <>
                <StoryPlayer story={prepared} theme={darkTheme} driver={driver} createViewport={factory.create} />
                <StoryPlayer story={prepared} theme={darkTheme} driver={driver} layout="embedded" createViewport={factory.create} />
            </>
        );
        const [first, second] = Array.from(view.container.querySelectorAll<HTMLElement>('section'));
        act(() => speedButton(first!).click());
        expect(driver.clock.speed).toBe(2);
        expect(speedButton(second!).textContent).toBe('2×');
        await outside(() => driver.setSpeed(0.5));
        expect(speedButton(first!).textContent).toBe('0.5×');
        expect(liveText(second!)).toBe('Speed 0.5×');
        await view.unmount();
        driver.dispose();
    });

    test('on its own clock, plays at the speed chosen, and keeps it for the next story', async () => {
        const factory = fakeFactory();
        const view = await mount(<StoryPlayer story={prepared} theme={darkTheme} createViewport={factory.create} />);
        const region = view.container.querySelector<HTMLElement>('section')!;
        key(region, '>');
        key(region, '>');
        expect(speedButton(region).textContent).toBe('4×');
        await view.render(<StoryPlayer story={story({ summary: 'Another' })} theme={darkTheme} createViewport={factory.create} />);
        expect(speedButton(view.container.querySelector<HTMLElement>('section')!).textContent).toBe('4×');
        await view.unmount();
    });
});

/** The color an inline style holds, as six-digit hex. */
function hexOf(css: string): string | null {
    if (/^#[0-9a-f]{6}$/i.test(css)) return css.toUpperCase();
    const match = /^rgba?\((\d+), ?(\d+), ?(\d+)(?:, ?1)?\)$/.exec(css);
    if (!match) return null;
    return `#${match
        .slice(1, 4)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('')}`.toUpperCase();
}

/** Every element's own text with the color it is drawn in and the ground behind it, from inline styles. */
function textPairs(root: HTMLElement): { text: string; ink: string; ground: string }[] {
    const pairs: { text: string; ink: string; ground: string }[] = [];
    const walk = (element: HTMLElement): void => {
        const own = Array.from(element.childNodes)
            .filter((node) => node.nodeType === 3)
            .map((node) => node.textContent ?? '')
            .join('')
            .trim();
        if (own !== '' && element.getAttribute('aria-live') === null) {
            let ink: string | null = null;
            let ground: string | null = null;
            for (let at: HTMLElement | null = element; at && (ink === null || ground === null); at = at.parentElement) {
                ink ??= at.style.color ? hexOf(at.style.color) : null;
                ground ??= at.style.background ? hexOf(at.style.background) : null;
            }
            if (ink === null || ground === null) throw new Error(`No color found for "${own}"`);
            pairs.push({ text: own, ink, ground });
        }
        for (const child of Array.from(element.children)) walk(child as HTMLElement);
    };
    walk(root);
    return pairs;
}

describe('the player text', () => {
    const themes: [string, ChartTheme][] = [
        ['dark', darkTheme],
        ['light', lightTheme],
        ['dark, blue and orange', { ...darkTheme, ...blueOrangeDark }],
        ['light, blue and orange', { ...lightTheme, ...blueOrangeLight }]
    ];
    for (const [name, theme] of themes) {
        test(`reads at 4.5:1 or better everywhere in the ${name} theme`, async () => {
            let checked = 0;
            for (const [layout, time] of [
                ['full', timeline.timeOf(15)],
                // The signal chapter's hold, when its decision card shows.
                ['full', timeline.timeOf(16)],
                ['full', timeline.timeOf(20)],
                ['full', timeline.duration],
                ['embedded', timeline.timeOf(20)],
                ['preview', 0]
            ] as const) {
                const factory = fakeFactory();
                // A losing story too, so the loss color is read.
                for (const subject of [
                    prepared,
                    story({
                        executions: [
                            { kind: 'entry', time: at(16, 60), price: 100.6 },
                            { kind: 'exit', time: at(22, 120), price: 99.5 }
                        ]
                    })
                ]) {
                    const view = await mount(
                        <StoryPlayer
                            story={subject}
                            theme={theme}
                            layout={layout}
                            time={time}
                            attribution={<span>Host</span>}
                            createViewport={factory.create}
                        />
                    );
                    for (const pair of textPairs(view.container.querySelector('section')!)) {
                        const ratio = contrastRatio(pair.ink, pair.ground);
                        if (ratio < MIN_TEXT_CONTRAST)
                            throw new Error(`"${pair.text}" is ${pair.ink} on ${pair.ground}: ${ratio.toFixed(2)}:1`);
                        checked++;
                    }
                    await view.unmount();
                }
            }
            expect(checked).toBeGreaterThan(40);
        });
    }
});

describe('a story shared with indexed prices', () => {
    /** The private story: prices in the thousands, so none can be mistaken for an indexed one. */
    const priced = (): TradeStory =>
        parseTradeStory({
            ...story().story,
            privacy: 'private',
            bars: story().story.bars.map(([time, open, high, low, close, volume]) => [
                time,
                ...[open, high, low, close].map((price) => Math.round(price * 48.17 * 100) / 100),
                volume
            ]),
            executions: story().story.executions.map((execution) => ({
                ...execution,
                price: Math.round(execution.price * 48.17 * 100) / 100
            })),
            evidence: story().story.evidence!.map((item) =>
                item.type === 'range'
                    ? { ...item, high: Math.round(item.high * 48.17 * 100) / 100, low: Math.round(item.low * 48.17 * 100) / 100 }
                    : item
            )
        });
    const shared = (): PreparedStory => prepareStory(shareStory(priced(), { strategy: 'shown', rules: 'shown', prices: 'indexed' }));

    test('writes the header, footer, axis and every word it shows or says in percent from the entry, and no price', async () => {
        const original = priced();
        const written = new Set(
            [...original.bars.flatMap((bar) => bar.slice(1, 5)), ...original.executions.map((execution) => execution.price)].map((price) =>
                price.toFixed(2)
            )
        );
        const subject = shared();
        const { timeline: played } = subject;
        for (const layout of ['full', 'embedded', 'preview'] as const) {
            for (const time of [played.timeOf(15), played.timeOf(20), played.duration]) {
                const factory = fakeFactory();
                const view = await mount(
                    <StoryPlayer story={subject} theme={darkTheme} layout={layout} time={time} createViewport={factory.create} />
                );
                const region = view.container.querySelector('section')!;
                const said = [
                    region.textContent ?? '',
                    ...Array.from(region.querySelectorAll('[aria-label]')).map((node) => node.getAttribute('aria-label') ?? '')
                ];
                const assertNoPrivatePrice = (text: string): void => {
                    for (const token of text.match(/\d+\.\d+/g) ?? []) {
                        if (written.has(token)) throw new Error(`"${text}" says ${token}, a private price`);
                    }
                };
                for (const text of said) assertNoPrivatePrice(text);
                if (layout !== 'preview' && time === played.timeOf(20))
                    expect(region.textContent).toMatch(/Open from 0\.00% · Now \+\d+\.\d\d%/);
                if (layout === 'preview') expect(region.textContent).toMatch(/Long 0\.00% → \+\d+\.\d\d%/);
                // What the percents are from is said once, in the header, and describes the region.
                const basis = region.querySelectorAll('[data-tapeplot-price-basis]');
                expect(basis.length).toBe(1);
                expect(basis[0]!.textContent).toBe(STORY_PRICE_BASIS.entry);
                expect(region.getAttribute('aria-describedby')).toBe(basis[0]!.id);
                // The price axis, its last-price tag and the crosshair write a percent from the entry, and a change in points of it.
                const format = factory.made[0]!.priceScaleOptions(0).format;
                if (format?.kind !== 'custom') throw new Error('The indexed chart should write its own prices');
                expect(format.format(101.234)).toBe('+1.23%');
                expect(format.format(100)).toBe('0.00%');
                expect(format.amount?.(0.5)).toBe('0.50%');
                await view.unmount();
            }
        }
    });

    test('the same story in real prices keeps the chart writing its decimals', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <StoryPlayer
                story={prepareStory(shareStory(priced(), { strategy: 'shown', rules: 'shown', prices: 'real' }))}
                theme={darkTheme}
                createViewport={factory.create}
            />
        );
        expect(factory.made[0]!.priceScaleOptions(0).format).toBeUndefined();
        expect(view.container.querySelector('[data-tapeplot-price-basis]')).toBeNull();
        expect(view.container.querySelector('section')!.hasAttribute('aria-describedby')).toBe(false);
        await view.unmount();
    });

    test('the price axis has no labels below 0, until a bar shown is below 0', async () => {
        /** Bar 25 falls below 0, as a future's price can. */
        const bars = story().story.bars.map((bar, i): StoryBar => (i === 25 ? [bar[0], bar[1], bar[2], -2, bar[4], bar[5]] : [...bar]));
        const subject = story({ bars });
        for (const [time, floor] of [
            [subject.timeline.timeOf(20), 0],
            [subject.timeline.timeOf(24.9), 0],
            [subject.timeline.duration, undefined]
        ] as const) {
            const factory = fakeFactory();
            const view = await mount(<StoryPlayer story={subject} theme={darkTheme} time={time} createViewport={factory.create} />);
            expect(factory.made[0]!.priceScaleOptions(0).floor).toBe(floor);
            await view.unmount();
        }
        // One player, played over that bar and back.
        const factory = fakeFactory();
        const player = (time: number): ReactNode => (
            <StoryPlayer story={subject} theme={darkTheme} time={time} createViewport={factory.create} />
        );
        const view = await mount(player(0));
        const floors: (number | undefined)[] = [];
        for (const bar of [20, 28, 20]) {
            await view.render(player(subject.timeline.timeOf(bar)));
            floors.push(factory.made[0]!.priceScaleOptions(0).floor);
        }
        expect(floors).toEqual([0, undefined, 0]);
        await view.unmount();
    });
});
