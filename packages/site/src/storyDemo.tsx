import { StoryPlayer, type StoryPlayerProps } from '@tapeplot/react';
import { createCanvasViewport, type CanvasViewportHandle, type CanvasViewportOptions } from '@tapeplot/web';
import { StrictMode, useCallback, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { reportDrawn } from './chartHost';
import { siteStory } from './siteStory';
import { NARROW_SCREEN } from './scheme';
import { useMedia, useSiteTheme } from './useMedia';

/*
 * The trade story in the library's own player. It waits for the visitor to press play (no `autoPlay`), and its clock
 * follows the page's `prefers-reduced-motion` (no `reducedMotion` given): under reduced motion it plays a chapter at a
 * time and the camera does not glide. On a narrow screen it takes the embedded layout, which keeps its controls on one
 * line down to a phone's width, at the size its host is given (styles.css); the full layout's chapter chips need more.
 */

const STORY = siteStory();
/** The player on a narrow screen: the embedded layout, filling its host. */
const NARROW_LAYOUT: Pick<StoryPlayerProps, 'layout' | 'style'> = { layout: 'embedded', style: { width: '100%', height: '100%' } };

function SiteStoryPlayer({ host }: { host: HTMLElement }): ReactNode {
    const theme = useSiteTheme();
    const narrow = useMedia(NARROW_SCREEN);
    const createViewport = useCallback(
        (options: CanvasViewportOptions): CanvasViewportHandle => {
            const viewport = createCanvasViewport(options);
            reportDrawn(host, viewport);
            return viewport;
        },
        [host]
    );
    return <StoryPlayer story={STORY} theme={theme} createViewport={createViewport} {...(narrow ? NARROW_LAYOUT : {})} />;
}

/** Renders the player in `host`, replacing its text alternative. */
export function showStory(host: HTMLElement): void {
    host.replaceChildren();
    createRoot(host).render(
        <StrictMode>
            <SiteStoryPlayer host={host} />
        </StrictMode>
    );
}
