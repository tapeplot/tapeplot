import { describe, expect, test } from 'bun:test';
import { DEFAULT_CHART_VIEW } from '@tapeplot/core';
import { unpackBars } from '../src/barBlock';
import type { ChartReport, PageRequests, ReplayReport } from '../src/protocol';
import { SESSION_TIMING, TapeplotSession } from '../src/session';
import { FakePage } from './fakePage';
import { average, layoutOf, look, ManualTimers, outcome, risingBars } from './fixtures';

const OPTIONS = { barIntervalSeconds: 300, timeZone: 'UTC' };

const report: ChartReport = {
    state: { version: 1, layout: layoutOf(average) },
    canUndo: true,
    canRedo: false,
    tool: null,
    placed: 0,
    selection: null,
    switches: { keepDrawing: false, magnet: false, hideAll: false },
    pendingStudies: ['average']
};

const replay: ReplayReport = {
    time: 0,
    playing: false,
    speed: 1,
    chapter: 0,
    caption: '',
    name: [],
    basis: null,
    headline: { text: 'Flat', color: '#000000' },
    facts: [],
    decision: null,
    readings: [],
    blind: null
};

const story = { version: 1 } as never;

function setUp(answers = true) {
    const timers = new ManualTimers();
    const session = new TapeplotSession(timers);
    const errors: Error[] = [];
    session.onError((error) => errors.push(error));
    const pages: FakePage[] = [];
    /** Mounts the page the session asks for now, as `TapeplotCanvas` does. */
    const mount = (ready = true): FakePage => {
        const { page: number } = session.snapshot();
        const page = new FakePage((frame) => session.receive(number, frame), answers);
        pages.push(page);
        session.connect(number, page.take);
        if (ready) page.say({ kind: 'ready' });
        return page;
    };
    const lose = (): void => session.lose(session.snapshot().page, 'The system ended the chart page');
    return { timers, session, errors, pages, mount, lose };
}

const params = <K extends keyof PageRequests>(page: FakePage, type: K): PageRequests[K]['params'] =>
    page.last(type).params as PageRequests[K]['params'];

const barsIn = (page: FakePage, type: 'setBars' | 'updateBars') => unpackBars(params(page, type).bars);

describe('opening a chart', () => {
    test('waits for the page, which is given the look first and the chart with its bars after', async () => {
        const h = setUp();
        void h.session.setLook(look);
        const opened = h.session.openChart({ ...OPTIONS, bars: risingBars(3), instrument: 'DEMO' });
        expect(await outcome(opened)).toEqual({ state: 'open' });
        expect(h.session.snapshot()).toMatchObject({ status: 'loading', showing: 'chart', chart: null });
        const page = h.mount();
        await opened;
        expect(page.types).toEqual(['look', 'openChart', 'setBars']);
        expect(params(page, 'openChart').settings).toMatchObject({ instrument: 'DEMO', priceDecimals: null });
        expect(barsIn(page, 'setBars')).toEqual(risingBars(3));
        expect(h.session.snapshot().status).toBe('ready');
    });

    test('bars that cannot be sent are refused before the open chart is closed', async () => {
        const h = setUp();
        h.mount();
        await h.session.openChart({ ...OPTIONS, bars: risingBars(2) });
        expect(() => h.session.openChart({ ...OPTIONS, bars: [{ ...risingBars(1)[0]!, close: Number.NaN }] })).toThrow('Bar 0 holds');
        expect(h.session.bars()).toHaveLength(2);
    });

    test('a chart the page refuses is not kept, and says why', async () => {
        const h = setUp(false);
        const page = h.mount();
        const opened = h.session.openChart({ ...OPTIONS, timeZone: 'Mars/North', bars: [] });
        page.say({ kind: 'refusal', id: page.last('openChart').id, error: { name: 'RangeError', message: 'Invalid time zone' } });
        page.say({ kind: 'refusal', id: page.last('setBars').id, error: { name: 'Error', message: 'No chart is open' } });
        expect(await outcome(opened)).toMatchObject({ state: 'failed', error: { name: 'RangeError', message: 'Invalid time zone' } });
        expect(h.session.snapshot().showing).toBe('nothing');
        expect(page.types.at(-1)).toBe('close');
        await expect(h.session.dispatch({ type: 'undo' })).rejects.toThrow('No chart is open');
    });

    test('one replaced before it was shown says so, and is not an error of the session', async () => {
        const h = setUp();
        const first = h.session.openChart({ ...OPTIONS, bars: [] });
        h.session.watch(first);
        const second = h.session.openStory(story);
        expect(await outcome(first)).toMatchObject({ state: 'failed', error: { name: 'ChartClosedError' } });
        const page = h.mount();
        await second;
        expect(page.types).toEqual(['openStory']);
        expect(h.errors).toEqual([]);
    });
});

