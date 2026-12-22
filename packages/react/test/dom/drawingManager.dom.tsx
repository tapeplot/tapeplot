import { describe, expect, test } from 'bun:test';
import { ChartEditor, createDrawing, indicatorPane, type Drawing, type DrawingDocument } from '@tapeplot/core';
import { ChartDrawings, darkTheme } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';
import { Chart, DrawingManager, DrawingTools, EditorChart, MainPane, useChartDrawings, useChartTheme } from '../../src/index';
import { baseProps, button, click, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(20);
const anchor = { time: bars[4]!.time, price: 104 };
const line = createDrawing('horizontalLine', 'line', [anchor], 60);
const note = createDrawing('callout', 'note', [anchor, { time: bars[10]!.time, price: 111 }], 60);
const indicator = createDrawing('horizontalLine', 'rsi', [{ ...anchor, price: 70 }], 60, indicatorPane('RSI 14'));
const documentOf = (...drawings: Drawing[]): DrawingDocument => ({ version: 1, drawings });
const manager = (drawings: ChartDrawings | null): ReactNode => <DrawingManager drawings={drawings} theme={darkTheme} />;
const rows = (container: HTMLElement): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('li')];
const select = (row: HTMLElement): HTMLButtonElement => row.querySelector('button')!;
const press = (key: string) =>
    outside(() => document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })));

function OnChart(): ReactNode {
    return <DrawingManager drawings={useChartDrawings()} theme={useChartTheme()} />;
}

