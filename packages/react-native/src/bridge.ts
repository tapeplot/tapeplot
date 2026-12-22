import { FrameReader, writeFrames } from './frames';
import {
    readPageMessage,
    readResult,
    writeRequest,
    type PageEvents,
    type PageMessage,
    type PageRequests,
    type RequestType
} from './protocol';

/** The page answered a request with an error. `name` is the error's name in the page, as `ChartStateError` or `TradeStoryError`. */
export class ChartPageError extends Error {
    constructor(name: string, message: string) {
        super(message);
        this.name = name;
    }
}

/**
 * The page went away with a request unanswered: the system ended its process, or it stopped answering. Whether the request
 * was carried out is not known. The chart comes back as it last reported itself; send the request again if it still matters.
 */
export class ChartPageLostError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ChartPageLostError';
    }
}

/** The timers the bridge runs on; a test gives its own. */
export interface BridgeTimers {
    set(run: () => void, ms: number): unknown;
    clear(timer: unknown): void;
}

/** Whoever uses the bridge: told of the page's comings and of what it says. */
export interface BridgeHost {
    /**
     * The page has loaded. Requests made in this call go to it before any that were waiting, so it can be put back as it
     * was first.
     */
    ready(): void;
    event<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void;
    /** The page stopped answering, or did not load in time. */
    stalled(reason: string): void;
    /** Something went wrong that no request will report. */
    fault(error: Error): void;
}

interface Waiting {
    readonly type: RequestType;
    readonly id: number;
    readonly text: string;
    readonly settle: { resolve(result: unknown): void; reject(error: Error): void };
    timer: unknown;
}

export const BRIDGE_TIMING = {
    /** How long the page may take to load. */
    readyMs: 20_000,
    /** How long the page may take to answer. Time the app spends in the background is not counted. */
    replyMs: 30_000
} as const;

/**
 * The app's end of the bridge: it numbers requests, holds them until the page is ready, matches answers to them, and tells
 * when the page has gone. It knows nothing of what the requests mean.
 */
export class Bridge {
    private readonly host: BridgeHost;
    private readonly timers: BridgeTimers;
    private readonly reader = new FrameReader();
    private readonly sent = new Map<number, Waiting>();
    private queue: Waiting[] = [];
    private send: ((frame: string) => void) | null = null;
    private state: 'away' | 'loading' | 'ready' = 'away';
    private loadTimer: unknown = null;
    private paused = false;
    private nextId = 1;
    private nextMessage = 1;

    constructor(host: BridgeHost, timers: BridgeTimers) {
        this.host = host;
        this.timers = timers;
    }

    get ready(): boolean {
        return this.state === 'ready';
    }

    /** How many requests wait for the page to load, and how many for an answer. */
    get waiting(): { queued: number; sent: number } {
        return { queued: this.queue.length, sent: this.sent.size };
    }

    /** A page is loading, and takes frames through `send` once it says it is ready. */
    connect(send: (frame: string) => void): void {
        if (this.state !== 'away') throw new Error('The bridge already has a page');
        this.send = send;
        this.state = 'loading';
        if (!this.paused) this.startLoadTimer();
    }

    /** The page is gone: requests it had not answered fail, and those still waiting for a page go on waiting. */
    disconnect(reason: string): void {
        this.state = 'away';
        this.send = null;
        this.stopLoadTimer();
        this.reader.reset();
        this.failSent(reason);
    }

    /** Sends a request, now or when the page is ready, and resolves with its answer. */
    request<K extends RequestType>(
        type: K,
        params: PageRequests[K]['params'],
        replyMs: number = BRIDGE_TIMING.replyMs
    ): Promise<PageRequests[K]['result']> {
        return new Promise((resolve, reject) => {
            const id = this.nextId++;
            const waiting: Waiting = {
                type,
                id,
                // Written now, so that what is sent is what it was when asked, and a value JSON cannot write fails here.
                text: writeRequest(id, type, params),
                settle: { resolve: (result) => resolve(readResult(type, result)), reject },
                timer: null
            };
            if (this.state === 'ready') this.transmit(waiting, replyMs);
            else this.queue.push(waiting);
        });
    }

