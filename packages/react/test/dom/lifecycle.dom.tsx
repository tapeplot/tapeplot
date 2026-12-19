import { describe, expect, test } from 'bun:test';
import { usEquities } from '@tapeplot/core';
import { lightTheme } from '@tapeplot/web';
import { StrictMode, useLayoutEffect, useState, type ReactNode } from 'react';
import { Chart, HistogramSeries, Level, LineSeries, MainPane, Pane, RangeSeries } from '../../src/index';
import { FAKE_HEIGHT } from './fakeViewport';
import { baseProps, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(20);
const red = { color: '#ff0000', width: 1 };
const green = { color: '#00ff00', width: 1 };
const blue = { color: '#0000ff', width: 1 };
const sma = [1, 2, 3];
const ema = [2, 3, 4];
const rsi = [50, 60];
const volume = [10, 20];

/** The chart used by most tests here: a main pane with two lines, and an RSI pane with two levels. */
function Standard({ factory, children }: { factory: ReturnType<typeof fakeFactory>; children?: ReactNode }): ReactNode {
    return (
        <Chart {...baseProps} bars={bars} createViewport={factory.create}>
            <MainPane>
                <LineSeries style={{ ...red }} values={sma} />
                <LineSeries style={{ ...green }} values={ema} />
            </MainPane>
            <Pane weight={0.3} scale={{ range: { min: 0, max: 100 }, decimals: 0 }}>
                <Level price={30} color="#888888" style="dashed" />
                <Level price={70} color="#888888" style="dashed" />
                <LineSeries style={{ ...blue }} values={rsi} />
            </Pane>
            {children}
        </Chart>
    );
}

const STANDARD_CALLS = [
    'setBars(20)',
    'line(0) #1',
    '#1.setValues(3)',
    'line(0) #2',
    '#2.setValues(3)',
    'addPane(0.3) = 1',
    'setPriceScale(1, {"range":{"min":0,"max":100},"decimals":0})',
    'level(1, 30) #3',
    'level(1, 70) #4',
    'line(1) #5',
    '#5.setValues(2)'
];

describe('mounting and unmounting', () => {
    test('a lower pane uses its stable drawing id, including when a different indicator takes its place', async () => {
        const factory = fakeFactory();
        const chart = (id: string) => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <Pane id={id} weight={0.3}>
                    <LineSeries style={blue} values={rsi} />
                </Pane>
                <Pane weight={0.1} />
            </Chart>
        );
        const view = await mount(chart('rsi'));
        const viewport = only(factory);
        expect(viewport.pane(1).drawingPane).toBe('pane:rsi');
        expect(viewport.pane(2).drawingPane).toBeNull();
        const first = viewport.pane(1);
        await view.render(chart('rsi'));
        expect(viewport.pane(1)).toBe(first);
        await view.render(chart('macd'));
        expect(viewport.pane(1).drawingPane).toBe('pane:macd');
        expect(viewport.seriesIn(1)).toEqual(['line:#0000ff']);
        expect(viewport.pane(2).drawingPane).toBeNull();
        await view.unmount();
    });

    test('one viewport is made and filled in child order; unmounting destroys it with no listener left', async () => {
        const factory = fakeFactory();
        const view = await mount(<Standard factory={factory} />);
        const viewport = only(factory);
        expect(viewport.calls).toEqual(STANDARD_CALLS);
        expect(viewport.options.container.parentElement?.parentElement).toBe(view.container);
        await view.unmount();
        expect(factory.made).toHaveLength(1);
        expect(viewport.calls.slice(STANDARD_CALLS.length)).toEqual(['destroy(0 listeners)']);
    });

    test('under Strict Mode the first viewport is destroyed and the second holds each series once', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <StrictMode>
                <Standard factory={factory} />
            </StrictMode>
        );
        expect(factory.made).toHaveLength(2);
        expect(factory.made[0]?.destroyed).toBe(true);
        expect(factory.made[0]?.calls.at(-1)).toBe('destroy(0 listeners)');
        const viewport = only(factory);
        expect(viewport.calls).toEqual(STANDARD_CALLS);
        expect(viewport.seriesIn(0)).toEqual(['line:#ff0000', 'line:#00ff00']);
        expect(viewport.pane(1).levels.map((level) => level.price)).toEqual([30, 70]);

        // A pane mounted later is double-mounted too, and still ends up once.
        await view.render(
            <StrictMode>
                <Standard factory={factory}>
                    <Pane weight={0.2}>
                        <HistogramSeries style={{ colors: { by: 'single', color: '#123456' } }} values={volume} />
                    </Pane>
                </Standard>
            </StrictMode>
        );
        expect(viewport.weights()).toEqual([1, 0.3, 0.2]);
        expect(viewport.seriesIn(2)).toEqual(['histogram:single']);
        await view.unmount();
        expect(factory.live()).toEqual([]);
        expect(factory.made.map((made) => made.calls.at(-1))).toEqual(['destroy(0 listeners)', 'destroy(0 listeners)']);
    });

    test('a parent re-rendering with equal inline options, styles and the same arrays changes nothing', async () => {
        const factory = fakeFactory();
        const calendar = usEquities();
        const ui = (): ReactNode => (
            <Chart
                {...baseProps}
                theme={{ ...baseProps.theme }}
                sessions={{ calendar, fills: { pre: '#111111' } }}
                bars={bars}
                createViewport={factory.create}
            >
                <MainPane scale={{ mode: 'linear' }} weight={2}>
                    <LineSeries style={{ color: '#ff0000', width: 1, dash: [4, 2] }} values={sma} />
                    <RangeSeries style={{ fill: '#222222', firstLine: { ...red } }} values={{ first: sma, second: ema }} />
                    <Level price={110} color="#888888" style="solid" />
                </MainPane>
            </Chart>
        );
        const view = await mount(ui());
        const viewport = only(factory);
        const before = [...viewport.calls];
        for (let i = 0; i < 3; i++) await view.render(ui());
        expect(factory.made).toHaveLength(1);
        expect(viewport.calls).toEqual(before);
        await view.unmount();
    });
});