describe('live bars', () => {
    test('that come together cross together, the latest of each', async () => {
        const h = setUp();
        const page = h.mount();
        const [first, second, third] = risingBars(3) as [
            ReturnType<typeof risingBars>[0],
            ReturnType<typeof risingBars>[0],
            ReturnType<typeof risingBars>[0]
        ];
        await h.session.openChart({ ...OPTIONS, bars: [first] });
        h.session.updateBar({ ...first, close: 7 });
        h.session.updateBar(second);
        h.session.updateBar({ ...second, close: 8 });
        h.session.updateBar(third);
        expect(page.types).not.toContain('updateBars');
        h.timers.advance(SESSION_TIMING.updateMs);
        const sent = [{ ...first, close: 7 }, { ...second, close: 8 }, third];
        expect(barsIn(page, 'updateBars')).toEqual(sent);
        expect(h.session.bars()).toEqual(sent);
        h.timers.advance(1000);
        expect(page.types.filter((type) => type === 'updateBars')).toHaveLength(1);
    });

    test('one that is older than the last, or not finite, is refused where it is given', async () => {
        const h = setUp();
        h.mount();
        const bars = risingBars(2);
        await h.session.openChart({ ...OPTIONS, bars });
        expect(() => h.session.updateBar(bars[0]!)).toThrow('older than the last bar');
        expect(() => h.session.updateBar({ ...bars[1]!, volume: Number.NaN })).toThrow('not a finite number');
        expect(h.session.bars()).toEqual(bars);
    });

    test('one the page refuses goes to onError', async () => {
        const h = setUp(false);
        const page = h.mount();
        void h.session.openChart({ ...OPTIONS, bars: [] });
        for (const request of [...page.requests]) page.answer(request);
        h.session.updateBar(risingBars(1)[0]!);
        h.timers.advance(SESSION_TIMING.updateMs);
        page.say({ kind: 'refusal', id: page.last('updateBars').id, error: { name: 'Error', message: 'No' } });
        await outcome(Promise.resolve());
        expect(h.errors.map(({ message }) => message)).toEqual(['No']);
    });

    test('new bars take the place of the live ones not yet sent', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openChart({ ...OPTIONS, bars: risingBars(1) });
        h.session.updateBar(risingBars(2)[1]!);
        await h.session.setBars(risingBars(5));
        h.timers.advance(1000);
        expect(page.types).not.toContain('updateBars');
        expect(barsIn(page, 'setBars')).toHaveLength(5);
    });
});