describe('the drawing manager', () => {
    test('starts empty, follows chart selection and returns to the pointer when selecting a drawing', async () => {
        const view = await mount(manager(null));
        expect(view.container.textContent).toContain('No drawings');
        const factory = fakeFactory();
        await view.render(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <DrawingTools defaultDocument={documentOf(line, note)} />
                <OnChart />
            </Chart>
        );
        const drawings = only(factory).drawings;
        const panel = view.container.querySelector<HTMLElement>('section[aria-label="Drawings"]')!;
        const [front, back] = rows(panel);
        expect(select(front!).textContent).toContain(note.options.text);
        expect(select(back!).getAttribute('aria-label')).toBe('Horizontal line · 104');
        await outside(() => drawings.select('note'));
        expect(select(front!).getAttribute('aria-pressed')).toBe('true');
        await outside(() => drawings.arm('ray'));
        await click(select(back!));
        expect(drawings.tool).toBeNull();
        expect(drawings.selection).toBe('line');
        expect(select(front!).getAttribute('aria-pressed')).toBe('false');
        await click(select(back!));
        expect(drawings.selection).toBeNull();
        expect(drawings.canUndo).toBe(false);
        await view.unmount();
    });

    test('keeps hidden drawings reachable and restores individual visibility after the shared switch', async () => {
        const drawings = new ChartDrawings({ document: documentOf(line, note) });
        const view = await mount(manager(drawings));
        const [front, back] = rows(view.container);
        await click(select(front!));
        await click(button(front!, 'Lock'));
        expect(drawings.selectedDrawing?.locked).toBe(true);
        await click(button(front!, 'Hide'));
        expect(drawings.selection).toBeNull();
        expect(select(front!).disabled).toBe(true);
        await outside(() => drawings.setSwitches({ hideAll: true }));
        expect(select(back!).disabled).toBe(true);
        expect(button(front!, 'Show').disabled).toBe(true);
        await click(button(view.container, 'Hide all drawings'));
        expect(drawings.switches.hideAll).toBe(false);
        expect(select(front!).disabled).toBe(true);
        expect(select(back!).disabled).toBe(false);
        await click(button(front!, 'Show'));
        await click(select(front!));
        expect(drawings.selectedDrawing?.locked).toBe(true);
        await click(button(front!, 'Unlock'));
        expect(drawings.selectedDrawing).toEqual(note);
        await view.unmount();
    });

    test('heads each pane with the name the host gives it', async () => {
        const drawings = new ChartDrawings({ document: documentOf(line, indicator) });
        const view = await mount(
            <DrawingManager
                drawings={drawings}
                theme={darkTheme}
                paneName={(pane) => (pane === 'price' ? 'Kurs' : `Relative strength (${pane})`)}
            />
        );
        const headings = [...view.container.querySelectorAll('ol')].map((list) => list.getAttribute('aria-label'));
        expect(headings).toEqual(['Kurs', 'Relative strength (pane:RSI 14)']);
        expect(view.container.textContent).toContain('Relative strength (pane:RSI 14)');
        await view.unmount();
    });

    test('moves one place within the pane even with an interleaved document, and undo restores the exact order', async () => {
        const original = documentOf(line, indicator, note);
        const drawings = new ChartDrawings({ document: original });
        const view = await mount(manager(drawings));
        const price = view.container.querySelector<HTMLElement>('ol[aria-label="Price"]')!;
        const rsi = view.container.querySelector<HTMLElement>('ol[aria-label="RSI 14"]')!;
        const [front, back] = rows(price);
        expect(button(rsi, 'Bring forward').disabled).toBe(true);
        expect(button(rsi, 'Send backward').disabled).toBe(true);
        expect(button(front!, 'Bring forward').disabled).toBe(true);
        expect(button(back!, 'Send backward').disabled).toBe(true);
        await click(button(front!, 'Send backward'));
        expect(drawings.document).toEqual(documentOf(note, line, indicator));
        expect(view.container.querySelector('ol')).toBe(price);
        await click(button(view.container, 'Undo'));
        expect(view.container.querySelector('ol')).toBe(price);
        await click(select(back!));
        await click(button(back!, 'Bring forward'));
        expect(rows(price)[0]).toBe(back!);
        expect(drawings.document).toEqual(documentOf(indicator, note, line));
        expect(drawings.selection).toBe('line');
        await click(button(view.container, 'Undo'));
        expect(drawings.document).toEqual(original);
        await click(button(view.container, 'Redo'));
        await click(button(back!, 'Send backward'));
        expect(rows(price)[1]).toBe(back!);
        expect(drawings.document).toEqual(documentOf(indicator, line, note));
        await view.unmount();
    });

    test('long labels fit a narrow panel and leave their full text available', async () => {
        const text = 'x'.repeat(200);
        const drawings = new ChartDrawings({ document: documentOf({ ...note, options: { text } }) });
        const view = await mount(<DrawingManager drawings={drawings} theme={darkTheme} label={text} style={{ width: 240 }} />);
        const title = select(rows(view.container)[0]!);
        expect(title.title).toContain(text);
        expect(title.textContent).toContain(text);
        expect(parseFloat(title.style.minWidth)).toBe(0);
        expect(title.querySelector('span:last-child > span:last-child')!.style.textOverflow).toBe('ellipsis');
        expect(view.container.querySelector('strong')!.style.overflowWrap).toBe('anywhere');
        await view.unmount();
    });

    test('names the newer tools by what sets each apart: its price, its time or its text', async () => {
        const make = (tool: 'horizontalRay' | 'regressionChannel' | 'textNote', count: number) =>
            createDrawing(
                tool,
                tool,
                Array.from({ length: count }, (_, i) => ({ time: bars[5 + i]!.time, price: 105 })),
                60
            );
        const drawings = new ChartDrawings({
            document: documentOf(make('horizontalRay', 1), make('regressionChannel', 2), make('textNote', 1))
        });
        const view = await mount(<DrawingManager drawings={drawings} theme={darkTheme} />);
        const titles = rows(view.container).map((row) => select(row).textContent);
        expect(titles.some((title) => /^Text note.*Note$/.test(title ?? ''))).toBe(true);
        expect(titles.some((title) => /^Horizontal ray.*105/.test(title ?? ''))).toBe(true);
        // Its price means nothing, so it goes by its time.
        const channel = titles.find((title) => title?.startsWith('Regression channel'));
        expect(channel).toBeDefined();
        expect(channel).not.toContain('105');
        await view.unmount();
    });

    test('up and down move between drawings across panes and reordering keeps focus on the moved drawing', async () => {
        const drawings = new ChartDrawings({ document: documentOf(line, note, { ...indicator, hidden: true }) });
        const view = await mount(manager(drawings));
        const [front, back, lower] = rows(view.container);
        select(front!).focus();
        await press('ArrowDown');
        expect(document.activeElement).toBe(select(back!));
        await press('ArrowDown');
        expect(document.activeElement).toBe(button(lower!, 'Lock'));
        await press('ArrowUp');
        expect(document.activeElement).toBe(select(back!));
        const raise = button(back!, 'Bring forward');
        raise.focus();
        await click(raise);
        expect(raise.disabled).toBe(true);
        expect(document.activeElement).toBe(select(back!));
        await view.unmount();
    });

    test('left, right, Home and End follow row controls, deletion moves focus and can be undone', async () => {
        const drawings = new ChartDrawings({ document: documentOf(line, note) });
        const view = await mount(manager(drawings));
        const [front, back] = rows(view.container);
        const first = select(front!);
        first.focus();
        await press('ArrowRight');
        expect(document.activeElement).toBe(button(front!, 'Lock'));
        await press('ArrowLeft');
        expect(document.activeElement).toBe(first);
        await press('End');
        expect(document.activeElement).toBe(button(front!, 'Delete'));
        await press('Home');
        expect(document.activeElement).toBe(first);
        await press('End');
        await click(button(front!, 'Delete'));
        expect(document.activeElement).toBe(select(back!));
        expect(drawings.document).toEqual(documentOf(line));
        await click(button(view.container, 'Undo'));
        expect(drawings.document).toEqual(documentOf(line, note));
        await click(button(view.container, 'Redo'));
        await click(button(back!, 'Delete'));
        expect(view.container.textContent).toContain('No drawings');
        await click(button(view.container, 'Undo'));
        expect(drawings.document).toEqual(documentOf(line));
        await view.unmount();
    });

    test('focus stays in the panel when deleting the last drawing inside a shadow root', async () => {
        const drawings = new ChartDrawings({ document: documentOf(line) });
        const view = await mount(manager(drawings), { shadow: true });
        const remove = button(view.container, 'Delete');
        remove.focus();
        await click(remove);
        expect((view.hoisted as ShadowRoot).activeElement).toBe(view.container.querySelector('section'));
        await view.unmount();
    });

    test('read-only follows the attached document and selection without offering edits', async () => {
        const a = new ChartDrawings({ document: documentOf(line, { ...note, hidden: true, locked: true }) });
        const b = new ChartDrawings({ document: documentOf(indicator) });
        const display = (drawings: ChartDrawings) => (
            <DrawingManager drawings={drawings} theme={darkTheme} readOnly label="Shared drawings" nonce="approved" />
        );
        const view = await mount(display(a), { shadow: true });
        expect(view.hoisted.querySelector('style')?.getAttribute('nonce')).toBe('approved');
        expect(view.container.querySelector('section')?.getAttribute('aria-label')).toBe('Shared drawings');
        expect(view.container.querySelectorAll('button')).toHaveLength(0);
        expect(view.container.textContent).toContain('Hidden');
        expect(view.container.textContent).toContain('Locked');
        await outside(() => a.select('line'));
        expect(rows(view.container)[1]?.getAttribute('aria-current')).toBe('true');
        await view.render(display(b));
        await outside(() => a.removeAll());
        expect(rows(view.container)).toHaveLength(1);
        expect(view.container.textContent).toContain('RSI 14');
        expect(view.container.textContent).not.toContain('Callout');
        expect(b.canUndo).toBe(false);
        await view.unmount();
    });

    test('shares history with an editor, including changes to the rest of the chart', async () => {
        const factory = fakeFactory();
        const editor = new ChartEditor({ drawings: documentOf(line) });
        const view = await mount(
            <EditorChart {...baseProps} bars={bars} editor={editor} createViewport={factory.create}>
                <OnChart />
            </EditorChart>
        );
        await click(button(view.container, 'Lock'));
        expect(editor.drawings.drawings[0]?.locked).toBe(true);
        await outside(() => editor.dispatch({ type: 'setBarStyle', style: 'ohlc' }));
        await click(button(view.container, 'Undo'));
        expect(only(factory).behavior().barStyle).toBe('candles');
        expect(editor.drawings.drawings[0]?.locked).toBe(true);
        await click(button(view.container, 'Undo'));
        expect(editor.drawings).toEqual(documentOf(line));
        await view.unmount();
    });

    test('a delayed host can accept changes in order while stale buttons skip removed ids and resolve new neighbors', async () => {
        const middle = createDrawing('horizontalLine', 'middle', [{ ...anchor, price: 102 }], 60);
        const original = documentOf(line, indicator, middle, note);
        const drawings = new ChartDrawings({ controlled: true, document: original });
        const proposed: DrawingDocument[] = [];
        drawings.onDocumentChange((document) => proposed.push(document));
        const view = await mount(manager(drawings));
        const [, removed, back] = rows(view.container);
        await click(select(removed!));
        expect(drawings.selection).toBe('middle');
        await click(button(removed!, 'Delete'));
        expect(drawings.selection).toBeNull();
        expect(drawings.document).toBe(original);
        expect(drawings.commandDocument).toBe(proposed[0]!);
        await click(button(removed!, 'Delete'));
        await click(button(removed!, 'Lock'));
        await click(button(removed!, 'Hide'));
        await click(button(removed!, 'Send backward'));
        await click(select(removed!));
        expect(drawings.selection).toBeNull();
        expect(proposed).toHaveLength(1);
        await click(button(back!, 'Bring forward'));
        expect(proposed[1]).toEqual(documentOf(indicator, note, line));
        await outside(() => drawings.setDocument(proposed[0]!));
        expect(drawings.document).toBe(proposed[0]!);
        expect(drawings.commandDocument).toBe(proposed[1]!);
        await click(button(back!, 'Bring forward'));
        expect(proposed).toHaveLength(2);
        await outside(() => drawings.setDocument(proposed[1]!));
        expect(drawings.commandDocument).toBe(drawings.document);
        expect(rows(view.container)[0]).toBe(back!);
        await view.unmount();
    });

    test('a host can decline a proposal by returning its own document and the row works again', async () => {
        const drawings = new ChartDrawings({ controlled: true, document: documentOf(line) });
        const view = await mount(manager(drawings));
        await click(button(view.container, 'Delete'));
        expect(drawings.commandDocument.drawings).toHaveLength(0);
        const declined = documentOf(line);
        await outside(() => drawings.setDocument(declined));
        expect(drawings.commandDocument).toBe(declined);
        await click(select(rows(view.container)[0]!));
        expect(drawings.selection).toBe('line');
        await click(button(view.container, 'Lock'));
        expect(drawings.commandDocument.drawings[0]!.locked).toBe(true);
        await view.unmount();
    });

    test('controlled edits go through the host and share undo with the chart', async () => {
        const factory = fakeFactory();
        function ControlledChart(): ReactNode {
            const [document, setDocument] = useState(documentOf(line));
            return (
                <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                    <MainPane />
                    <DrawingTools document={document} onDocumentChange={setDocument} />
                    <OnChart />
                </Chart>
            );
        }
        const view = await mount(<ControlledChart />);
        const drawings = only(factory).drawings;
        const panel = view.container.querySelector<HTMLElement>('section[aria-label="Drawings"]')!;
        await click(button(panel, 'Lock'));
        expect(drawings.document.drawings[0]!.locked).toBe(true);
        await outside(() => drawings.undo());
        expect(button(panel, 'Lock').getAttribute('aria-pressed')).toBe('false');
        await click(button(panel, 'Redo'));
        expect(drawings.document.drawings[0]!.locked).toBe(true);
        await view.unmount();
    });
});
