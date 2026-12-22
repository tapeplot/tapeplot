import type {
    Bar,
    ChartAction,
    ChartCommand,
    ChartState,
    DrawingSwitches,
    PlayMs,
    StoryCall,
    Study,
    StudyOutputs,
    TradeStory,
    Unsubscribe,
    ViewportBehavior
} from '@tapeplot/core';
import { packBars, packOutputs, packValue } from './barBlock';
import { asError, Bridge, ChartPageLostError, type BridgeTimers } from './bridge';
import type {
    ChartFont,
    ChartPicture,
    ChartReport,
    CompanionsReport,
    PageChartSettings,
    PageEvents,
    PageLook,
    PictureOf,
    ReplayReport,
    ReplayRequest,
    StoryReport
} from './protocol';

/** Something else was opened, or the session closed, before this was shown. */
export class ChartClosedError extends Error {
    constructor() {
        super('Something else was opened, or this was closed, before it was shown');
        this.name = 'ChartClosedError';
    }
}

/** What `TapeplotSession.openChart` opens a chart with. */
export interface ChartOptions {
    /** The bars, in ascending time order. `setBars` replaces them and `updateBar` streams. */
    readonly bars: readonly Bar[];
    /** Length of one bar in seconds. */
    readonly barIntervalSeconds: number;
    /** The IANA time zone the time axis is labeled in, such as `America/New_York`, or `UTC`. */
    readonly timeZone: string;
    /** The fewest decimal places prices are shown with; 2 when absent. */
    readonly priceDecimals?: number;
    /** The chart's name for a screen reader; from `instrument` when absent. */
    readonly label?: string;
    /** The instrument as the chart's description names it. */
    readonly instrument?: string;
    /** The bar interval as the chart's description writes it, such as `5 minute`. */
    readonly interval?: string;
    /** How the chart responds to touches and what it shows besides the data. */
    readonly behavior?: Partial<ViewportBehavior>;
    /** A saved chart to open: its panes and studies, its drawings and its view (`TapeplotSession.chartState`). */
    readonly state?: ChartState;
}

/** How `TapeplotSession.openStory` opens a replay. */
export interface StoryOptions {
    /** The play time to open at, in milliseconds; the start when absent. */
    readonly time?: PlayMs;
    /** The speed to play at; 1 when absent. */
    readonly speed?: number;
    /** Whether it starts playing at once. */
    readonly autoPlay?: boolean;
    /** Whether play goes from one chapter's end to the next, with no bar seen growing. */
    readonly reducedMotion?: boolean;
    /**
     * Plays the story as a quiz: up to the moment the trade was decided with nothing of the trade told, until `makeCall`. Until then
     * the snapshot holds nothing the replay has not come to.
     */
    readonly blind?: boolean;
    /** What becomes of a story that cannot be played blind: refused with a `StoryBlindError` (the default), or played as usual. */
    readonly blindFallback?: 'refuse' | 'play';
    /** Whether the story's companions are drawn under its chart where they fit; true when absent. */
    readonly companionsShown?: boolean;
    /** Bar slots in view in each companion, the forming bar's the last; `COMPANION_BARS` (40) when absent. */
    readonly companionBars?: number;
}

/** What a session is doing and showing now: a new object after every change. */
export interface TapeplotSnapshot {
    /**
     * `loading` until the page first runs, `ready` while it does, `restoring` after the system ended it and until it has
     * loaded again, and `failed` once it keeps going away (`TapeplotSession.reload` tries again).
     */
    readonly status: 'loading' | 'ready' | 'restoring' | 'failed';
    readonly showing: 'nothing' | 'chart' | 'story';
    /** The open chart, as it last reported itself; null for a story, or before the first report. */
    readonly chart: ChartReport | null;
    /** The open story; null for a chart, or before the page has read it. */
    readonly story: StoryReport | null;
    /** Where the replay is; null without one. */
    readonly replay: ReplayReport | null;
    /** The open story's companion charts; null for a story without any. */
    readonly companions: CompanionsReport | null;
    /** What the chart shows, in words, for a screen reader; empty before there is any. */
    readonly description: string;
    /** The text of the callout or text note being edited; null when none is. */
    readonly textEdit: { readonly text: string } | null;
    /** Whether a touch now down is the chart's own, so a list around it must not scroll. */
    readonly touching: boolean;
    /** Which page this is: a number no other page of the app has, for the view that holds it. */
    readonly page: number;
}

