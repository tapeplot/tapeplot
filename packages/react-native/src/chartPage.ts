import type { ChartTheme } from '@tapeplot/web';

/*
 * What the package's build puts in from the other packages (scripts/nativePage.ts): the chart page, a whole HTML document
 * with @tapeplot/web in it, and the library's two themes, whose colors the native controls take. Neither is checked in, as
 * both follow the sources. The build puts each in the place of its name below, and refuses to go on if either name is not there once.
 */

const BUILT = { page: '__TAPEPLOT_CHART_PAGE__', themes: '__TAPEPLOT_CHART_THEMES__' };

/** The chart page's document. Throws when the package has not been built. */
export function chartPageHtml(): string {
    const { page } = BUILT;
    if (!page.startsWith('<!doctype html>'))
        throw new Error('@tapeplot/react-native has no chart page: it runs from its build, not from its sources');
    return page;
}

let themes: Readonly<Record<'dark' | 'light', ChartTheme>> | null = null;

/** One of the library's own themes. */
export function namedTheme(name: 'dark' | 'light'): ChartTheme {
    themes ??= JSON.parse(BUILT.themes) as Record<'dark' | 'light', ChartTheme>;
    return themes[name];
}
