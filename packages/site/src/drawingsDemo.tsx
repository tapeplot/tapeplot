import { Chart, DrawingTools, MainPane, useChartEvent } from '@tapeplot/react';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { generateBars, seededRandom } from '../../../examples/getting-started/data';
import { markDrawn } from './chartHost';
import { useSiteTheme } from './useMedia';

/*
 * A chart of synthetic five-minute bars with the drawing rail at its left, the selected drawing's toolbar and the
 * callout editor. The chart keeps the drawings itself, so they last until the page is left.
 */

const FIVE_MINUTES = 300;
const BARS = generateBars(160, FIVE_MINUTES, seededRandom(3));

/** Marks the host drawn after the chart's first frame with bars in it. */
function DrawnReport({ host }: { host: HTMLElement }): null {
    useChartEvent('draw', (frame) => markDrawn(host, frame));
    return null;
}

function DrawingsChart({ host }: { host: HTMLElement }): ReactNode {
    const theme = useSiteTheme();
    return (
        <Chart
            theme={theme}
            barIntervalSeconds={FIVE_MINUTES}
            timeZone="America/New_York"
            bars={BARS}
            access={{ instrument: 'DEMO', interval: '5 minute' }}
            style={{ height: '100%' }}
        >
            <MainPane />
            <DrawingTools rail="left" shortcuts={{ t: 'trendLine', z: 'zone' }} />
            <DrawnReport host={host} />
        </Chart>
    );
}

/** Renders the chart and its drawing tools in `host`, replacing its text alternative. */
export function showDrawings(host: HTMLElement): void {
    host.replaceChildren();
    createRoot(host).render(
        <StrictMode>
            <DrawingsChart host={host} />
        </StrictMode>
    );
}
