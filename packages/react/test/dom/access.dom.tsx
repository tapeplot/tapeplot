import { describe, expect, test } from 'bun:test';
import { DEFAULT_CHART_ACCESS } from '@tapeplot/core/internal';
import type { ChartAccessSettings } from '@tapeplot/core';
import type { ReactNode } from 'react';
import { Chart, LineSeries, MainPane, Pane } from '../../src/index';
import { Boundary, baseProps, boundaryMessage, fakeFactory, minuteBars, mount, only } from './harness';

/** Bars kept in a constant, as a host keeps them in state, so a render does not set them again. */
const BARS = minuteBars(5);

describe('the access prop', () => {
    test('is made with the viewport and changed in place by content, and a setting left out goes back to its default', async () => {
        const factory = fakeFactory();
        const ui = (access: Partial<ChartAccessSettings> | undefined): ReactNode => (
            <Chart {...baseProps} bars={BARS} access={access} createViewport={factory.create} />
        );
        const view = await mount(ui({ instrument: 'DEMO', interval: '1 minute' }));
        const viewport = only(factory);
        expect(viewport.options.access).toEqual({ ...DEFAULT_CHART_ACCESS, instrument: 'DEMO', interval: '1 minute' });
        // The same content written again changes nothing.
        await view.render(ui({ instrument: 'DEMO', interval: '1 minute' }));
        expect(viewport.calls.filter((call) => call.startsWith('setAccess'))).toEqual([]);
        // Turning announcements off is a change in place, not a new chart.
        await view.render(ui({ instrument: 'DEMO', interval: '1 minute', announce: false }));
        expect(viewport.accessSettings()).toMatchObject({ instrument: 'DEMO', announce: false });
        await view.render(ui(undefined));
        expect(viewport.accessSettings()).toEqual(DEFAULT_CHART_ACCESS);
        expect(factory.made).toHaveLength(1);
        expect(viewport.calls.filter((call) => call.startsWith('setAccess'))).toHaveLength(2);
        await view.unmount();
    });

    test('names the chart in its description, and the series named in their styles, pane by pane', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={BARS} access={{ instrument: 'DEMO' }} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={{ color: '#fff', width: 1, name: 'SMA 2' }} values={[Number.NaN, 100.5, 101.5, 102.5, 103.5]} />
                    <LineSeries style={{ color: '#fff', width: 1 }} values={[1, 2, 3, 4, 5]} />
                </MainPane>
                <Pane weight={0.3}>
                    <LineSeries style={{ color: '#fff', width: 1, name: 'RSI 14' }} values={[50, 55, 60, 65, 70]} />
                </Pane>
            </Chart>
        );
        const description = only(factory).description();
        expect(description.summary).toStartWith('DEMO: 5 bars from ');
        expect(description.details).toContain('Last values in view: SMA 2 103.50; in pane 2, RSI 14 70.00.');
        await view.unmount();
    });

    test('refuses a setting it cannot take, through the nearest error boundary', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Boundary>
                <Chart {...baseProps} bars={BARS} access={{ instrument: ' ' }} createViewport={factory.create} />
            </Boundary>
        );
        expect(boundaryMessage(view.container)).toContain('Accessibility setting instrument must be text');
        await view.unmount();
        const unnamed = await mount(
            <Boundary>
                <Chart {...baseProps} bars={BARS} createViewport={factory.create}>
                    <MainPane>
                        <LineSeries style={{ color: '#fff', width: 1, name: '' }} values={[1, 2, 3, 4, 5]} />
                    </MainPane>
                </Chart>
            </Boundary>
        );
        expect(boundaryMessage(unnamed.container)).toContain('a name is text with something other than spaces');
        await unnamed.unmount();
    });
});
