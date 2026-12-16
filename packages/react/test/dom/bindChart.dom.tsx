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
