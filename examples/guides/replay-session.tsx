import { parseReplaySession, restoreReplaySession, type PreparedStory, type ReplaySession } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Where the viewer left this story, if it was saved and still applies to it. */
function savedSession(prepared: PreparedStory, key: string): ReplaySession | undefined {
    const stored = localStorage.getItem(key);
    if (stored === null) return undefined;
    // Throws a ReplaySessionError naming the field when the stored value is not a session.
    const session = parseReplaySession(JSON.parse(stored));
    return restoreReplaySession(prepared, session).applies ? session : undefined;
}

/** A player that opens where the viewer left the story, and saves where it stands as it plays. */
export function ResumingPlayer({ prepared, storageKey }: { prepared: PreparedStory; storageKey: string }): ReactNode {
    const opening = savedSession(prepared, storageKey);
    return (
        <StoryPlayer
            story={prepared}
            theme={darkTheme}
            {...(opening ? { initialSession: opening } : {})}
            onSession={(session) => localStorage.setItem(storageKey, JSON.stringify(session))}
        />
    );
}
