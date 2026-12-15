import { describe, expect, test } from 'bun:test';
import { onFontsLoaded, pageFonts, type FontLoadEvents } from '../src/theme/fontLoads';

/** A font set whose current load the test finishes by hand, as a page's does when its fonts arrive. */
class TestFontSet extends EventTarget implements FontLoadEvents {
    ready: Promise<unknown> = Promise.resolve();
    private finish: () => void = () => {};

    /** Starts a load, as a font set does on the first font asked for: a new `ready`, then `loading`. */
    startLoad(): void {
        this.ready = new Promise<void>((resolve) => (this.finish = resolve));
        this.dispatchEvent(new Event('loading'));
    }

    /** Finishes the load, resolving `ready`, and reports `loadingdone` unless told not to, as WebKit does not. */
    async finishLoad(report: boolean): Promise<void> {
        this.finish();
        await this.ready;
        if (report) this.dispatchEvent(new Event('loadingdone'));
    }
}

describe('onFontsLoaded', () => {
    test('calls back each time the font set finishes loading, until stopped', () => {
        const fonts = new TestFontSet();
        let calls = 0;
        const stop = onFontsLoaded(() => calls++, fonts);
        fonts.dispatchEvent(new Event('loadingdone'));
        fonts.dispatchEvent(new Event('loadingdone'));
        expect(calls).toBe(2);
        stop();
        fonts.dispatchEvent(new Event('loadingdone'));
        expect(calls).toBe(2);
    });

    test('follows a load that reports only that it started, as WebKit does, to its ready promise', async () => {
        const fonts = new TestFontSet();
        let calls = 0;
        onFontsLoaded(() => calls++, fonts);
        fonts.startLoad();
        await Promise.resolve();
        expect(calls).toBe(0);
        await fonts.finishLoad(false);
        expect(calls).toBe(1);
    });

    test('a load reported both ways calls back for each, and not at all once stopped while the load is under way', async () => {
        const fonts = new TestFontSet();
        let calls = 0;
        onFontsLoaded(() => calls++, fonts);
        fonts.startLoad();
        await fonts.finishLoad(true);
        expect(calls).toBe(2);

        let stopped = 0;
        const stop = onFontsLoaded(() => stopped++, fonts);
        fonts.startLoad();
        stop();
        await fonts.finishLoad(true);
        expect(stopped).toBe(0);
    });

    test('stopping one listener leaves the others on the same font set', () => {
        const fonts = new TestFontSet();
        let first = 0;
        let second = 0;
        const stopFirst = onFontsLoaded(() => first++, fonts);
        onFontsLoaded(() => second++, fonts);
        stopFirst();
        fonts.dispatchEvent(new Event('loadingdone'));
        expect([first, second]).toEqual([0, 1]);
    });

    test("in a worker, the worker's own font set is the one followed", () => {
        expect(typeof document).toBe('undefined');
        const fonts = new TestFontSet();
        expect(pageFonts({ fonts })).toBe(fonts);
        // Something else called `fonts` is not taken for a font set.
        expect(pageFonts({ fonts: {} })).toBeNull();
    });

    test('does nothing where there is no font set, as on a server', () => {
        expect(typeof document).toBe('undefined');
        expect(pageFonts()).toBeNull();
        let calls = 0;
        const stop = onFontsLoaded(() => calls++);
        stop();
        expect(calls).toBe(0);
    });
});
