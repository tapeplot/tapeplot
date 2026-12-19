import type { Bar, DrawingDocument } from '@tapeplot/core';
import { Chart, DrawingManager, DrawingTools, LineSeries, MainPane, Pane } from '@tapeplot/react';
import { darkTheme, type CanvasViewportHandle } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';

/** The panel sits beside the chart, or wraps below it on a narrow screen. */
export function ChartWithManager({
    bars,
    rsi,
    saved
}: {
    bars: readonly Bar[];
    rsi: readonly number[];
    saved?: DrawingDocument;
}): ReactNode {
    const [viewport, setViewport] = useState<CanvasViewportHandle | null>(null);
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Chart
                viewportRef={setViewport}
                theme={darkTheme}
                bars={bars}
                barIntervalSeconds={60}
                timeZone="UTC"
                style={{ flex: '2 1 480px', minWidth: 0, height: 400 }}
            >
                <MainPane />
                <Pane id="rsi" weight={0.3} scale={{ range: { min: 0, max: 100 } }}>
                    <LineSeries values={rsi} style={{ name: 'RSI 14', color: '#B18CF2', width: 1.5 }} />
                </Pane>
                <DrawingTools {...(saved ? { defaultDocument: saved } : {})} />
            </Chart>
            <DrawingManager drawings={viewport?.drawings ?? null} theme={darkTheme} style={{ flex: '1 1 320px', maxHeight: 400 }} />
        </div>
    );
}
