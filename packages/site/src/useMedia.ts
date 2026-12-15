import type { ChartTheme } from '@tapeplot/web';
import { useCallback, useSyncExternalStore } from 'react';
import { mediaMatches, onMediaChange, onSiteThemeChange, siteTheme } from './scheme';

/** The chart theme for the visitor's color scheme, re-rendering the component when it changes. */
export function useSiteTheme(): Readonly<ChartTheme> {
    return useSyncExternalStore(onSiteThemeChange, siteTheme);
}

/** Whether the page matches the media `query`, re-rendering the component when that changes. */
export function useMedia(query: string): boolean {
    const subscribe = useCallback((listener: () => void) => onMediaChange(query, listener), [query]);
    return useSyncExternalStore(subscribe, () => mediaMatches(query));
}
