import type { Window } from 'happy-dom';
import { installRecordingPath, RecordingContext, type RecordedCall } from '../../../web/test/recordingContext';

/** The size of every element on the page. */
export const pageSize = { width: 390, height: 600 };

const resizes = new Set<() => void>();

/** Tells what it is given when the test says so (`resizePage`), for every element at once. */
class Resizes {
    private readonly tell: () => void;

    constructor(tell: () => void) {
        this.tell = tell;
    }

    observe(): void {
        resizes.add(this.tell);
    }

    disconnect(): void {
        resizes.delete(this.tell);
    }
}

/** Gives the page another size, and tells whoever watches for it, in the order they began to. */
export function resizePage(size: { width: number; height: number }): void {
    Object.assign(pageSize, size);
    for (const tell of [...resizes]) tell();
}

const contexts: RecordingContext[] = [];

/**
 * Everything drawn on every canvas since the last time it was asked for. Fonts are left out: one is set to measure a text too,
 * which depends on what was measured before.
 */
export function takeDrawn(): RecordedCall[] {
    return contexts.flatMap(({ log }) => log.splice(0)).filter(([name]) => name !== 'font');
}

/** Makes a page's own things global, as the code of a page expects them. */
export function installPage(page: Window): void {
    page.document.head.innerHTML = '<meta name="viewport" content="initial-scale=1">';
    Object.assign(globalThis, {
        window: page,
        document: page.document,
        navigator: page.navigator,
        Node: page.Node,
        Element: page.Element,
        HTMLElement: page.HTMLElement,
        ResizeObserver: Resizes,
        MessageEvent: page.MessageEvent,
        FileReader: page.FileReader,
        getComputedStyle: page.getComputedStyle.bind(page),
        requestAnimationFrame: page.requestAnimationFrame.bind(page),
        cancelAnimationFrame: page.cancelAnimationFrame.bind(page)
    });
}

/**
 * Holds the page's frames and timers until `run`, which runs them until none is left, frames first. So what the page does between two
 * steps of a test is the same however busy the machine is. `until` runs them for as long as it takes a promise to settle. `release` gives the page its own back.
 */
export function holdPageTime(): { run(): void; until<T>(settles: Promise<T>): Promise<T>; release(): void } {
    const own = { requestAnimationFrame, cancelAnimationFrame };
    const ownTimers = { setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window) };
    const frames = new Map<number, FrameRequestCallback>();
    const timers = new Map<number, () => void>();
    let next = 1;
    const hold = <T>(waiting: Map<number, T>, callback: T): number => {
        waiting.set(next, callback);
        return next++;
    };
    Object.assign(globalThis, {
        requestAnimationFrame: (callback: FrameRequestCallback) => hold(frames, callback),
        cancelAnimationFrame: (id: number) => void frames.delete(id)
    });
    Object.assign(window, {
        setTimeout: (callback: () => void) => hold(timers, callback),
        clearTimeout: (id: number) => void timers.delete(id)
    });
    const take = <T>(waiting: Map<number, T>): T[] => {
        const all = [...waiting.values()];
        waiting.clear();
        return all;
    };
    const run = (): void => {
        for (let rounds = 0; frames.size + timers.size > 0; rounds++) {
            if (rounds === 100) throw new Error('The page never comes to rest');
            if (frames.size > 0) for (const callback of take(frames)) callback(performance.now());
            else for (const callback of take(timers)) callback();
        }
    };
    return {
        run,
        until: async (settles) => {
            const state = { settled: false };
            const settled = (): void => void (state.settled = true);
            settles.then(settled, settled);
            while (!state.settled) {
                run();
                await new Promise((resolve) => setImmediate(resolve));
            }
            return settles;
        },
        release: () => {
            Object.assign(globalThis, own);
            Object.assign(window, ownTimers);
        }
    };
}

/** An element's size, which is none while it is not on the page. */
const sized = (side: 'width' | 'height') =>
    function (this: { readonly isConnected: boolean }): number {
        return this.isConnected ? pageSize[side] : 0;
    };

/** Gives a page canvases that draw nothing and write down what they were told to, and elements with a size. */
export function installCanvas(page: Window): void {
    installRecordingPath();
    Object.defineProperties(page.HTMLElement.prototype, {
        clientWidth: { get: sized('width') },
        clientHeight: { get: sized('height') }
    });
    Object.assign(page.HTMLCanvasElement.prototype, {
        getContext: () => {
            const context = Object.assign(new RecordingContext(), { drawImage: () => undefined, scale: () => undefined });
            contexts.push(context);
            return context;
        },
        toDataURL: () => `data:image/png;base64,${btoa('PNG')}`
    });
}
