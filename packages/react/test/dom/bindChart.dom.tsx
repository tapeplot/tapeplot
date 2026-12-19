import { ChartEditor, createDrawing, type ChartLayout, type ChartPane, type Study } from '@tapeplot/core';
import { bindChart, darkTheme, lightTheme, type ChartBinding } from '@tapeplot/web';
import { describe, expect, test } from 'bun:test';
import { FakeViewport } from './fakeViewport';
import { baseProps, minuteBars } from './harness';

const study = (id: string, changes: Partial<Study> = {}): Study => ({
    id,
    name: id.toUpperCase(),
    source: id,
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1 }],
    levels: [],
    ...changes
});

const pane = (id: string, weight: number, ...studies: Study[]): ChartPane => ({
    id,
    size: { weight },
    scale: { mode: 'linear', range: 'auto' },
    studies
});

const layout: ChartLayout = {
    version: 1,
    panes: [
        pane('main', 1, study('sma'), study('ema')),
        pane('rsi', 0.5, study('rsi', { levels: [{ id: 'low', value: 30, color: 'neutral', style: 'dashed' }] })),
        pane('macd', 0.5, study('macd'))
    ]
};

const values = { value: [1, 2, 3] };

function bound(
    state: ChartLayout = layout,
    bars = 10
): { editor: ChartEditor; viewport: FakeViewport; binding: ChartBinding; since: () => string[] } {
    const editor = new ChartEditor({ layout: state });
    const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
    if (bars > 0) viewport.setBars(minuteBars(bars));
    const binding = bindChart(viewport, editor, { theme: darkTheme });
    for (const pending of editor.pendingStudies) editor.setStudyData(pending, values);
    let seen = viewport.calls.length;
    const since = (): string[] => {
        const calls = viewport.calls.slice(seen);
        seen = viewport.calls.length;
        return calls;
    };
    return { editor, viewport, binding, since };
}

