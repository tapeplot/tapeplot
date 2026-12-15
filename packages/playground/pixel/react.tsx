import type { UnixSeconds } from '@tapeplot/core';
import { Chart, HistogramSeries, Level, LineSeries, MainPane, Pane, RangeSeries, useCrosshair, usePanePoint } from '@tapeplot/react';
import { AXIS_FONT_FAMILY, darkTheme, lightTheme, withAlpha, type CanvasViewportHandle } from '@tapeplot/web';
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { bollingerBands, exponentialAverage, movingAverageConvergence, relativeStrength, simpleAverage } from '../fixtures/demoIndicators';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// The picture panes.html draws, built with @tapeplot/react components instead of calls on a viewport:
// candles with two moving averages and a Bollinger band, then volume, RSI and MACD panes. It must match
// the panes-day baseline pixel for pixel. ?theme=light starts in the light theme; ?legend=on adds a
// legend that follows the crosshair; ?overlay=on adds an HTML marker pinned to a bar's close in the
// main pane. window.tapeplotReact changes the page through React state, as an application using the bindings would.

/** What the browser tests change on the page; each change is rendered before the call returns. */
export interface ReactPageControls {
    setLight(light: boolean): void;
    show(part: 'sma' | 'volume', shown: boolean): void;
    /** Puts the MACD pane above the RSI pane, or back below it, by reordering keyed components. */
    setMacdFirst(first: boolean): void;
}

declare global {
    interface Window {
        tapeplotReact?: ReactPageControls;
        /** The values the page draws, for checking what its legend shows. */
        tapeplotSeries?: { sma: number[]; rsi: number[] };
        /** The time and price the overlay marker is pinned to. */
        tapeplotMarker?: { time: UnixSeconds; price: number };
    }
}

/** The bar the overlay marker is pinned to. */
const MARKER_BAR = 200;

const query = new URLSearchParams(location.search);
const bars = syntheticBars(390);
const closes = bars.map((bar) => bar.close);
const sma = simpleAverage(closes, 20);
const ema = exponentialAverage(closes, 50);
const bollinger = bollingerBands(closes, 20, 2);
const band = { first: bollinger.upper, second: bollinger.lower };
const volume = bars.map((bar) => bar.volume);
const rsi = relativeStrength(closes, 14);
const macd = movingAverageConvergence(closes, 12, 26, 9);
const markerBar = bars[MARKER_BAR];

function Legend(): ReactNode {
    const crosshair = useCrosshair();
    if (!crosshair) return <output id="legend" style={LEGEND} />;
    const average = sma[crosshair.index];
    return (
        <output
            id="legend"
            style={LEGEND}
            data-index={crosshair.index}
            data-time={crosshair.time}
            data-pane={crosshair.pane}
            data-price={crosshair.price ?? ''}
        >
            SMA {average === undefined ? '' : average.toFixed(2)}
        </output>
    );
}

const LEGEND = { position: 'absolute', top: 4, left: 8, font: '12px sans-serif', color: '#ffffff' } as const;

function Marker({ time, price }: { time: UnixSeconds; price: number }): ReactNode {
    const point = usePanePoint(time, price);
    if (!point) return null;
    return (
        <div
            id="marker"
            data-x={point.x}
            data-y={point.y}
            style={{ position: 'absolute', left: point.x - 3, top: point.y - 3, width: 6, height: 6, background: '#ff00ff' }}
        />
    );
}

function publish(viewport: CanvasViewportHandle | null): void {
    window.tapeplotViewport = viewport ?? undefined;
}

function App({ legend, overlay }: { legend: boolean; overlay: boolean }): ReactNode {
    const [light, setLight] = useState(query.get('theme') === 'light');
    const [shown, setShown] = useState({ sma: true, volume: true });
    const [macdFirst, setMacdFirst] = useState(false);
    const theme = light ? lightTheme : darkTheme;
    /** Line colors the theme has no token for, as on panes.html. */
    const blue = light ? '#2F6FD0' : '#5B9BF0';
    const violet = light ? '#7B4FC9' : '#B18CF2';
    const bandEdge = { color: withAlpha(blue, 0.45), width: 1 };

    useEffect(() => {
        document.body.style.background = theme.bg;
    }, [theme]);
    useEffect(() => {
        window.tapeplotReact = {
            setLight: (next) => flushSync(() => setLight(next)),
            show: (part, next) => flushSync(() => setShown((current) => ({ ...current, [part]: next }))),
            setMacdFirst: (next) => flushSync(() => setMacdFirst(next))
        };
    }, []);

    const lower = [
        <Pane key="rsi" weight={0.26} scale={{ range: { min: 0, max: 100 }, decimals: 0 }}>
            <Level price={30} color={theme.muted} style="dashed" axisLabel />
            <Level price={70} color={theme.muted} style="dashed" axisLabel />
            <LineSeries style={{ color: violet, width: 1.5 }} values={rsi} />
        </Pane>,
        <Pane key="macd" weight={0.26}>
            <HistogramSeries
                style={{ colors: { by: 'sign', above: withAlpha(theme.pos, 0.6), below: withAlpha(theme.neg, 0.6) } }}
                values={macd.histogram}
            />
            <LineSeries style={{ color: blue, width: 1.5 }} values={macd.macd} />
            <LineSeries style={{ color: theme.accent, width: 1.5 }} values={macd.signal} />
        </Pane>
    ];
    return (
        <Chart
            theme={theme}
            barIntervalSeconds={60}
            timeZone="America/New_York"
            fontFamily={AXIS_FONT_FAMILY}
            bars={bars}
            viewportRef={publish}
            style={{ width: '100%', height: '100%' }}
        >
            <MainPane>
                <RangeSeries style={{ fill: withAlpha(blue, 0.08), firstLine: bandEdge, secondLine: bandEdge }} values={band} />
                {shown.sma && <LineSeries style={{ color: theme.accent, width: 1.5 }} values={sma} />}
                <LineSeries style={{ color: violet, width: 1.5 }} values={ema} />
                {overlay && markerBar && <Marker time={markerBar.time} price={markerBar.close} />}
            </MainPane>
            {shown.volume && (
                <Pane weight={0.22} scale={{ decimals: 0 }}>
                    <HistogramSeries
                        style={{ colors: { by: 'barDirection', up: withAlpha(theme.up, 0.55), down: withAlpha(theme.down, 0.55) } }}
                        values={volume}
                    />
                </Pane>
            )}
            {macdFirst ? [...lower].reverse() : lower}
            {legend && <Legend />}
        </Chart>
    );
}

try {
    if (!markerBar) throw new Error(`The page needs at least ${MARKER_BAR + 1} bars`);
    window.tapeplotSeries = { sma, rsi };
    window.tapeplotMarker = { time: markerBar.time, price: markerBar.close };
    const root = createRoot(chartElement());
    // Rendered at once, so the chart is built before the page waits for its first frames.
    flushSync(() => root.render(<App legend={query.get('legend') === 'on'} overlay={query.get('overlay') === 'on'} />));
    if (!window.tapeplotViewport) throw new Error('The React chart did not make its viewport');
    await markReady();
} catch (error) {
    markFailed(error);
}
