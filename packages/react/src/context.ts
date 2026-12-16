import type { ChartEditor } from '@tapeplot/core';
import type { ChartTheme } from '@tapeplot/web';
import { createContext, use } from 'react';
import type { ChartController, PaneController } from './controllers';
import type { LinkGroup } from './link';

export const ChartContext = createContext<ChartController | null>(null);
export const PaneContext = createContext<PaneController | null>(null);
export const LinkContext = createContext<LinkGroup | null>(null);
/** The editor of the `<EditorChart>` a component is in; null in a `<Chart>` and outside a chart. */
export const EditorContext = createContext<ChartEditor | null>(null);

/**
 * What the chart's own HTML (chips and the readout tape) needs of the chart's props, as the chart last rendered them,
 * so a change of theme reaches them in the same render.
 */
interface ChartLook {
    theme: ChartTheme;
    /** The chart's font family, which its chips and tape are set in. */
    fontFamily: string;
    /** The zone and bar length the tape writes times in, as the crosshair's time chip does. */
    timeZone: string;
    barIntervalSeconds: number;
}

export const ChartLookContext = createContext<ChartLook | null>(null);

/** The chart's look, for a component inside a `<Chart>`. Throws, naming the component, outside one. */
export function useChartLook(user: string): ChartLook {
    const options = use(ChartLookContext);
    if (!options) throw new Error(`${user} must be inside a <Chart>`);
    return options;
}

/** The chart a component is in. Throws, naming the component, outside a `<Chart>`. */
export function useChartController(user: string): ChartController {
    const chart = use(ChartContext);
    if (!chart) throw new Error(`${user} must be inside a <Chart>`);
    return chart;
}

/** The pane a component is in. Throws, naming the component, outside a `<MainPane>` or `<Pane>`. */
export function usePaneController(user: string): PaneController {
    const pane = use(PaneContext);
    if (!pane) throw new Error(`${user} must be inside a <MainPane> or a <Pane>`);
    return pane;
}

/** Throws, naming the component, inside an `<EditorChart>`, for what its editor holds instead. */
export function useNoEditor(user: string, instead: string): void {
    if (use(EditorContext)) throw new Error(`${user} cannot be inside an <EditorChart>: ${instead}`);
}
