import type { Bar, ReplayBars, ValueSeriesHandle } from '@tapeplot/core';
import type { CanvasViewportHandle } from '../renderer/viewportOptions';

/**
 * Keeping a viewport equal to what a replay's view shows, step by step: moving forward adds what is new, so a frame
 * costs O(log n) whatever the length of the series; moving back, or far forward at once, gives the viewport everything
 * again. Either way the viewport ends holding exactly what the view shows, so a frame never depends on the way to it.
 */

/** Above this many bars or values to add at once, the viewport is given them all again instead. */
const RELOAD_STEP = 256;

/** Keeps a viewport's bars equal to the bars a replay's view shows. */
export class MirroredBars {
    /** How many bars the viewport holds. */
    #held = 0;
    readonly #scratch: Bar = { time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 };

    constructor(private readonly viewport: Pick<CanvasViewportHandle, 'setBars' | 'updateBar'>) {}

    sync(view: ReplayBars): void {
        const length = view.length;
        // With as many bars or more, only the last bar held can differ from the view's: it formed further, closed, or (a
        // step back within it) formed less. With fewer, bars are gone, and the viewport is given them all again.
        if (length < this.#held || length - this.#held > RELOAD_STEP) {
            const bars: Bar[] = [];
            for (let i = 0; i < length; i++) bars.push(view.bar(i));
            this.viewport.setBars(bars);
        } else {
            for (let i = Math.max(0, this.#held - 1); i < length; i++) this.viewport.updateBar(view.bar(i, this.#scratch));
        }
        this.#held = length;
    }
}

/** Keeps one of the viewport's value series equal to a prefix of values the replay's view gives. */
export class MirroredSeries<TStyle> {
    #shown = 0;
    #key: string | null = null;

    constructor(readonly handle: ValueSeriesHandle<TStyle>) {}

    /**
     * Shows `length` values, `value(i)` each. A different `key` (what all the values depend on) or fewer values than
     * before sets them all again; otherwise only the last value shown before and the new ones are set.
     */
    sync(length: number, key: string, value: (index: number) => number): void {
        if (key !== this.#key || length < this.#shown || length - this.#shown > RELOAD_STEP) {
            this.handle.setValues(Float64Array.from({ length }, (_, i) => value(i)));
        } else {
            for (let i = Math.max(0, this.#shown - 1); i < length; i++) this.handle.setValue(i, value(i));
        }
        this.#shown = length;
        this.#key = key;
    }
}
