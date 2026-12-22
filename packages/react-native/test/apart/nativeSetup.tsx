import { mock } from 'bun:test';
import { darkTheme, lightTheme } from '@tapeplot/web';
import { Window } from 'happy-dom';
import { native } from './nativeStandIn';

// Preloaded into the child process that runs a test of the components: a page for React to render into, and a stand-in for React
// Native and the WebView, neither of which is installed here. The example app (examples-native/) runs them on the real ones.

const page = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: page,
    document: page.document,
    navigator: page.navigator,
    Node: page.Node,
    Element: page.Element,
    HTMLElement: page.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true
});
void mock.module('react-native', () => native.reactNative);
void mock.module('react-native-webview', () => native.webview);
// The build puts the page and the themes in; the tests run the sources.
void mock.module(new URL('../../src/chartPage.ts', import.meta.url).pathname, () => ({
    chartPageHtml: () => '<!doctype html>',
    namedTheme: (name: string) => (name === 'dark' ? darkTheme : lightTheme)
}));
