import type { CanvasViewportHandle } from '@tapeplot/web';
import type { Unsubscribe } from '@tapeplot/core';

/** Passes on the latest of something once it has stopped changing for a while, and now and then while it has not. */
export class Settled<T> {
    private readonly timing: { readonly quietMs: number; readonly maxWaitMs: number };
    private readonly report: (value: T) => void;
    private waiting: { value: T; since: number; timer: number } | null = null;

    constructor(timing: { readonly quietMs: number; readonly maxWaitMs: number }, report: (value: T) => void) {
        this.timing = timing;
        this.report = report;
    }

    set(value: T): void {
        const now = performance.now();
        const since = this.waiting?.since ?? now;
        this.stop();
        const wait = Math.max(0, Math.min(this.timing.quietMs, since + this.timing.maxWaitMs - now));
        this.waiting = {
            value,
            since,
            timer: window.setTimeout(() => {
                this.waiting = null;
                this.report(value);
            }, wait)
        };
    }

    /** Forgets what has not been reported. */
    stop(): void {
        if (this.waiting) window.clearTimeout(this.waiting.timer);
        this.waiting = null;
    }
}

/**
 * How often the app is told what the chart shows in words. A screen reader reads the description when a person comes to the
 * chart, so it need not follow every live bar.
 */
const DESCRIPTION_REPORT = { quietMs: 400, maxWaitMs: 2000 };

/** Tells the app what the charts on the page show after they change, for the view a screen reader finds. */
export class DescriptionReports {
    private readonly due: Settled<null>;
    private readonly read: () => string;
    private readonly report: (text: string) => void;
    private stopFrames: Unsubscribe[] = [];
    private last: string | null = null;

    /** `read` gives the words now; `watch` says which charts they follow. */
    constructor(read: () => string, report: (text: string) => void) {
        this.read = read;
        this.report = report;
        this.due = new Settled(DESCRIPTION_REPORT, () => this.now());
    }

    /** Follows these charts from now on, and no others. */
    watch(viewports: readonly CanvasViewportHandle[]): void {
        this.unwatch();
        this.stopFrames = viewports.map((viewport) => viewport.on('draw', () => this.due.set(null)));
    }

    /** Reports at once, unless the words are those reported last. */
    now(): void {
        this.due.stop();
        const text = this.read();
        if (text === this.last) return;
        this.last = text;
        this.report(text);
    }

    stop(): void {
        this.unwatch();
        this.due.stop();
    }

    private unwatch(): void {
        for (const stop of this.stopFrames) stop();
        this.stopFrames = [];
    }
}
