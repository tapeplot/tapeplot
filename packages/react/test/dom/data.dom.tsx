import { describe, expect, test } from 'bun:test';
import { StrictMode, type ReactNode } from 'react';
import {
    AreaSeries,
    BarFeed,
    Chart,
    HistogramSeries,
    LineSeries,
    MainPane,
    Pane,
    RangeFeed,
    RangeSeries,
    ValueFeed
} from '../../src/index';
import { baseProps, fakeFactory, minuteBars, mount, only, outside } from './harness';

const red = { color: '#ff0000', width: 1 };

describe('live data', () => {
    test('a bar feed reaches updateBar, never setBars, and React does not render', async () => {
        const factory = fakeFactory();
        const feed = new BarFeed(minuteBars(10));
        let renders = 0;
        function App(): ReactNode {
            renders++;
            return <Chart {...baseProps} bars={feed} createViewport={factory.create} />;
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        const rendersAfterMount = renders;
        const [next] = minuteBars(1, 10);
        const [replacement] = minuteBars(1, 10).map((bar) => ({ ...bar, close: 200 }));
        if (!next || !replacement) throw new Error('No bars made');
        await outside(() => {
            feed.update(next);
            feed.update(replacement);
        });
        expect(viewport.calls).toEqual(['setBars(10)', `updateBar(${next.time})`, `updateBar(${next.time})`]);
        expect(feed.bars).toHaveLength(11);
        expect(feed.bars.at(-1)?.close).toBe(200);
        expect(renders).toBe(rendersAfterMount);
        await view.unmount();
        // An unmounted chart is no longer fed.
        await outside(() => feed.update({ ...replacement, close: 201 }));
        expect(viewport.calls.at(-1)).toBe('destroy(0 listeners)');
    });

    test('a value feed and a range feed reach the handles’ setValue', async () => {
        const factory = fakeFactory();
        const bars = new BarFeed(minuteBars(3));
        const line = new ValueFeed([1, 2, 3]);
        const band = new RangeFeed({ first: [1, 2, 3], second: [4, 5, 6] });
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <RangeSeries style={{ fill: '#222222' }} values={band} />
                    <LineSeries style={red} values={line} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        const settled = viewport.calls.length;
        const [next] = minuteBars(1, 3);
        if (!next) throw new Error('No bar made');
        await outside(() => {
            bars.update(next);
            line.setValue(3, 4);
            band.setValue(3, 2, 7);
        });
        expect(viewport.calls.slice(settled)).toEqual([`updateBar(${next.time})`, '#2.setValue(3, 4)', '#1.setValue(3, 2, 7)']);
        await view.unmount();
    });

    test('a series shown again, a viewport made again and a Strict Mode remount each get the whole feed, live values included', async () => {
        const factory = fakeFactory();
        const line = new ValueFeed([1, 2, 3]);
        const ui = (shown: boolean, label = 'One'): ReactNode => (
            <StrictMode>
                <Chart {...baseProps} label={label} bars={minuteBarsOnce} createViewport={factory.create}>
                    <Pane weight={0.5}>{shown && <LineSeries style={red} values={line} />}</Pane>
                </Chart>
            </StrictMode>
        );
        const view = await mount(ui(true));
        // Strict Mode made a viewport, threw it away and made another; the second was fed from the feed.
        expect(factory.made).toHaveLength(2);
        await outside(() => line.setValue(5, 9));
        await view.render(ui(false));
        await view.render(ui(true));
        const viewport = only(factory);
        expect(viewport.calls.slice(-3)).toEqual(['line(1) #3', '#3.setValues(3)', '#3.setValue(5, 9)']);
        await view.render(ui(true, 'Two'));
        const remade = only(factory);
        expect(remade).not.toBe(viewport);
        expect(remade.calls).toEqual(['setBars(10)', 'addPane(0.5) = 1', 'line(1) #1', '#1.setValues(3)', '#1.setValue(5, 9)']);
        await view.unmount();
    });

    test('a feed replaced whole drops its earlier live values', async () => {
        const factory = fakeFactory();
        const line = new ValueFeed([1, 2, 3]);
        line.setValue(3, 4);
        line.setPoints([{ time: minuteBarsOnce[0]!.time, value: 7 }]);
        const view = await mount(
            <Chart {...baseProps} bars={minuteBarsOnce} createViewport={factory.create}>
                <MainPane>
                    <LineSeries style={red} values={line} />
                </MainPane>
            </Chart>
        );
        expect(only(factory).calls).toEqual(['setBars(10)', 'line(0) #1', '#1.setPoints(1)']);
        await view.unmount();
    });

    test('one feed can drive two charts at once', async () => {
        const factory = fakeFactory();
        const bars = new BarFeed(minuteBars(2));
        const view = await mount(
            <>
                <Chart {...baseProps} bars={bars} createViewport={factory.create} />
                <Chart {...baseProps} bars={bars} createViewport={factory.create} />
            </>
        );
        const [next] = minuteBars(1, 2);
        if (!next) throw new Error('No bar made');
        await outside(() => bars.update(next));
        expect(factory.live().map((viewport) => viewport.calls)).toEqual([
            ['setBars(2)', `updateBar(${next.time})`],
            ['setBars(2)', `updateBar(${next.time})`]
        ]);
        await view.unmount();
    });
});

describe('whole data', () => {
    test('arrays are compared by identity: a new array is set whole, the same one is left alone', async () => {
        const factory = fakeFactory();
        const values = [1, 2, 3];
        const first = [1, 2];
        const second = [3, 4];
        const ui = (line: number[], pair: { first: number[]; second: number[] }): ReactNode => (
            <Chart {...baseProps} bars={minuteBarsOnce} createViewport={factory.create}>
                <MainPane>
                    <AreaSeries style={{ color: '#00ff00', width: 1, fill: '#00ff0022' }} values={line} />
                    <HistogramSeries style={{ colors: { by: 'single', color: '#123456' } }} points={histogramPoints} />
                    <RangeSeries style={{ fill: '#222222' }} values={pair} />
                </MainPane>
            </Chart>
        );
        const view = await mount(ui(values, { first, second }));
        const viewport = only(factory);
        const settled = viewport.calls.length;
        // A pair written inline is the same while both arrays are.
        await view.render(ui(values, { first, second }));
        expect(viewport.calls.length).toBe(settled);
        await view.render(ui([...values], { first, second: [5, 6] }));
        expect(viewport.calls.slice(settled)).toEqual(['#1.setValues(3)', '#3.setValues(2, 2)']);
        await view.unmount();
    });

    test('switching a series from an array to a feed and back follows the feed only while it is given', async () => {
        const factory = fakeFactory();
        const feed = new ValueFeed([5, 6]);
        const values = [1, 2, 3];
        const ui = (live: boolean): ReactNode => (
            <Chart {...baseProps} bars={minuteBarsOnce} createViewport={factory.create}>
                <MainPane>{live ? <LineSeries style={red} values={feed} /> : <LineSeries style={red} values={values} />}</MainPane>
            </Chart>
        );
        const view = await mount(ui(false));
        const viewport = only(factory);
        await view.render(ui(true));
        await outside(() => feed.setValue(2, 7));
        await view.render(ui(false));
        await outside(() => feed.setValue(2, 8));
        expect(viewport.calls.slice(2)).toEqual(['#1.setValues(3)', '#1.setValues(2)', '#1.setValue(2, 7)', '#1.setValues(3)']);
        await view.unmount();
    });
});

const minuteBarsOnce = minuteBars(10);
const histogramPoints = [{ time: minuteBarsOnce[1]!.time, value: 5 }];