describe('props applied in place and props that make the viewport again', () => {
    test('theme, styles, levels, weights, scales and bars change in place through the viewport and handles', async () => {
        const factory = fakeFactory();
        const ui = (light: boolean, data = bars): ReactNode => (
            <Chart {...baseProps} theme={light ? lightTheme : baseProps.theme} bars={data} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={light ? green : red} values={sma} />
                </MainPane>
                <Pane weight={light ? 0.4 : 0.3} scale={{ decimals: light ? 1 : 0 }}>
                    <Level price={light ? 40 : 30} color="#888888" style="dashed" />
                </Pane>
            </Chart>
        );
        const view = await mount(ui(false));
        const viewport = only(factory);
        const settled = viewport.calls.length;
        const newBars = minuteBars(5);
        await view.render(ui(true, newBars));
        expect(factory.made).toHaveLength(1);
        expect(viewport.calls.slice(settled)).toEqual([
            '#1.setStyle({"color":"#00ff00","width":1})',
            '#2.update(40, #888888)',
            'setPaneWeight(1, 0.4)',
            'setPriceScale(1, {"decimals":1})',
            'setBars(5)',
            `setTheme(${lightTheme.bg})`
        ]);
        await view.unmount();
    });

    test('a creation-time option makes the viewport again, filled from the components without their effects running', async () => {
        const factory = fakeFactory();
        let mounts = 0;
        function Counted(): ReactNode {
            useLayoutEffect(() => {
                mounts++;
            }, []);
            return <LineSeries style={blue} values={rsi} />;
        }
        const ui = (label: string): ReactNode => (
            <Chart {...baseProps} label={label} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <Counted />
                </MainPane>
            </Chart>
        );
        const view = await mount(ui('First'));
        const mountsBefore = mounts;
        await view.render(ui('Second'));
        expect(factory.made).toHaveLength(2);
        const [first, second] = factory.made;
        expect(first?.destroyed).toBe(true);
        expect(first?.calls.at(-1)).toBe('destroy(0 listeners)');
        expect(second?.options.label).toBe('Second');
        expect(second?.calls).toEqual(['setBars(20)', 'line(0) #1', '#1.setValues(2)']);
        // The series was not mounted again: the new viewport was filled from the tree the components built.
        expect(mounts).toBe(mountsBefore);
        await view.unmount();
    });

    test('a session calendar is compared by identity, its fills by content', async () => {
        const factory = fakeFactory();
        const calendar = usEquities();
        const ui = (fill: string, chosen = calendar): ReactNode => (
            <Chart {...baseProps} sessions={{ calendar: chosen, fills: { pre: fill } }} createViewport={factory.create} />
        );
        const view = await mount(ui('#111111'));
        await view.render(ui('#111111'));
        expect(factory.made).toHaveLength(1);
        await view.render(ui('#222222'));
        expect(factory.made).toHaveLength(2);
        await view.render(ui('#222222', usEquities()));
        expect(factory.made).toHaveLength(3);
        expect(factory.live()).toHaveLength(1);
        await view.unmount();
    });
});

