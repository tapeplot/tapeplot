import type { PlayMs, Unsubscribe } from './types';

/** What changed on a clock: it started or stopped playing, it was moved, or its speed changed. */
export type ReplayClockChange = 'play' | 'pause' | 'seek' | 'speed' | 'end';

/**
 * Play time for a replay, as a pure function of the time now, which the caller passes in. Nothing here runs by itself:
 * a driver (`ReplayDriver` in the web package) asks for the time on each animation frame, and a video export asks for
 * any time it likes. Several replays can share one clock, so charts of one story move together.
 *
 * Times are milliseconds of play from 0 to `duration`. While playing, play time runs at `speed` times the time passed;
 * it stops at `duration`, where `settle` ends the play.
 */
export class ReplayClock {
    /** The play time it ends at: the storyboard's length. */
    readonly duration: PlayMs;
    #playing = false;
    #speed = 1;
    /** Play time at `#anchor`, the time now when the clock last started, moved or changed speed. */
    #base = 0;
    #anchor = 0;
    readonly #listeners = new Set<(change: ReplayClockChange) => void>();

    constructor(duration: PlayMs, start: PlayMs = 0) {
        if (!(duration >= 0 && duration < Infinity)) throw new Error(`A replay clock needs a duration of 0 ms or more, got ${duration}`);
        this.duration = duration;
        this.#base = this.#clamp(start);
    }

    get playing(): boolean {
        return this.#playing;
    }

    get speed(): number {
        return this.#speed;
    }

    /** Play time at `now`. */
    time(now: number): PlayMs {
        if (!this.#playing) return this.#base;
        return this.#clamp(this.#base + (now - this.#anchor) * this.#speed);
    }

    /** Starts playing from where it is, or from the start when it stands at the end. */
    play(now: number): void {
        if (this.#playing) return;
        if (this.#base >= this.duration) this.#base = 0;
        this.#anchor = now;
        this.#playing = true;
        this.#emit('play');
    }

    pause(now: number): void {
        if (!this.#playing) return;
        this.#base = this.time(now);
        this.#playing = false;
        this.#emit('pause');
    }

    /** Moves to `playMs` (clamped to the clock), playing on from there if it was playing. */
    seek(playMs: PlayMs, now: number): void {
        this.#base = this.#clamp(playMs);
        this.#anchor = now;
        this.#emit('seek');
    }

    setSpeed(speed: number, now: number): void {
        if (!(speed > 0 && speed < Infinity)) throw new Error(`A replay's speed must be a positive number, got ${speed}`);
        this.#base = this.time(now);
        this.#anchor = now;
        this.#speed = speed;
        this.#emit('speed');
    }

    /** Ends the play once it has reached the end. Returns the play time at `now`. */
    settle(now: number): PlayMs {
        const time = this.time(now);
        if (this.#playing && time >= this.duration) {
            this.#base = this.duration;
            this.#playing = false;
            this.#emit('end');
        }
        return time;
    }

    /** Hears every change that is not the passing of time. */
    subscribe(listener: (change: ReplayClockChange) => void): Unsubscribe {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    #emit(change: ReplayClockChange): void {
        for (const listener of [...this.#listeners]) listener(change);
    }

    #clamp(ms: PlayMs): PlayMs {
        if (Number.isNaN(ms)) throw new Error('A replay time must be a number of milliseconds, got NaN');
        return Math.min(Math.max(ms, 0), this.duration);
    }
}