    /** Takes a frame from the page. Anything wrong with it is reported as a fault. */
    receive(frame: unknown): void {
        if (this.state === 'away') return;
        let message: PageMessage;
        try {
            const text = this.reader.read(frame);
            if (text === null) return;
            message = readPageMessage(text);
        } catch (error) {
            this.host.fault(asError(error));
            return;
        }
        this.take(message);
    }

    /** Stops counting the time answers take, as while the app is in the background, or counts it again from now. */
    setPaused(paused: boolean): void {
        if (paused === this.paused) return;
        this.paused = paused;
        for (const waiting of this.sent.values()) {
            this.timers.clear(waiting.timer);
            waiting.timer = paused ? null : this.startReplyTimer(waiting, BRIDGE_TIMING.replyMs);
        }
        if (this.state !== 'loading') return;
        if (paused) this.stopLoadTimer();
        else this.startLoadTimer();
    }

    /** Ends everything: every request not answered fails with `reason`. */
    dispose(reason: string): void {
        this.disconnect(reason);
        const queue = this.queue;
        this.queue = [];
        for (const { settle } of queue) settle.reject(new ChartPageLostError(reason));
    }

    private take(message: PageMessage): void {
        switch (message.kind) {
            case 'ready':
                // A page that is ready again has loaded again, and forgotten everything.
                if (this.state === 'ready') this.failSent('The chart page was loaded again');
                this.becomeReady();
                return;
            case 'reply':
            case 'refusal': {
                const waiting = this.sent.get(message.id);
                if (!waiting) {
                    this.host.fault(new Error(`The chart page answered request ${message.id}, which is not waiting for an answer`));
                    return;
                }
                this.sent.delete(message.id);
                this.timers.clear(waiting.timer);
                if (message.kind === 'refusal') {
                    waiting.settle.reject(new ChartPageError(message.error.name, message.error.message));
                    return;
                }
                try {
                    waiting.settle.resolve(message.result);
                } catch (error) {
                    waiting.settle.reject(asError(error));
                }
                return;
            }
            case 'event':
                this.host.event(message.type, message.data);
                return;
            case 'fault':
                this.host.fault(new ChartPageError(message.error.name, message.error.message));
        }
    }

    private becomeReady(): void {
        this.stopLoadTimer();
        this.state = 'ready';
        const queue = this.queue;
        this.queue = [];
        this.host.ready();
        for (const waiting of queue) this.transmit(waiting, BRIDGE_TIMING.replyMs);
    }

    private transmit(waiting: Waiting, replyMs: number): void {
        const { send } = this;
        if (!send) throw new Error('The bridge has no page to send to');
        this.sent.set(waiting.id, waiting);
        if (!this.paused) waiting.timer = this.startReplyTimer(waiting, replyMs);
        for (const frame of writeFrames(waiting.text, this.nextMessage++)) send(frame);
    }

    private startReplyTimer(waiting: Waiting, ms: number): unknown {
        return this.timers.set(() => this.host.stalled(`The chart page did not answer ${waiting.type} in ${ms / 1000} seconds`), ms);
    }

    private startLoadTimer(): void {
        this.loadTimer = this.timers.set(() => {
            this.loadTimer = null;
            this.host.stalled(`The chart page did not load in ${BRIDGE_TIMING.readyMs / 1000} seconds`);
        }, BRIDGE_TIMING.readyMs);
    }

    private stopLoadTimer(): void {
        this.timers.clear(this.loadTimer);
        this.loadTimer = null;
    }

    private failSent(reason: string): void {
        const sent = [...this.sent.values()];
        this.sent.clear();
        for (const { timer, settle, type } of sent) {
            this.timers.clear(timer);
            settle.reject(new ChartPageLostError(`${reason}, before it answered ${type}`));
        }
    }
}

export const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));
