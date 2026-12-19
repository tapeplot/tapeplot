import { describe, expect, test } from 'bun:test';
import { mergeTimes } from '@tapeplot/core/internal';
import type { ViewportBehavior } from '@tapeplot/core';
import { useState, type ReactNode } from 'react';
import { AreaSeries, Chart, HistogramSeries, Level, LineSeries, MainPane, Pane, TimeFeed } from '../../src/index';
import { Boundary, baseProps, boundaryMessage, fakeFactory, minuteBars, mount, only, outside } from './harness';

/** Bars kept in a constant, as a host keeps them in state, so a render does not set them again. */
const BARS = minuteBars(5);
const VALUES = [1, 2];
const balance = {
    color: '#22C7A0',
    width: 2,
    gaps: 'join' as const,
    lastValue: { tag: true, title: 'Cash' },
    crosshairDot: { radius: 3 }
};

describe('a chart without bars', () => {
    test('takes its slots from times, and series their values from points on them', async () => {
        const factory = fakeFactory();
        const a = [
            { time: 100, value: 1 },
            { time: 300, value: 3 }
        ];
        const b = [
            { time: 200, value: 2 },
            { time: 300, value: 4 }
        ];
        const times = mergeTimes([a, b]);
        const view = await mount(
            <Chart {...baseProps} times={times} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={balance} points={a} />
                    <LineSeries style={{ ...balance, color: '#ff0000' }} points={b} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        expect(viewport.axisMode()).toBe('times');
        expect(viewport.calls.slice(0, 3)).toEqual(['setTimes(3)', 'line(0) #1', '#1.setPoints(2)']);
        const [first, second] = viewport.pane(0).series;
        expect(first?.kind === 'line' && Array.from(first.values.values)).toEqual([1, Number.NaN, 3]);
        expect(second?.kind === 'line' && Array.from(second.values.values)).toEqual([Number.NaN, 2, 4]);
        await view.unmount();
    });

    test('a time feed reaches appendTime, and a chart shown later gets every time', async () => {
        const factory = fakeFactory();
        const feed = new TimeFeed([10, 20]);
        const view = await mount(<Chart {...baseProps} times={feed} createViewport={factory.create} />);
        const viewport = only(factory);
        await outside(() => {
            feed.append(30);
            feed.append(30);
        });
        expect(viewport.calls).toEqual(['setTimes(2)', 'appendTime(30)', 'appendTime(30)']);
        expect(feed.times).toEqual([10, 20, 30]);
        await view.unmount();
        await mount(<Chart {...baseProps} times={feed} createViewport={factory.create} />);
        expect(only(factory).calls).toEqual(['setTimes(3)']);
    });

    test('switching from bars to times and back reaches setTimes and setBars, on the same viewport', async () => {
        const factory = fakeFactory();
        const bars = minuteBars(4);
        const times = [1, 2, 3];
        const ui = (useTimes: boolean): ReactNode =>
            useTimes ? (
                <Chart {...baseProps} times={times} createViewport={factory.create} />
            ) : (
                <Chart {...baseProps} bars={bars} createViewport={factory.create} />
            );
        const view = await mount(ui(false));
        const viewport = only(factory);
        await view.render(ui(true));
        expect(viewport.axisMode()).toBe('times');
        await view.render(ui(false));
        expect(viewport.axisMode()).toBe('bars');
        expect(viewport.calls).toEqual(['setBars(4)', 'setTimes(3)', 'setBars(4)']);
        expect(factory.made).toHaveLength(1);
        await view.unmount();
    });

    test('bars and times together, and a histogram by bar direction on times, reach the error boundary', async () => {
        const factory = fakeFactory();
        const both = await mount(
            <Boundary>
                <Chart {...baseProps} bars={minuteBars(2)} times={[1, 2]} createViewport={factory.create} />
            </Boundary>
        );
        expect(boundaryMessage(both.container)).toBe('A <Chart> takes its time axis from bars or from times, not both');
        await both.unmount();
        const direction = await mount(
            <Boundary>
                <Chart {...baseProps} times={[1, 2]} createViewport={factory.create}>
                    <MainPane>
                        <HistogramSeries style={{ colors: { by: 'barDirection', up: '#0f0', down: '#f00' } }} values={[1, 2]} />
                    </MainPane>
                </Chart>
            </Boundary>
        );
        expect(boundaryMessage(direction.container)).toContain('cannot color its columns by bar direction');
        await direction.unmount();
    });
});

describe('behavior', () => {
    test('is made with the viewport and changed in place by content, and a switch left out goes back to its default', async () => {
        const factory = fakeFactory();
        const ui = (behavior: Partial<ViewportBehavior> | undefined): ReactNode => (
            <Chart {...baseProps} bars={BARS} behavior={behavior} createViewport={factory.create} />
        );
        const view = await mount(ui({ wheel: false, rightMargin: 4 }));
        const viewport = only(factory);
        expect(viewport.options.behavior).toMatchObject({ wheel: false, rightMargin: 4, keyboard: true });
        expect(viewport.behavior()).toMatchObject({ wheel: false, rightMargin: 4 });
        // The same content written again changes nothing.
        await view.render(ui({ wheel: false, rightMargin: 4 }));
        expect(viewport.calls.filter((call) => call.startsWith('setBehavior'))).toEqual([]);
        await view.render(ui({ wheel: false, rightMargin: 4, lastPrice: 'tag', barStyle: 'ohlc' }));
        expect(viewport.behavior().barStyle).toBe('ohlc');
        await view.render(ui(undefined));
        expect(viewport.behavior()).toEqual((await import('@tapeplot/core')).DEFAULT_BEHAVIOR);
        expect(factory.made).toHaveLength(1);
        expect(viewport.calls.filter((call) => call.startsWith('setBehavior'))).toHaveLength(2);
        await view.unmount();
    });
});

describe('panes of fixed height', () => {
    test('a pane may take a fixed height instead of a weight, applied when it changes', async () => {
        const factory = fakeFactory();
        const ui = (height: number | null): ReactNode => (
            <Chart {...baseProps} bars={BARS} createViewport={factory.create}>
                <MainPane />
                {height === null ? <Pane weight={1} height={null} /> : <Pane height={height} />}
            </Chart>
        );
        const view = await mount(ui(84));
        const viewport = only(factory);
        expect(viewport.calls.slice(1)).toEqual(['addPane(1) = 1', 'setPaneHeight(1, 84)']);
        expect(viewport.paneSizes().map((size) => size.height)).toEqual([515, 84]);
        await view.render(ui(84));
        await view.render(ui(null));
        expect(viewport.calls.slice(3)).toEqual(['setPaneHeight(1, null)']);
        expect(viewport.fixedPaneHeights()).toEqual([null, null]);
        await view.unmount();
    });

    test('a separator drag reports the new fixed height, and passing it back applies nothing', async () => {
        const factory = fakeFactory();
        const changes: (number | null)[] = [];
        function App(): ReactNode {
            const [height, setHeight] = useState<number | null>(200);
            return (
                <Chart {...baseProps} bars={BARS} createViewport={factory.create}>
                    <MainPane />
                    <Pane
                        weight={1}
                        height={height}
                        onHeightChange={(next) => {
                            changes.push(next);
                            setHeight(next);
                        }}
                    />
                </Chart>
            );
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        const before = viewport.calls.length;
        await outside(() => viewport.userResize([1, 1], [null, 160]));
        expect(changes).toEqual([160]);
        expect(viewport.calls.slice(before)).toEqual([]);
        expect(viewport.fixedPaneHeights()).toEqual([null, 160]);
        await view.unmount();
    });
});

describe('new series and level options', () => {
    test('pass through to the viewport and are compared by content', async () => {
        const factory = fakeFactory();
        const gradient = { top: '#22C7A066', bottom: '#22C7A000' };
        const ui = (title: string): ReactNode => (
            <Chart {...baseProps} bars={BARS} createViewport={factory.create}>
                <MainPane scale={{ format: { kind: 'compact' }, padding: { above: 0.2, below: 0.1 } }}>
                    <AreaSeries
                        style={{ color: '#22C7A0', width: 2, fill: gradient, base: 100, belowBase: { color: '#f00', fill: gradient } }}
                        values={VALUES}
                    />
                    <HistogramSeries
                        style={{ colors: { by: 'barDirection', up: '#0f0', down: '#f00' }, band: { top: 0.8, bottom: 1 } }}
                        values={VALUES}
                    />
                    <Level price={101} color="#fff" style="longDashed" title={title} width={2} from={BARS[1]!.time} />
                </MainPane>
            </Chart>
        );
        const view = await mount(ui('Pivot'));
        const viewport = only(factory);
        expect(viewport.priceScaleOptions(0)).toMatchObject({ format: { kind: 'compact' }, padding: { above: 0.2, below: 0.1 } });
        const settled = viewport.calls.length;
        await view.render(ui('Pivot'));
        expect(viewport.calls.length).toBe(settled);
        await view.render(ui('R1'));
        expect(viewport.calls.slice(settled)).toEqual(['#3.update(101, #fff)']);
        expect(viewport.pane(0).levels[0]?.title).toBe('R1');
        await view.unmount();
    });
});
