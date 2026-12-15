import { describe, expect, test } from 'bun:test';
import {
    parseTradeStory,
    prepareStory,
    ReplayClock,
    replaySession,
    shareStory,
    STORY_PRICE_BASIS,
    storyDecision,
    type PreparedStory,
    type ReplaySession,
    type StoryBar,
    type StoryCall,
    type StoryDecision
} from '@tapeplot/core';
import { darkTheme, ReplayDriver, type StoryFrame } from '@tapeplot/web';
import { act } from 'react';
import { formatClock } from '../../src/storyPlayer';
import { StoryPlayer, type StoryPlayerProps } from '../../src/index';
import { Boundary, boundaryMessage, fakeFactory, mount, type Mounted } from './harness';
import type { FakeViewport } from './fakeViewport';

/*
 * A story played blind: before the viewer's call nothing in the page, its accessible names, its attributes, its
 * controls' bounds or what it hands the chart tells the side, the result, a fill, a later chapter or the story's length;
 * the call by mouse and keyboard; the ordinary player after it; playing blind again; sessions; the layouts.
 */

// The page has no animation frames: playing asks for frames that never come, so a playing clock stands still between
// the test's own changes. (This file runs in a process of its own.)
Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });

const START = 1_704_205_800;
const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

const BARS: StoryBar[] = Array.from({ length: 30 }, (_, i) => {
    const base = i < 15 ? 100 + (i % 3) * 0.2 : 100 + (i - 14) * 0.3;
    return [at(i), base, base + 0.4, base - 0.3, base + 0.1, 1000 + i];
});

/**
 * A long trade on 30 five-minute bars: a range over 5-14, in on 16 with a scale-in on 18, out on 22, decided at the close
 * of bar 15.
 */
function story(changes: Record<string, unknown> = {}): PreparedStory {
    return prepareStory(parseTradeStory(document(changes)));
}

function document(changes: Record<string, unknown> = {}): Record<string, unknown> {
    const bars = BARS;
    return {
        version: 1,
        instrument: { label: 'DEMO' },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'UTC',
        side: 'long',
        origin: 'system',
        bars,
        executions: [
            { kind: 'entry', time: at(16), price: 100.6 },
            { kind: 'stop', time: at(16), price: 99.85 },
            { kind: 'scaleIn', time: at(18, 60), price: 101.15 },
            { kind: 'exit', time: at(22, 120), price: 102.5 }
        ],
        evidence: [
            {
                id: 'range',
                type: 'range',
                role: 'rule',
                label: 'Quokka range',
                detail: 'Ten bars inside a band.',
                from: at(5),
                to: at(14),
                high: 100.8,
                low: 99.7
            }
        ],
        strategy: { name: 'Wombat breakout', exitRule: 'Two bars against' },
        summary: 'Wombat breakout held 30 minutes',
        privacy: 'shared',
        ...changes
    };
}

/** Bars joined into one opening at `time`. */
const joined = (bars: readonly StoryBar[], time: number): StoryBar => [
    time,
    bars[0]![1],
    Math.max(...bars.map((bar) => bar[2])),
    Math.min(...bars.map((bar) => bar[3])),
    bars.at(-1)![4],
    bars.reduce((sum, bar) => sum + bar[5], 0)
];

/** The trade with its own instrument by the hour and an index by five minutes under it. */
const withCompanions = (): PreparedStory =>
    story({
        companions: [
            {
                id: 'hourly',
                instrument: { label: 'DEMO' },
                interval: { seconds: 3600, label: '1h' },
                relation: 'own',
                bars: [0, 1, 2].map((h) => joined(BARS.slice(h * 12, h * 12 + 12), START + h * 3600)),
                finerBars: 'story'
            },
            {
                id: 'index',
                instrument: { label: 'INDEX', decimals: 1 },
                interval: { seconds: 300 },
                relation: 'other',
                bars: BARS.map(([time], i) => [time, 4700 + i, 4701.5 + i, 4699 + i, 4700.5 + i, 0])
            }
        ]
    });

/** The trade with an oscillator in a pane below, its reading on the signal bar a rule. */
const withPane = (): PreparedStory =>
    story({
        panes: [{ id: 'osc', title: 'Oscillator', unit: 'unitless' }],
        series: [{ id: 'osc-line', label: 'Oscillator', role: 'rule', pane: 'osc', values: BARS.map((_, i) => 40 + ((i * 7) % 30)) }],
        evidence: [
            {
                id: 'osc-reading',
                type: 'indicator',
                role: 'rule',
                label: 'Ocelot reading',
                time: at(15),
                value: 40 + ((15 * 7) % 30),
                seriesId: 'osc-line'
            }
        ]
    });

