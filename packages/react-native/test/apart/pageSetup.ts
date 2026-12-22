import { Window } from 'happy-dom';
import { installRecordingPath, RecordingContext } from '../../../web/test/recordingContext';

// Preloaded into the child process that runs a test of the chart page: the page's globals, and a canvas that draws nothing.

const page = new Window({ url: 'about:blank', width: 390, height: 600 });
page.document.head.innerHTML = '<meta name="viewport" content="initial-scale=1">';
page.document.body.innerHTML = '<div id="chart"></div>';
Object.assign(globalThis, {
    window: page,
    document: page.document,
    navigator: page.navigator,
    Element: page.Element,
    HTMLElement: page.HTMLElement,
    ResizeObserver: page.ResizeObserver,
    MessageEvent: page.MessageEvent,
    FileReader: page.FileReader,
    getComputedStyle: page.getComputedStyle.bind(page),
    requestAnimationFrame: page.requestAnimationFrame.bind(page),
    cancelAnimationFrame: page.cancelAnimationFrame.bind(page)
});
installRecordingPath();
Object.defineProperties(page.HTMLElement.prototype, { clientWidth: { get: () => 390 }, clientHeight: { get: () => 600 } });
Object.assign(page.HTMLCanvasElement.prototype, {
    getContext: () => Object.assign(new RecordingContext(), { drawImage: () => undefined }),
    toBlob: (done: (blob: Blob) => void) => done(new page.Blob(['PNG'], { type: 'image/png' }) as unknown as Blob)
});
