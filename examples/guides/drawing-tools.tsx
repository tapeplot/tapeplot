import { EMPTY_DRAWING_DOCUMENT, type Bar, type DrawingDocument } from '@tapeplot/core';
import { Chart, DrawingTools, MainPane } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';

/**
 * The drawing rail at the chart's left, the selected drawing's toolbar and the callout editor, with the document in the
 * app's state: each change is proposed to `onDocumentChange` and drawn once it comes back as `document`.
 */
export function ChartWithDrawings({ bars, saved }: { bars: readonly Bar[]; saved?: DrawingDocument }): ReactNode {
    const [document, setDocument] = useState<DrawingDocument>(saved ?? EMPTY_DRAWING_DOCUMENT);
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={bars} style={{ height: 480 }}>
            <MainPane />
            <DrawingTools document={document} onDocumentChange={setDocument} shortcuts={{ t: 'trendLine', h: 'horizontalLine' }} />
        </Chart>
    );
}