/** The trade shared with indexed prices, from a private story whose prices are in the thousands. */
const indexed = (): PreparedStory => {
    const scale = (price: number): number => Math.round(price * 48.17 * 100) / 100;
    const own = document({ privacy: 'private' }) as { executions: { price: number }[]; evidence: { high: number; low: number }[] };
    return prepareStory(
        shareStory(
            parseTradeStory({
                ...own,
                bars: BARS.map(([time, open, high, low, close, volume]) => [
                    time,
                    scale(open),
                    scale(high),
                    scale(low),
                    scale(close),
                    volume
                ]),
                executions: own.executions.map((execution) => ({ ...execution, price: scale(execution.price) })),
                evidence: own.evidence.map((item) => ({ ...item, high: scale(item.high), low: scale(item.low) }))
            }),
            { strategy: 'shown', rules: 'shown', prices: 'indexed' }
        )
    );
};

const prepared = story();
const decision = storyDecision(prepared)!;

interface Blind {
    view: Mounted;
    region: () => HTMLElement;
    factory: ReturnType<typeof fakeFactory>;
    calls: (StoryCall | null)[];
    sessions: ReplaySession[];
    frames: StoryFrame[];
}

async function blind(subject: PreparedStory = prepared, props: Partial<StoryPlayerProps> = {}): Promise<Blind> {
    const factory = fakeFactory();
    const calls: (StoryCall | null)[] = [];
    const sessions: ReplaySession[] = [];
    const frames: StoryFrame[] = [];
    const view = await mount(
        <StoryPlayer
            story={subject}
            theme={darkTheme}
            blind
            onCall={(call) => calls.push(call)}
            onSession={(session) => sessions.push(session)}
            onFrame={(frame) => frames.push(frame)}
            createViewport={factory.create}
            {...props}
        />
    );
    return { view, region: () => view.container.querySelector<HTMLElement>('section')!, factory, calls, sessions, frames };
}

function key(region: HTMLElement, name: string, shift = false): void {
    act(() => {
        region.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, shiftKey: shift, bubbles: true, cancelable: true }));
    });
}

const button = (region: HTMLElement, label: string): HTMLButtonElement | null =>
    region.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

const question = (region: HTMLElement): HTMLElement | null => region.querySelector<HTMLElement>('[data-tapeplot-question]');

/** The story's viewport: the first one made, the companions' after it. */
const chartOf = (factory: ReturnType<typeof fakeFactory>): FakeViewport => factory.live()[0]!;

/**
 * Everything a page and a screen reader get from the player, but the question itself, which offers every side: each
 * text node, and every attribute's value.
 */
function exposed(region: HTMLElement): string[] {
    const out: string[] = [];
    const visit = (node: Node): void => {
        if (node instanceof window.HTMLElement && node.hasAttribute('data-tapeplot-question')) return;
        if (node.nodeType === 3) {
            const text = node.textContent ?? '';
            if (text.trim() !== '') out.push(text);
            return;
        }
        if (node instanceof window.Element) {
            for (const attribute of Array.from(node.attributes)) out.push(attribute.value);
            // A slider's value is a property, which its attribute may not follow.
            if (node instanceof window.HTMLInputElement) out.push(node.value, node.max, node.min);
        }
        for (const child of Array.from(node.childNodes)) visit(child);
    };
    visit(region);
    // The live region says the question when the replay stops at it: the same words the question shows.
    return out.filter((text) => !text.includes('Your call: long, short or pass?'));
}

/** What must not be seen before the call: the side, the result, fills, the strategy and evidence, later chapters, the length. */
function secrets(subject: PreparedStory, shown: StoryDecision): { words: RegExp[]; texts: string[] } {
    const later = subject.timeline.chapters.slice(shown.timeline.chapters.length);
    const outcome = subject.outcome.resultPercent;
    const texts = [
        ...subject.story.executions.map((execution) => subject.price(execution.price)),
        subject.story.strategy?.name ?? '',
        subject.story.strategy?.exitRule ?? '',
        subject.story.summary ?? '',
        ...(subject.story.evidence ?? []).flatMap((item) => [item.label, item.detail ?? '']),
        `of ${subject.timeline.chapters.length}`
    ].filter((text) => text !== '');
    if (outcome !== null) texts.push(`${Math.abs(outcome).toFixed(2)}%`);
    if (formatClock(subject.timeline.duration) !== formatClock(shown.timeline.duration)) texts.push(formatClock(subject.timeline.duration));
    const titles = later.map((chapter) => chapter.title);
    return {
        words: [
            /\blong\b/i,
            /\bshort\b/i,
            ...titles.map((title) => new RegExp(`(^|: )${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|,)`)),
            ...later.map((_, k) => new RegExp(`Chapter ${shown.timeline.chapters.length + k + 1}\\b`))
        ],
        texts
    };
}

