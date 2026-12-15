import { describe, expect, test } from 'bun:test';
import type { UnixSeconds } from '@tapeplot/core';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import {
    BarFeed,
    Chart,
    DRAWING_CONTROLS_STYLE,
    DrawingTools,
    Level,
    LineSeries,
    LinkedCharts,
    MainPane,
    Pane,
    PaneScene,
    RangeSeries,
    useCrosshair,
    usePaneIndex,
    usePanePoint,
    useViewport,
    useVisibleRange,
    ValueFeed
} from '../../src/index';

// Run without the DOM preload, as a server renders.

function Readers(): ReactNode {
    const crosshair = useCrosshair();
    const range = useVisibleRange();
    const viewport = useViewport();
    return <output>{`${crosshair === null} ${range === null} ${viewport === null}`}</output>;
}

function PaneReaders(): ReactNode {
    const point = usePanePoint(1_700_000_000 as UnixSeconds, 100);
    const index = usePaneIndex();
    return <output>{`${point === null} ${index === null}`}</output>;
}

describe('server rendering', () => {
    test('a whole chart renders to HTML with no page, canvas or viewport', () => {
        expect(typeof window).toBe('undefined');
        expect(typeof document).toBe('undefined');
        const html = renderToString(
            <LinkedCharts visibleRange>
                <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="UTC" bars={new BarFeed()} style={{ height: 400 }}>
                    <MainPane>
                        <RangeSeries style={{ fill: '#222222' }} values={{ first: [1], second: [2] }} />
                        <LineSeries style={{ color: '#ff0000', width: 1 }} values={new ValueFeed([1, 2])} />
                        <Level price={100} color="#888888" style="dashed" />
                        <PaneScene scene={null} />
                        <PaneReaders />
                    </MainPane>
                    <Pane weight={0.3}>
                        <LineSeries style={{ color: '#00ff00', width: 1 }} points={[]} />
                    </Pane>
                    <Readers />
                </Chart>
            </LinkedCharts>
        );
        expect(html).toContain('true true true');
        expect(html).toContain('true true');
        expect(html).toContain('height:400px');
        // A pane's box stays hidden until the chart has measured it in the browser.
        expect(html).toContain('display:none');
    });
});

describe("the drawing controls' style sheet", () => {
    test('is one style element with no nonce, whose text is DRAWING_CONTROLS_STYLE', () => {
        const html = renderToString(
            <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="UTC" bars={new BarFeed()}>
                <MainPane />
                <DrawingTools />
            </Chart>
        );
        const styles = [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)].map((match) => [match[1], match[2]]);
        expect(styles).toEqual([[' data-precedence="default" data-href="tapeplot-drawing-controls"', DRAWING_CONTROLS_STYLE]]);
    });
});
