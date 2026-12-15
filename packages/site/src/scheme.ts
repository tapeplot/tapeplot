import { darkTheme, lightTheme, type ChartTheme } from '@tapeplot/web';

/*
 * The page is dark unless the visitor's system asks for light, and its charts follow: the style sheet's colors are the
 * themes' own (`site.test.ts` checks them), so the page and the charts read as one thing.
 */

/** The media query of a light color scheme. */
export const LIGHT_SCHEME = '(prefers-color-scheme: light)';
/** The media query under which the story player takes its narrow layout; styles.css sizes its host at the same width. */
export const NARROW_SCREEN = '(max-width: 40rem)';

/** Whether the page matches `query` now. */
export function mediaMatches(query: string): boolean {
    return matchMedia(query).matches;
}

/** Calls `listener` whenever whether the page matches `query` changes; returns the function that stops it. */
export function onMediaChange(query: string, listener: () => void): () => void {
    const list = matchMedia(query);
    list.addEventListener('change', listener);
    return () => list.removeEventListener('change', listener);
}

/** The chart theme for the visitor's color scheme now. */
export function siteTheme(): Readonly<ChartTheme> {
    return mediaMatches(LIGHT_SCHEME) ? lightTheme : darkTheme;
}

/** Calls `listener` whenever the visitor's color scheme changes; returns the function that stops it. */
export function onSiteThemeChange(listener: () => void): () => void {
    return onMediaChange(LIGHT_SCHEME, listener);
}