function assertHidden(region: HTMLElement, subject: PreparedStory, shown: StoryDecision, where: string): void {
    const { words, texts } = secrets(subject, shown);
    for (const value of exposed(region)) {
        for (const word of words) if (word.test(value)) throw new Error(`${where}: "${value}" gives away ${String(word)}`);
        for (const text of texts) if (value.includes(text)) throw new Error(`${where}: "${value}" gives away "${text}"`);
    }
    const slider = region.querySelector<HTMLInputElement>('input[type="range"]');
    if (slider && slider.max !== String(Math.round(shown.timeline.duration))) throw new Error(`${where}: the slider runs to ${slider.max}`);
}

/** Every scene the story's chart was given holds the chapter's badge alone, and no series was added. */
function assertChartHidden(viewport: FakeViewport, where: string): void {
    for (const item of viewport.sceneOf(0)?.items ?? []) {
        if (item.kind !== 'text' || item.id !== 'chapter-badge') throw new Error(`${where}: the chart was given a ${item.kind}`);
    }
    const series = viewport.calls.filter((call) => /^add(Line|Area|Histogram|Range)Series|^addPane/.test(call));
    if (series.length > 0) throw new Error(`${where}: the chart was given ${series.join(', ')}`);
}

describe('a story played blind, before the call', () => {
    const subjects = [
        { name: 'the test trade', subject: prepared },
        { name: 'decided inside its bar', subject: story({ signal: { time: at(15), decidedAt: at(15, 180) } }) },
        { name: 'with companions', subject: withCompanions() },
        { name: 'with a lower pane', subject: withPane() },
        { name: 'shared, indexed', subject: indexed() }
    ];
    for (const { name, subject } of subjects) {
        for (const layout of ['full', 'embedded'] as const) {
            test(`shows nothing of the trade at any point up to the decision: ${name}, ${layout}`, async () => {
                const shown = storyDecision(subject)!;
                const played = await blind(subject, { layout });
                const region = played.region();
                expect(region.getAttribute('data-tapeplot-blind')).toBe('playing');
                assertHidden(region, subject, shown, `${name} at the start`);
                // Bar by bar to the decision, then a chapter at a time, Home, End, and the digits.
                let steps = 0;
                while (question(region) === null) {
                    key(region, 'ArrowRight');
                    assertHidden(region, subject, shown, `${name} after ${++steps} steps`);
                    if (steps > 500) throw new Error(`${name}: never reached the decision`);
                }
                for (const press of ['Home', ['ArrowRight', true], '1', '2', '3', '9', 'End', ['ArrowLeft', true], 'End'] as const) {
                    if (typeof press === 'string') key(region, press);
                    else key(region, press[0], press[1]);
                    assertHidden(region, subject, shown, `${name} after ${String(press)}`);
                }
                expect(question(region)).not.toBeNull();
                expect(region.getAttribute('data-tapeplot-blind')).toBe('asking');
                assertChartHidden(chartOf(played.factory), name);
                // The companions draw their bars alone.
                if (subject.companions.length > 0 && layout === 'full') expect(played.factory.live()).toHaveLength(3);
                for (const companion of played.factory.live().slice(1)) expect(companion.sceneOf(0)?.items ?? []).toEqual([]);
                expect(played.frames).toEqual([]);
                expect(played.sessions).toEqual([]);
                expect(played.calls).toEqual([]);
                await played.view.unmount();
                // Leaving blind reports no session either.
                expect(played.sessions).toEqual([]);
            });
        }
    }

    test('writes indexed prices from the price at the decision, and from the entry after the call', async () => {
        const subject = indexed();
        const shown = storyDecision(subject)!;
        const played = await blind(subject);
        const format = chartOf(played.factory).priceScaleOptions(0).format;
        if (format.kind !== 'custom') throw new Error('An indexed blind replay writes a custom format');
        // Zero at the price at the decision, not at the entry's.
        expect(format.format(shown.price)).toBe('0.00%');
        expect(format.format(100)).not.toBe('0.00%');
        // The header says what the percents are from: the decision while blind, the entry after the call.
        const basis = (): string | null => played.region().querySelector('[data-tapeplot-price-basis]')?.textContent ?? null;
        expect(basis()).toBe(STORY_PRICE_BASIS.decision);
        key(played.region(), 'End');
        act(() => button(played.region(), 'Long')!.click());
        const after = chartOf(played.factory).priceScaleOptions(0).format;
        if (after.kind !== 'custom') throw new Error('An indexed replay writes a custom format');
        expect(after.format(100)).toBe('0.00%');
        expect(basis()).toBe(STORY_PRICE_BASIS.entry);
        await played.view.unmount();
    });
});

