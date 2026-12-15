import { BrowserErrorCaptureEnum, Window } from 'happy-dom';

/*
 * Preloaded into the child process that runs one example (see examples.test.ts): a page from happy-dom, with what
 * happy-dom lacks standing in for the browser. Its canvases get a 2D context that writes down the name of every call
 * and draws nothing; every element is 960 by 600 pixels, since happy-dom lays nothing out; and a font set and
 * `FontFace` that load at once, since happy-dom has neither. The library's code is the real code throughout.
 */

const page = new Window({ url: 'http://localhost/', settings: { errorCapture: BrowserErrorCaptureEnum.disabled } });

/** The names of the context calls every canvas made, in order. */
export const drawn: string[] = [];

/** A 2D context that notes every method called on it and keeps the properties set on it, for `canvas`. */
function recordingContext(canvas: { width: number; height: number }): object {
    const properties = new Map<PropertyKey, unknown>([
        ['canvas', canvas],
        ['font', '10px sans-serif'],
        ['fillStyle', '#000000'],
        ['strokeStyle', '#000000'],
        ['globalAlpha', 1],
        ['lineWidth', 1],
        ['lineCap', 'butt'],
        ['lineJoin', 'miter'],
        ['lineDashOffset', 0],
        ['textAlign', 'start'],
        ['textBaseline', 'alphabetic'],
        ['letterSpacing', '0px'],
        ['globalCompositeOperation', 'source-over'],
        ['imageSmoothingEnabled', true]
    ]);
    const gradient = { addColorStop: (): void => undefined };
    const answers: Record<string, (...args: unknown[]) => unknown> = {
        measureText: (text) => {
            const width = String(text).length * 6;
            return {
                width,
                actualBoundingBoxLeft: 0,
                actualBoundingBoxRight: width,
                actualBoundingBoxAscent: 7,
                actualBoundingBoxDescent: 2,
                fontBoundingBoxAscent: 8,
                fontBoundingBoxDescent: 2
            };
        },
        getLineDash: () => [],
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        isPointInPath: () => false,
        isPointInStroke: () => false
    };
    return new Proxy(
        {},
        {
            get(_target, key) {
                if (properties.has(key)) return properties.get(key);
                if (typeof key !== 'string' || key === 'then') return undefined;
                const answer = answers[key];
                return (...args: unknown[]): unknown => {
                    drawn.push(key);
                    return answer === undefined ? undefined : answer(...args);
                };
            },
            set(_target, key, value: unknown) {
                properties.set(key, value);
                return true;
            }
        }
    );
}

const contexts = new WeakMap<object, object>();
Object.defineProperty(page.HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(this: { width: number; height: number }) {
        let context = contexts.get(this);
        if (!context) contexts.set(this, (context = recordingContext(this)));
        return context;
    }
});
/** A canvas encodes as an empty PNG, the picture not being drawn. */
Object.defineProperty(page.HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value(callback: (blob: Blob | null) => void, type = 'image/png') {
        setTimeout(() => callback(new Blob([], { type })));
    }
});

/** happy-dom has no Path2D either: a path takes every call and draws nothing. */
function RecordingPath(): object {
    return new Proxy({}, { get: () => (): undefined => undefined });
}

/** A font face that loads at once, as one the host serves would. */
class LoadingFontFace {
    readonly family: string;
    readonly weight: string;
    status = 'unloaded';

    constructor(family: string, _source: string, descriptors: { weight?: string } = {}) {
        this.family = family;
        this.weight = descriptors.weight ?? '400';
    }

    load(): Promise<this> {
        this.status = 'loaded';
        return Promise.resolve(this);
    }
}

/** The page's font set: the faces added to it, matched by family as `document.fonts.load` matches them. */
class PageFonts extends EventTarget {
    readonly ready = Promise.resolve();
    private readonly faces: LoadingFontFace[] = [];

    add(face: LoadingFontFace): void {
        this.faces.push(face);
        this.dispatchEvent(new Event('loadingdone'));
    }

    load(font: string): Promise<LoadingFontFace[]> {
        const family = /"([^"]+)"/.exec(font)?.[1];
        return Promise.resolve(this.faces.filter((face) => face.family === family));
    }
}
Object.defineProperty(page.document, 'fonts', { configurable: true, value: new PageFonts() });

// happy-dom lays nothing out, and a chart draws nothing at size 0.
Object.defineProperties(page.HTMLElement.prototype, {
    clientWidth: { get: () => 960, configurable: true },
    clientHeight: { get: () => 600, configurable: true },
    getBoundingClientRect: {
        configurable: true,
        value: () => ({ x: 0, y: 0, left: 0, top: 0, right: 960, bottom: 600, width: 960, height: 600, toJSON: () => ({}) })
    }
});

Object.assign(globalThis, {
    window: page,
    document: page.document,
    navigator: page.navigator,
    localStorage: page.localStorage,
    location: page.location,
    Node: page.Node,
    Element: page.Element,
    HTMLElement: page.HTMLElement,
    HTMLButtonElement: page.HTMLButtonElement,
    HTMLCanvasElement: page.HTMLCanvasElement,
    Image: page.Image,
    KeyboardEvent: page.KeyboardEvent,
    MouseEvent: page.MouseEvent,
    MutationObserver: page.MutationObserver,
    ResizeObserver: page.ResizeObserver,
    getComputedStyle: page.getComputedStyle.bind(page),
    matchMedia: page.matchMedia.bind(page),
    requestAnimationFrame: page.requestAnimationFrame.bind(page),
    cancelAnimationFrame: page.cancelAnimationFrame.bind(page),
    Path2D: RecordingPath,
    FontFace: LoadingFontFace
});

/** Resolves once the frame asked for now has been drawn. */
export function nextFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Puts the body of `html` into the page, as a browser would on opening it, without running its scripts. */
export function openPage(html: string): void {
    const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1];
    if (body === undefined) throw new Error('The page has no body');
    document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, '');
}
