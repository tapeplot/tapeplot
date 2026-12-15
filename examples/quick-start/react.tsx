import type { Bar } from '@tapeplot/core';
import { BarFeed, Chart, HistogramSeries, LineSeries, MainPane, Pane } from '@tapeplot/react';
import { darkTheme, withAlpha } from '@tapeplot/web';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// 300 synthetic one-minute bars from 09:30 New York time on 2 January 2024.
const bars: Bar[] = [];
for (let i = 0, close = 100; i < 300; i++) {
    const open = close;
    close = open + Math.sin(i / 9) * 0.4 + Math.sin(i / 2.3) * 0.25;
    const [high, low] = [Math.max(open, close) + 0.15, Math.min(open, close) - 0.15];
    bars.push({ time: 1_704_205_800 + i * 60, open, high, low, close, volume: 2_000 + (i % 13) * 300 });
}
const middles = bars.map((bar) => (bar.open + bar.close) / 2);
const volumes = bars.map((bar) => bar.volume);

// Live bars go through a feed: feed.update(bar) redraws the chart without rendering any React component.
export const feed = new BarFeed(bars);

function PriceChart(): ReactNode {
    return (
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="America/New_York" bars={feed} style={{ height: 400 }}>
            <MainPane>
                <LineSeries style={{ color: darkTheme.accent, width: 1.5 }} values={middles} />
            </MainPane>
            <Pane weight={0.25}>
                <HistogramSeries
                    style={{ colors: { by: 'barDirection', up: withAlpha(darkTheme.up, 0.5), down: withAlpha(darkTheme.down, 0.5) } }}
                    values={volumes}
                />
            </Pane>
        </Chart>
    );
}

const container = document.getElementById('chart');
if (!container) throw new Error('The page has no #chart element');
createRoot(container).render(<PriceChart />);
