import { describe, expect, test } from 'bun:test';
import { createDrawing, type DrawingDocument } from '@tapeplot/core';
import { DRAWING_TOOLS } from '@tapeplot/core/internal';
import { darkTheme } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';
import {
    Chart,
    DRAWING_CONTROLS_STYLE,
    DrawingPrompt,
    DrawingRail,
    DrawingToolbar,
    DrawingTools,
    MainPane,
    placeDrawingToolbar,
    useChartDrawings
} from '../../src/index';
import { baseProps, button, click, drawn, fakeFactory, minuteBars, mount, only, outside, type Mounted } from './harness';

const bars = minuteBars(20);
const line = createDrawing('horizontalLine', 'line', [{ time: bars[5]!.time, price: 105 }], 60);
const note = createDrawing(
    'callout',
    'note',
    [
        { time: bars[5]!.time, price: 104 },
        { time: bars[8]!.time, price: 110 }
    ],
    60
);
const documentOf = (...drawings: DrawingDocument['drawings']): DrawingDocument => ({ version: 1, drawings });

describe('the drawing rail', () => {
    test('has the pointer, every tool, then magnet, keep drawing, hide all and remove all, as named buttons', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools shortcuts={{ t: 'trendLine' }} />
            </Chart>
        );
        const rail = view.container.querySelector<HTMLElement>('[data-tapeplot-controls="rail"]');
        if (!rail) throw new Error('No rail');
        expect(rail.getAttribute('role')).toBe('toolbar');
        const names = Array.from(rail.querySelectorAll('button')).map((element) => element.getAttribute('aria-label'));
        expect(names).toEqual([
            'Pointer',
            'Trend line',
            'Ray',
            'Extended line',
            'Horizontal line',
            'Horizontal ray',
            'Vertical line',
            'Arrow',
            'Polyline',
            'Zone',
            'Ellipse',
            'Parallel channel',
            'Regression channel',
            'Andrews pitchfork',
            'Fibonacci retracement',
            'Fibonacci extension',
            'Position',
            'Anchored VWAP',
            'Ruler',
            'Callout',
            'Text note',
            'Magnet',
            'Keep drawing',
            'Hide all drawings',
            'Remove all drawings'
        ]);
        expect(DRAWING_TOOLS).toHaveLength(20);
        // Every glyph is its own: no two tools look the same.
        const glyphs = Array.from(rail.querySelectorAll('button svg')).map((svg) => svg.innerHTML);
        expect(new Set(glyphs).size).toBe(names.length);
        expect(button(rail, 'Trend line').title).toBe('Trend line (T)');
        expect(button(rail, 'Pointer').getAttribute('aria-pressed')).toBe('true');
        await view.unmount();
    });

    test('arms a tool, presses its button, and a second press goes back to the pointer', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools />
            </Chart>
        );
        const drawings = only(factory).drawings;
        await click(button(view.container, 'Zone'));
        expect(drawings.tool).toBe('zone');
        expect(button(view.container, 'Zone').getAttribute('aria-pressed')).toBe('true');
        expect(button(view.container, 'Pointer').getAttribute('aria-pressed')).toBe('false');
        await click(button(view.container, 'Zone'));
        expect(drawings.tool).toBeNull();
        await click(button(view.container, 'Magnet'));
        expect(drawings.switches.magnet).toBe(true);
        expect(button(view.container, 'Magnet').getAttribute('aria-pressed')).toBe('true');
        await view.unmount();
    });

    test('remove all asks first, and is one step that undo takes back', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(line, note)} />
            </Chart>
        );
        const drawings = only(factory).drawings;
        await click(button(view.container, 'Remove all drawings'));
        expect(drawings.document.drawings).toHaveLength(2);
        await click(button(view.container, 'Keep the drawings'));
        expect(drawings.document.drawings).toHaveLength(2);
        await click(button(view.container, 'Remove all drawings'));
        await click(button(view.container, 'Remove all 2 drawings'));
        expect(drawings.document.drawings).toEqual([]);
        expect(button(view.container, 'Remove all drawings').disabled).toBe(true);
        await outside(() => drawings.undo());
        expect(drawings.document.drawings.map((drawing) => drawing.id)).toEqual(['line', 'note']);
        await view.unmount();
    });

    test('works beside a chart, given the drawings and a theme, and is disabled without drawings', async () => {
        const view = await mount(<DrawingRail drawings={null} theme={darkTheme} orientation="horizontal" />);
        const rail = view.container.querySelector<HTMLElement>('[data-tapeplot-controls="rail"]');
        expect(rail?.getAttribute('aria-orientation')).toBe('horizontal');
        expect(button(view.container, 'Trend line').disabled).toBe(true);
        await view.unmount();
    });
});

