import { describe, expect, test } from 'bun:test';
import type { PriceScaleMode, PriceScaleOptions } from '@tapeplot/core';
import { StrictMode, type ReactNode } from 'react';
import { Chart, LineSeries, MainPane, Pane, PaneScene, useCrosshair, ValueFeed } from '../../src/index';
import { Boundary, baseProps, boundaryMessage, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(10);
const red = { color: '#ff0000', width: 1 };
/** What a series refuses on any scale: a value that is not a finite number or a gap. */
const INFINITE_REFUSAL = /infinite values are refused/;

/** Every viewport made is destroyed, with no event handler left subscribed. */
function expectAllReleased(factory: ReturnType<typeof fakeFactory>): void {
    expect(factory.live()).toEqual([]);
    for (const viewport of factory.made) expect(viewport.listenerCount()).toBe(0);
}

describe('errors reach the nearest error boundary', () => {
    test('a viewport that cannot be made', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <StrictMode>
                <Boundary>
                    <Chart {...baseProps} barIntervalSeconds={0} createViewport={factory.create} />
                </Boundary>
            </StrictMode>
        );
        expect(boundaryMessage(view.container)).toBe('Bar interval must be positive, got 0');
        await view.unmount();
    });

    test('data a pane cannot draw when the chart is first filled, leaving nothing behind', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Boundary>
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <Pane weight={1}>
                        <LineSeries style={red} values={[5, Infinity]} />
                    </Pane>
                </Chart>
            </Boundary>
        );
        expect(boundaryMessage(view.container)).toMatch(INFINITE_REFUSAL);
        expectAllReleased(factory);
        await view.unmount();
    });

    test('a series mounted later with data its pane cannot draw', async () => {
        const factory = fakeFactory();
        const ui = (bad: boolean): ReactNode => (
            <Boundary>
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <Pane weight={1}>
                        <LineSeries style={red} values={[5, 6]} />
                        {bad && <LineSeries style={red} values={[5, -Infinity]} />}
                    </Pane>
                </Chart>
            </Boundary>
        );
        const view = await mount(ui(false));
        await view.render(ui(true));
        expect(boundaryMessage(view.container)).toMatch(INFINITE_REFUSAL);
        expectAllReleased(factory);
        await view.unmount();
    });

    test('a prop changed to one the viewport refuses', async () => {
        const factory = fakeFactory();
        const ui = (range: PriceScaleOptions['range']): ReactNode => (
            <Boundary>
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <Pane weight={1} scale={{ range }}>
                        <LineSeries style={red} values={[5, -1]} />
                    </Pane>
                </Chart>
            </Boundary>
        );
        const view = await mount(ui('auto'));
        await view.render(ui({ min: 10, max: 0 }));
        expect(boundaryMessage(view.container)).toMatch(/cannot be fixed to the range 10 to 0/);
        expectAllReleased(factory);
        await view.unmount();
    });

    test('a feed update the chart refuses, which happens outside React', async () => {
        const factory = fakeFactory();
        const feed = new ValueFeed([5, 6]);
        const view = await mount(
            <StrictMode>
                <Boundary>
                    <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                        <Pane weight={1}>
                            <LineSeries style={red} values={feed} />
                        </Pane>
                    </Chart>
                </Boundary>
            </StrictMode>
        );
        await outside(() => feed.setValue(2, Infinity));
        expect(boundaryMessage(view.container)).toMatch(INFINITE_REFUSAL);
        expectAllReleased(factory);
        await view.unmount();
    });

    test('a chart arranged wrongly', async () => {
        const factory = fakeFactory();
        const cases: [ReactNode, string][] = [
            [
                <Chart key="chart" {...baseProps} createViewport={factory.create}>
                    <LineSeries style={red} values={[1]} />
                </Chart>,
                '<LineSeries> must be inside a <MainPane> or a <Pane>'
            ],
            [<MainPane key="main" />, '<MainPane> must be inside a <Chart>'],
            [<Crosshair key="hook" />, 'useCrosshair must be inside a <Chart>']
        ];
        for (const [ui, message] of cases) {
            const view = await mount(<Boundary>{ui}</Boundary>);
            expect(boundaryMessage(view.container)).toBe(message);
            await view.unmount();
        }
        const twice = await mount(
            <Boundary>
                <Chart {...baseProps} createViewport={factory.create}>
                    <MainPane />
                    <MainPane />
                </Chart>
            </Boundary>
        );
        expect(boundaryMessage(twice.container)).toBe('A chart has one <MainPane>; this chart has two');
        await twice.unmount();
        const scenes = await mount(
            <Boundary>
                <Chart {...baseProps} createViewport={factory.create}>
                    <MainPane>
                        <PaneScene scene={null} />
                        <PaneScene scene={null} />
                    </MainPane>
                </Chart>
            </Boundary>
        );
        expect(boundaryMessage(scenes.container)).toBe('A pane holds one <PaneScene>; this <MainPane> has two');
        await scenes.unmount();
        expectAllReleased(factory);
    });
});

