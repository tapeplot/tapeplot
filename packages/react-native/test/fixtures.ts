import type { Bar, ChartLayout, Study } from '@tapeplot/core';
import type { ChartTheme } from '@tapeplot/web';
import type { BridgeTimers } from '../src/bridge';
import type { PageLook } from '../src/protocol';
import type { SessionTimers } from '../src/session';

/** Bars that rise by one from `from`, five minutes apart. */
export const risingBars = (count: number, from = 100): Bar[] =>
    Array.from({ length: count }, (_, i) => ({
        time: 1_704_205_800 + i * 300,
        open: from + i,
        high: from + i + 1.5,
        low: from + i - 0.5,
        close: from + i + 1,
        volume: 1_000 + i
    }));

export const theme: ChartTheme = {
    bg: '#000001',
    panel: '#000002',
    line: '#000003',
    grid: '#000004',
    text: '#000005',
    muted: '#000006',
    up: '#000007',
    down: '#000008',
    accent: '#000009',
    onAccent: '#00000a',
    pos: '#00000b',
    neg: '#00000c',
    label: '#00000d',
    chipLine: '#00000e'
};

export const look: PageLook = { theme, textScale: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } };

export const average: Study = {
    id: 'average',
    name: 'Average',
    source: 'average',
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1.5 }],
    levels: []
};

/** A chart's layout with these studies in its main pane. */
export const layoutOf = (...studies: Study[]): ChartLayout => ({
    version: 1,
    panes: [{ id: 'main', size: { weight: 1 }, scale: { mode: 'linear', range: 'auto' }, studies }]
});

/** Timers that go only when told to, and a clock that goes with them. */
export class ManualTimers implements SessionTimers, BridgeTimers {
    private time = 0;
    private next = 1;
    private readonly due = new Map<number, { at: number; run: () => void }>();

    set(run: () => void, ms: number): number {
        this.due.set(this.next, { at: this.time + ms, run });
        return this.next++;
    }

    clear(timer: unknown): void {
        if (timer !== null) this.due.delete(timer as number);
    }

    now(): number {
        return this.time;
    }

    get count(): number {
        return this.due.size;
    }

    /** Lets time pass, running what falls due in order. */
    advance(ms: number): void {
        const until = this.time + ms;
        for (;;) {
            const [first] = [...this.due].filter(([, { at }]) => at <= until).sort(([, a], [, b]) => a.at - b.at);
            if (!first) break;
            const [id, { at, run }] = first;
            this.due.delete(id);
            this.time = at;
            run();
        }
        this.time = until;
    }
}

/** What a promise came to, without waiting on one that is still open. */
export async function outcome(
    work: Promise<unknown>
): Promise<{ state: 'open' } | { state: 'done'; value: unknown } | { state: 'failed'; error: Error }> {
    const open = Symbol('open');
    try {
        const value = await Promise.race([work, new Promise((resolve) => setTimeout(() => resolve(open), 0))]);
        return value === open ? { state: 'open' } : { state: 'done', value };
    } catch (error) {
        return { state: 'failed', error: error as Error };
    }
}
