import { describe, expect, test } from 'bun:test';
import { DEFAULT_CHART_ACCESS } from '@tapeplot/core/internal';
import type { ChartAccessSettings, ChartDescription } from '@tapeplot/core';
import { Window } from 'happy-dom';
import { ACCESS_TIMING, ChartAccess, VISUALLY_HIDDEN, type AccessTimers } from '../src/renderer/chartAccess';

// The access layer on a page of its own: happy-dom's window is used here alone, never put on the globals, and time is
// stepped by hand, so every rule about when something is written or said is checked to the millisecond.

/** Timers that run only when the test moves the clock on. */
class ManualTimers implements AccessTimers {
    private time = 0;
    private nextId = 1;
    private readonly due = new Map<number, { at: number; run: () => void }>();

    now(): number {
        return this.time;
    }

    setTimeout(run: () => void, ms: number): number {
        const id = this.nextId++;
        this.due.set(id, { at: this.time + ms, run });
        return id;
    }

    clearTimeout(id: number): void {
        this.due.delete(id);
    }

    /** Moves the clock on, running each timer at its time, in order. */
    advance(ms: number): void {
        const end = this.time + ms;
        for (;;) {
            let next: [number, { at: number; run: () => void }] | null = null;
            for (const entry of this.due) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
            if (!next) break;
            this.due.delete(next[0]);
            this.time = next[1].at;
            next[1].run();
        }
        this.time = end;
    }
}

function setUp(settings: Partial<ChartAccessSettings> = {}, label: string | null = null) {
    const page = new Window({ url: 'http://localhost/' });
    const container = page.document.createElement('div');
    const canvas = page.document.createElement('canvas');
    canvas.tabIndex = 0;
    container.append(canvas);
    page.document.body.append(container);
    const timers = new ManualTimers();
    let text = 'Six bars.';
    let described = 0;
    const host = {
        describe: (): ChartDescription => {
            described++;
            return { summary: text, details: [], text };
        }
    };
    const access = new ChartAccess(
        container as unknown as HTMLElement,
        canvas as unknown as HTMLElement,
        host,
        { label, settings: { ...DEFAULT_CHART_ACCESS, ...settings } },
        timers
    );
    access.takeKeys(true);
    // The first description is written after the quiet period, once the chart that made the layer is ready to be read.
    expect(described).toBe(0);
    expect(access.description.dataset.tapeplotDescription).toBe('pending');
    timers.advance(ACCESS_TIMING.describeQuietMs);
    return {
        page,
        container,
        canvas,
        timers,
        access,
        setText: (next: string) => {
            text = next;
        },
        described: () => described
    };
}

describe("the chart's accessible name and description", () => {
    test("name the canvas from the host's words, point it at a visually hidden description, and hold a polite live region", () => {
        const { canvas, container, access } = setUp({ instrument: 'DEMO', interval: '5 minute' });
        expect(canvas.getAttribute('aria-label')).toBe('DEMO, 5 minute price chart');
        const description = container.querySelector(`#${canvas.getAttribute('aria-describedby')}`);
        expect(description).toBe(access.description as unknown as typeof description);
        expect(description?.textContent).toBe('Six bars.');
        const live = container.querySelector('[data-tapeplot-announcements]');
        expect(live?.getAttribute('role')).toBe('status');
        expect(live?.getAttribute('aria-live')).toBe('polite');
        expect(live?.getAttribute('aria-atomic')).toBe('true');
        // Off the screen and out of the layout, as the story player's live region is: one clipped pixel, placed absolutely.
        expect(VISUALLY_HIDDEN).toMatchObject({
            position: 'absolute',
            width: '1px',
            height: '1px',
            overflow: 'hidden',
            clip: 'rect(0 0 0 0)'
        });
        for (const element of [access.description, access.live]) {
            // happy-dom keeps no `clip`; a browser does, and the pixel suite shows nothing drawn changed.
            for (const property of ['position', 'width', 'height', 'overflow', 'whiteSpace'] as const) {
                expect(element.style[property]).toBe(VISUALLY_HIDDEN[property]!);
            }
        }
    });

    test("take the host's own label over the words, and change the name at once", () => {
        const { canvas, access } = setUp({}, 'Portfolio equity');
        expect(canvas.getAttribute('aria-label')).toBe('Portfolio equity');
        access.set({ label: null, settings: { ...DEFAULT_CHART_ACCESS, instrument: 'DEMO' } });
        expect(canvas.getAttribute('aria-label')).toBe('DEMO price chart');
    });

    test('rewrite the description once the changes pause, not on every change', () => {
        const { access, timers, setText, described } = setUp();
        const before = described();
        setText('Seven bars.');
        for (let step = 0; step < 3; step++) {
            access.changed();
            timers.advance(100);
        }
        expect(described()).toBe(before);
        expect(access.description.dataset.tapeplotDescription).toBe('pending');
        timers.advance(ACCESS_TIMING.describeQuietMs);
        expect(described()).toBe(before + 1);
        expect(access.description.textContent).toBe('Seven bars.');
        expect(access.description.dataset.tapeplotDescription).toBe('current');
    });

    test('under changes that never pause, such as a live feed, rewrite it at most every describeMaxWaitMs', () => {
        const { access, timers, described } = setUp();
        const before = described();
        // Ten seconds of ticks every 50 ms.
        for (let tick = 0; tick < 200; tick++) {
            access.changed();
            timers.advance(50);
        }
        const rewrites = described() - before;
        expect(rewrites).toBeGreaterThanOrEqual(4);
        expect(rewrites).toBeLessThanOrEqual(10_000 / ACCESS_TIMING.describeMaxWaitMs);
    });

    test('while the canvas has focus, hold the description still, bring it up to date on focus, and catch up after blur', () => {
        const { page, access, canvas, timers, setText, described } = setUp();
        setText('Seven bars.');
        canvas.dispatchEvent(new page.FocusEvent('focus'));
        expect(access.description.textContent).toBe('Seven bars.');
        const focused = described();
        setText('Eight bars.');
        for (let tick = 0; tick < 100; tick++) {
            access.changed();
            timers.advance(50);
        }
        expect(described()).toBe(focused);
        expect(access.description.textContent).toBe('Seven bars.');
        canvas.dispatchEvent(new page.FocusEvent('blur'));
        timers.advance(ACCESS_TIMING.describeQuietMs);
        expect(access.description.textContent).toBe('Eight bars.');
    });

    test('are taken off the page when the chart goes', () => {
        const { container, canvas, access } = setUp();
        access.destroy();
        expect(container.children.length).toBe(1);
        expect(canvas.hasAttribute('aria-describedby')).toBe(false);
        expect(() => access.keyed(() => 'x')).toThrow('destroyed');
    });
});

