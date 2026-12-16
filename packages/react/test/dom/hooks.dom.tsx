import { describe, expect, test } from 'bun:test';
import type { BarRange, FrameSummary, PointerEvent, PriceScaleOptions, UnixSeconds } from '@tapeplot/core';
import type { CanvasViewportHandle } from '@tapeplot/web';
import { createRef, memo, StrictMode, useState, type ReactNode } from 'react';
import {
    Chart,
    LineSeries,
    MainPane,
    Pane,
    useChartEvent,
    useCrosshair,
    usePaneIndex,
    usePanePoint,
    useViewport,
    useVisibleRange,
    type Crosshair
} from '../../src/index';
import { FAKE_HEIGHT, FAKE_WIDTH } from './fakeViewport';
import { baseProps, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(10);
const red = { color: '#ff0000', width: 1 };
const values = [100, 101, 102, 103, 104, 105, 106, 107, 108, 109];

describe('crosshair', () => {
    test('a legend re-renders as the pointer moves; the chart and its series do not', async () => {
        const factory = fakeFactory();
        let chartRenders = 0;
        let seriesRenders = 0;
        const seen: (Crosshair | null)[] = [];
        function Legend(): ReactNode {
            const crosshair = useCrosshair();
            seen.push(crosshair);
            return <span data-legend="">{crosshair ? `${crosshair.time} ${values[crosshair.index]}` : 'none'}</span>;
        }
        const Series = memo(function Series(): ReactNode {
            seriesRenders++;
            return <LineSeries style={red} values={values} />;
        });
        function App(): ReactNode {
            chartRenders++;
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane>
                        <Series />
                    </MainPane>
                    <Pane weight={1} />
                    <Legend />
                </Chart>
            );
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        const before = { chartRenders, seriesRenders };
        // The fake spreads 10 bars over 1000 px, so bar i is centered at 100 i + 50.
        await outside(() => viewport.pointer({ pane: 1, x: 349, y: 10 }));
        const legend = (): string | null | undefined => view.container.querySelector('[data-legend]')?.textContent;
        expect(legend()).toBe(`${bars[3]!.time} 103`);
        const crosshair = seen.at(-1);
        expect(crosshair?.pane).toBe(1);
        expect(crosshair?.index).toBe(3);
        expect(crosshair?.x).toBe(349);
        await outside(() => viewport.pointer({ pane: 0, x: 951, y: FAKE_HEIGHT / 4 }));
        expect(legend()).toBe(`${bars[9]!.time} 109`);
        expect(seen.at(-1)?.price).toBeCloseTo(viewport.coordinates(0).yToPrice(FAKE_HEIGHT / 4) ?? Number.NaN, 9);
        await outside(() => viewport.pointer(null));
        expect(legend()).toBe('none');
        expect({ chartRenders, seriesRenders }).toEqual(before);
        await view.unmount();
    });
});

describe('positions over a pane', () => {
    test('usePanePoint follows the view and the scale, and moves with the frame it was drawn in', async () => {
        const factory = fakeFactory();
        const time = bars[4]!.time;
        function Marker({ at }: { at: UnixSeconds }): ReactNode {
            const point = usePanePoint(at, 104);
            return <i data-marker="">{point ? `${point.x} ${Math.round(point.y)} ${point.inView}` : 'none'}</i>;
        }
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={red} values={values} />
                    <Marker at={time} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        const marker = (): string | null | undefined => view.container.querySelector('[data-marker]')?.textContent;
        const expected = (): string => {
            const coordinates = viewport.coordinates(0);
            const x = coordinates.indexToX(4);
            const y = coordinates.priceToY(104);
            if (x === null || y === null) throw new Error('The fake has no layout');
            return `${x} ${Math.round(y)} ${x >= 0 && x <= FAKE_WIDTH}`;
        };
        expect(marker()).toBe(expected());
        expect(marker()).toBe('450 ' + marker()?.split(' ')[1] + ' true');
        // Panning moves the view at once; the marker moves when the frame showing it is drawn.
        await outside(() => viewport.userView({ from: 4.5, to: 14.5 }));
        await outside(() => viewport.drawFrame());
        expect(marker()).toBe(expected());
        expect(marker()?.endsWith('false')).toBe(true);
        await view.unmount();
    });

    test('a point is null before there are bars and on a time the chart cannot place', async () => {
        const factory = fakeFactory();
        function Marker(): ReactNode {
            const point = usePanePoint(1_700_000_000 as UnixSeconds, 100);
            return <i data-marker="">{point ? 'placed' : 'none'}</i>;
        }
        const view = await mount(
            <Chart {...baseProps} createViewport={factory.create}>
                <MainPane>
                    <Marker />
                </MainPane>
            </Chart>
        );
        expect(view.container.querySelector('[data-marker]')?.textContent).toBe('none');
        await view.unmount();
    });

    test('usePaneIndex follows panes above it coming and going', async () => {
        const factory = fakeFactory();
        function Index(): ReactNode {
            return <b data-index="">{usePaneIndex()}</b>;
        }
        const ui = (above: boolean): ReactNode => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                {above && <Pane weight={1} />}
                <Pane weight={2}>
                    <Index />
                </Pane>
            </Chart>
        );
        const view = await mount(ui(true));
        const index = (): string | null | undefined => view.container.querySelector('[data-index]')?.textContent;
        expect(index()).toBe('2');
        await view.render(ui(false));
        expect(index()).toBe('1');
        await view.unmount();
    });
});