describe('the document, controlled and not', () => {
    test('uncontrolled: starts from the default document and reports each change', async () => {
        const factory = fakeFactory();
        const changes: DrawingDocument[] = [];
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(line)} onDocumentChange={(next) => changes.push(next)} />
            </Chart>
        );
        const drawings = only(factory).drawings;
        expect(drawings.document.drawings).toEqual([line]);
        await outside(() => drawings.apply({ type: 'remove', id: 'line' }));
        expect(drawings.document.drawings).toEqual([]);
        expect(changes).toHaveLength(1);
        await view.unmount();
    });

    test('controlled: a change is proposed and drawn only once the host passes it back', async () => {
        const factory = fakeFactory();
        const proposals: DrawingDocument[] = [];
        let accept = true;
        function Host(): ReactNode {
            const [document, setDocument] = useState(documentOf(line));
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    <DrawingTools
                        document={document}
                        onDocumentChange={(next) => {
                            proposals.push(next);
                            if (accept) setDocument(next);
                        }}
                    />
                </Chart>
            );
        }
        const view = await mount(<Host />);
        const drawings = only(factory).drawings;
        expect(drawings.isControlled).toBe(true);
        accept = false;
        await outside(() => drawings.apply({ type: 'update', id: 'line', changes: { locked: true } }));
        expect(proposals).toHaveLength(1);
        expect(drawings.document.drawings[0]!.locked).toBe(false);
        accept = true;
        await outside(() => drawings.apply({ type: 'update', id: 'line', changes: { hidden: true } }));
        // Two changes before the host answered both count: the second was worked out from the first.
        expect(drawings.document.drawings[0]).toMatchObject({ locked: true, hidden: true });
        await outside(() => drawings.undo());
        expect(drawings.document.drawings[0]).toMatchObject({ locked: true, hidden: false });
        await view.unmount();
    });

    test('a chart made again keeps the document and switches', async () => {
        const factory = fakeFactory();
        const ui = (label: string): ReactNode => (
            <Chart {...baseProps} label={label} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools />
            </Chart>
        );
        const view = await mount(ui('first'));
        const first = only(factory).drawings;
        await outside(() => {
            first.apply({ type: 'add', drawing: line });
            first.setSwitches({ magnet: true });
        });
        await view.render(ui('second'));
        const second = only(factory).drawings;
        expect(second).not.toBe(first);
        expect(second.document.drawings).toEqual([line]);
        expect(second.switches.magnet).toBe(true);
        await view.unmount();
    });
});

