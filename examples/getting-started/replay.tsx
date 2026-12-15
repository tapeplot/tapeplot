import type { TradeStory } from '@tapeplot/core';
import { StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/**
 * The story played bar by bar, never showing what was not yet known at the moment on screen: the result above the
 * chart, the chapter's caption under it, and play, pause, chapter chips, a slider and the clock. Space plays and
 * pauses; the arrow keys step.
 */
export function TradeReplay({ story }: { story: TradeStory }): ReactNode {
    return <StoryPlayer story={story} theme={darkTheme} autoPlay style={{ width: 960, height: 600 }} />;
}
