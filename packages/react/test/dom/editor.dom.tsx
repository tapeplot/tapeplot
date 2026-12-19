import { buildScene, ChartEditor, createDrawing, type ChartLayout, type ChartPane, type Study } from '@tapeplot/core';
import { lightTheme } from '@tapeplot/web';
import { describe, expect, test } from 'bun:test';
import { StrictMode, type ReactNode } from 'react';
import {
    Chart,
    DrawingTools,
    EditorChart,
    EditorPane,
    Level,
    LineSeries,
    MainPane,
    Pane,
    PaneScene,
    useChartEditor,
    useEditorState
} from '../../src/index';
import { baseProps, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(20);
const study = (id: string): Study => ({
    id,
    name: id.toUpperCase(),
    source: id,
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1 }],
    levels: []
});
const pane = (id: string, ...studies: Study[]): ChartPane => ({
    id,
    size: { weight: 1 },
    scale: { mode: 'linear', range: 'auto' },
    studies
});
const layout: ChartLayout = { version: 1, panes: [pane('main', study('sma')), pane('rsi', study('rsi')), pane('macd', study('macd'))] };
const level = { price: 100, color: '#ff0000', style: 'solid' } as const;

describe('<EditorChart>', () => {
    test('a behavior prop change keeps the editor’s bar style and another editor brings its own', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout });
        const ui = (source: ChartEditor, wheel: boolean): ReactNode => (
            <EditorChart
                {...baseProps}
                bars={bars}
                editor={source}
                behavior={{ wheel, barStyle: 'ohlc' }}
                createViewport={factory.create}
            />
        );
        const view = await mount(ui(editor, true));
        const viewport = only(factory);
        expect(viewport.behavior().barStyle).toBe('candles');
        await outside(() => editor.dispatch({ type: 'setBarStyle', style: 'hollowCandles' }));
        await view.render(ui(editor, false));
        expect(viewport.behavior()).toMatchObject({ wheel: false, barStyle: 'hollowCandles' });
        await view.render(ui(new ChartEditor(), false));
        expect(viewport.behavior().barStyle).toBe('candles');
        expect(factory.made).toHaveLength(1);
        await view.unmount();
    });

    test('draws the editor, follows it without rendering, and leaves nothing behind', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout, view: { version: 1, time: { kind: 'latest', bars: 5 }, priceRanges: {} } });
        let renders = 0;
        function App(): ReactNode {
            renders++;
            return (
                <StrictMode>
                    <EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create} />
                </StrictMode>
            );
        }
        const view = await mount(<App />);
        const viewport = only(factory);
        const mounted = renders;
        expect(viewport.paneCount()).toBe(3);
        expect(viewport.visibleRange()!.from).toBeCloseTo(19 + viewport.behavior().rightMargin - 5, 9);
        await outside(() => editor.dispatch({ type: 'removeStudy', id: 'rsi' }));
        expect(viewport.paneCount()).toBe(2);
        expect(renders).toBe(mounted);
        await view.unmount();
        expect(viewport.calls.at(-1)).toBe('destroy(0 listeners)');
        // The editor goes on without a chart, and draws another when one comes.
        editor.undo();
        const again = await mount(<EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create} />);
        expect(only(factory).paneCount()).toBe(3);
        await again.unmount();
    });

    test('keeps layout, view and drawings through a chart made again', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout });
        const ui = (label: string): ReactNode => (
            <EditorChart {...baseProps} label={label} editor={editor} bars={bars} createViewport={factory.create}>
                <DrawingTools />
            </EditorChart>
        );
        const view = await mount(ui('One'));
        await outside(() => {
            only(factory).userScale(1, { range: { min: 1, max: 2 } });
            only(factory).userView({ from: 2, to: 8 });
            only(factory).drawings.apply({
                type: 'add',
                drawing: createDrawing('horizontalLine', 'a', [{ time: bars[0]!.time, price: 100 }], 60)
            });
        });
        await view.render(ui('Two'));
        const viewport = only(factory);
        expect(factory.made).toHaveLength(2);
        expect(viewport.priceScaleOptions(1).range).toEqual({ min: 1, max: 2 });
        expect(viewport.visibleRange()).toEqual({ from: 2, to: 8 });
        expect(viewport.drawings.document).toBe(editor.drawings);
        expect(editor.drawings.drawings).toHaveLength(1);
        await outside(() => viewport.drawings.undo());
        expect(editor.drawings.drawings).toHaveLength(0);
        await view.unmount();
    });

    test('takes another editor, and another theme and colors, in place', async () => {
        const factory = fakeFactory();
        const first = new ChartEditor({ layout });
        const second = new ChartEditor({ layout: { version: 1, panes: [pane('main'), pane('atr', study('atr'))] } });
        const ui = (editor: ChartEditor, theme = baseProps.theme, colors?: { blue: string }): ReactNode => (
            <EditorChart {...baseProps} theme={theme} colors={colors} editor={editor} bars={bars} createViewport={factory.create}>
                <EditorPane id="main">
                    <Level {...level} />
                </EditorPane>
            </EditorChart>
        );
        const view = await mount(ui(first));
        await view.render(ui(second));
        const viewport = only(factory);
        expect(factory.made).toHaveLength(1);
        expect(viewport.paneCount()).toBe(2);
        await outside(() => first.dispatch({ type: 'removePane', id: 'rsi' }));
        expect(viewport.paneCount()).toBe(2);
        await view.render(ui(second, lightTheme));
        expect(viewport.theme).toBe(lightTheme);
        const settled = viewport.calls.length;
        await view.render(ui(second, lightTheme, { blue: '#000011' }));
        expect(viewport.calls.slice(settled).filter((call) => call.includes('setStyle'))).toEqual([expect.stringContaining('#000011')]);
        const before = viewport.calls.length;
        await view.render(ui(second, lightTheme, { blue: '#000011' }));
        expect(viewport.calls).toHaveLength(before);
        await view.unmount();
    });

    test('throws for what its editor holds', async () => {
        const editor = new ChartEditor({ layout });
        const refused: [ReactNode, string][] = [
            [<Pane weight={1} key="p" />, '<Pane> cannot be inside an <EditorChart>'],
            [<MainPane key="m" />, '<MainPane> cannot be inside an <EditorChart>'],
            [
                <EditorPane id="main" key="s">
                    <LineSeries style={{ color: '#ff0000', width: 1 }} values={[1]} />
                </EditorPane>,
                '<LineSeries> cannot be inside an <EditorChart>'
            ],
            [<DrawingTools defaultDocument={{ version: 1, drawings: [] }} key="d" />, 'takes no document inside an <EditorChart>']
        ];
        for (const [child, message] of refused) {
            const factory = fakeFactory();
            const ui = (
                <EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create}>
                    {child}
                </EditorChart>
            );
            await expect(mount(ui)).rejects.toThrow(message);
        }
        const plain = fakeFactory();
        await expect(
            mount(
                <Chart {...baseProps} bars={bars} createViewport={plain.create}>
                    <EditorPane id="main" />
                </Chart>
            )
        ).rejects.toThrow('<EditorPane> must be inside an <EditorChart>');
    });
});

