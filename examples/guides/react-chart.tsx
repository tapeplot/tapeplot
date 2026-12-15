import { type BarFeed, Chart, Level, LineSeries, MainPane, Pane, useCrosshair, ValueChip } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Re-renders this component alone as the pointer moves, never the chart. */
function CrosshairTime(): ReactNode {
    const crosshair = useCrosshair();
    if (!crosshair) return null;
    return (
        <span style={{ position: 'absolute', left: 8, bottom: 4, color: darkTheme.muted }}>
            {new Date(crosshair.time * 1000).toISOString()}
        </span>
    );
}

/**
 * Candles with a moving average, and an RSI pane with a level at 70 and its title chip. `feed.update(bar)` draws a live
 * bar without rendering React. The value arrays are compared by identity: keep them in state or a memo.
 */
export function PriceChart({ feed, sma, rsi }: { feed: BarFeed; sma: readonly number[]; rsi: readonly number[] }): ReactNode {
    const lastRsi = rsi[rsi.length - 1];
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={feed} style={{ height: 600 }}>
            <MainPane>
                <LineSeries style={{ color: '#E8A33D', width: 1.5, name: 'SMA 20' }} values={sma} />
            </MainPane>
            <Pane weight={0.3} scale={{ range: { min: 0, max: 100 } }}>
                <ValueChip variant="title" label="RSI 14" value={lastRsi === undefined ? null : lastRsi.toFixed(1)} color="#B18CF2" />
                <Level price={70} color="#888888" style="dashed" />
                <LineSeries style={{ color: '#B18CF2', width: 1.5, name: 'RSI 14' }} values={rsi} />
            </Pane>
            <CrosshairTime />
        </Chart>
    );
}
