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

/** Tells the app the chart's description after it changes, for the view a screen reader finds. */
export class DescriptionReports {
    private readonly due: Settled<null>;
    private readonly stopFrames: Unsubscribe;
    private last = '';

    constructor(viewport: CanvasViewportHandle, report: (text: string) => void) {
        this.due = new Settled(DESCRIPTION_REPORT, () => {
            if (viewport.isDestroyed()) return;
            const { text } = viewport.description();
            if (text === this.last) return;
            this.last = text;
            report(text);
        });
        this.stopFrames = viewport.on('draw', () => this.due.set(null));
    }

    stop(): void {
        this.stopFrames();
        this.due.stop();
    }
}
