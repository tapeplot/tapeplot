import { describe, expect, test } from 'bun:test';
import { buildScene, type CrosshairMark, type ItemClick, type ItemHover } from '@tapeplot/core';
import { StrictMode, type ReactNode } from 'react';
import { Chart, Level, LineSeries, LinkedCharts, MainPane, PaneScene, useCrosshairTime, useHoveredItem } from '../../src/index';
import { baseProps, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(10);
const scene = buildScene([
    { kind: 'marker', id: 'entry', at: { index: 2, bar: 'below' }, shape: 'arrowUp', radius: 4, fill: '#0f0' },
    { kind: 'marker', at: { index: 4, bar: 'above' }, shape: 'circle', radius: 3, fill: '#888' }
]);

describe('items under the pointer', () => {
    test('useHoveredItem names the scene item or level under the pointer, and the chart looks only while it is used', async () => {
        const factory = fakeFactory();
        const seen: (ItemHover | null)[] = [];
        function Hovered(): ReactNode {
            const hovered = useHoveredItem();
            seen.push(hovered);
            return <span data-hovered="">{hovered ? `${hovered.pane}:${hovered.item}` : 'none'}</span>;
        }
        function App({ watch }: { watch: boolean }): ReactNode {
            return (
                <StrictMode>
                    <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                        <MainPane>
                            <PaneScene scene={scene} />
                            <Level id="stop" price={103} color="#f00" style="dashed" />
                        </MainPane>
                        {watch ? <Hovered /> : null}
                    </Chart>
                </StrictMode>
            );
        }
        const view = await mount(<App watch={false} />);
        const viewport = only(factory);
        const idle = viewport.listenerCount();
        // Nothing listens for items yet, so the pointer over one reports nothing.
        await outside(() => viewport.hoverItem({ pane: 0, item: 'entry' }));
        await view.render(<App watch />);
        expect(viewport.listenerCount()).toBeGreaterThan(idle);
        const hovered = (): string | null | undefined => view.container.querySelector('[data-hovered]')?.textContent;
        expect(hovered()).toBe('none');
        await outside(() => viewport.hoverItem({ pane: 0, item: 'entry' }));
        expect(hovered()).toBe('0:entry');
        // The level's id reaches the viewport through <Level id>, so it is under the pointer too.
        expect(viewport.pane(0).levels[0]?.id).toBe('stop');
        await outside(() => viewport.hoverItem({ pane: 0, item: 'stop' }));
        expect(hovered()).toBe('0:stop');
        await outside(() => viewport.hoverItem(null));
        expect(hovered()).toBe('none');
        expect(seen.at(-1)).toBeNull();
        // The last user going lets the chart stop looking.
        await outside(() => viewport.hoverItem({ pane: 0, item: 'entry' }));
        await view.render(<App watch={false} />);
        expect(viewport.listenerCount()).toBe(idle);
        await view.unmount();
    });

    test('onItemClick receives clicks with the item under them, and the chart stops listening when it is removed', async () => {
        const factory = fakeFactory();
        const clicks: ItemClick[] = [];
        const onItemClick = (event: ItemClick): void => {
            clicks.push(event);
        };
        function App({ handler }: { handler?: (event: ItemClick) => void }): ReactNode {
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create} onItemClick={handler}>
                    <MainPane>
                        <PaneScene scene={scene} />
                        <Level id="stop" price={103} color="#f00" style="dashed" />
                    </MainPane>
                </Chart>
            );
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        const idle = viewport.listenerCount();
        await view.render(<App handler={onItemClick} />);
        expect(viewport.listenerCount()).toBeGreaterThan(idle);
        await outside(() => viewport.click({ pane: 0, x: 250, y: 100 }, 'entry'));
        await outside(() => viewport.click({ pane: 0, x: 650, y: 100 }, 'stop'));
        await outside(() => viewport.click({ pane: 0, x: 850, y: 100 }));
        expect(clicks.map((click) => [click.item, Math.round(click.index)])).toEqual([
            ['entry', 2],
            ['stop', 6],
            [null, 8]
        ]);
        // Without the prop the chart no longer listens, so a click on an item reaches nobody.
        await view.render(<App />);
        expect(viewport.listenerCount()).toBe(idle);
        await outside(() => viewport.click({ pane: 0, x: 250, y: 100 }, 'entry'));
        expect(clicks).toHaveLength(3);
        await view.unmount();
    });

    test('an unknown id is refused by the fake, as the real viewport could never report it', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <PaneScene scene={scene} />
                </MainPane>
            </Chart>
        );
        expect(() => only(factory).hoverItem({ pane: 0, item: 'nothing' })).toThrow('has no scene item or level line with id "nothing"');
        await view.unmount();
    });
});

