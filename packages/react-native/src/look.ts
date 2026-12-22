import type { ChartTheme } from '@tapeplot/web';
import { useColorScheme } from 'react-native';
import { namedTheme } from './chartPage';

/** The colors a chart and the controls around it wear: one of the library's themes by name, `system` for the one the device is set to, or your own. */
export type ThemeChoice = 'dark' | 'light' | 'system' | ChartTheme;

/** The theme chosen, following the device's setting for `system`. */
export function useChartTheme(choice: ThemeChoice = 'system'): ChartTheme {
    const scheme = useColorScheme();
    if (typeof choice !== 'string') return choice;
    if (choice !== 'system') return namedTheme(choice);
    return namedTheme(scheme === 'light' ? 'light' : 'dark');
}
