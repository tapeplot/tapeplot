import { type BarFeed, Chart, LineSeries, MainPane } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';

/** Candles from a feed, which `feed.update(bar)` changes without rendering React, and a line over them. */
export function PriceChart({ feed, sma }: { feed: BarFeed; sma: readonly number[] }): ReactNode {
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={feed} style={{ height: 600 }}>
            <MainPane>
                <LineSeries style={{ color: '#E8A33D', width: 1.5 }} values={sma} />
            </MainPane>
        </Chart>
    );
}