describe("the selected drawing's toolbar", () => {
    test('shows for a selection, changes its style and options as one step each, and locks and deletes it', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(line)} />
            </Chart>
        );
        const viewport = only(factory);
        const drawings = viewport.drawings;
        await outside(() => drawings.select('line'));
        await drawn(viewport, { left: 100, top: 200, width: 300, height: 4 });
        const toolbar = view.container.querySelector<HTMLElement>('[data-tapeplot-controls="toolbar"]');
        if (!toolbar) throw new Error('No toolbar for the selection');
        expect(toolbar.getAttribute('aria-label')).toBe('Horizontal line options');
        await click(button(toolbar, 'Color: Blue'));
        expect(drawings.document.drawings[0]!.style.color).toBe('blue');
        await click(button(toolbar, 'Width 3'));
        await click(button(toolbar, 'Dashed'));
        expect(drawings.document.drawings[0]!.style).toMatchObject({ width: 3, dash: 'dashed' });
        await click(button(toolbar, 'Price on the axis'));
        expect(drawings.document.drawings[0]!.options).toEqual({ axisLabel: false });
        await click(button(toolbar, 'Lock'));
        expect(drawings.document.drawings[0]!.locked).toBe(true);
        await outside(() => drawings.undo());
        expect(drawings.document.drawings[0]!.locked).toBe(false);
        await click(button(toolbar, 'Delete'));
        expect(drawings.document.drawings).toEqual([]);
        expect(view.container.querySelector('[data-tapeplot-controls="toolbar"]')).toBeNull();
        await view.unmount();
    });

    test('goes above the selection, below it without room above, and at the edge covering least when neither fits', () => {
        const toolbar = { width: 200, height: 30 };
        const chart = { width: 800, height: 600 };
        expect(placeDrawingToolbar({ left: 300, top: 300, width: 100, height: 50 }, toolbar, chart)).toEqual({ left: 250, top: 262 });
        expect(placeDrawingToolbar({ left: 300, top: 20, width: 100, height: 50 }, toolbar, chart)).toEqual({ left: 250, top: 78 });
        // A selection as tall as the chart: at the top edge, which covers no more than the bottom would.
        expect(placeDrawingToolbar({ left: 0, top: 0, width: 40, height: 600 }, toolbar, chart)).toEqual({ left: 8, top: 8 });
        // Never past the right edge.
        expect(placeDrawingToolbar({ left: 760, top: 300, width: 30, height: 30 }, toolbar, chart).left).toBe(592);
    });
});

