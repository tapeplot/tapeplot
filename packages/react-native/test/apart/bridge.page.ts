import { describe, expect, test } from 'bun:test';
import { tradeStory } from '../../../playground/fixtures/tradeStories';
import { ChartPage, pixelRatio } from '../../page/chartPage';
import { PageChannel } from '../../page/channel';
import { readPageMessage, type PageMessage } from '../../src/protocol';
import { FrameReader, writeFrames } from '../../src/frames';
import { TapeplotSession } from '../../src/session';
import { average, look, outcome, risingBars } from '../fixtures';

// The app's session and the page with the real library in it, joined by nothing but the text that crosses the bridge.

function setUp() {
    const session = new TapeplotSession();
    const errors: Error[] = [];
    session.onError((error) => errors.push(error));
    const container = document.getElementById('chart')!;
    container.replaceChildren();
    const { page: number } = session.snapshot();
    const channel: PageChannel = new PageChannel({ postMessage: (frame) => session.receive(number, frame) }, (request) =>
        page.handle(request)
    );
    const page = new ChartPage(container, channel);
    const load = (): void => {
        session.connect(number, (frame) => channel.receive(frame));
        channel.ready();
    };
    return { session, errors, container, load };
}

const settled = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const chart = { barIntervalSeconds: 300, timeZone: 'America/New_York', bars: risingBars(120), instrument: 'DEMO' };

describe('a session and its page', () => {
    test('open a chart, drive it with commands, and report what it became', async () => {
        const { session, errors, container, load } = setUp();
        const opened = session.openChart(chart);
        load();
        await opened;
        expect(container.querySelector('canvas')).not.toBeNull();
        await session.dispatch({ type: 'addStudy', study: average, pane: 'main' });
        await settled();
        expect(session.pendingStudies().map(({ id }) => id)).toEqual(['average']);
        expect(await session.setStudyData(average, { value: risingBars(120).map((bar) => bar.close) })).toBe(true);
        await settled();
        expect(session.pendingStudies()).toEqual([]);
        expect(session.snapshot().chart).toMatchObject({ canUndo: true, canRedo: false });
        expect(await session.setStudyValue('average', 119, { value: 5 })).toBe(true);
        await session.dispatch({ type: 'undo' });
        await settled();
        expect(session.snapshot().chart).toMatchObject({ canUndo: false, canRedo: true });
        expect(session.chartState()?.layout.panes[0]?.studies).toEqual([]);
        await settled(600);
        expect(session.snapshot().description).toContain('120 bars');
        // The app's own view reads it out, and has no keys.
        expect(session.snapshot().description).not.toContain('arrow keys');
        expect(errors).toEqual([]);
        session.dispose();
    });

    test('a command the chart refuses is refused in the app, in the words of the library, and changes nothing', async () => {
        const { session, load } = setUp();
        void session.openChart(chart);
        load();
        await settled();
        const before = session.snapshot().chart;
        const refused = await outcome(session.dispatch({ type: 'removeStudy', id: 'nothing' } as never));
        if (refused.state !== 'failed') throw new Error('It was not refused');
        expect(refused.error.message).toContain('nothing');
        expect(refused.error.name).not.toBe('ProtocolError');
        expect(await outcome(session.dispatch({ type: 'explode' } as never))).toMatchObject({ state: 'failed' });
        await expect(session.picture('portrait')).rejects.toThrow('Only a replay has a "portrait" picture');
        expect(session.snapshot().chart).toEqual(before);
        session.dispose();
    });

    test('live bars and new bars reach the chart', async () => {
        const { session, load } = setUp();
        const said = (): string => session.snapshot().description;
        void session.openChart(chart);
        load();
        session.updateBar(risingBars(121)[120]!);
        await settled(700);
        expect(said()).toContain('last close 221.00');
        await session.setBars(risingBars(7));
        await settled(700);
        expect(said()).toContain('last close 107.00');
        session.dispose();
    });

    test('a replay is stepped, sought and played, and says where it is', async () => {
        const { session, errors, load } = setUp();
        const opened = session.openStory(tradeStory('breakout'), { reducedMotion: false });
        load();
        await opened;
        const { story, replay } = session.snapshot();
        expect(story?.marks.length).toBeGreaterThan(2);
        expect(replay).toMatchObject({ time: 0, playing: false, chapter: 0 });
        const last = story!.marks.at(-1)!;
        await session.seek(last.time + 1);
        expect(session.snapshot().replay).toMatchObject({ chapter: story!.marks.length - 1 });
        await session.step(-1);
        expect(session.snapshot().replay!.time).toBeLessThan(last.time + 1);
        await session.setSpeed(2);
        await session.play();
        expect(session.snapshot().replay).toMatchObject({ playing: true, speed: 2 });
        session.setActive(false);
        const { time } = session.snapshot().replay!;
        await settled(200);
        expect(session.snapshot().replay!.time - time).toBeLessThan(70);
        session.setActive(true);
        await settled(200);
        expect(session.snapshot().replay!.time).toBeGreaterThan(time + 100);
        await session.pause();
        expect(errors).toEqual([]);
        session.dispose();
    });

    test('a story that is not one is refused and nothing is left open', async () => {
        const { session, load } = setUp();
        const opened = session.openStory({ version: 1, title: 'No' } as never);
        load();
        expect(await outcome(opened)).toMatchObject({ state: 'failed', error: { name: 'TradeStoryError' } });
        expect(session.snapshot()).toMatchObject({ showing: 'nothing', story: null });
        session.dispose();
    });

    test('a picture crosses as a PNG with its description', async () => {
        const { session, load } = setUp();
        void session.openChart(chart);
        load();
        const picture = await session.picture();
        expect(atob(picture.base64)).toBe('PNG');
        expect(picture.width).toBeGreaterThan(0);
        expect(picture.description).toContain('120 bars');
        session.dispose();
    });

    test('a picture the WebView cannot encode is an error', async () => {
        const { session, load } = setUp();
        void session.openChart(chart);
        load();
        await session.picture();
        const prototype = Object.getPrototypeOf(document.createElement('canvas')) as object;
        const encode = Object.getOwnPropertyDescriptor(prototype, 'toDataURL')!;
        // What a canvas gives when it is too large or there is no memory for its picture.
        Object.assign(prototype, { toDataURL: () => 'data:,' });
        try {
            expect(await outcome(session.picture())).toMatchObject({
                state: 'failed',
                error: { message: 'The WebView could not encode the chart as a PNG' }
            });
        } finally {
            Object.defineProperty(prototype, 'toDataURL', encode);
        }
        session.dispose();
    });

    test('the look sets the background, the edges and the zoom', async () => {
        const { session, container, load } = setUp();
        void session.setLook({ ...look, textScale: 2, insets: { top: 40, right: 0, bottom: 20, left: 0 } });
        load();
        await settled();
        expect(document.documentElement.style.background).toBe(look.theme.bg);
        expect(container.style.top).toBe('20px');
        expect(container.style.bottom).toBe('10px');
        expect(pixelRatio.scale).toBe(2);
        const viewport = document.querySelector('meta[name=viewport]')!.getAttribute('content')!;
        expect(viewport).toContain('initial-scale=2');
        expect(viewport).not.toContain('width');
        session.dispose();
    });
});