describe('<EditorPane>', () => {
    test('follows its pane to another place, off the chart and back', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout });
        const scene = buildScene([]);
        const view = await mount(
            <EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create}>
                <EditorPane id="macd">
                    <Level {...level} />
                    <PaneScene scene={scene} />
                    <b id="macd">MACD</b>
                </EditorPane>
            </EditorChart>
        );
        const viewport = only(factory);
        const box = (): CSSStyleDeclaration => view.container.querySelector<HTMLElement>('#macd')!.parentElement!.style;
        await outside(() => viewport.drawFrame());
        expect(viewport.sceneOf(2)).toBe(scene);
        const top = box().top;
        await outside(() => {
            editor.dispatch({ type: 'movePane', id: 'macd', index: 1 });
            viewport.drawFrame();
        });
        expect(viewport.sceneOf(1)).toBe(scene);
        expect(box().top).not.toBe(top);
        await outside(() => {
            editor.dispatch({ type: 'removePane', id: 'macd' });
            viewport.drawFrame();
        });
        expect(box().display).toBe('none');
        await outside(() => {
            editor.undo();
            viewport.drawFrame();
        });
        expect(viewport.sceneOf(1)).toBe(scene);
        expect(box().display).not.toBe('none');
        await view.unmount();
    });

    test('lets go of the main pane when a layout gives it another id', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout });
        const scene = buildScene([]);
        const view = await mount(
            <EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create}>
                <EditorPane id="main">
                    <PaneScene scene={scene} />
                </EditorPane>
            </EditorChart>
        );
        const viewport = only(factory);
        expect(viewport.sceneOf(0)).toBe(scene);
        await outside(() =>
            editor.dispatch({ type: 'replaceLayout', layout: { version: 1, panes: [pane('price'), pane('main', study('a'))] } })
        );
        expect(viewport.sceneOf(0)).toBeNull();
        expect(viewport.sceneOf(1)).toBe(scene);
        await outside(() => editor.undo());
        expect(viewport.sceneOf(0)).toBe(scene);
        await view.unmount();
    });
});

describe('hooks', () => {
    test('useEditorState renders for the layout, the history and pending studies, not for the view or a live value', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ layout });
        const seen: string[] = [];
        function Controls(): ReactNode {
            const { layout: now, canUndo, pendingStudies } = useEditorState(useChartEditor());
            seen.push(`${now.panes.length} ${canUndo} ${pendingStudies.length}`);
            return null;
        }
        const view = await mount(
            <EditorChart {...baseProps} editor={editor} bars={bars} createViewport={factory.create}>
                <Controls />
            </EditorChart>
        );
        await outside(() => editor.setStudyData('sma', { value: [1] }));
        await outside(() => editor.setStudyValue('sma', 1, { value: 2 }));
        await outside(() => only(factory).userView({ from: 1, to: 4 }));
        await outside(() => editor.dispatch({ type: 'removeStudy', id: 'macd' }));
        expect(seen).toEqual(['3 false 3', '3 false 2', '2 true 1']);
        await view.unmount();
        function Lost(): ReactNode {
            useChartEditor();
            return null;
        }
        await expect(mount(<Lost />)).rejects.toThrow('useChartEditor must be used inside an <EditorChart>');
    });
});
