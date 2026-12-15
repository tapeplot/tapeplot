import { ReplayClock, type PlayMs, type Unsubscribe } from '@tapeplot/core';

/** What the driver needs of the page. Tests give their own; a page uses its own window. */
export interface ReplayDriverHost {
    /** The time now in milliseconds, on the same clock as the frame callbacks. */
    now(): number;
    requestFrame(callback: () => void): number;
    cancelFrame(handle: number): void;
    /** The document whose visibility stops and resumes play; null where there is none. */
    document: VisibilitySource | null;
    /** The page's `prefers-reduced-motion: reduce` query; null where there is none. */
    reducedMotionQuery: MotionQuery | null;
}

/** The part of a document the driver listens to. */
export interface VisibilitySource {
    readonly visibilityState: DocumentVisibilityState;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/** The part of a media query list the driver reads. */
export interface MotionQuery {
    readonly matches: boolean;
    addEventListener(type: 'change', listener: () => void): void;
    removeEventListener(type: 'change', listener: () => void): void;
}

/** One frame of play, as the driver reports it. */
export interface ReplayFrameTime {
    /** The play time to draw. While playing with reduced motion it is the time the chapter playing ends. */
    time: PlayMs;
    playing: boolean;
    /** Whether motion is reduced: by the page's preference, or as the host set it. */
    reducedMotion: boolean;
}

/** Options of a `ReplayDriver`. */
export interface ReplayDriverOptions {
    /**
     * Where play moves to when motion is reduced: the time a play time's chapter reaches its end (`ReplayTimeline.timeOf`
     * of its `positionAt(playMs, true)`). While playing with reduced motion the driver reports that time instead of the time
     * itself, so the replay goes from one chapter's end to the next and no bar is seen growing; pausing then keeps the
     * frame on screen. Without it, reduced motion changes nothing.
     */
    chapterEnd?: (playMs: PlayMs) => PlayMs;
    /** Overrides the page's preference: true or false, or null (the default) to follow the page. */
    reducedMotion?: boolean | null;
    host?: Partial<ReplayDriverHost>;
}

function pageHost(): ReplayDriverHost {
    return {
        now: () => performance.now(),
        requestFrame: (callback) => requestAnimationFrame(callback),
        cancelFrame: (handle) => cancelAnimationFrame(handle),
        document: typeof document === 'undefined' ? null : document,
        reducedMotionQuery: typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    };
}

/**
 * Plays a `ReplayClock` on the page's animation frames. It asks for a frame only while the clock plays and the page is
 * visible, and asks for none at all otherwise: a hidden tab pauses play, which resumes when the tab is shown again. With
 * reduced motion (the page's `prefers-reduced-motion`, or the host's override) play moves from chapter end to chapter end
 * (see `chapterEnd`). Listeners hear every frame drawn while playing, and one frame for each change to the clock.
 *
 * Several charts share one clock by sharing one driver: each subscribes and draws the play time it is given. After
 * `dispose` no frame is scheduled and nothing is listened to.
 */
export class ReplayDriver {
    readonly clock: ReplayClock;
    readonly #host: ReplayDriverHost;
    readonly #chapterEnd: ((time: number) => number) | null;
    readonly #listeners = new Set<(frame: ReplayFrameTime) => void>();
    readonly #stops: Unsubscribe[] = [];
    #override: boolean | null;
    #frame: number | null = null;
    /** Whether play was paused because the page was hidden, and so resumes when it is shown. */
    #pausedHidden = false;
    #disposed = false;

    constructor(clock: ReplayClock, options: ReplayDriverOptions = {}) {
        this.clock = clock;
        this.#host = { ...pageHost(), ...options.host };
        this.#chapterEnd = options.chapterEnd ?? null;
        this.#override = options.reducedMotion ?? null;
        this.#stops.push(clock.subscribe(() => this.#changed()));
        const { document: page, reducedMotionQuery: query } = this.#host;
        if (page) {
            const visibility = (): void => this.#visibilityChanged();
            page.addEventListener('visibilitychange', visibility);
            this.#stops.push(() => page.removeEventListener('visibilitychange', visibility));
        }
        if (query) {
            const motion = (): void => this.#emit();
            query.addEventListener('change', motion);
            this.#stops.push(() => query.removeEventListener('change', motion));
        }
    }

