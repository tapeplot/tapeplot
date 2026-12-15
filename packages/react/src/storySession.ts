import { replaySession, type PreparedStory, type ReplayClock, type ReplaySession } from '@tapeplot/core';
import { useEffect, useRef } from 'react';

/** While playing, the session is reported at most this often, so a page closed mid-play loses at most this much. */
export const SESSION_REPORT_MS = 2000;

const sameSession = (a: ReplaySession, b: ReplaySession | null): boolean => b !== null && a.time === b.time && a.speed === b.speed;

/**
 * Reports the replay session (`replaySession`) to `onSession` when it changes:
 *
 * - at once when the replay comes to rest or is changed by anything but time passing: paused, ended, sought, stepped,
 *   or its speed changed (a seek on `clock` while it plays counts as a change; with a controlled time there is no clock,
 *   and a change of time while playing counts as time passing);
 * - while it plays, at most every `SESSION_REPORT_MS`;
 * - when the player leaves, and on the page's `pagehide`, if it changed since the last report.
 *
 * The session the player opens on is not reported. Nothing is worked out while playing between reports. A story's
 * sessions go only to the `onSession` given with that story: when the host gives another story and another callback
 * in one render, the last session of the story before goes to the callback before. `state` must be the play time of
 * `prepared`, never one left from the story before (the player passes `onSession` only once its clock is the story's).
 */
export function useSessionReports(
    prepared: PreparedStory,
    state: { time: number; playing: boolean; speed: number },
    clock: ReplayClock | null,
    onSession: ((session: ReplaySession) => void) | undefined
): void {
    const { time, playing, speed } = state;
    const active = onSession !== undefined;
    // The callback for the story reported. Changed after this commit's cleanups have run, which report the story before
    // to the callback given with it: effects' cleanups all run before any effect of the commit.
    const report = useRef(onSession);
    useEffect(() => {
        report.current = onSession;
    });
    /** The last session reported, or the one the player opened on; and when. */
    const last = useRef<{ session: ReplaySession | null; at: number }>({ session: null, at: 0 });
    /** The play time and speed shown last, for the report when the player leaves. */
    const shown = useRef({ time, speed });
    /** Whether the clock was sought since the last report. */
    const sought = useRef(false);

    useEffect(() => {
        if (!clock || !active) return;
        return clock.subscribe((change) => {
            if (change === 'seek') sought.current = true;
        });
    }, [clock, active]);

    useEffect(() => {
        if (!active) return;
        shown.current.time = time;
        shown.current.speed = speed;
        const previous = last.current;
        const now = Date.now();
        if (previous.session === null) {
            last.current = { session: replaySession(prepared, time, speed), at: now };
            return;
        }
        const changed = !playing || speed !== previous.session.speed || sought.current;
        if (!changed && now - previous.at < SESSION_REPORT_MS) return;
        sought.current = false;
        const session = replaySession(prepared, time, speed);
        if (sameSession(session, previous.session)) return;
        last.current = { session, at: now };
        report.current?.(session);
    }, [prepared, time, playing, speed, active]);

    // On leaving (or for another story) and on pagehide: the session shown last, if not reported yet.
    useEffect(() => {
        if (!active) return;
        const flush = (): void => {
            const session = replaySession(prepared, shown.current.time, shown.current.speed);
            if (sameSession(session, last.current.session)) return;
            last.current = { session, at: Date.now() };
            report.current?.(session);
        };
        const page = typeof window === 'undefined' ? null : window;
        page?.addEventListener('pagehide', flush);
        return () => {
            page?.removeEventListener('pagehide', flush);
            flush();
            // Another story starts over: its first session is the one it opens on, not reported.
            last.current = { session: null, at: 0 };
        };
    }, [prepared, active]);
}
