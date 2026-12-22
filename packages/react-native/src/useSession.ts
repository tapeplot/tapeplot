import { useEffect, useState, useSyncExternalStore } from 'react';
import { TapeplotSession, type TapeplotSnapshot } from './session';

/**
 * A chart session of the component's own, ended when the component is gone. Give it to a `TapeplotCanvas`, which loads its
 * page at once: with one mounted early and nothing open, the first chart opens in an instant.
 */
export function useTapeplotSession(): TapeplotSession {
    return useOwnSession(undefined);
}

/** The session given, or one of the component's own. */
export function useOwnSession(given: TapeplotSession | undefined): TapeplotSession {
    // Made even beside a session that is given, as it costs nothing until a canvas shows it, and the given one may go.
    const [own, setOwn] = useState(() => new TapeplotSession());
    useEffect(() => {
        if (given) return undefined;
        if (own.isDisposed) {
            // It ended while React kept the component but did not show it.
            setOwn(new TapeplotSession());
            return undefined;
        }
        own.retain();
        return () => own.release();
    }, [given, own]);
    return given ?? own;
}

/** What a session is doing and showing, kept up to date. */
export function useTapeplotSnapshot(session: TapeplotSession): TapeplotSnapshot {
    return useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
}
