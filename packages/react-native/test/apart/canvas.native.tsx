import { afterEach, expect, test } from 'bun:test';
import { darkTheme, lightTheme } from '@tapeplot/web';
import { act, StrictMode, type ReactNode } from 'react';
import type { PageLook } from '../../src/protocol';
import { SESSION_TIMING, type TapeplotSession } from '../../src/session';
import { TapeplotCanvas, type TapeplotCanvasProps } from '../../src/tapeplotCanvas';
import { TapeplotChart } from '../../src/tapeplotChart';
import { useTapeplotSession } from '../../src/useSession';
import { average, layoutOf, risingBars } from '../fixtures';
import { loadPage, mount } from './mount';
import { all, device, one } from './nativeStandIn';

let session: TapeplotSession;

function Screen(props: Omit<TapeplotCanvasProps, 'session'>): ReactNode {
    session = useTapeplotSession();
    return <TapeplotCanvas session={session} {...props} />;
}

const settled = (): Promise<void> => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

afterEach(() => {
    Object.assign(device, { os: 'ios', scheme: 'light', fontScale: 1 });
});

test('the WebView is locked down', async () => {
    const screen = await mount(<Screen />);
    const web = one('WebView');
    expect(web['source']).toEqual({ html: '<!doctype html>', baseUrl: 'about:blank' });
    const mayLoad = web['onShouldStartLoadWithRequest'] as (request: { url: string }) => boolean;
    expect(mayLoad({ url: 'about:blank' })).toBe(true);
    for (const url of [
        'https://example.com/',
        'about:blank#x',
        'file:///etc/hosts',
        'javascript:alert(1)',
        'data:text/html,x',
        'about:srcdoc'
    ])
        expect(mayLoad({ url })).toBe(false);
    // An address off this list is opened in the device's browser, before the line above is asked.
    expect(web['originWhitelist']).toEqual(['*']);
    expect(web).toMatchObject({
        allowFileAccess: false,
        allowFileAccessFromFileURLs: false,
        allowUniversalAccessFromFileURLs: false,
        javaScriptCanOpenWindowsAutomatically: false,
        setSupportMultipleWindows: false,
        mixedContentMode: 'never',
        domStorageEnabled: false,
        sharedCookiesEnabled: false,
        thirdPartyCookiesEnabled: false,
        geolocationEnabled: false,
        webviewDebuggingEnabled: false
    });
    for (const injecting of ['injectedJavaScript', 'injectedJavaScriptBeforeContentLoaded', 'injectedJavaScriptObject'])
        expect(web).not.toHaveProperty(injecting);
    await screen.unmount();
});

test('the look follows the device, within its limits', async () => {
    Object.assign(device, { scheme: 'dark', fontScale: 3.1 });
    const screen = await mount(<Screen insets={{ top: 50 }} />);
    const page = await loadPage();
    const look = (): PageLook => page.last('look').params as PageLook;
    expect(look()).toEqual({ theme: darkTheme, textScale: 1.6, insets: { top: 50, right: 0, bottom: 0, left: 0 } });
    device.scheme = 'unspecified';
    await screen.render(<Screen textScale={9} />);
    expect(look()).toMatchObject({ theme: darkTheme, textScale: 3 });
    await screen.render(<Screen theme="light" textScale={1.2} />);
    expect(look()).toMatchObject({ theme: lightTheme, textScale: 1.2 });
    await screen.unmount();
});

test('a screen reader hears the description once, from the app’s own view', async () => {
    const screen = await mount(<Screen accessibilityLabel="Prices" />);
    const page = await loadPage();
    await act(async () => page.event('description', 'Seven bars.'));
    const wrapper = one('View');
    expect(wrapper).toMatchObject({ accessible: true, accessibilityRole: 'image', accessibilityLabel: 'Prices. Seven bars.' });
    expect(one('WebView')).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    await screen.unmount();
});

test('a page the system ends is replaced by another WebView, with the chart in it again', async () => {
    const screen = await mount(<Screen />);
    await loadPage();
    await act(() => session.openChart({ barIntervalSeconds: 300, timeZone: 'UTC', bars: risingBars(4) }));
    for (const died of ['onContentProcessDidTerminate', 'onRenderProcessGone']) {
        const before = device.webViews.at(-1)!;
        await act(async () => (one('WebView')[died] as (event: unknown) => void)({ nativeEvent: { didCrash: true } }));
        expect(before.mounted).toBe(false);
        expect(session.snapshot().status).toBe('restoring');
        const page = await loadPage();
        expect(page.types).toEqual(['look', 'openChart', 'setBars']);
        expect(session.snapshot().status).toBe('ready');
    }
    await screen.unmount();
});

