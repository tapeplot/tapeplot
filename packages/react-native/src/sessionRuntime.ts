import type { Bar, ChartState, PlayMs, StoryCall, TradeStory } from '@tapeplot/core';
import { packBars } from './barBlock';
import { asError, Bridge, ChartPageLostError, type BridgeTimers } from './bridge';
import type { ChartFont, PageChartSettings, PageEvents, PageLook, ReplayRequest } from './protocol';
import type { TapeplotSnapshot } from './session';

/** Something else was opened, or the session closed, before this was shown. */
export class ChartClosedError extends Error {
    constructor() {
        super('Something else was opened, or this was closed, before it was shown');
        this.name = 'ChartClosedError';
    }
}

export interface Deferred {
    readonly promise: Promise<void>;
    resolve(): void;
    reject(error: Error): void;
    settled: boolean;
}

export function deferred(): Deferred {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((done, failed) => {
        resolve = done;
        reject = failed;
    });
    // Whoever waits on it hears of a failure; with nobody waiting there is nobody to tell.
    promise.catch(() => undefined);
    const made: Deferred = {
        promise,
        settled: false,
        resolve: () => {
            made.settled = true;
            resolve();
        },
        reject: (error) => {
            made.settled = true;
            reject(error);
        }
    };
    return made;
}

/** What is open, kept so that a new page can be given it again. */
export type OpenDocument =
    | { readonly kind: 'chart'; settings: PageChartSettings; state: ChartState | null; bars: Bar[]; shown: Deferred }
    | {
          readonly kind: 'story';
          readonly story: TradeStory;
          time: PlayMs | null;
          speed: number;
          playing: boolean;
          reducedMotion: boolean;
          readonly blind: boolean;
          readonly blindFallback: 'refuse' | 'play';
          call: StoryCall | null;
          companionsShown: boolean;
          readonly companionBars: number | null;
          shown: Deferred;
      };

/** Timers and a clock; the platform's by default, a test's own to step through time. */
export interface SessionTimers extends BridgeTimers {
    now(): number;
}

export const PLATFORM_TIMERS: SessionTimers = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (timer) => {
        if (timer !== null) clearTimeout(timer as ReturnType<typeof setTimeout>);
    },
    now: () => Date.now()
};

export const SESSION_TIMING = {
    /** Live bars that arrive within this long of each other cross the bridge together. */
    updateMs: 16,
    /** How long the page may take to answer when the app comes back, before it is taken for dead. */
    wakeMs: 5_000,
    /** The page may go away this many times within `lossWindowMs`; once more and it is not loaded again. */
    losses: 3,
    lossWindowMs: 60_000
} as const;

/** The number of the last page of any session: a view given another session never takes its page for the one it holds. */
let lastPage = 0;

const EMPTY = { chart: null, story: null, replay: null, companions: null, description: '', textEdit: null, touching: false } as const;

type PageEvent = { [E in keyof PageEvents]: { type: E; data: PageEvents[E] } }[keyof PageEvents];

function applyChartEvent(
    document: OpenDocument | null,
    event: Extract<PageEvent, { type: 'chart' | 'view' }>,
    change: (changes: Partial<TapeplotSnapshot>) => void
): void {
    if (document?.kind !== 'chart') return;
    if (event.type === 'chart') {
        document.state = { ...event.data.state, ...(document.state?.view ? { view: document.state.view } : {}) };
        change({ chart: event.data });
        return;
    }
    if (document.state) document.state = { ...document.state, view: event.data };
}

function applyStoryEvent(
    document: OpenDocument | null,
    active: boolean,
    event: Extract<PageEvent, { type: 'story' | 'companions' | 'replay' }>,
    change: (changes: Partial<TapeplotSnapshot>) => void
): void {
    if (document?.kind !== 'story') return;
    if (event.type === 'story') {
        change({ story: event.data });
        return;
    }
    if (event.type === 'companions') {
        change({ companions: event.data });
        return;
    }
    document.time = event.data.time;
    document.speed = event.data.speed;
    document.call = event.data.blind?.call ?? null;
    // While the app is away the page has stopped the replay, and goes on when it is back.
    if (active) document.playing = event.data.playing;
    change({ replay: event.data });
}

/**
 * Internal runtime backing `TapeplotSession`: bridge lifecycle, page restoration, live bar batching,
 * snapshot state and event routing.
 */
export class SessionRuntime {
    readonly timers: SessionTimers;
    readonly bridge: Bridge;
    readonly listeners = new Set<() => void>();
    readonly errorListeners = new Set<(error: Error) => void>();
    current: TapeplotSnapshot = { status: 'loading', showing: 'nothing', ...EMPTY, page: ++lastPage };
    document: OpenDocument | null = null;
    look: PageLook | null = null;
    fonts: readonly ChartFont[] = [];
    active = true;
    updates: Bar[] = [];
    updateTimer: unknown = null;
    connectedPage = 0;
    losses: number[] = [];
    users = 0;
    disposed = false;

    constructor(timers: SessionTimers) {
        this.timers = timers;
        this.bridge = new Bridge(
            {
                ready: () => this.restore(),
                event: (type, data) => this.take(type, data),
                stalled: (reason) => this.losePage(reason),
                fault: (error) => this.reportError(error)
            },
            timers
        );
    }

    reportError(error: Error): void {
        if (this.errorListeners.size === 0) {
            this.timers.set(() => {
                throw error;
            }, 0);
            return;
        }
        for (const listener of [...this.errorListeners]) listener(error);
    }