describe('a log pane takes any data', () => {
    test('values at or below zero draw it linear instead of failing, whatever order the scale and series are applied in', async () => {
        const factory = fakeFactory();
        const reported: [PriceScaleMode, PriceScaleMode][] = [];
        const ui = (values: number[], mode: PriceScaleMode = 'log'): ReactNode => (
            <Boundary>
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    <Pane weight={1} scale={{ mode }} onScaleChange={(options, drawnMode) => reported.push([options.mode, drawnMode])}>
                        <LineSeries style={red} values={values} />
                    </Pane>
                </Chart>
            </Boundary>
        );
        // Mounted, the scale reaches the pane before its series; changed later, after the series is in place.
        const view = await mount(ui([0, -2, 5], 'linear'));
        await view.render(ui([0, -2, 5]));
        expect(boundaryMessage(view.container)).toBeNull();
        const viewport = only(factory);
        // Linear is the default, so mounting sets no scale; the rerender gives the series its new values, then the pane its scale.
        expect(viewport.calls.filter((call) => call.startsWith('setPriceScale(1') || call.endsWith('.setValues(3)'))).toEqual([
            '#1.setValues(3)',
            '#1.setValues(3)',
            'setPriceScale(1, {"mode":"log"})'
        ]);
        expect(viewport.priceScaleOptions(1).mode).toBe('log');
        expect(viewport.priceScale(1)?.mode).toBe('linear');
        await outside(() => viewport.userScale(1, { range: { min: -5, max: 10 } }));
        await outside(() => viewport.userScale(1, { range: 'auto' }));
        expect(reported).toEqual([
            ['log', 'linear'],
            ['log', 'linear']
        ]);

        await view.render(ui([4, 5, 6]));
        expect(boundaryMessage(view.container)).toBeNull();
        expect(viewport.priceScaleOptions(1).mode).toBe('log');
        expect(viewport.priceScale(1)?.mode).toBe('log');
        await outside(() => viewport.userScale(1, { range: { min: 1, max: 10 } }));
        expect(reported.at(-1)).toEqual(['log', 'log']);
        await view.unmount();

        const fresh = await mount(ui([0, -2, 5]));
        const second = only(factory);
        expect(boundaryMessage(fresh.container)).toBeNull();
        expect(second.calls.filter((call) => call.startsWith('setPriceScale(1') || call.endsWith('.setValues(3)'))).toEqual([
            'setPriceScale(1, {"mode":"log"})',
            '#1.setValues(3)'
        ]);
        expect(second.priceScale(1)?.mode).toBe('linear');
        await fresh.render(ui([4, 5, 6]));
        expect(second.priceScale(1)?.mode).toBe('log');
        await fresh.unmount();
        expectAllReleased(factory);
    });
});

function Crosshair(): ReactNode {
    useCrosshair();
    return null;
}
