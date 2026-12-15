import { describe, expect, test } from 'bun:test';
import { StrictMode, type ReactNode } from 'react';
import { Chart, LinkedCharts } from '../../src/index';
import { FAKE_AXIS_WIDTH } from './fakeViewport';
import { baseProps, fakeFactory, minuteBars, mount, outside } from './harness';

const bars = minuteBars(10);

function Charts({
    factory,
    count,
    visibleRange,
    sharePriceAxisWidth
}: {
    factory: ReturnType<typeof fakeFactory>;
    count: number;
    visibleRange?: boolean;
    sharePriceAxisWidth?: boolean;
}): ReactNode {
    return (
        <StrictMode>
            <LinkedCharts sharePriceAxisWidth={sharePriceAxisWidth} visibleRange={visibleRange}>
                {Array.from({ length: count }, (_, i) => (
                    <section key={i}>
                        <Chart {...baseProps} label={`Chart ${i}`} bars={bars} createViewport={factory.create} />
                    </section>
                ))}
            </LinkedCharts>
        </StrictMode>
    );
}

describe('linked charts', () => {
    test('the time under the pointer on one chart is marked on the others, and charts may come and go', async () => {
        const factory = fakeFactory();
        const view = await mount(<Charts factory={factory} count={2} />);
        const [a, b] = factory.live();
        if (!a || !b) throw new Error('Expected two charts');
        await outside(() => a.pointer({ pane: 0, x: 250, y: 10 }));
        expect(b.linkedTime).toBe(bars[2]!.time);
        await outside(() => a.pointer(null));
        expect(b.linkedTime).toBeNull();

        await view.render(<Charts factory={factory} count={3} />);
        const c = factory.live()[2];
        if (!c) throw new Error('Expected a third chart');
        await outside(() => c.pointer({ pane: 0, x: 50, y: 10 }));
        expect([a.linkedTime, b.linkedTime]).toEqual([bars[0]!.time, bars[0]!.time]);

        // The third chart leaves the link before its viewport is destroyed, so nothing reaches it after.
        await view.render(<Charts factory={factory} count={2} />);
        expect(c.destroyed).toBe(true);
        await outside(() => a.pointer({ pane: 0, x: 950, y: 10 }));
        expect(b.linkedTime).toBe(bars[9]!.time);

        // One chart alone is not linked: only the chart's own handler for each of the six events is left.
        await view.render(<Charts factory={factory} count={1} />);
        expect(a.listenerCount()).toBe(6);
        await view.unmount();
        expect(factory.made.every((viewport) => viewport.destroyed)).toBe(true);
        expect(factory.made.map((viewport) => viewport.calls.at(-1))).toEqual(factory.made.map(() => 'destroy(0 listeners)'));
    });

    test('with visibleRange, panning one chart pans the others; turning it off unlinks the range only', async () => {
        const factory = fakeFactory();
        const view = await mount(<Charts factory={factory} count={2} visibleRange />);
        const [a, b] = factory.live();
        if (!a || !b) throw new Error('Expected two charts');
        await outside(() => a.userView({ from: 2, to: 6 }));
        expect(b.visibleRange()).toEqual({ from: 2, to: 6 });
        await view.render(<Charts factory={factory} count={2} visibleRange={false} />);
        await outside(() => a.userView({ from: 3, to: 7 }));
        expect(b.visibleRange()).toEqual({ from: 2, to: 6 });
        await outside(() => a.pointer({ pane: 0, x: 50, y: 10 }));
        expect(b.linkedTime).toBe(bars[3]!.time);
        await view.unmount();
    });

    test('with sharePriceAxisWidth, every chart is given the widest axis any needs; one that leaves stops widening the others', async () => {
        const factory = fakeFactory();
        const view = await mount(<Charts factory={factory} count={3} sharePriceAxisWidth />);
        const [a, b, c] = factory.live();
        if (!a || !b || !c) throw new Error('Expected three charts');
        const floors = (): (number | null)[] => [a, b, c].map((viewport) => viewport.minAxisWidth);
        expect(floors()).toEqual([FAKE_AXIS_WIDTH, FAKE_AXIS_WIDTH, FAKE_AXIS_WIDTH]);

        // A chart whose labels come to need more reports it after its next frame, and the others widen with it.
        await outside(() => {
            c.needAxisWidth(72);
            c.drawFrame();
        });
        expect(floors()).toEqual([72, 72, 72]);
        // A need reported again unchanged changes nothing.
        const calls = a.calls.length;
        await outside(() => c.drawFrame());
        expect(a.calls.length).toBe(calls);

        // The widest chart leaves: the others go back to the widest need left.
        await view.render(<Charts factory={factory} count={2} sharePriceAxisWidth />);
        expect(factory.live()).toEqual([a, b]);
        expect([a.minAxisWidth, b.minAxisWidth]).toEqual([FAKE_AXIS_WIDTH, FAKE_AXIS_WIDTH]);
        await outside(() => {
            b.needAxisWidth(60);
            b.drawFrame();
        });
        expect([a.minAxisWidth, b.minAxisWidth]).toEqual([60, 60]);

        // Turning the option off gives each chart back its own width; one chart alone has no floor.
        await view.render(<Charts factory={factory} count={2} />);
        expect([a.minAxisWidth, b.minAxisWidth]).toEqual([null, null]);
        await view.render(<Charts factory={factory} count={1} sharePriceAxisWidth />);
        expect(a.minAxisWidth).toBeNull();
        expect(a.listenerCount()).toBe(6);
        await view.unmount();
    });

    test('charts outside a <LinkedCharts> are not linked', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <>
                <Chart {...baseProps} bars={bars} createViewport={factory.create} />
                <Chart {...baseProps} bars={bars} createViewport={factory.create} />
            </>
        );
        const [a, b] = factory.live();
        if (!a || !b) throw new Error('Expected two charts');
        await outside(() => a.pointer({ pane: 0, x: 50, y: 10 }));
        expect(b.linkedTime).toBeNull();
        await view.unmount();
    });
});