describe('the call', () => {
    test('is asked at the decision, in a group named by the question, with three buttons in the tab order', async () => {
        const played = await blind();
        const region = played.region();
        expect(question(region)).toBeNull();
        key(region, 'End');
        const group = question(region)!;
        expect(group.getAttribute('role')).toBe('group');
        expect(region.ownerDocument.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe('Your call');
        const answers = Array.from(group.querySelectorAll('button'));
        expect(answers.map((answer) => answer.textContent)).toEqual(['Long', 'Short', 'Pass']);
        for (const answer of answers) {
            expect(answer.type).toBe('button');
            expect(answer.tabIndex).toBe(0);
            expect(answer.disabled).toBe(false);
        }
        // The question replaces the caption; the live region says it.
        expect(region.querySelector('p')).toBeNull();
        expect(region.querySelector('[aria-live="polite"]')?.textContent).toBe(
            'The replay has stopped where the trade was decided. Your call: long, short or pass?'
        );
        // Stepping back takes the question away, End brings it back.
        key(region, 'ArrowLeft');
        expect(question(region)).toBeNull();
        key(region, 'End');
        expect(question(region)).not.toBeNull();
        await played.view.unmount();
    });

    test('by keyboard: a focused answer keeps Enter and Space for itself, and its click makes the call', async () => {
        const played = await blind();
        const region = played.region();
        key(region, 'End');
        const short = button(region, 'Short')!;
        act(() => short.focus());
        expect(region.ownerDocument.activeElement).toBe(short);
        for (const name of ['Enter', ' ']) {
            const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
            act(() => {
                short.dispatchEvent(event);
            });
            // Not taken by the player's own keys (Space would play): the button's own activation stands.
            expect(event.defaultPrevented).toBe(false);
        }
        act(() => short.click());
        expect(played.calls).toEqual(['short']);
        await played.view.unmount();
    });

    for (const [call, said] of [
        ['long', 'You chose long. The trade was long'],
        ['short', 'You chose short. The trade was long'],
        ['pass', 'You passed. The trade was long']
    ] as const) {
        test(`${call}: the ordinary player from the decision, the call beside the result to the end`, async () => {
            const played = await blind();
            const region = played.region();
            key(region, 'End');
            const label = call === 'long' ? 'Long' : call === 'short' ? 'Short' : 'Pass';
            act(() => button(region, label)!.click());
            expect(played.calls).toEqual([call]);
            expect(region.getAttribute('data-tapeplot-blind')).toBe(call);
            // It carries on from the decision, playing.
            expect(button(region, 'Pause')).not.toBeNull();
            key(region, ' ');
            const slider = region.querySelector<HTMLInputElement>('input[type="range"]')!;
            expect(slider.max).toBe(String(Math.round(prepared.timeline.duration)));
            expect(Number(slider.value)).toBeGreaterThanOrEqual(Math.round(decision.timeline.duration));
            expect(Array.from(region.querySelectorAll('button[aria-label^="Chapter"]'))).toHaveLength(prepared.timeline.chapters.length);
            // The scan that found nothing before the call finds the trade now.
            expect(() => assertHidden(region, prepared, decision, 'after the call')).toThrow();
            expect(() => assertChartHidden(chartOf(played.factory), 'after the call')).toThrow();
            // The side, the strategy and the result are back.
            expect(region.querySelector('[data-tapeplot-name-part]')?.parentElement?.textContent).toContain('Long');
            expect(region.textContent).toContain('Wombat breakout');
            expect(region.querySelector('[data-tapeplot-call]')?.textContent).toBe(`${said}.`);
            expect(region.querySelector('[aria-live="polite"]')?.textContent).toBe(`${said}.`);
            // At the end the result is locked, and stated with the call: the headline's figure, nothing made up.
            key(region, 'End');
            const headline = region.querySelector('[data-tapeplot-result]')!.textContent;
            expect(headline).toMatch(/^[+−]\d+\.\d\d%$/);
            expect(region.querySelector('[data-tapeplot-result]')!.getAttribute('data-tapeplot-result')).toBe('closed');
            expect(region.querySelector('[data-tapeplot-call]')?.textContent).toBe(`${said}: ${headline}.`);
            // The trade is drawn now: its fills reach the chart.
            expect(
                (chartOf(played.factory).sceneOf(0)?.items ?? []).some((item) => item.kind !== 'text' || item.id !== 'chapter-badge')
            ).toBe(true);
            await played.view.unmount();
        });
    }

    test('played blind again: the call forgotten, the host told, back to the start with the length hidden again', async () => {
        const played = await blind();
        const region = played.region();
        key(region, 'End');
        act(() => button(region, 'Long')!.click());
        key(region, 'End');
        act(() => button(region, 'Replay blind from the start')!.click());
        expect(played.calls).toEqual(['long', null]);
        expect(region.getAttribute('data-tapeplot-blind')).toBe('playing');
        expect(region.querySelector('[data-tapeplot-call]')).toBeNull();
        expect(region.querySelector('[data-tapeplot-result]')!.textContent).toBe('Blind');
        // It plays again from the start.
        expect(button(region, 'Pause')).not.toBeNull();
        key(region, ' ');
        expect(Number(region.querySelector<HTMLInputElement>('input[type="range"]')!.value)).toBeLessThan(1000);
        assertHidden(region, prepared, decision, 'played blind again');
        expect(button(region, 'Replay blind from the start')).toBeNull();
        // And asks again.
        key(region, 'End');
        act(() => button(region, 'Pass')!.click());
        expect(played.calls).toEqual(['long', null, 'pass']);
        await played.view.unmount();
    });
});

describe('sessions while blind', () => {
    test('a session given is not restored: the blind replay opens at its start, and reports nothing before the call', async () => {
        const late = replaySession(prepared, prepared.timeline.timeOf(23), 2);
        const played = await blind(prepared, { initialSession: late, autoPlay: false });
        const region = played.region();
        expect(Number(region.querySelector<HTMLInputElement>('input[type="range"]')!.value)).toBe(0);
        expect(question(region)).toBeNull();
        for (const press of ['ArrowRight', '>', 'End', 'Home', 'End']) key(region, press);
        expect(played.sessions).toEqual([]);
        // After the call the ordinary player reports: the decision it opens at is not reported, a change is.
        act(() => button(region, 'Short')!.click());
        key(region, ' ');
        const before = played.sessions.length;
        key(region, 'ArrowRight');
        expect(played.sessions.length).toBeGreaterThan(before);
        for (const session of played.sessions) expect(session.time).toBeGreaterThanOrEqual(decision.time);
        // Played blind again: nothing more until the next call.
        act(() => button(region, 'Replay blind from the start')!.click());
        const after = played.sessions.length;
        key(region, ' ');
        key(region, 'ArrowRight');
        key(region, 'End');
        expect(played.sessions).toHaveLength(after);
        await played.view.unmount();
    });
});

describe('a story that cannot be played blind', () => {
    // Entered on the first bar with no signal: the replay would start at the decision.
    const first = story({
        signal: null,
        executions: [
            { kind: 'entry', time: at(0, 60), price: 100.1 },
            { kind: 'exit', time: at(6, 120), price: 100.4 }
        ],
        evidence: []
    });

    test('says so and shows nothing of the trade, unless the host asked to play it as it is', async () => {
        expect(storyDecision(first)).toBeNull();
        const refused = await blind(first);
        const region = refused.region();
        expect(region.getAttribute('data-tapeplot-blind')).toBe('unavailable');
        expect(region.textContent).toContain('This trade cannot be played blind');
        expect(refused.factory.made).toHaveLength(0);
        expect(region.textContent).not.toMatch(/long|short/i);
        await refused.view.unmount();
        const played = await blind(first, { blindFallback: 'play' });
        expect(played.region().hasAttribute('data-tapeplot-blind')).toBe(false);
        expect(played.region().querySelector('[data-tapeplot-result]')).not.toBeNull();
        await played.view.unmount();
    });
});

describe('a blind replay needs the player’s own clock', () => {
    for (const [what, props] of [
        ['a shared driver', { driver: new ReplayDriver(new ReplayClock(1000)) }],
        ['a controlled time', { time: 0 }],
        ['the preview layout', { layout: 'preview' as const }]
    ] as const) {
        test(`refuses ${what}`, async () => {
            const view = await mount(
                <Boundary>
                    <StoryPlayer story={prepared} theme={darkTheme} blind createViewport={fakeFactory().create} {...props} />
                </Boundary>
            );
            expect(boundaryMessage(view.container)).toContain(`a blind replay plays on the player's own clock, not with ${what}`);
            await view.unmount();
        });
    }
});