describe('a chart drawn from an editor', () => {
    test('changing the bar style leaves the panes and studies alone and releasing restores the original style', () => {
        const { editor, viewport, binding, since } = bound({ ...layout, barStyle: 'hollowCandles' });
        expect(viewport.behavior().barStyle).toBe('hollowCandles');
        editor.dispatch({ type: 'setBarStyle', style: 'ohlc' });
        expect(since()).toEqual(['setBehavior({"barStyle":"ohlc"})']);
        editor.undo();
        expect(viewport.behavior().barStyle).toBe('hollowCandles');
        binding.release();
        expect(viewport.behavior().barStyle).toBe('candles');
    });

    test('an older layout takes ordinary candles, then gives back the host style without resetting other controls', () => {
        const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div'), behavior: { barStyle: 'ohlc' } });
        const editor = new ChartEditor({ layout });
        const binding = bindChart(viewport, editor, { theme: darkTheme });
        expect(viewport.behavior().barStyle).toBe('candles');
        viewport.setBehavior({ wheel: false });
        editor.dispatch({ type: 'setBarStyle', style: 'hollowCandles' });
        expect(viewport.behavior()).toMatchObject({ barStyle: 'hollowCandles', wheel: false });
        binding.release();
        editor.undo();
        expect(viewport.behavior()).toMatchObject({ barStyle: 'ohlc', wheel: false });
    });

    test('a live value touches only the series it is for', () => {
        const { editor, since } = bound();
        editor.setStudyValue('rsi', 10, { value: 55 });
        expect(since()).toEqual([expect.stringMatching(/^#\d+\.setValue\(10, 55\)$/)]);
    });

    test('a change of one study leaves every other pane and series alone', () => {
        const { editor, since } = bound();
        editor.dispatch({ type: 'updateSeries', study: 'ema', id: 'line', changes: { width: 3 } });
        const calls = since();
        expect(calls.filter((call) => call.includes('setStyle'))).toHaveLength(1);
        expect(calls.filter((call) => !/setStyle|setSeriesOrder/.test(call))).toEqual([]);
        editor.dispatch({ type: 'updatePane', id: 'rsi', changes: { size: { weight: 0.75 } } });
        expect(since()).toEqual(['setPaneWeight(1, 0.75)']);
        editor.dispatch({
            type: 'updateStudy',
            id: 'rsi',
            changes: { levels: [{ id: 'low', value: 25, color: 'neutral', style: 'dashed' }] }
        });
        expect(since().filter((call) => /addLevel|addLine|remove/.test(call))).toEqual([]);
    });

    test('a new study is empty until its values come, and a series moved between panes brings its values, live ones too', () => {
        const { editor, since } = bound();
        editor.setStudyValue('rsi', 4, { value: 9 });
        since();
        editor.dispatch({ type: 'moveStudy', id: 'rsi', pane: 'macd' });
        const calls = since();
        expect(calls).toContain('removePane(1)');
        expect(calls.some((call) => call.endsWith('.setValue(4, 9)'))).toBe(true);
        editor.dispatch({ type: 'addStudy', study: study('atr'), pane: 'main' });
        expect(since().some((call) => call.endsWith('setValues(0)'))).toBe(true);
        expect(editor.pendingStudies.map(({ id }) => id)).toEqual(['atr']);
    });

    test('lower drawings stay in the document through pane moves, removal, undo and restoring a layout', () => {
        const { editor, viewport } = bound();
        const line = createDrawing('horizontalLine', 'threshold', [{ time: minuteBars(1)[0]!.time, price: 70 }], 60, 'pane:rsi');
        viewport.drawings.apply({ type: 'add', drawing: line });
        expect(viewport.pane(0).drawingPane).toBe('price');
        expect(viewport.pane(1).drawingPane).toBe('pane:rsi');
        editor.dispatch({ type: 'movePane', id: 'rsi', index: 2 });
        expect(viewport.pane(2).drawingPane).toBe('pane:rsi');
        editor.dispatch({ type: 'removePane', id: 'rsi' });
        expect(viewport.paneCount()).toBe(2);
        expect(viewport.pane(1).drawingPane).toBe('pane:macd');
        expect(viewport.drawings.document.drawings).toEqual([line]);
        editor.undo();
        expect(viewport.pane(2).drawingPane).toBe('pane:rsi');
        editor.load({ layout, drawings: editor.drawings });
        expect(viewport.pane(1).drawingPane).toBe('pane:rsi');
        expect(viewport.drawings.document.drawings).toEqual([line]);
    });

    test('panes follow the layout’s order and are found by id', () => {
        const { editor, binding, viewport } = bound();
        let told = 0;
        binding.onPanesChange(() => told++);
        editor.dispatch({ type: 'movePane', id: 'macd', index: 1 });
        expect([binding.paneIndex('macd'), binding.paneIndex('rsi'), binding.paneIndex('nope')]).toEqual([1, 2, null]);
        editor.dispatch({ type: 'updateStudy', id: 'sma', changes: { hidden: true } });
        expect(told).toBe(1);
        editor.dispatch({ type: 'replaceLayout', layout: { version: 1, panes: [pane('price', 1), pane('atr', 0.3, study('atr'))] } });
        expect([binding.paneIndex('price'), binding.paneIndex('atr'), binding.paneIndex('main')]).toEqual([0, 1, null]);
        expect(viewport.paneCount()).toBe(2);
        editor.undo();
        expect(viewport.paneWeights()).toEqual([1, 0.5, 0.5]);
        expect(binding.paneIndex('macd')).toBe(1);
    });

    test('what a person drags becomes the editor’s: an axis in the view, a separator as one step when it is let go', () => {
        const { editor, viewport } = bound({
            ...layout,
            panes: [layout.panes[0]!, { ...layout.panes[1]!, scale: { mode: 'linear', range: { min: 0, max: 100 } } }]
        });
        viewport.userScale(1, { range: { min: 20, max: 40 } });
        expect(editor.view.priceRanges).toEqual({ rsi: { min: 20, max: 40 } });
        expect(editor.canUndo).toBe(false);
        editor.dispatch({ type: 'updatePane', id: 'rsi', changes: { scale: { mode: 'log' } } });
        expect(viewport.priceScaleOptions(1)).toMatchObject({ mode: 'log', range: { min: 20, max: 40 } });
        // A double click asks for `auto`; this layout's own range is another.
        viewport.userScale(1, { range: 'auto' });
        expect(editor.view.priceRanges).toEqual({});
        expect(viewport.priceScaleOptions(1).range).toEqual({ min: 0, max: 100 });
        viewport.userScale(1, { range: 'auto' });
        expect(viewport.priceScaleOptions(1).range).toEqual({ min: 0, max: 100 });

        viewport.userResize([1, 0.6]);
        viewport.userResize([1, 0.8]);
        expect(editor.layout.panes[1]!.size).toEqual({ weight: 0.5 });
        viewport.userResize([1, 0.8], undefined, true);
        expect(editor.layout.panes[1]!.size).toEqual({ weight: 0.8 });
        editor.undo();
        expect(viewport.paneWeights()).toEqual([1, 0.5]);
    });

    test('a view asked for before there are bars is shown when they come', async () => {
        const { editor, viewport } = bound(layout, 0);
        editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 5 } });
        viewport.setBars(minuteBars(50));
        await Promise.resolve();
        const { rightMargin } = viewport.behavior();
        expect(viewport.visibleRange()).toEqual({ from: 49 + rightMargin - 5, to: 49 + rightMargin });
        expect(editor.view.time).toEqual({ kind: 'latest', bars: 5 });
    });

    test('a view by times is the same stretch of time whichever bars come first', () => {
        const { editor, viewport } = bound(layout, 50);
        const from = minuteBars(1, 10)[0]!.time + 30;
        const to = minuteBars(1, 20)[0]!.time;
        editor.dispatch({ type: 'setView', time: { kind: 'range', from, to } });
        expect(viewport.visibleRange()).toEqual({ from: 10.5, to: 20 });
        expect(editor.view.time).toEqual({ kind: 'range', from, to });
        viewport.setBars(minuteBars(100, -50));
        editor.dispatch({ type: 'setView', time: { kind: 'all' } });
        editor.dispatch({ type: 'setView', time: { kind: 'range', from, to } });
        expect(viewport.visibleRange()).toEqual({ from: 60.5, to: 70 });
    });

    test('a view asked for stays through other bars, and goes once a person moves the chart', async () => {
        const { editor, viewport } = bound(layout, 50);
        editor.load({ view: { version: 1, time: { kind: 'latest', bars: 20 }, priceRanges: {} } });
        viewport.setBars(minuteBars(500));
        await Promise.resolve();
        const { rightMargin } = viewport.behavior();
        expect(viewport.visibleRange()).toEqual({ from: 499 + rightMargin - 20, to: 499 + rightMargin });
        expect(editor.view.time).toEqual({ kind: 'latest', bars: 20 });
        viewport.userView({ from: 100, to: 130 });
        viewport.setBars(minuteBars(700));
        await Promise.resolve();
        expect(viewport.visibleRange()).toEqual({ from: 100, to: 130 });
        expect(editor.view.time.kind).toBe('range');
    });

    test('a view with no bars in it shows those beside it, and can be opened again', () => {
        const day = minuteBars(50);
        const nextDay = minuteBars(50, 1440);
        const gap = day.at(-1)!.time;
        const view = { version: 1, time: { kind: 'range', from: gap + 3600, to: gap + 7200 }, priceRanges: {} } as const;
        const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
        viewport.setBars([...day, ...nextDay]);
        const binding = bindChart(viewport, new ChartEditor({ view }), { theme: darkTheme });
        const shown = viewport.visibleRange()!;
        expect(shown.to - shown.from).toBe(1);
        expect(shown.to).toBeGreaterThanOrEqual(49);
        expect(shown.to).toBeLessThanOrEqual(50);
        binding.release();
    });

    test('a listener may change the view or the panes while the chart is following another change', () => {
        const { editor, viewport, binding } = bound(layout, 50);
        let once = true;
        editor.onViewChange(() => {
            if (!once) return;
            once = false;
            editor.dispatch({ type: 'addPane', pane: pane('extra', 1) });
            editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 7 } });
        });
        viewport.userView({ from: 5, to: 25 });
        expect(viewport.paneCount()).toBe(4);
        expect(binding.paneIndex('extra')).toBe(3);
        const { from, to } = viewport.visibleRange()!;
        expect(to - from).toBeCloseTo(7, 9);
        expect(editor.view.time).toEqual({ kind: 'latest', bars: 7 });
    });

    test('a listener that always changes the view back is told so rather than run forever', () => {
        const { editor, viewport } = bound(layout, 50);
        // A chart that zooms in no further than 20 bars, and a host that will not have it.
        const show = viewport.setVisibleRange.bind(viewport);
        viewport.setVisibleRange = ({ from, to }) => show({ from: Math.min(from, to - 20), to });
        editor.onViewChange(({ time }) => {
            if (time.kind === 'latest' && time.bars !== 5) editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 5 } });
        });
        expect(() => editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 6 } })).toThrow('never settle');
    });

    test('panes and outputs may have the names of what every object inherits', () => {
        const named = study('toString', { series: [{ kind: 'line', id: 'line', output: 'constructor', color: 'blue', width: 1 }] });
        const editor = new ChartEditor({ layout: { version: 1, panes: [pane('constructor', 1, named), pane('valueOf', 1)] } });
        const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
        viewport.setBars(minuteBars(10));
        bindChart(viewport, editor, { theme: darkTheme });
        expect(viewport.calls.filter((call) => call.includes('setValues'))).toEqual([expect.stringContaining('setValues(0)')]);
        expect(viewport.priceScaleOptions(0).range).toBe('auto');
        viewport.userScale(1, { range: { min: 1, max: 2 } });
        expect(editor.view.priceRanges).toEqual({ valueOf: { min: 1, max: 2 } });
    });

    test('columns colored by the bar are drawn on a chart of times, and take its colors once it has bars', () => {
        const up = { color: 'up', opacity: 1 } as const;
        const down = { color: 'down', opacity: 1 } as const;
        const volume = study('volume', {
            series: [
                { kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1 },
                { kind: 'histogram', id: 'columns', output: 'value', colors: { by: 'barDirection', up, down, flat: 'down' } }
            ]
        });
        const editor = new ChartEditor();
        const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
        viewport.setTimes(minuteBars(10).map(({ time }) => time));
        bindChart(viewport, editor, { theme: darkTheme });
        editor.dispatch({ type: 'addStudy', study: volume, pane: 'main' });
        expect(editor.study('volume')).not.toBeNull();
        viewport.setBars(minuteBars(10));
        viewport.userView({ from: 2, to: 8 });
        expect(viewport.calls.filter((call) => call.includes('setStyle'))).toEqual([expect.stringContaining('"by":"barDirection"')]);
    });

    test('a chart that cannot be bound is let go of, and the next editor finds it as it was', () => {
        const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
        viewport.setBars(minuteBars(10));
        const before = viewport.priceScaleOptions(0);
        const shaded = study('zone', {
            series: [{ kind: 'range', id: 'fill', outputs: ['a', 'b'], fill: { color: 'blue', opacity: 0.5 } }]
        });
        const fine: ChartLayout = {
            version: 1,
            panes: [{ ...pane('main', 1, study('sma'), shaded), scale: { mode: 'log', range: 'auto', decimals: 6, floor: 1 } }]
        };
        const broken = new ChartEditor({ layout: fine });
        expect(() => bindChart(viewport, broken, { theme: darkTheme, colors: { blue: 'royalblue' as never } })).toThrow();
        expect([viewport.drawings.isOwned, viewport.listenerCount(), viewport.paneCount()]).toEqual([false, 0, 1]);
        bindChart(viewport, broken, { theme: darkTheme }).release();
        expect(viewport.priceScaleOptions(0)).toEqual(before);
    });

    test('a listener that lets go of the chart ends what it was following', () => {
        const { editor, viewport } = (() => {
            const editor = new ChartEditor({ layout });
            let binding: ChartBinding | null = null;
            const stop = (): void => {
                binding?.release();
                viewport.destroy();
            };
            editor.onStudyDataChange(stop);
            const viewport = new FakeViewport({ ...baseProps, container: document.createElement('div') });
            viewport.setBars(minuteBars(10));
            binding = bindChart(viewport, editor, { theme: darkTheme });
            return { editor, viewport };
        })();
        expect(() => editor.setStudyData('sma', values)).not.toThrow();
        expect(viewport.destroyed).toBe(true);
        expect(() => editor.dispatch({ type: 'removeStudy', id: 'sma' })).not.toThrow();
    });

    test('actions reach the drawings and the crosshair, and drawings share the editor’s history', () => {
        const { editor, viewport } = bound();
        const line = createDrawing('horizontalLine', 'a', [{ time: minuteBars(1)[0]!.time, price: 100 }], 60);
        viewport.drawings.apply({ type: 'add', drawing: line });
        expect(editor.drawings.drawings).toHaveLength(1);
        editor.dispatch({ type: 'selectDrawing', id: 'a' });
        expect(viewport.drawings.selection).toBe('a');
        editor.dispatch({ type: 'armTool', tool: 'ray' });
        expect(viewport.drawings.tool).toBe('ray');
        editor.dispatch({ type: 'showCrosshair', time: minuteBars(1, 3)[0]!.time });
        expect(viewport.linkedTime).toBe(minuteBars(1, 3)[0]!.time);
        editor.dispatch({ type: 'showCrosshair', time: null });
        expect(viewport.linkedTime).toBeNull();
        viewport.drawings.undo();
        expect(editor.drawings.drawings).toEqual([]);
    });

    test('a theme recolors what follows it and leaves a color of the layout’s own', () => {
        const own = study('own', { series: [{ kind: 'line', id: 'line', output: 'value', color: '#123456', width: 1 }] });
        const { binding, since } = bound({ version: 1, panes: [pane('main', 1, study('sma'), own)] });
        binding.setTheme(lightTheme);
        expect(since().filter((call) => call.includes('setStyle'))).toHaveLength(1);
        binding.setTheme(lightTheme, { blue: '#000011' });
        expect(since().filter((call) => call.includes('setStyle'))).toEqual([expect.stringContaining('#000011')]);
    });

    test('refuses a chart with panes of its own, and one that is bound already', () => {
        const { viewport } = bound({ version: 1, panes: [pane('main', 1)] });
        expect(() => bindChart(viewport, new ChartEditor(), { theme: darkTheme })).toThrow('already have an owner');
        const other = new FakeViewport({ ...baseProps, container: document.createElement('div') });
        other.addPane(1);
        expect(() => bindChart(other, new ChartEditor(), { theme: darkTheme })).toThrow('already has 2');
    });

    test('release takes off what it drew and stops following, and is safe after destroy', () => {
        const { editor, viewport, binding, since } = bound();
        binding.release();
        expect(viewport.paneCount()).toBe(1);
        expect(viewport.listenerCount()).toBe(0);
        since();
        editor.dispatch({ type: 'removeStudy', id: 'sma' });
        editor.setStudyData('ema', values);
        expect(since()).toEqual([]);
        expect(viewport.drawings.isOwned).toBe(false);
        bindChart(viewport, editor, { theme: darkTheme }).release();
        const again = bindChart(viewport, editor, { theme: darkTheme });
        viewport.destroy();
        expect(() => again.release()).not.toThrow();
    });
});