describe('the callout editor', () => {
    test('opens for a text note too, named after it and set in the size of its text', async () => {
        const textNote = createDrawing('textNote', 'text', [{ time: bars[5]!.time, price: 104 }], 60);
        const large = { ...textNote, options: { text: 'Gap', size: 'large' as const } };
        const fontSizes: number[] = [];
        for (const drawing of [textNote, large]) {
            const factory = fakeFactory();
            const view = await mount(
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    <DrawingTools defaultDocument={documentOf(drawing)} />
                </Chart>
            );
            const viewport = only(factory);
            await drawn(viewport, { left: 120, top: 80, width: 70, height: 26 });
            await outside(() => viewport.drawings.editText('text'));
            const area = view.container.querySelector<HTMLTextAreaElement>('[data-tapeplot-callout-editor]');
            if (!area) throw new Error('No editor');
            expect(area.getAttribute('aria-label')).toBe('Text note text');
            fontSizes.push(parseFloat(area.style.fontSize));
            await outside(() => {
                area.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            });
            expect(viewport.drawings.document.drawings[0]).toEqual(drawing);
            await view.unmount();
        }
        expect(fontSizes[1]!).toBeGreaterThan(fontSizes[0]!);
    });

    test('opens over the callout with its text; Escape keeps the text, Cmd/Ctrl+Enter commits, and keys never reach the chart', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(note)} />
            </Chart>
        );
        const viewport = only(factory);
        const drawings = viewport.drawings;
        await drawn(viewport, { left: 120, top: 80, width: 70, height: 26 });
        await outside(() => drawings.editText('note'));
        const area = view.container.querySelector<HTMLTextAreaElement>('[data-tapeplot-callout-editor]');
        if (!area) throw new Error('No callout editor');
        expect(area.value).toBe('Note');
        expect(area.style.left).toBe('120px');
        expect(area.style.top).toBe('80px');
        let reachedPage = 0;
        const onPage = (): void => {
            reachedPage++;
        };
        document.addEventListener('keydown', onPage);
        await outside(() => {
            area.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
        });
        expect(reachedPage).toBe(0);
        expect(drawings.document.drawings).toHaveLength(1);
        await outside(() => {
            area.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
        expect(drawings.editing).toBeNull();
        expect(drawings.document.drawings[0]).toEqual(note);
        await outside(() => drawings.editText('note'));
        const again = view.container.querySelector<HTMLTextAreaElement>('[data-tapeplot-callout-editor]');
        if (!again) throw new Error('No callout editor the second time');
        await outside(() => {
            // Through the prototype's setter, as typing does, so React sees a change to report.
            if (!Reflect.set(window.HTMLTextAreaElement.prototype, 'value', 'Breakout\nretest', again))
                throw new Error('The text was not set');
            again.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
        await outside(() => {
            again.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
        });
        document.removeEventListener('keydown', onPage);
        expect(reachedPage).toBe(0);
        const edited = drawings.document.drawings[0]!;
        expect(edited.tool === 'callout' && edited.options.text).toBe('Breakout\nretest');
        expect(view.container.querySelector('[data-tapeplot-callout-editor]')).toBeNull();
        await view.unmount();
    });
});

/** The drawing controls' style elements React has hoisted for a mounted tree. */
const controlsStyles = (view: Mounted): HTMLStyleElement[] =>
    Array.from(view.hoisted.querySelectorAll<HTMLStyleElement>('style[data-href="tapeplot-drawing-controls"]'));

/** The toolbar alone, inside a chart, for the chart's drawings. */
function ToolbarOnly({ nonce }: { nonce: string }): ReactNode {
    return <DrawingToolbar drawings={useChartDrawings()} theme={darkTheme} nonce={nonce} />;
}

describe("the drawing controls' style sheet", () => {
    test('is one style element, holding DRAWING_CONTROLS_STYLE, with no nonce when none is given', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(line)} />
            </Chart>,
            { shadow: true }
        );
        const viewport = only(factory);
        await outside(() => viewport.drawings.select('line'));
        await drawn(viewport, { left: 100, top: 200, width: 300, height: 4 });
        expect(view.container.querySelector('[data-tapeplot-controls="toolbar"]')).not.toBeNull();
        const styles = controlsStyles(view);
        expect(styles.map((style) => [style.textContent, style.hasAttribute('nonce')])).toEqual([[DRAWING_CONTROLS_STYLE, false]]);
        await view.unmount();
    });

    test('carries the nonce given to DrawingTools, and to the rail, the toolbar and the prompt alone', async () => {
        const cases: [string, (nonce: string) => ReactNode][] = [
            ['DrawingTools', (nonce) => <DrawingTools nonce={nonce} />],
            ['DrawingRail', (nonce) => <DrawingRail drawings={null} theme={darkTheme} nonce={nonce} />],
            ['DrawingToolbar', (nonce) => <ToolbarOnly nonce={nonce} />],
            ['DrawingPrompt', (nonce) => <DrawingPrompt drawings={null} theme={darkTheme} nonce={nonce} />]
        ];
        for (const [name, controls] of cases) {
            const factory = fakeFactory();
            const nonce = `nonce-${name}`;
            const view = await mount(
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    {controls(nonce)}
                </Chart>,
                { shadow: true }
            );
            if (name === 'DrawingToolbar') {
                const viewport = only(factory);
                await outside(() => viewport.drawings.setDocument(documentOf(line)));
                await outside(() => viewport.drawings.select('line'));
                await drawn(viewport, { left: 100, top: 200, width: 300, height: 4 });
                expect(view.container.querySelector('[data-tapeplot-controls="toolbar"]'), name).not.toBeNull();
            }
            expect(
                controlsStyles(view).map((style) => style.getAttribute('nonce')),
                name
            ).toEqual([nonce]);
            await view.unmount();
        }
    });
});