interface Deferred {
    readonly promise: Promise<void>;
    resolve(): void;
    reject(error: Error): void;
    settled: boolean;
}

function deferred(): Deferred {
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
type OpenDocument =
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

const PLATFORM_TIMERS: SessionTimers = {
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

/**
 * One chart page and what it shows: a chart or a trade story's replay, one after another. It is the app's whole handle on
 * the chart: it opens documents, streams bars, sends chart commands, takes pictures, and holds what is needed to put the
 * page back when the system ends its process. `TapeplotCanvas` gives it a place on screen; requests made before the page
 * has loaded wait for it.
 *
 * Every method that returns a promise rejects with the page's error (`ChartPageError`, with the library's error name) or
 * with a `ChartPageLostError` when the page went away before answering. What fails with no promise to say so, such as a
 * live bar, goes to `onError`.
 */
export class TapeplotSession {
    private readonly timers: SessionTimers;
    private readonly bridge: Bridge;
    private readonly listeners = new Set<() => void>();
    private readonly errorListeners = new Set<(error: Error) => void>();
    private current: TapeplotSnapshot = { status: 'loading', showing: 'nothing', ...EMPTY, page: ++lastPage };
    private document: OpenDocument | null = null;
    private look: PageLook | null = null;
    private fonts: readonly ChartFont[] = [];
    private active = true;
    private updates: Bar[] = [];
    private updateTimer: unknown = null;
    private connectedPage = 0;
    private losses: number[] = [];
    private users = 0;
    private disposed = false;

    constructor();
    /** With timers of a test's own. @internal */
    constructor(timers: SessionTimers);
    constructor(timers: SessionTimers = PLATFORM_TIMERS) {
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

    // --- What it shows ---

    /** What the session is doing and showing now. The same object until something changes. */
    readonly snapshot = (): TapeplotSnapshot => this.current;

    /** Called after each change of the snapshot. */
    readonly subscribe = (listener: () => void): Unsubscribe => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    /**
     * Called with each error that no promise reports: a live bar the chart refused, a message that could not be read, a page
     * that keeps failing. While nobody listens, such an error is thrown to the platform's own handler.
     */
    onError(listener: (error: Error) => void): Unsubscribe {
        this.errorListeners.add(listener);
        return () => {
            this.errorListeners.delete(listener);
        };
    }

    /** Hands an error to `onError`'s listeners: for a control of yours that has nowhere else to show one. */
    reportError(error: Error): void {
        if (this.errorListeners.size === 0) {
            this.timers.set(() => {
                throw error;
            }, 0);
            return;
        }
        for (const listener of [...this.errorListeners]) listener(error);
    }

    // --- Documents ---

    /** Opens a chart in place of what is open. Resolves once the page has it with its bars, to draw in its next frame. */
    openChart(options: ChartOptions): Promise<void> {
        const settings: PageChartSettings = {
            barIntervalSeconds: options.barIntervalSeconds,
            timeZone: options.timeZone,
            priceDecimals: options.priceDecimals ?? null,
            label: options.label ?? null,
            instrument: options.instrument ?? null,
            interval: options.interval ?? null,
            behavior: { ...options.behavior }
        };
        return this.open({ kind: 'chart', settings, state: options.state ?? null, bars: [...options.bars], shown: deferred() });
    }

    /** Opens a trade story's replay in place of what is open. The page checks the story with `parseTradeStory`. */
    openStory(story: TradeStory, options: StoryOptions = {}): Promise<void> {
        const { time = null, speed = 1, autoPlay = false, reducedMotion = false } = options;
        const { blind = false, blindFallback = 'refuse', companionsShown = true, companionBars = null } = options;
        return this.open({
            kind: 'story',
            story,
            time,
            speed,
            playing: autoPlay,
            reducedMotion,
            blind,
            blindFallback,
            call: null,
            companionsShown,
            companionBars,
            shown: deferred()
        });
    }

    /** Closes what is open and leaves the page loaded, ready for the next. */
    async close(): Promise<void> {
        this.assertAlive();
        if (!this.replaceDocument(null)) return;
        if (this.bridge.ready) await this.bridge.request('close', {});
    }

    // --- A chart ---

    /** Replaces the bars. The values of the studies go with them, so each is pending again. */
    async setBars(bars: readonly Bar[]): Promise<void> {
        const document = this.openChartDocument();
        document.bars = [...bars];
        this.dropUpdates();
        if (!this.bridge.ready) {
            await document.shown.promise;
            return;
        }
        try {
            await this.bridge.request('setBars', { bars: packBars(document.bars) });
        } catch (error) {
            if (!(error instanceof ChartPageLostError) || this.document !== document) throw error;
            // The page that comes next is given the bars kept here, so they are not lost with this one.
            await document.shown.promise;
        }
    }

    /**
     * Appends a bar, or replaces the last one when its time matches: a live update. Updates that come close together cross
     * the bridge as one, and only the latest of one bar's. Throws for a bar older than the last.
     */
    updateBar(bar: Bar): void {
        const document = this.openChartDocument();
        // Refuses a value that is not finite here, where the caller can see which bar it was.
        packBars([bar]);
        const { bars } = document;
        const last = bars.at(-1);
        if (last && bar.time < last.time) throw new Error(`A live bar at ${bar.time} is older than the last bar, at ${last.time}`);
        if (last?.time === bar.time) bars[bars.length - 1] = bar;
        else bars.push(bar);
        if (!this.bridge.ready) return;
        if (this.updates.at(-1)?.time === bar.time) this.updates[this.updates.length - 1] = bar;
        else this.updates.push(bar);
        if (this.active) this.updateTimer ??= this.timers.set(() => this.sendUpdates(), SESSION_TIMING.updateMs);
    }

    /** The open chart's bars, live updates included; none while no chart is open. */
    bars(): readonly Bar[] {
        return this.document?.kind === 'chart' ? this.document.bars : [];
    }

    /** Applies a chart command as one step of undo, or carries out an action, as `ChartEditor.dispatch` does. */
    async dispatch(command: ChartCommand | ChartAction): Promise<void> {
        this.openChartDocument();
        await this.bridge.request('dispatch', { command });
    }

    /** The studies on the chart without values for what they are now. Give each its values with `setStudyData`. */
    pendingStudies(): readonly Study[] {
        const { chart } = this.current;
        if (!chart || chart.pendingStudies.length === 0) return [];
        const pending = new Set(chart.pendingStudies);
        return chart.state.layout.panes.flatMap((pane) => pane.studies).filter((study) => pending.has(study.id));
    }

    /**
     * Gives a study its values: one per bar with NaN for none, or points in time. Resolves to false when they came too late:
     * the study has changed or left the chart since.
     */
    async setStudyData(study: Study, outputs: StudyOutputs): Promise<boolean> {
        this.openChartDocument();
        return this.bridge.request('setStudyData', { study, outputs: packOutputs(outputs) });
    }

    /** Sets a study's values at one bar, a live update. Resolves to false for a study that waits for all of its values. */
    async setStudyValue(id: string, index: number, values: Readonly<Record<string, number>>): Promise<boolean> {
        this.openChartDocument();
        const packed = Object.entries(values).map(([name, value]) => [name, packValue(value, `The value of output "${name}"`)] as const);
        return this.bridge.request('setStudyValue', { id, index, values: Object.fromEntries(packed) });
    }

    /** Changes some of the chart's behavior and keeps the rest. */
    async setBehavior(changes: Partial<ViewportBehavior>): Promise<void> {
        const document = this.openChartDocument();
        document.settings = { ...document.settings, behavior: { ...document.settings.behavior, ...changes } };
        if (this.bridge.ready) await this.bridge.request('setBehavior', { changes: { ...changes } });
    }

    /** Removes the selected drawing, as one step of undo. */
    async removeSelection(): Promise<void> {
        await this.bridge.request('drawings', { action: 'removeSelection' });
    }

    /** Puts a copy of the selected drawing beside it, and selects the copy. */
    async duplicateSelection(): Promise<void> {
        await this.bridge.request('drawings', { action: 'duplicateSelection' });
    }

    /** Changes the drawing switches: the magnet, keeping a tool armed after a drawing, and hiding every drawing. */
    async setDrawingSwitches(switches: Partial<DrawingSwitches>): Promise<void> {
        await this.bridge.request('drawings', { action: 'setSwitches', switches });
    }

    /** Starts editing the text of the selected callout or text note, which `TapeplotSnapshot.textEdit` then has. */
    async editText(): Promise<void> {
        await this.bridge.request('drawings', { action: 'editText' });
    }

    /** Finishes the polyline being placed with its points so far, two or more (`ChartReport.placed`). A tap on its last point does the same. */
    async finishPolyline(): Promise<void> {
        await this.bridge.request('drawings', { action: 'finishPolyline' });
    }

    /** Ends the editing of a callout's or a text note's text (`TapeplotSnapshot.textEdit`) with the text given, or with null as it was. */
    async endTextEdit(text: string | null): Promise<void> {
        await this.bridge.request('drawings', text === null ? { action: 'cancelText' } : { action: 'commitText', text });
    }

    /** The open chart's layout, drawings and view, to save and open again with; null while no chart has reported itself. */
    chartState(): ChartState | null {
        return this.document?.kind === 'chart' ? this.document.state : null;
    }

    // --- A replay ---

    play(): Promise<void> {
        return this.replay({ action: 'play' });
    }

    pause(): Promise<void> {
        return this.replay({ action: 'pause' });
    }

    /** Moves the replay to a play time. */
    seek(time: PlayMs): Promise<void> {
        return this.replay({ action: 'seek', time: Math.max(0, time) });
    }

    /** Moves the replay to the close of the next bar (1) or the one before (-1), and pauses it. */
    step(direction: 1 | -1): Promise<void> {
        return this.replay({ action: 'step', direction });
    }

    setSpeed(speed: number): Promise<void> {
        return this.replay({ action: 'setSpeed', speed });
    }

    /**
     * The viewer's call in a blind replay that has come to the decision (`BlindReport.asking`): the replay plays on from there as
     * usual, with everything told.
     */
    makeCall(call: StoryCall): Promise<void> {
        return this.replay({ action: 'call', call });
    }

    /** Plays a blind replay blind again from the start, and forgets the call. */
    replayBlind(): Promise<void> {
        return this.replay({ action: 'replayBlind' });
    }

    /** Shows or hides the story's companions (`TapeplotSnapshot.companions`). */
    async setCompanionsShown(shown: boolean): Promise<void> {
        const { document } = this;
        if (document?.kind !== 'story') throw new Error('No story is open');
        if (document.companionsShown === shown) return;
        document.companionsShown = shown;
        if (this.bridge.ready) await this.bridge.request('setCompanionsShown', { shown });
    }

    /** Whether play goes from one chapter's end to the next, for a person who asked the system for less motion. */
    async setReducedMotion(reduced: boolean): Promise<void> {
        const { document } = this;
        if (document?.kind !== 'story' || document.reducedMotion === reduced) return;
        document.reducedMotion = reduced;
        if (this.bridge.ready) await this.bridge.request('setReducedMotion', { reduced });
    }

    // --- Either ---

    /**
     * A picture of what is open, as a PNG: `screen` for the chart as it is drawn now, or a replay's composed still in one of
     * `STORY_FORMATS`, which needs the fonts of the story given to `setFonts` first.
     */
    picture(of: PictureOf = 'screen'): Promise<ChartPicture> {
        if (!this.document) return Promise.reject(new Error('Nothing is open to take a picture of'));
        return this.bridge.request('picture', { of });
    }

    /** Sets the theme, the text's scale and the insets the page draws with. `TapeplotCanvas` calls it. */
    async setLook(look: PageLook): Promise<void> {
        this.assertAlive();
        if (JSON.stringify(look) === JSON.stringify(this.look)) return;
        this.look = look;
        if (this.bridge.ready) await this.bridge.request('look', look);
    }

    /** Gives the page fonts of the app's, which it draws with from the next frame. They replace any given before. */
    async setFonts(fonts: readonly ChartFont[]): Promise<void> {
        this.assertAlive();
        this.fonts = [...fonts];
        if (this.bridge.ready) await this.bridge.request('fonts', { faces: this.fonts });
    }

    // --- The page ---

    /** Loads the page again and opens everything in it as it was, as after a loss: the way back from `failed`. */
    reload(): void {
        this.assertAlive();
        this.losses = [];
        this.replacePage('The chart page is loaded again', 'restoring');
    }

    /** A view holds the page `page` and takes frames for it. `TapeplotCanvas` calls it. @internal */
    connect(page: number, send: (frame: string) => void): void {
        if (this.disposed || page !== this.current.page) return;
        if (this.connectedPage === page) {
            // The view let go of this page and took it up again, and it may have said it is ready in between.
            this.replacePage('The view of the chart page came back', 'restoring');
            return;
        }
        this.connectedPage = page;
        this.bridge.connect(send);
    }

    /** The view of the page `page` is gone. @internal */
    disconnect(page: number): void {
        if (this.disposed || page !== this.current.page) return;
        this.bridge.disconnect('The view of the chart page is gone');
        this.renewShown();
        this.change({ status: 'loading', touching: false });
    }

    /** A frame came from the page `page`. One of a page before it is ignored. @internal */
    receive(page: number, frame: unknown): void {
        if (!this.disposed && page === this.current.page) this.bridge.receive(frame);
    }

    /** The system ended the page's process, or the page cannot load. It is loaded again, unless it keeps happening. @internal */
    lose(page: number, reason: string): void {
        if (!this.disposed && page === this.current.page) this.losePage(reason);
    }

    /** The app went to the background (false) or came back. @internal */
    setActive(active: boolean): void {
        if (this.disposed || active === this.active) return;
        this.active = active;
        if (active) this.bridge.setPaused(false);
        if (this.bridge.ready) {
            this.watch(this.bridge.request('setActive', { active }, active ? SESSION_TIMING.wakeMs : undefined));
            if (active) this.sendUpdates();
        }
        if (!active) this.bridge.setPaused(true);
    }

    /** One more user of the session: it is disposed once each has released it. @internal */
    retain(): void {
        this.assertAlive();
        this.users++;
    }

    /** @internal */
    release(): void {
        this.users--;
        // React's StrictMode takes a component's effects off and puts them back at once; only a session nobody took back is ended.
        this.timers.set(() => {
            if (this.users === 0) this.dispose();
        }, 0);
    }

    /** Ends the session: everything waiting fails, and it holds nothing any more. A hook's session is ended for you. */
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.dropUpdates();
        this.bridge.dispose('The Tapeplot session has ended');
        this.replaceDocument(null);
        this.fonts = [];
        this.listeners.clear();
        this.errorListeners.clear();
    }

    get isDisposed(): boolean {
        return this.disposed;
    }

    /**
     * Hands a request's failure to `onError`, for one that nobody waits for: `session.watch(session.play())`. That the page went
     * away is not reported, as it comes back, nor that something else was opened first.
     */
    watch(work: Promise<unknown>): void {
        work.catch((error: unknown) => {
            if (this.disposed || error instanceof ChartPageLostError || error instanceof ChartClosedError) return;
            this.reportError(asError(error));
        });
    }

    private open(document: OpenDocument): Promise<void> {
        this.assertAlive();
        // Read here, so that a bar that cannot be sent fails before the chart that is open is closed.
        if (document.kind === 'chart') packBars(document.bars);
        this.replaceDocument(document);
        if (this.bridge.ready) this.present(document);
        return document.shown.promise;
    }

    /** Puts a document in place of the open one. Returns whether there was either. */
    private replaceDocument(next: OpenDocument | null): boolean {
        const before = this.document;
        if (!before && !next) return false;
        this.dropUpdates();
        this.document = next;
        if (before && !before.shown.settled) before.shown.reject(new ChartClosedError());
        this.change({ showing: next?.kind ?? 'nothing', ...EMPTY });
        return true;
    }

    /** Sends the page a document: the requests that open it, in order. */
    private present(document: OpenDocument): void {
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
    private restore(): void {
        if (this.look) this.watch(this.bridge.request('look', this.look));
        if (this.fonts.length > 0) this.watch(this.bridge.request('fonts', { faces: this.fonts }));
        if (!this.active) this.watch(this.bridge.request('setActive', { active: false }));
        if (this.document) this.present(this.document);
        this.change({ status: 'ready' });
    }

    private losePage(reason: string): void {
        const now = this.timers.now();
        this.losses = [...this.losses.filter((time) => now - time < SESSION_TIMING.lossWindowMs), now];
        const failed = this.losses.length > SESSION_TIMING.losses;
        this.replacePage(reason, failed ? 'failed' : 'restoring');
        if (failed)
            this.reportError(
                new ChartPageLostError(`${reason}. It went away ${this.losses.length} times within a minute, so it is not loaded again`)
            );
    }

    private replacePage(reason: string, status: TapeplotSnapshot['status']): void {
        this.dropUpdates();
        this.bridge.disconnect(reason);
        this.renewShown();
        this.change({ status, page: ++lastPage, touching: false, textEdit: null });
    }

    /** What is open will be shown again, by another page. */
    private renewShown(): void {
        if (this.document?.shown.settled) this.document.shown = deferred();
    }

    private take<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void {
        const { document } = this;
        const event = { type, data } as { [E in keyof PageEvents]: { type: E; data: PageEvents[E] } }[keyof PageEvents];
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
                if (document?.kind !== 'chart') return;
                document.state = { ...event.data.state, ...(document.state?.view ? { view: document.state.view } : {}) };
                this.change({ chart: event.data });
                return;
            case 'view':
                if (document?.kind === 'chart' && document.state) document.state = { ...document.state, view: event.data };
                return;
            case 'story':
                if (document?.kind === 'story') this.change({ story: event.data });
                return;
            case 'companions':
                if (document?.kind === 'story') this.change({ companions: event.data });
                return;
            case 'replay':
                if (document?.kind !== 'story') return;
                document.time = event.data.time;
                document.speed = event.data.speed;
                document.call = event.data.blind?.call ?? null;
                // While the app is away the page has stopped the replay, and goes on when it is back.
                if (this.active) document.playing = event.data.playing;
                this.change({ replay: event.data });
        }
    }

    private async replay(request: ReplayRequest): Promise<void> {
        if (this.document?.kind !== 'story') throw new Error('No story is open to replay');
        await this.bridge.request('replay', request);
    }

    private sendUpdates(): void {
        this.timers.clear(this.updateTimer);
        this.updateTimer = null;
        const bars = this.updates;
        this.updates = [];
        if (bars.length > 0 && this.bridge.ready) this.watch(this.bridge.request('updateBars', { bars: packBars(bars) }));
    }

    private dropUpdates(): void {
        this.timers.clear(this.updateTimer);
        this.updateTimer = null;
        this.updates = [];
    }

    private openChartDocument(): Extract<OpenDocument, { kind: 'chart' }> {
        this.assertAlive();
        if (this.document?.kind !== 'chart') throw new Error('No chart is open');
        return this.document;
    }

    private change(changes: Partial<TapeplotSnapshot>): void {
        const keys = Object.keys(changes) as (keyof TapeplotSnapshot)[];
        if (keys.every((key) => Object.is(this.current[key], changes[key]))) return;
        this.current = Object.freeze({ ...this.current, ...changes });
        for (const listener of [...this.listeners]) listener();
    }

    private assertAlive(): void {
        if (this.disposed) throw new Error('This Tapeplot session has ended');
    }
}
