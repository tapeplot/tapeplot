import type { CanvasViewportHandle, ChartTheme } from '@tapeplot/web';
import { useLayoutEffect, useRef, useState } from 'react';
import { useViewport } from './hooks';

/** A chart drawn on a viewport it is given, such as a `StoryChart` or a `CompanionChart`. */
interface ViewportChart {
    setTheme(theme: ChartTheme): void;
    dispose(): void;
}

/**
 * Makes a chart for the viewport of the `<Chart>` it is used in, again when the viewport or `inputs` change, disposing
 * the one before; applies a change of theme in place. Returns the chart with the viewport it draws on while that is
 * still the `<Chart>`'s viewport and `inputs` are still those it was made with, else null: a chart made for a viewport
 * or inputs since replaced is disposed in this commit, so a render that changes them draws nothing until the chart
 * made for them is returned, in the same commit's layout phase, before anything is painted. A caller checks
 * `viewport.isDestroyed()` before drawing: a viewport its chart has just destroyed, while the new one is on its way, is
 * not drawn on.
 */
export function useViewportChart<TChart extends ViewportChart>(
    theme: ChartTheme,
    make: (viewport: CanvasViewportHandle, theme: ChartTheme) => TChart,
    inputs: readonly unknown[]
): { chart: TChart; viewport: CanvasViewportHandle } | null {
    const viewport = useViewport();
    const [made, setMade] = useState<{ chart: TChart; viewport: CanvasViewportHandle; inputs: readonly unknown[] } | null>(null);
    // The theme and maker a new chart starts with; a change of theme is applied in place below.
    const latest = useRef({ theme, make });
    latest.current = { theme, make };
    useLayoutEffect(() => {
        if (!viewport) return;
        const next = latest.current.make(viewport, latest.current.theme);
        setMade({ chart: next, viewport, inputs });
        return () => {
            next.dispose();
            setMade(null);
        };
        // The inputs are the caller's: a chart is made again when one changes.
    }, [viewport, ...inputs]);
    const chart = made && made.viewport === viewport && sameInputs(made.inputs, inputs) ? made.chart : null;
    useLayoutEffect(() => {
        chart?.setTheme(theme);
    }, [chart, theme]);
    return chart && viewport ? { chart, viewport } : null;
}

const sameInputs = (a: readonly unknown[], b: readonly unknown[]): boolean =>
    a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
