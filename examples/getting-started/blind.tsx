import type { StoryCall, TradeStory } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/**
 * The story as a quiz: it plays up to the moment the trade was decided with nothing of the trade on screen, then asks
 * "Your call" with Long, Short and Pass. After the call it plays on as an ordinary replay with the call beside the
 * result. The whole story is on the viewer's device, so this is a courtesy to the viewer, not a secret.
 */
export function BlindReplay({ story, onCall }: { story: TradeStory; onCall: (call: StoryCall | null) => void }): ReactNode {
    return <StoryPlayer story={story} theme={darkTheme} blind onCall={onCall} style={{ width: 960, height: 600 }} />;
}
