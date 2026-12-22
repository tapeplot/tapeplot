import { describe, expect, test } from 'bun:test';
import { Bridge, BRIDGE_TIMING, ChartPageError, ChartPageLostError } from '../src/bridge';
import { writeFrames } from '../src/frames';
import { FakePage } from './fakePage';
import { ManualTimers, outcome } from './fixtures';

function setUp(answers = false) {
    const timers = new ManualTimers();
    const log: string[] = [];
    const faults: Error[] = [];
    const onReady: (() => void)[] = [];
    const bridge = new Bridge(
        {
            ready: () => {
                log.push('ready');
                for (const run of onReady) run();
            },
            event: (type, data) => void log.push(`${type} ${JSON.stringify(data)}`),
            stalled: (reason) => void log.push(reason),
            fault: (error) => void faults.push(error)
        },
        timers
    );
    const page = new FakePage((frame) => bridge.receive(frame), answers);
    const load = (): void => {
        bridge.connect(page.take);
        page.say({ kind: 'ready' });
    };
    return { timers, log, faults, onReady, bridge, page, load };
}

describe('the bridge', () => {
    test('holds requests until the page is ready, and sends what puts the page back before them', async () => {
        const h = setUp(true);
        const early = h.bridge.request('replay', { action: 'play' });
        h.bridge.connect(h.page.take);
        const loading = h.bridge.request('setActive', { active: true });
        expect(h.page.requests).toEqual([]);
        expect(h.bridge.waiting).toEqual({ queued: 2, sent: 0 });
        h.onReady.push(() => void h.bridge.request('close', {}));
        h.page.say({ kind: 'ready' });
        expect(h.page.types).toEqual(['close', 'replay', 'setActive']);
        expect(await early).toBeNull();
        expect(await loading).toBeNull();
        expect(h.bridge.waiting).toEqual({ queued: 0, sent: 0 });
        expect(h.timers.count).toBe(0);
    });

    test('a request is sent as it was when it was made', async () => {
        const h = setUp(true);
        const changes: Record<string, unknown> = { pinch: false };
        const made = h.bridge.request('setBehavior', { changes });
        changes['pinch'] = true;
        h.load();
        await made;
        expect(h.page.requests[0]?.params).toEqual({ changes: { pinch: false } });
    });

    test('matches answers to their requests, whatever order they come in', async () => {
        const h = setUp();
        h.load();
        const [first, second, third] = [
            h.bridge.request('setStudyData', { study: 'a', outputs: {} }),
            h.bridge.request('setStudyData', { study: 'b', outputs: {} }),
            h.bridge.request('dispatch', { command: { type: 'nonsense' } })
        ];
        const [a, b, c] = h.page.requests.map(({ id }) => id) as [number, number, number];
        h.page.say({ kind: 'refusal', id: c, error: { name: 'ChartStateError', message: 'command.type is unknown' } });
        h.page.say({ kind: 'reply', id: b, result: false });
        h.page.say({ kind: 'reply', id: a, result: true });
        expect(await first).toBe(true);
        expect(await second).toBe(false);
        const refused = await outcome(third);
        if (refused.state !== 'failed') throw new Error('It was not refused');
        expect(refused.error).toBeInstanceOf(ChartPageError);
        expect(refused.error).toMatchObject({ name: 'ChartStateError', message: 'command.type is unknown' });
    });

    test('a result that is not of its request fails the request', async () => {
        const h = setUp();
        h.load();
        const work = h.bridge.request('close', {});
        h.page.say({ kind: 'reply', id: h.page.requests[0]!.id, result: 'sure' });
        expect(await outcome(work)).toMatchObject({ state: 'failed', error: { name: 'ProtocolError' } });
    });

    test('a request JSON cannot write fails at once, and leaves nothing waiting', async () => {
        const h = setUp();
        h.load();
        const loop: Record<string, unknown> = {};
        loop['self'] = loop;
        expect(await outcome(h.bridge.request('dispatch', { command: loop }))).toMatchObject({ state: 'failed' });
        expect(h.bridge.waiting).toEqual({ queued: 0, sent: 0 });
    });

    test('bad messages are faults, and the good ones after them are read', () => {
        const h = setUp();
        h.load();
        for (const frame of [undefined, 'hello', 'tapeplot/9 1 1/1\n{}', ...writeFrames('{"kind":"run"}', 8), ...writeFrames('nope', 9)])
            h.bridge.receive(frame);
        h.page.say({ kind: 'reply', id: 99, result: null });
        h.page.say({ kind: 'fault', error: { name: 'TypeError', message: 'x is not a function' } });
        expect(h.faults.map(({ message }) => message)).toEqual([
            expect.stringContaining('must be text'),
            expect.stringContaining('no header'),
            expect.stringContaining('version 9'),
            expect.stringContaining('message.kind'),
            expect.stringContaining('not JSON'),
            expect.stringContaining('answered request 99'),
            'x is not a function'
        ]);
        h.page.event('touch', true);
        expect(h.log).toEqual(['ready', 'touch true']);
    });

    test('when the page goes, what it had not answered fails and what waits for a page goes on waiting', async () => {
        const h = setUp();
        h.load();
        const sent = h.bridge.request('close', {});
        h.bridge.disconnect('The page went away');
        const lost = await outcome(sent);
        if (lost.state !== 'failed') throw new Error('It did not fail');
        expect(lost.error).toBeInstanceOf(ChartPageLostError);
        expect(lost.error.message).toBe('The page went away, before it answered close');
        const queued = h.bridge.request('replay', { action: 'pause' });
        // A late frame of the page that went is not read.
        h.page.event('touch', true);
        expect(h.log).toEqual(['ready']);
        h.load();
        h.page.answer(h.page.last('replay'));
        expect(await queued).toBeNull();
    });

    test('a page that loads itself again fails what the last one had not answered', async () => {
        const h = setUp();
        h.load();
        const sent = h.bridge.request('close', {});
        h.page.say({ kind: 'ready' });
        expect(await outcome(sent)).toMatchObject({ state: 'failed', error: { name: 'ChartPageLostError' } });
        expect(h.log).toEqual(['ready', 'ready']);
    });

    test('a page that does not load, or does not answer, is reported', () => {
        const h = setUp();
        h.bridge.connect(h.page.take);
        h.timers.advance(BRIDGE_TIMING.readyMs);
        expect(h.log).toEqual(['The chart page did not load in 20 seconds']);
        h.page.say({ kind: 'ready' });
        void h.bridge.request('close', {}).catch(() => undefined);
        h.timers.advance(BRIDGE_TIMING.replyMs);
        expect(h.log.at(-1)).toBe('The chart page did not answer close in 30 seconds');
    });

    test('time in the background is not counted', () => {
        const h = setUp();
        h.load();
        void h.bridge.request('close', {}).catch(() => undefined);
        h.bridge.setPaused(true);
        h.timers.advance(10 * BRIDGE_TIMING.replyMs);
        expect(h.log).toEqual(['ready']);
        h.bridge.setPaused(false);
        h.timers.advance(BRIDGE_TIMING.replyMs - 1);
        expect(h.log).toEqual(['ready']);
        h.timers.advance(1);
        expect(h.log).toHaveLength(2);
    });

    test('ending it fails everything and leaves no timer', async () => {
        const h = setUp();
        h.load();
        const sent = h.bridge.request('close', {});
        h.bridge.dispose('The session ended');
        const never = setUp();
        const queued = never.bridge.request('close', {});
        never.bridge.dispose('The session ended');
        expect(await outcome(sent)).toMatchObject({ state: 'failed' });
        expect(await outcome(queued)).toMatchObject({ state: 'failed', error: { message: 'The session ended' } });
        expect(h.timers.count + never.timers.count).toBe(0);
    });
});