describe('events', () => {
    test('event props and useChartEvent report what the viewport reports, with the latest handler', async () => {
        const factory = fakeFactory();
        const ranges: BarRange[] = [];
        const moves: (PointerEvent | null)[] = [];
        const clicks: string[] = [];
        const draws: string[] = [];
        const summaries: FrameSummary[] = [];
        function Listener({ name }: { name: string }): ReactNode {
            useChartEvent('click', (event) => clicks.push(`${name}:${event.pane}`));
            useChartEvent('draw', (summary) => {
                draws.push(name);
                summaries.push(summary);
            });
            return null;
        }
        const ui = (name: string): ReactNode => (
            <StrictMode>
                <Chart
                    {...baseProps}
                    bars={bars}
                    createViewport={factory.create}
                    onVisibleRangeChange={(range) => ranges.push(range)}
                    onPointerMove={(event) => moves.push(event)}
                >
                    <Listener name={name} />
                </Chart>
            </StrictMode>
        );
        const view = await mount(ui('first'));
        const viewport = only(factory);
        await view.render(ui('second'));
        // Its bars gave the chart a view too, which it reported as they came.
        ranges.length = 0;
        await outside(() => {
            viewport.userView({ from: 1, to: 5 });
            viewport.pointer({ pane: 0, x: 10, y: 10 });
            viewport.pointer(null);
            viewport.click({ pane: 0, x: 10, y: 10 });
            viewport.drawFrame();
        });
        expect(ranges).toEqual([{ from: 1, to: 5 }]);
        expect(moves.map((event) => event?.x ?? null)).toEqual([10, null]);
        expect(clicks).toEqual(['second:0']);
        expect(draws).toEqual(['second']);
        // The frame's summary comes through as the viewport reported it: the bars' slots, and the one pane with data.
        expect(summaries).toEqual([{ slots: bars.length, panes: 1, panesWithData: 1 }]);
        await view.unmount();
        expect(viewport.calls.at(-1)).toBe('destroy(0 listeners)');
    });

    test('useVisibleRange and useViewport follow the viewport, through one made again', async () => {
        const factory = fakeFactory();
        const ref = createRef<CanvasViewportHandle | null>();
        const seen: (CanvasViewportHandle | null)[] = [];
        function Reader(): ReactNode {
            const range = useVisibleRange();
            seen.push(useViewport());
            return <s data-range="">{range ? `${range.from} ${range.to}` : 'none'}</s>;
        }
        const ui = (label: string): ReactNode => (
            <Chart {...baseProps} label={label} bars={bars} createViewport={factory.create} viewportRef={ref}>
                <Reader />
            </Chart>
        );
        const view = await mount(ui('One'));
        const first = only(factory);
        const range = (): string | null | undefined => view.container.querySelector('[data-range]')?.textContent;
        expect(range()).toBe('-0.5 9.5');
        expect(ref.current).toBe(first);
        expect(seen.at(-1)).toBe(first);
        await outside(() => first.userView({ from: 2, to: 6 }));
        await outside(() => first.drawFrame());
        expect(range()).toBe('2 6');
        await view.render(ui('Two'));
        const second = only(factory);
        expect(ref.current).toBe(second);
        expect(seen.at(-1)).toBe(second);
        expect(range()).toBe('-0.5 9.5');
        await view.unmount();
        expect(ref.current).toBeNull();
    });
});

describe('controlled pane state', () => {
    test('scale and weight changes by the user are reported, and passing them back changes nothing', async () => {
        const factory = fakeFactory();
        const scaleChanges: PriceScaleOptions[] = [];
        const weightChanges: number[] = [];
        let setScale = (_: Partial<PriceScaleOptions>): void => {
            throw new Error('Not rendered yet');
        };
        function App(): ReactNode {
            const [scale, chooseScale] = useState<Partial<PriceScaleOptions>>({ decimals: 0 });
            const [weight, setWeight] = useState(0.5);
            setScale = chooseScale;
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    <Pane
                        weight={weight}
                        scale={scale}
                        onScaleChange={(options) => {
                            scaleChanges.push(options);
                            chooseScale(options);
                        }}
                        onWeightChange={(next) => {
                            weightChanges.push(next);
                            setWeight(next);
                        }}
                    >
                        <LineSeries style={red} values={values} />
                    </Pane>
                </Chart>
            );
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        await outside(() => viewport.userScale(1, { range: { min: 50, max: 200 } }));
        expect(scaleChanges).toEqual([viewport.priceScaleOptions(1)]);
        await outside(() => viewport.userResize([1, 0.8]));
        expect(weightChanges).toEqual([0.8]);
        // The user's changes came back as props; neither was applied again.
        expect(viewport.calls.filter((call) => call.startsWith('setPriceScale') || call.startsWith('setPaneWeight'))).toEqual([
            'setPriceScale(1, {"decimals":0})'
        ]);
        // The host may still set its own.
        await outside(() => setScale({ mode: 'log' }));
        expect(viewport.calls.at(-1)).toBe('setPriceScale(1, {"mode":"log"})');
        expect(viewport.priceScaleOptions(1).mode).toBe('log');
        await view.unmount();
    });

    test('the main pane takes a weight in place and reports separator drags', async () => {
        const factory = fakeFactory();
        const changes: number[] = [];
        const ui = (weight?: number): ReactNode => (
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane weight={weight} onWeightChange={(next) => changes.push(next)} />
                <Pane weight={1} />
            </Chart>
        );
        const view = await mount(ui());
        const viewport = only(factory);
        expect(viewport.weights()).toEqual([1, 1]);
        await view.render(ui(3));
        expect(viewport.weights()).toEqual([3, 1]);
        await outside(() => viewport.userResize([2, 2]));
        expect(changes).toEqual([2]);
        await view.unmount();
    });
});
