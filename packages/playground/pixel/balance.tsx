import { mergeTimes } from '@tapeplot/core/internal';
import type { TimedValue, UnixSeconds } from '@tapeplot/core';
import { Chart, LineSeries, MainPane } from '@tapeplot/react';
import { AXIS_FONT_FAMILY, darkTheme, lightTheme, type CanvasViewportHandle } from '@tapeplot/web';
import { useEffect, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { sampledBalance } from '../fixtures/balances';
import { chartElement, markFailed, markReady } from './ready';

// Two balances recorded on different, irregular days, drawn through @tapeplot/react on a chart without
// bars: its slots are the days either balance has a point on. Each line joins across the days it has no
// point on, and shows its last value in a tag titled with its name, with a dot on the crosshair's day;
// six empty days after the last leave room for the titles.
// ?theme=light switches theme.

declare global {
    interface Window {
        /** The slots and points the page draws, for the browser tests. */
        tapeplotBalance?: { times: UnixSeconds[]; cash: TimedValue[]; margin: TimedValue[] };
    }
}

const light = new URLSearchParams(location.search).get('theme') === 'light';
const theme = light ? lightTheme : darkTheme;
/** A color the theme has no token for, as on the other pages. */
const blue = light ? '#2F6FD0' : '#5B9BF0';

const cash = sampledBalance(180, 31, 25_000, 0.35, 0.0008);
const margin = sampledBalance(180, 47, 18_000, 0.2, -0.0004);
const times = mergeTimes([cash, margin]);
/** Empty days after the last, so the titled tags sit beside the lines' ends rather than over them. */
const BEHAVIOR = { rightMargin: 6 };

function publish(viewport: CanvasViewportHandle | null): void {
    window.tapeplotViewport = viewport ?? undefined;
}

function App(): ReactNode {
    useEffect(() => {
        document.body.style.background = theme.bg;
    }, []);
    return (
        <Chart
            theme={theme}
            barIntervalSeconds={86_400}
            timeZone="UTC"
            fontFamily={AXIS_FONT_FAMILY}
            times={times}
            behavior={BEHAVIOR}
            viewportRef={publish}
            style={{ width: '100%', height: '100%' }}
        >
            <MainPane scale={{ decimals: 0 }}>
                <LineSeries
                    style={{
                        color: theme.accent,
                        width: 2,
                        gaps: 'join',
                        lastValue: { tag: true, line: true, title: 'Cash' },
                        crosshairDot: { radius: 3 }
                    }}
                    points={cash}
                />
                <LineSeries
                    style={{ color: blue, width: 2, gaps: 'join', lastValue: { tag: true, title: 'Margin' }, crosshairDot: { radius: 3 } }}
                    points={margin}
                />
            </MainPane>
        </Chart>
    );
}

try {
    window.tapeplotBalance = { times, cash, margin };
    const root = createRoot(chartElement());
    flushSync(() => root.render(<App />));
    if (!window.tapeplotViewport) throw new Error('The React chart did not make its viewport');
    await markReady();
} catch (error) {
    markFailed(error);
}