    /** Whether motion is reduced now. */
    get reducedMotion(): boolean {
        return this.#override ?? this.#host.reducedMotionQuery?.matches ?? false;
    }

    /** Whether an animation frame is scheduled. */
    get scheduled(): boolean {
        return this.#frame !== null;
    }

    get disposed(): boolean {
        return this.#disposed;
    }

    /** The frame to draw now. */
    current(): ReplayFrameTime {
        const time = this.clock.time(this.#host.now());
        const playing = this.clock.playing;
        const reducedMotion = this.reducedMotion;
        return { time: playing && reducedMotion && this.#chapterEnd ? this.#chapterEnd(time) : time, playing, reducedMotion };
    }

    /** Hears each frame; returns the function that stops listening. */
    subscribe(listener: (frame: ReplayFrameTime) => void): Unsubscribe {
        this.#assertAlive();
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    play(): void {
        this.#assertAlive();
        this.#pausedHidden = false;
        this.clock.play(this.#host.now());
    }

    /** Pauses, keeping the frame on screen: with reduced motion, at the end of the chapter it was showing. */
    pause(): void {
        this.#assertAlive();
        const shown = this.current().time;
        this.#pausedHidden = false;
        this.clock.pause(this.#host.now());
        if (this.clock.time(this.#host.now()) !== shown) this.clock.seek(shown, this.#host.now());
    }

    toggle(): void {
        if (this.clock.playing) this.pause();
        else this.play();
    }

    seek(playMs: PlayMs): void {
        this.#assertAlive();
        this.clock.seek(playMs, this.#host.now());
    }

    setSpeed(speed: number): void {
        this.#assertAlive();
        this.clock.setSpeed(speed, this.#host.now());
    }

    /** Overrides the page's reduced-motion preference, or with null follows it again. */
    setReducedMotion(reduced: boolean | null): void {
        this.#assertAlive();
        if (this.#override === reduced) return;
        this.#override = reduced;
        this.#emit();
    }

    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        this.#cancel();
        for (const stop of this.#stops) stop();
        this.#stops.length = 0;
        this.#listeners.clear();
    }

    #changed(): void {
        if (this.#disposed) return;
        this.#emit();
        if (this.clock.playing) this.#schedule();
        else this.#cancel();
    }

    #visibilityChanged(): void {
        const hidden = this.#host.document?.visibilityState === 'hidden';
        if (hidden && this.clock.playing) {
            this.clock.pause(this.#host.now());
            this.#pausedHidden = true;
        } else if (!hidden && this.#pausedHidden) {
            this.#pausedHidden = false;
            this.clock.play(this.#host.now());
        }
    }

    #schedule(): void {
        if (this.#frame !== null || this.#host.document?.visibilityState === 'hidden') return;
        this.#frame = this.#host.requestFrame(() => this.#tick());
    }

    #cancel(): void {
        if (this.#frame === null) return;
        this.#host.cancelFrame(this.#frame);
        this.#frame = null;
    }

    #tick(): void {
        this.#frame = null;
        if (this.#disposed) return;
        // Reaching the end stops the clock, which reports it, and that frame is drawn by the change.
        const playingBefore = this.clock.playing;
        this.clock.settle(this.#host.now());
        if (!playingBefore || !this.clock.playing) return;
        this.#emit();
        this.#schedule();
    }

    #emit(): void {
        const frame = this.current();
        for (const listener of [...this.#listeners]) listener(frame);
    }

    #assertAlive(): void {
        if (this.#disposed) throw new Error('This replay driver has been disposed');
    }
}