    watch(work: Promise<unknown>): void {
        work.catch((error: unknown) => {
            if (this.disposed || error instanceof ChartPageLostError || error instanceof ChartClosedError) return;
            this.reportError(asError(error));
        });
    }

    open(document: OpenDocument): Promise<void> {
        this.assertAlive();
        // Read here, so that a bar that cannot be sent fails before the chart that is open is closed.
        if (document.kind === 'chart') packBars(document.bars);
        this.replaceDocument(document);
        if (this.bridge.ready) this.present(document);
        return document.shown.promise;
    }

    /** Puts a document in place of the open one. Returns whether there was either. */
    replaceDocument(next: OpenDocument | null): boolean {
        const before = this.document;
        if (!before && !next) return false;
        this.dropUpdates();
        this.document = next;
        if (before && !before.shown.settled) before.shown.reject(new ChartClosedError());
        this.change({ showing: next?.kind ?? 'nothing', ...EMPTY });
        return true;
    }

    /** Sends the page a document: the requests that open it, in order. */
    present(document: OpenDocument): void {
        this.dropUpdates();
        const requests: Promise<unknown>[] =
            document.kind === 'chart'
                ? [
                      this.bridge.request('openChart', { settings: document.settings, state: document.state }),
                      this.bridge.request('setBars', { bars: packBars(document.bars) })
                  ]
                : [
                      this.bridge.request('openStory', {
                          story: document.story,
                          time: document.time,
                          speed: document.speed,
                          playing: document.playing,
                          reducedMotion: document.reducedMotion,
                          blind: document.blind,
                          blindFallback: document.blindFallback,
                          call: document.call,
                          companionsShown: document.companionsShown,
                          companionBars: document.companionBars
                      })
                  ];
        const { shown } = document;
        Promise.all(requests).then(
            () => shown.resolve(),
            (error: unknown) => {
                // A page that went away is followed by another, which is given the document again.
                if (this.document !== document || error instanceof ChartPageLostError) return;
                this.document = null;
                this.change({ showing: 'nothing', ...EMPTY });
                if (this.bridge.ready) this.watch(this.bridge.request('close', {}));
                shown.reject(asError(error));
            }
        );
    }

    /** A page has loaded: gives it everything it needs to be as the last one was. */
    restore(): void {
        if (this.look) this.watch(this.bridge.request('look', this.look));
        if (this.fonts.length > 0) this.watch(this.bridge.request('fonts', { faces: this.fonts }));
        if (!this.active) this.watch(this.bridge.request('setActive', { active: false }));
        if (this.document) this.present(this.document);
        this.change({ status: 'ready' });
    }

    losePage(reason: string): void {
        const now = this.timers.now();
        this.losses = [...this.losses.filter((time) => now - time < SESSION_TIMING.lossWindowMs), now];
        const failed = this.losses.length > SESSION_TIMING.losses;
        this.replacePage(reason, failed ? 'failed' : 'restoring');
        if (failed) {
            this.reportError(
                new ChartPageLostError(`${reason}. It went away ${this.losses.length} times within a minute, so it is not loaded again`)
            );
        }
    }

    replacePage(reason: string, status: TapeplotSnapshot['status']): void {
        this.dropUpdates();
        this.bridge.disconnect(reason);
        this.renewShown();
        this.change({ status, page: ++lastPage, touching: false, textEdit: null });
    }

    /** What is open will be shown again, by another page. */
    renewShown(): void {
        if (this.document?.shown.settled) this.document.shown = deferred();
    }

    take<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void {
        const event = { type, data } as PageEvent;
        switch (event.type) {
            case 'touch':
                this.change({ touching: event.data });
                return;
            case 'description':
                this.change({ description: event.data });
                return;
            case 'textEdit':
                this.change({ textEdit: event.data });
                return;
            case 'chart':
            case 'view':
                applyChartEvent(this.document, event, (changes) => this.change(changes));
                return;
            case 'story':
            case 'companions':
            case 'replay':
                applyStoryEvent(this.document, this.active, event, (changes) => this.change(changes));
        }
    }

    async replay(request: ReplayRequest): Promise<void> {
        if (this.document?.kind !== 'story') throw new Error('No story is open to replay');
        await this.bridge.request('replay', request);
    }

    sendUpdates(): void {
        this.timers.clear(this.updateTimer);
        this.updateTimer = null;
        const bars = this.updates;
        this.updates = [];
        if (bars.length > 0 && this.bridge.ready) this.watch(this.bridge.request('updateBars', { bars: packBars(bars) }));
    }

    dropUpdates(): void {
        this.timers.clear(this.updateTimer);
        this.updateTimer = null;
        this.updates = [];
    }

    openChartDocument(): Extract<OpenDocument, { kind: 'chart' }> {
        this.assertAlive();
        if (this.document?.kind !== 'chart') throw new Error('No chart is open');
        return this.document;
    }

    change(changes: Partial<TapeplotSnapshot>): void {
        const keys = Object.keys(changes) as (keyof TapeplotSnapshot)[];
        if (keys.every((key) => Object.is(this.current[key], changes[key]))) return;
        this.current = Object.freeze({ ...this.current, ...changes });
        for (const listener of [...this.listeners]) listener();
    }

    assertAlive(): void {
        if (this.disposed) throw new Error('This Tapeplot session has ended');
    }
}