describe('the crosshair a chart shows', () => {
    test('useCrosshairTime reads the pointer on one chart and the link on the other, without echo', async () => {
        const factory = fakeFactory();
        const marks: Record<string, (CrosshairMark | null)[]> = { a: [], b: [] };
        function Time({ name }: { name: 'a' | 'b' }): ReactNode {
            const mark = useCrosshairTime();
            marks[name]!.push(mark);
            return <span data-time={name}>{mark ? `${mark.source} ${mark.index} ${mark.time}` : 'none'}</span>;
        }
        const view = await mount(
            <StrictMode>
                <LinkedCharts>
                    {(['a', 'b'] as const).map((name) => (
                        <Chart key={name} {...baseProps} bars={bars} createViewport={factory.create}>
                            <Time name={name} />
                        </Chart>
                    ))}
                </LinkedCharts>
            </StrictMode>
        );
        const [a, b] = factory.live();
        if (!a || !b) throw new Error('Expected two charts');
        const text = (name: string): string | null | undefined => view.container.querySelector(`[data-time="${name}"]`)?.textContent;
        expect([text('a'), text('b')]).toEqual(['none', 'none']);
        await outside(() => a.pointer({ pane: 0, x: 350, y: 10 }));
        expect(text('a')).toBe(`pointer 3 ${bars[3]!.time}`);
        expect(text('b')).toBe(`link 3 ${bars[3]!.time}`);
        // The linked chart marking the time sends nothing back: chart a was never told to show a crosshair.
        expect(a.calls.filter((call) => call.startsWith('showCrosshairAt') || call === 'clearCrosshair')).toEqual([]);
        expect(a.linkedTime).toBeNull();
        await outside(() => a.pointer(null));
        expect([text('a'), text('b')]).toEqual(['none', 'none']);
        await view.unmount();
    });

    test('a hook mounted after the crosshair appeared reads it at once', async () => {
        const factory = fakeFactory();
        function Time(): ReactNode {
            const mark = useCrosshairTime();
            return <span data-time="">{mark ? `${mark.source} ${mark.index}` : 'none'}</span>;
        }
        function App({ watch }: { watch: boolean }): ReactNode {
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    {watch ? <Time /> : null}
                </Chart>
            );
        }
        const view = await mount(<App watch={false} />);
        const viewport = only(factory);
        await outside(() => viewport.showCrosshairAt(bars[5]!.time));
        await view.render(<App watch />);
        expect(view.container.querySelector('[data-time]')?.textContent).toBe('link 5');
        await view.unmount();
    });
});

describe('time-stamped points and the bars', () => {
    test('points stay on their times when earlier bars arrive, with nothing sent again', async () => {
        const factory = fakeFactory();
        const later = minuteBars(4, 3);
        const points = [
            { time: later[0]!.time, value: 1 },
            { time: later[2]!.time + 30, value: 2 }
        ];
        function App({ shown }: { shown: typeof bars }): ReactNode {
            return (
                <Chart {...baseProps} bars={shown} createViewport={factory.create}>
                    <MainPane>
                        <LineSeries style={{ color: '#00ff00', width: 1 }} points={points} />
                    </MainPane>
                </Chart>
            );
        }
        const view = await mount(<App shown={later} />);
        const viewport = only(factory);
        const values = (): number[] => {
            const series = viewport.pane(0).series[0];
            if (series?.kind !== 'line') throw new Error('Expected a line series');
            return Array.from(series.values.values);
        };
        expect(values()).toEqual([1, Number.NaN, 2, Number.NaN]);
        const sent = viewport.calls.filter((call) => call.endsWith('setPoints(2)')).length;
        await view.render(<App shown={minuteBars(7)} />);
        expect(values()).toEqual([Number.NaN, Number.NaN, Number.NaN, 1, Number.NaN, 2, Number.NaN]);
        expect(viewport.calls.filter((call) => call.endsWith('setPoints(2)'))).toHaveLength(sent);
        await view.unmount();
    });
});