describe("the keyboard's announcements", () => {
    test('have a live region only while the chart takes keys, so a chart that cannot speak adds no second status', () => {
        const { access, container, timers } = setUp();
        access.keyed(() => 'Bar 1.');
        access.takeKeys(false);
        expect(container.querySelector('[role="status"]')).toBeNull();
        timers.advance(ACCESS_TIMING.announceSettleMs);
        access.keyed(() => 'Bar 2.');
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('');
        access.takeKeys(true);
        expect(container.querySelector('[role="status"]')).toBe(access.live as never);
    });

    test('say only where a held key stops: a hundred repeats 33 ms apart make one announcement, of the last bar', () => {
        const { access, timers } = setUp();
        const said: string[] = [];
        const observer = new (access.live.ownerDocument.defaultView as unknown as Window).MutationObserver(() =>
            said.push(access.live.textContent ?? '')
        );
        observer.observe(access.live as never, { childList: true, characterData: true, subtree: true });
        let bar = 10;
        for (let repeat = 0; repeat < 100; repeat++) {
            bar++;
            const at = bar;
            access.keyed(() => `Bar ${at}.`);
            timers.advance(33);
        }
        expect(access.live.textContent).toBe('');
        timers.advance(ACCESS_TIMING.announceSettleMs - 33 - 1);
        expect(access.live.textContent).toBe('');
        timers.advance(1);
        expect(access.live.textContent).toBe('Bar 110.');
        return Promise.resolve().then(() => {
            expect(said).toEqual(['Bar 110.']);
            observer.disconnect();
        });
    });

    test('work out what they say when it is said, so they read the chart as it stands then', () => {
        const { access, timers } = setUp();
        let index = 3;
        access.keyed(() => `Bar ${index}.`);
        index = 4;
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('Bar 4.');
        access.keyed(() => null);
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('Bar 4.');
    });

    test('are not made once the pointer takes the crosshair, or the focus leaves', () => {
        const { page, access, canvas, timers } = setUp();
        access.keyed(() => 'Bar 1.');
        access.cancelAnnouncement();
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('');
        access.keyed(() => 'Bar 2.');
        canvas.dispatchEvent(new page.FocusEvent('blur'));
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('');
    });

    test('turn off with announce: false, dropping one under way and clearing the region, and come back when turned on', () => {
        const { access, timers } = setUp();
        access.keyed(() => 'Bar 1.');
        timers.advance(ACCESS_TIMING.announceSettleMs);
        access.keyed(() => 'Bar 2.');
        access.set({ label: null, settings: { ...DEFAULT_CHART_ACCESS, announce: false } });
        expect(access.live.textContent).toBe('');
        timers.advance(ACCESS_TIMING.announceSettleMs);
        access.keyed(() => 'Bar 3.');
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('');
        access.set({ label: null, settings: DEFAULT_CHART_ACCESS });
        access.keyed(() => 'Bar 4.');
        timers.advance(ACCESS_TIMING.announceSettleMs);
        expect(access.live.textContent).toBe('Bar 4.');
    });
});