describe('a page the system ended', () => {
    test('is followed by another, given everything as it was', async () => {
        const h = setUp();
        const first = h.mount();
        void h.session.setLook(look);
        await h.session.setFonts([{ family: 'Mono', weight: '400', data: 'AAAA' }]);
        await h.session.openChart({ ...OPTIONS, bars: risingBars(2), behavior: { pinch: false } });
        await h.session.setBehavior({ dragPan: false });
        first.event('chart', report);
        const view = { ...DEFAULT_CHART_VIEW, time: { kind: 'latest', bars: 40 } } as never;
        first.event('view', view);
        first.event('touch', true);
        h.session.updateBar(risingBars(3)[2]!);
        const before = h.session.snapshot().page;
        h.lose();
        expect(h.session.snapshot()).toMatchObject({ status: 'restoring', touching: false, showing: 'chart' });
        expect(h.session.snapshot().page).not.toBe(before);
        // Live while there is no page.
        h.session.updateBar(risingBars(4)[3]!);

        const second = h.mount();
        expect(second.types).toEqual(['look', 'fonts', 'openChart', 'setBars']);
        expect(params(second, 'openChart')).toMatchObject({
            settings: { behavior: { pinch: false, dragPan: false } },
            state: { version: 1, layout: layoutOf(average), view }
        });
        expect(barsIn(second, 'setBars')).toEqual(risingBars(4));
        expect(h.session.snapshot().status).toBe('ready');
        expect(h.errors).toEqual([]);
        // What the first page still says is not heard.
        first.event('description', 'Old');
        expect(h.session.snapshot().description).toBe('');
    });

    test('fails what it had not answered, but not an opening, which the next page finishes', async () => {
        const h = setUp(false);
        h.mount();
        const opened = h.session.openChart({ ...OPTIONS, bars: [] });
        const command = h.session.dispatch({ type: 'undo' });
        h.lose();
        expect(await outcome(command)).toMatchObject({ state: 'failed', error: { name: 'ChartPageLostError' } });
        expect(await outcome(opened)).toEqual({ state: 'open' });
        const next = h.mount();
        for (const request of [...next.requests]) next.answer(request);
        expect(await outcome(opened)).toMatchObject({ state: 'done' });
    });

    test('new bars on their way when it went are shown by the next', async () => {
        const h = setUp(false);
        const page = h.mount();
        void h.session.openChart({ ...OPTIONS, bars: [] });
        for (const request of [...page.requests]) page.answer(request);
        await outcome(Promise.resolve());
        const set = h.session.setBars(risingBars(6));
        h.lose();
        const next = h.mount();
        expect(await outcome(set)).toEqual({ state: 'open' });
        for (const request of [...next.requests]) next.answer(request);
        expect(await outcome(set)).toMatchObject({ state: 'done' });
        expect(barsIn(next, 'setBars')).toHaveLength(6);
    });

    test('a replay goes on from where it was, at its speed', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openStory(story, { autoPlay: true });
        page.event('replay', { ...replay, time: 4200, playing: true, speed: 2 });
        h.lose();
        expect(params(h.mount(), 'openStory')).toMatchObject({
            story,
            time: 4200,
            speed: 2,
            playing: true,
            reducedMotion: false,
            blind: false
        });
    });

    test('a blind replay stays blind, and keeps the call once it is made', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openStory(story, { blind: true, blindFallback: 'play', companionBars: 20 });
        await h.session.setCompanionsShown(false);
        page.event('replay', { ...replay, time: 900, blind: { asking: true, call: null, text: null } });
        h.lose();
        const next = h.mount();
        expect(params(next, 'openStory')).toMatchObject({
            time: 900,
            blind: true,
            blindFallback: 'play',
            call: null,
            companionsShown: false,
            companionBars: 20
        });
        next.event('replay', { ...replay, time: 1500, blind: { asking: false, call: 'long', text: 'You chose long.' } });
        h.lose();
        const third = h.mount();
        expect(params(third, 'openStory')).toMatchObject({ time: 1500, blind: true, call: 'long' });
        third.event('replay', { ...replay, time: 0, blind: { asking: false, call: null, text: null } });
        h.lose();
        expect(params(h.mount(), 'openStory')).toMatchObject({ time: 0, blind: true, call: null });
    });

    test('that keeps going away is not loaded for ever, and can be tried again', () => {
        const h = setUp();
        for (let i = 0; i <= SESSION_TIMING.losses; i++) {
            expect(h.session.snapshot().status).not.toBe('failed');
            h.mount();
            h.lose();
        }
        expect(h.session.snapshot().status).toBe('failed');
        expect(h.errors.map(({ message }) => message)).toEqual([expect.stringContaining('went away 4 times within a minute')]);
        h.session.reload();
        h.mount();
        expect(h.session.snapshot().status).toBe('ready');
        // Losses far apart are each forgiven.
        for (let i = 0; i < 10; i++) {
            h.timers.advance(SESSION_TIMING.lossWindowMs);
            h.lose();
            h.mount();
        }
        expect(h.session.snapshot().status).toBe('ready');
    });

    test('that stops answering is taken for dead', async () => {
        const h = setUp(false);
        h.mount();
        const before = h.session.snapshot().page;
        const work = h.session.close();
        await work;
        const sent = h.session.openStory(story);
        h.timers.advance(30_000);
        expect(h.session.snapshot().page).not.toBe(before);
        expect(await outcome(sent)).toEqual({ state: 'open' });
    });
});

