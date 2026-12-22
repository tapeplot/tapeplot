import { ChartPage, pixelRatio } from './chartPage';
import { PageChannel } from './channel';

/*
 * The chart page's program: it runs in the app's WebView, which gives it `ReactNativeWebView` to post to and dispatches
 * `message` events with what the app sends (on the window on iOS, on the document on Android).
 */

declare global {
    interface Window {
        ReactNativeWebView?: { postMessage(message: string): void };
    }
}

const port = window.ReactNativeWebView;
if (!port) throw new Error('The chart page runs only in the WebView of @tapeplot/react-native');
const container = document.getElementById('chart');
if (!container) throw new Error('The chart page has no #chart element');

const screenPixelRatio = window.devicePixelRatio;
Object.defineProperty(window, 'devicePixelRatio', { get: () => screenPixelRatio * pixelRatio.scale });

const channel: PageChannel = new PageChannel(port, (request) => page.handle(request));
window.addEventListener('error', (event) => channel.fault(event.error ?? new Error(event.message)));
window.addEventListener('unhandledrejection', (event) => channel.fault(event.reason));
const page = new ChartPage(container, channel);
// A message of the platform's own bridge has no origin and no sending window; anything else is not the app.
const receive = (event: Event): void => {
    if (event instanceof MessageEvent && event.source === null) channel.receive(event.data);
};
window.addEventListener('message', receive);
document.addEventListener('message', receive);
channel.ready();