describe('order', () => {
    /** Three panes told apart by weight, any of them left out. */
    function Panes({
        factory,
        shown,
        extraFirst = false
    }: {
        factory: ReturnType<typeof fakeFactory>;
        shown: string;
        extraFirst?: boolean;
    }): ReactNode {
        return (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                {extraFirst && <Pane weight={0.05} />}
                {shown.includes('a') && <Pane weight={0.1} />}
                <MainPane />
                {shown.includes('b') && (
                    <Pane weight={0.2}>
                        <LineSeries style={red} values={sma} />
                    </Pane>
                )}
                {shown.includes('c') && <Pane weight={0.3} />}
            </Chart>
        );
    }

    test('panes stack in child order as they are added and removed, wherever the main pane is written', async () => {
        const factory = fakeFactory();
        const view = await mount(<Panes factory={factory} shown="abc" />);
        const viewport = only(factory);
        expect(viewport.weights()).toEqual([1, 0.1, 0.2, 0.3]);
        await view.render(<Panes factory={factory} shown="ac" />);
        expect(viewport.weights()).toEqual([1, 0.1, 0.3]);
        const before = viewport.calls.length;
        await view.render(<Panes factory={factory} shown="abc" />);
        expect(viewport.calls.slice(before)).toEqual(['addPane(0.2) = 3', 'line(3) #2', '#2.setValues(3)', 'movePane(3, 2)']);
        expect(viewport.weights()).toEqual([1, 0.1, 0.2, 0.3]);
        await view.render(<Panes factory={factory} shown="bc" />);
        expect(viewport.weights()).toEqual([1, 0.2, 0.3]);
        await view.render(<Panes factory={factory} shown="abc" extraFirst />);
        expect(viewport.weights()).toEqual([1, 0.05, 0.1, 0.2, 0.3]);
        // The series went with its pane each time and is drawn in it now.
        expect(viewport.seriesIn(3)).toEqual(['line:#ff0000']);
        await view.unmount();
    });

    test('a series shown again is drawn in its place among the others, not on top', async () => {
        const factory = fakeFactory();
        const ui = (middle: boolean): ReactNode => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={red} values={sma} />
                    {middle && <LineSeries style={green} values={ema} />}
                    <Level price={100} color="#888888" style="solid" />
                    <LineSeries style={blue} values={rsi} />
                </MainPane>
            </Chart>
        );
        const view = await mount(ui(true));
        const viewport = only(factory);
        expect(viewport.seriesIn(0)).toEqual(['line:#ff0000', 'line:#00ff00', 'line:#0000ff']);
        await view.render(ui(false));
        expect(viewport.seriesIn(0)).toEqual(['line:#ff0000', 'line:#0000ff']);
        await view.render(ui(true));
        expect(viewport.calls.slice(-3)).toEqual(['line(0) #5', '#5.setValues(3)', 'setSeriesOrder(0, #1 #5 #4)']);
        expect(viewport.seriesIn(0)).toEqual(['line:#ff0000', 'line:#00ff00', 'line:#0000ff']);
        await view.unmount();
    });

    test('reordering keyed panes and series moves them on the chart', async () => {
        const factory = fakeFactory();
        const styles: Record<string, { color: string; width: number }> = { r: red, g: green, b: blue };
        const ui = (panes: number[], series: string): ReactNode => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    {series.split('').map((key) => (
                        <LineSeries key={key} style={styles[key] ?? red} values={sma} />
                    ))}
                </MainPane>
                {panes.map((weight) => (
                    <Pane key={weight} weight={weight} />
                ))}
            </Chart>
        );
        const view = await mount(ui([0.1, 0.2, 0.3], 'rgb'));
        const viewport = only(factory);
        await view.render(ui([0.3, 0.1, 0.2], 'bgr'));
        // The page changed without any component mounting; the chart noticed and followed.
        await outside(() => {});
        expect(viewport.weights()).toEqual([1, 0.3, 0.1, 0.2]);
        expect(viewport.seriesIn(0)).toEqual(['line:#0000ff', 'line:#00ff00', 'line:#ff0000']);
        await view.unmount();
    });

    test('the main pane unmounting takes its series and levels, and the pane stays', async () => {
        const factory = fakeFactory();
        const ui = (main: boolean): ReactNode => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                {main && (
                    <MainPane>
                        <LineSeries style={red} values={sma} />
                        <Level price={100} color="#888888" style="solid" />
                    </MainPane>
                )}
                <Pane weight={0.5} />
            </Chart>
        );
        const view = await mount(ui(true));
        const viewport = only(factory);
        await view.render(ui(false));
        expect(viewport.calls.slice(-2)).toEqual(['#1.remove', '#2.remove']);
        expect(viewport.paneCount()).toBe(2);
        expect(viewport.pane(0).series).toEqual([]);
        expect(viewport.pane(0).levels).toEqual([]);
        await view.unmount();
    });

    test("each pane's box lies over its pane once a frame is drawn, and follows a weight change", async () => {
        const factory = fakeFactory();
        function Layout({ weight }: { weight: number }): ReactNode {
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane>
                        <span data-main="" />
                    </MainPane>
                    <Pane weight={weight}>
                        <span data-lower="" />
                    </Pane>
                </Chart>
            );
        }
        const view = await mount(<Layout weight={1} />);
        const viewport = only(factory);
        const box = (selector: string): CSSStyleDeclaration | undefined => {
            const element = view.container.querySelector(selector)?.parentElement;
            return element instanceof HTMLElement ? element.style : undefined;
        };
        await outside(() => viewport.drawFrame());
        expect(box('[data-main]')?.top).toBe('0px');
        expect(box('[data-main]')?.height).toBe(`${FAKE_HEIGHT / 2}px`);
        expect(box('[data-lower]')?.top).toBe(`${FAKE_HEIGHT / 2}px`);
        expect(box('[data-lower]')?.width).toBe('1000px');
        await view.render(<Layout weight={3} />);
        await outside(() => viewport.drawFrame());
        expect(box('[data-lower]')?.top).toBe(`${FAKE_HEIGHT / 4}px`);
        await view.unmount();
    });
});

describe('server and late data', () => {
    test('a chart rendered with no bars yet takes them later', async () => {
        const factory = fakeFactory();
        function Later(): ReactNode {
            const [data, setData] = useState<typeof bars | undefined>(undefined);
            loadBars = () => setData(bars);
            return <Chart {...baseProps} bars={data} createViewport={factory.create} />;
        }
        let loadBars = (): void => {
            throw new Error('Not rendered yet');
        };
        const view = await mount(<Later />);
        await outside(() => loadBars());
        expect(only(factory).calls).toEqual(['setBars(0)', 'setBars(20)']);
        await view.unmount();
    });
});