describe('the app in the background', () => {
    test('stops the replay, which is still playing to the app, and holds live bars until it is back', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openChart({ ...OPTIONS, bars: [] });
        h.session.setActive(false);
        expect(params(page, 'setActive')).toEqual({ active: false });
        for (const bar of risingBars(3)) h.session.updateBar(bar);
        h.timers.advance(60_000);
        expect(page.types).not.toContain('updateBars');
        h.session.setActive(true);
        expect(params(page, 'setActive')).toEqual({ active: true });
        expect(barsIn(page, 'updateBars')).toEqual(risingBars(3));

        await h.session.openStory(story, { autoPlay: true });
        page.event('replay', { ...replay, playing: true });
        h.session.setActive(false);
        page.event('replay', { ...replay, time: 100, playing: false });
        h.lose();
        const next = h.mount();
        expect(next.types).toEqual(['setActive', 'openStory']);
        expect(params(next, 'openStory')).toMatchObject({ time: 100, playing: true });
    });

    test('a page that died meanwhile is found out when the app is back', () => {
        const h = setUp(false);
        h.mount();
        const before = h.session.snapshot().page;
        h.session.setActive(false);
        h.timers.advance(600_000);
        expect(h.session.snapshot().page).toBe(before);
        h.session.setActive(true);
        h.timers.advance(SESSION_TIMING.wakeMs);
        expect(h.session.snapshot()).toMatchObject({ status: 'restoring' });
        expect(h.errors).toEqual([]);
    });
});

describe('the snapshot', () => {
    test('is the same object until something changes', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openChart({ ...OPTIONS, bars: [] });
        let changes = 0;
        const stop = h.session.subscribe(() => changes++);
        const before = h.session.snapshot();
        page.event('touch', false);
        page.event('description', '');
        expect(h.session.snapshot()).toBe(before);
        page.event('chart', report);
        page.event('description', '3 bars');
        expect(changes).toBe(2);
        expect(h.session.snapshot()).toMatchObject({ chart: report, description: '3 bars' });
        expect(h.session.pendingStudies()).toEqual([average]);
        stop();
        page.event('touch', true);
        expect(changes).toBe(2);
    });

    test('events of what is no longer open are ignored', async () => {
        const h = setUp();
        const page = h.mount();
        await h.session.openStory(story);
        page.event('chart', report);
        expect(h.session.snapshot().chart).toBeNull();
        await h.session.close();
        page.event('replay', replay);
        expect(h.session.snapshot()).toMatchObject({ showing: 'nothing', replay: null });
    });

    test('no two sessions have a page of the same number', () => {
        expect(new TapeplotSession().snapshot().page).not.toBe(new TapeplotSession().snapshot().page);
    });
});

describe('a session', () => {
    test('is ended once every user has let go, and not by React putting an effect off and on', () => {
        const h = setUp();
        h.session.retain();
        h.session.release();
        h.session.retain();
        h.timers.advance(0);
        expect(h.session.isDisposed).toBe(false);
        h.session.release();
        h.timers.advance(0);
        expect(h.session.isDisposed).toBe(true);
    });

    test('that has ended holds nothing and fails what waited', async () => {
        const h = setUp(false);
        h.mount();
        const opened = h.session.openChart({ ...OPTIONS, bars: risingBars(10) });
        h.session.updateBar(risingBars(11)[10]!);
        h.session.dispose();
        expect(await outcome(opened)).toMatchObject({ state: 'failed' });
        expect(h.session.bars()).toEqual([]);
        expect(h.timers.count).toBe(0);
        expect(() => h.session.openChart({ ...OPTIONS, bars: [] })).toThrow('has ended');
        expect(() => h.session.updateBar(risingBars(1)[0]!)).toThrow('has ended');
        h.session.dispose();
    });

    test('with nobody listening throws an error to the platform, never drops it', () => {
        const timers = new ManualTimers();
        new TapeplotSession(timers).reportError(new Error('Unheard'));
        expect(() => timers.advance(0)).toThrow('Unheard');
    });

    test('a view that lets go of a page and takes it up again is given a new one', () => {
        const h = setUp();
        const { page } = h.session.snapshot();
        h.mount(false);
        h.session.disconnect(page);
        h.session.connect(page, () => undefined);
        expect(h.session.snapshot().page).not.toBe(page);
        h.mount();
        expect(h.session.snapshot().status).toBe('ready');
    });

    test('a replay is asked for only of a story, and a picture only of something', async () => {
        const h = setUp();
        h.mount();
        await expect(h.session.play()).rejects.toThrow('No story is open');
        await expect(h.session.picture()).rejects.toThrow('Nothing is open');
    });
});