describe("the page's end of the bridge", () => {
    function listen(handle: (type: string) => unknown) {
        const said: PageMessage[] = [];
        const reader = new FrameReader();
        const channel = new PageChannel(
            {
                postMessage: (frame) => {
                    const text = reader.read(frame);
                    if (text !== null) said.push(readPageMessage(text));
                }
            },
            ({ type }) => handle(type)
        );
        let next = 1;
        const ask = (request: unknown): void => {
            for (const frame of writeFrames(JSON.stringify(request), next++)) channel.receive(frame);
        };
        return { said, channel, ask };
    }

    test('answers every request once, whether it is done now, later or not at all', async () => {
        const { said, ask } = listen((type) => {
            if (type === 'close') return null;
            if (type === 'fonts') return Promise.reject(new RangeError('later'));
            throw new TypeError('now');
        });
        ask({ id: 1, type: 'close', params: {} });
        ask({ id: 2, type: 'fonts', params: { faces: [] } });
        ask({ id: 3, type: 'setActive', params: { active: true } });
        await settled();
        expect(said).toEqual([
            { kind: 'reply', id: 1, result: null },
            { kind: 'refusal', id: 3, error: { name: 'TypeError', message: 'now' } },
            { kind: 'refusal', id: 2, error: { name: 'RangeError', message: 'later' } }
        ]);
    });

    test('refuses a bad request that has an id, and reports what has none', () => {
        const { said, channel, ask } = listen(() => null);
        ask({ id: 5, type: 'eval', params: { code: 'alert(1)' } });
        ask({ type: 'close', params: {} });
        channel.receive('nonsense');
        channel.receive({ data: 1 });
        expect(said.map(({ kind }) => kind)).toEqual(['refusal', 'fault', 'fault', 'fault']);
        expect(said[0]).toMatchObject({ id: 5, error: { name: 'ProtocolError' } });
    });
});