test('one that keeps ending is taken down, and comes back when asked', async () => {
    const screen = await mount(<Screen />);
    session.onError(() => undefined);
    for (let i = 0; i <= SESSION_TIMING.losses; i++) await act(async () => (one('WebView')['onRenderProcessGone'] as () => void)());
    expect(all('WebView')).toEqual([]);
    await act(async () => session.reload());
    await loadPage();
    expect(session.snapshot().status).toBe('ready');
    await screen.unmount();
});

test('the app going away stops the page, a system sheet does not', async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await device.setAppState('inactive');
    expect(page.types).not.toContain('setActive');
    await device.setAppState('background');
    expect(page.last('setActive').params).toEqual({ active: false });
    await device.setAppState('active');
    expect(page.last('setActive').params).toEqual({ active: true });
    await screen.unmount();
});

test('touches of the chart are told to the list, and on Android kept from it', async () => {
    device.os = 'android';
    const told: boolean[] = [];
    const listen = (touching: boolean): void => void told.push(touching);
    const screen = await mount(<Screen onTouching={listen} />);
    const page = await loadPage();
    expect(one('WebView')['nestedScrollEnabled']).toBe(false);
    await act(async () => page.event('touch', true));
    expect(one('WebView')['nestedScrollEnabled']).toBe(true);
    await act(async () => page.event('touch', false));
    expect(told).toEqual([false, true, false]);
    await screen.unmount();
});

test('unmounting ends the session, its page and its listeners, in StrictMode too', async () => {
    const screen = await mount(
        <StrictMode>
            <Screen />
        </StrictMode>
    );
    await loadPage();
    await settled();
    expect(session.isDisposed).toBe(false);
    expect(session.snapshot().status).toBe('ready');
    await screen.unmount();
    await settled();
    expect(session.isDisposed).toBe(true);
    expect(device.webViews.filter(({ mounted }) => mounted)).toEqual([]);
    expect(device.listeners()).toBe(0);
});

test('TapeplotChart opens once, passes on new bars and switches, asks once for each study and tells of changes', async () => {
    const asked: string[][] = [];
    const saved: unknown[] = [];
    const errors: Error[] = [];
    const settings = {
        barIntervalSeconds: 300,
        timeZone: 'UTC',
        onPendingStudies: (studies: readonly { id: string }[]) => void asked.push(studies.map(({ id }) => id)),
        onStateChange: (state: unknown) => void saved.push(state),
        onError: (error: Error) => void errors.push(error)
    };
    const bars = risingBars(3);
    const screen = await mount(<TapeplotChart {...settings} bars={bars} behavior={{ pinch: false }} />);
    const page = await loadPage();
    const report = {
        state: { version: 1, layout: layoutOf(average) },
        canUndo: false,
        canRedo: false,
        tool: null,
        placed: 0,
        selection: null,
        switches: { keepDrawing: false, magnet: false, hideAll: false },
        pendingStudies: ['average']
    } as const;
    await act(async () => page.event('chart', report));
    await act(async () => page.event('chart', { ...report, canUndo: true }));
    expect(asked).toEqual([['average']]);
    expect(saved).toEqual([]);
    await act(async () => page.event('chart', { ...report, state: { version: 1, layout: layoutOf() }, pendingStudies: [] }));
    expect(saved).toMatchObject([{ layout: layoutOf() }]);

    await screen.render(<TapeplotChart {...settings} bars={bars} behavior={{ pinch: false }} />);
    expect(page.types).toEqual(['look', 'openChart', 'setBars']);
    await screen.render(<TapeplotChart {...settings} bars={risingBars(9)} behavior={{ pinch: true }} />);
    expect(page.types.slice(3)).toEqual(['setBars', 'setBehavior']);
    await screen.render(<TapeplotChart {...settings} barIntervalSeconds={60} bars={risingBars(9)} />);
    expect(page.types.filter((type) => type === 'openChart')).toHaveLength(2);
    await act(async () => page.say({ kind: 'fault', error: { name: 'TypeError', message: 'Broken' } }));
    expect(errors.map(({ message }) => message)).toEqual(['Broken']);
    await screen.unmount();
});
