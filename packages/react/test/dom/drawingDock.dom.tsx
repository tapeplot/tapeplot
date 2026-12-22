import { afterEach, describe, expect, test } from 'bun:test';
import { createDrawing, type Drawing, type DrawingDocument, type DrawingTool } from '@tapeplot/core';
import { DRAWING_TOOL_NAMES, DRAWING_TOOLS } from '@tapeplot/core/internal';
import { darkTheme, lightTheme, MIN_TEXT_CONTRAST } from '@tapeplot/web';
import { contrastRatio } from '@tapeplot/web/internal';
import { Chart, DRAWING_CHROME, DrawingTools, MainPane, type DrawingToolsProps } from '../../src/index';
import { safeInset } from '../../src/drawingDock';
import { promptText } from '../../src/drawingPrompt';
import type { FakeViewport } from './fakeViewport';
import { baseProps, button, click, drawn, fakeFactory, minuteBars, mount, only, outside, type Mounted } from './harness';

// The two layouts of the selected drawing's toolbar, and the prompt that stands in the docked one's place.

const bars = minuteBars(20);
/** How many points a pointer places for each tool. */
const POINTS: Readonly<Record<DrawingTool, number>> = {
    trendLine: 2,
    ray: 2,
    horizontalLine: 1,
    verticalLine: 1,
    zone: 2,
    parallelChannel: 3,
    fibRetracement: 2,
    position: 2,
    anchoredVwap: 1,
    ruler: 2,
    callout: 2,
    extendedLine: 2,
    horizontalRay: 1,
    arrow: 2,
    polyline: 3,
    ellipse: 2,
    regressionChannel: 2,
    pitchfork: 3,
    fibExtension: 3,
    textNote: 1
};
/** The tools whose names begin with a proper noun, which keeps its capital in a sentence. */
const PROPER_NAMES: readonly DrawingTool[] = ['fibRetracement', 'fibExtension', 'pitchfork'];
/** A drawing of `tool` with the anchors it needs, its id the tool's name. */
const drawingOf = (tool: DrawingTool): Drawing =>
    createDrawing(
        tool,
        tool,
        Array.from({ length: tool === 'position' ? 3 : POINTS[tool] }, (_, i) => ({
            // A position's stop and target share the time of its right edge.
            time: bars[tool === 'position' && i > 0 ? 9 : 5 + i]!.time,
            price: 105 + (i === 2 ? -3 : i)
        })),
        60
    );
const documentOf = (...tools: DrawingTool[]): DrawingDocument => ({ version: 1, drawings: tools.map(drawingOf) });

/** What the page says its primary pointer is, as `matchMedia('(pointer: coarse)')` reads it, and can change. */
function pointerMedia(): { set: (coarse: boolean) => Promise<void> } {
    const listeners = new Set<() => void>();
    let coarse = false;
    Reflect.set(globalThis, 'matchMedia', (query: string) => {
        if (query !== '(pointer: coarse)') throw new Error(`An unexpected media query: ${query}`);
        return {
            get matches() {
                return coarse;
            },
            addEventListener: (_: string, listener: () => void) => listeners.add(listener),
            removeEventListener: (_: string, listener: () => void) => listeners.delete(listener)
        };
    });
    return {
        set: (next) =>
            outside(() => {
                coarse = next;
                for (const listener of [...listeners]) listener();
            })
    };
}

const { prototype } = window.HTMLElement;
const OWN_SIZES = (['clientWidth', 'clientHeight'] as const).map(
    (side) => [side, Object.getOwnPropertyDescriptor(prototype, side)] as const
);

/** Gives every element this size, as a laid-out chart has, and tells the page its window changed size. */
function chartSize(width: number, height = 0): Promise<void> {
    Object.defineProperty(prototype, 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(prototype, 'clientHeight', { configurable: true, get: () => height });
    return outside(() => {
        window.dispatchEvent(new window.Event('resize'));
    });
}

afterEach(() => {
    Reflect.deleteProperty(globalThis, 'matchMedia');
    for (const [side, own] of OWN_SIZES) {
        if (own) Object.defineProperty(prototype, side, own);
        else Reflect.deleteProperty(prototype, side);
    }
});

interface Shown {
    view: Mounted;
    viewport: FakeViewport;
    /** The chart's canvas, which the fake does not make: what the focus goes back to. */
    canvas: HTMLCanvasElement;
}

/** A chart with drawing tools over it, and a canvas that takes the keyboard. */
async function show(props: DrawingToolsProps): Promise<Shown> {
    const factory = fakeFactory();
    const view = await mount(
        <Chart {...baseProps} bars={bars} createViewport={factory.create}>
            <MainPane />
            <DrawingTools {...props} />
        </Chart>
    );
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    const host = view.container.firstElementChild?.firstElementChild;
    if (!host) throw new Error('The chart has no element to draw into');
    host.append(canvas);
    return { view, viewport: only(factory), canvas };
}

async function showSelected(tool: DrawingTool, props: DrawingToolsProps = { layout: 'docked' }): Promise<Shown> {
    const shown = await show({ defaultDocument: documentOf(tool, 'ray'), ...props });
    await outside(() => shown.viewport.drawings.select(tool));
    await drawn(shown.viewport, { left: 100, top: 200, width: 300, height: 4 });
    return shown;
}

const layoutOf = ({ view }: Shown): 'docked' | 'floating' | null => {
    const toolbar = view.container.querySelector('[data-tapeplot-controls="toolbar"]');
    return toolbar ? (toolbar.hasAttribute('data-tapeplot-dock') ? 'docked' : 'floating') : null;
};

const barOf = ({ view }: Shown): HTMLElement => {
    const bar = view.container.querySelector<HTMLElement>('[role="toolbar"][aria-label$=" options"]');
    if (!bar) throw new Error('No toolbar for the selection');
    return bar;
};

const namesIn = (container: ParentNode): (string | null)[] =>
    Array.from(container.querySelectorAll('button')).map((element) => element.getAttribute('aria-label') ?? element.textContent);

const panelOf = ({ view }: Shown): HTMLElement | null => view.container.querySelector<HTMLElement>('[role="group"][aria-label="Style"]');

const press = (element: Element, key: string): Promise<void> =>
    outside(() => {
        element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });

describe("the toolbar's layout", () => {
    test('auto floats on a wide chart under a mouse, and docks as the primary pointer becomes a finger', async () => {
        const pointer = pointerMedia();
        await chartSize(800);
        const shown = await showSelected('trendLine', {});
        expect(layoutOf(shown)).toBe('floating');
        await pointer.set(true);
        expect(layoutOf(shown)).toBe('docked');
        await pointer.set(false);
        expect(layoutOf(shown)).toBe('floating');
        await shown.view.unmount();
    });

    test('auto docks on a chart narrower than dockedBelow, and follows its width', async () => {
        await chartSize(DRAWING_CHROME.dockedBelow);
        const shown = await showSelected('trendLine', {});
        expect(layoutOf(shown)).toBe('floating');
        await chartSize(DRAWING_CHROME.dockedBelow - 1);
        expect(layoutOf(shown)).toBe('docked');
        await chartSize(DRAWING_CHROME.dockedBelow);
        expect(layoutOf(shown)).toBe('floating');
        await shown.view.unmount();
    });

    test('a layout given is kept whatever the pointer and the width', async () => {
        const pointer = pointerMedia();
        await chartSize(320);
        const floating = await showSelected('trendLine', { layout: 'floating' });
        await pointer.set(true);
        expect(layoutOf(floating)).toBe('floating');
        await floating.view.unmount();
        await pointer.set(false);
        await chartSize(1200);
        const docked = await showSelected('trendLine', { layout: 'docked' });
        expect(layoutOf(docked)).toBe('docked');
        await docked.view.unmount();
    });

    test('a safe area counts only as far as it reaches over the chart', () => {
        expect(safeInset('bottom', 0)).toBe('max(0px, env(safe-area-inset-bottom, 0px) - 0px)');
        expect(safeInset('bottom', 12)).toBe('max(0px, env(safe-area-inset-bottom, 0px) - 12px)');
        expect(safeInset('left', 100)).toBe('0px');
    });
});

describe('the docked toolbar', () => {
    test('has every word at 4.5:1 or better on what is behind it, in both themes', () => {
        for (const theme of [darkTheme, lightTheme]) {
            for (const [text, ground] of [
                [theme.muted, theme.panel],
                [theme.label, theme.panel],
                [theme.text, theme.panel],
                // A pressed button, and Style while its panel is open.
                [theme.text, theme.line],
                // Done.
                [theme.bg, theme.text]
            ] as const)
                expect(contrastRatio(text, ground), `${text} on ${ground}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
    });

    test('is one row: Style, the actions and Done, with Edit text for a callout', async () => {
        const line = await showSelected('trendLine');
        expect(barOf(line).getAttribute('aria-label')).toBe('Trend line options');
        expect(namesIn(barOf(line))).toEqual(['Style', 'Lock', 'Duplicate', 'Delete', 'Done']);
        await line.view.unmount();
        const note = await showSelected('callout');
        expect(namesIn(barOf(note))).toEqual(['Style', 'Edit text', 'Lock', 'Duplicate', 'Delete', 'Done']);
        await click(button(barOf(note), 'Edit text'));
        expect(note.viewport.drawings.editing).toBe('callout');
        expect(layoutOf(note)).toBeNull();
        await note.view.unmount();
    });

    test('Done clears the selection and Delete removes the drawing, and each gives the focus to the chart', async () => {
        const shown = await showSelected('trendLine');
        const { drawings } = shown.viewport;
        button(barOf(shown), 'Done').focus();
        await click(button(barOf(shown), 'Done'));
        expect(drawings.selection).toBeNull();
        expect(layoutOf(shown)).toBeNull();
        expect(document.activeElement).toBe(shown.canvas);

        shown.canvas.blur();
        await outside(() => drawings.select('trendLine'));
        await click(button(barOf(shown), 'Delete'));
        expect(drawings.document.drawings.map((drawing) => drawing.id)).toEqual(['ray']);
        expect(document.activeElement).toBe(shown.canvas);
        await shown.view.unmount();
    });

    test('leaves the focus of a chart that takes no keys alone', async () => {
        const shown = await showSelected('trendLine');
        shown.canvas.removeAttribute('tabindex');
        await click(button(barOf(shown), 'Done'));
        expect(shown.viewport.drawings.selection).toBeNull();
        expect(document.activeElement).not.toBe(shown.canvas);
        await shown.view.unmount();
    });

    test('stays while the selected drawing is out of view, so there is always a way out', async () => {
        const shown = await showSelected('trendLine', { layout: 'floating' });
        shown.viewport.drawings.selectionBounds = () => null;
        await outside(() => shown.viewport.drawings.framed());
        expect(layoutOf(shown)).toBeNull();
        await shown.view.unmount();
        const docked = await showSelected('trendLine');
        docked.viewport.drawings.selectionBounds = () => null;
        await outside(() => docked.viewport.drawings.framed());
        expect(layoutOf(docked)).toBe('docked');
        expect(button(barOf(docked), 'Duplicate').disabled).toBe(true);
        expect(button(barOf(docked), 'Delete').disabled).toBe(false);
        await docked.view.unmount();
    });

    test('an absent indicator pane leaves document actions available without offering a copy or an invisible text editor', async () => {
        const note: Drawing = { ...drawingOf('callout'), pane: 'pane:rsi' };
        const shown = await show({ defaultDocument: { version: 1, drawings: [note] }, layout: 'docked' });
        await outside(() => shown.viewport.drawings.select(note.id));
        const disabled = (name: string): boolean => button(barOf(shown), name).disabled;
        expect(disabled('Duplicate')).toBe(true);
        expect(disabled('Edit text')).toBe(true);
        for (const name of ['Lock', 'Style', 'Delete', 'Done']) expect(disabled(name)).toBe(false);
        await drawn(shown.viewport, { left: 90, top: 430, width: 70, height: 20 });
        expect(disabled('Duplicate')).toBe(false);
        expect(disabled('Edit text')).toBe(false);
        await shown.view.unmount();
    });

    test('Style opens a panel of the color, width, line and options, which change the drawing', async () => {
        const shown = await showSelected('trendLine');
        const { drawings } = shown.viewport;
        const style = button(barOf(shown), 'Style');
        expect(style.getAttribute('aria-expanded')).toBe('false');
        expect(panelOf(shown)).toBeNull();
        await click(style);
        const panel = panelOf(shown);
        if (!panel) throw new Error('Style opened no panel');
        expect(style.getAttribute('aria-expanded')).toBe('true');
        expect(style.getAttribute('aria-controls')).toBe(panel.id);
        const groups = Array.from(panel.querySelectorAll('[role="group"]')).map((group) => group.getAttribute('aria-label'));
        expect(groups).toEqual(['Color', 'Width', 'Line', 'Options']);
        await click(button(panel, 'Color: Pink'));
        await click(button(panel, 'Width 4'));
        await click(button(panel, 'Dotted'));
        await click(button(panel, 'Extend right'));
        expect(drawings.selectedDrawing).toMatchObject({
            style: { color: 'pink', width: 4, dash: 'dotted' },
            options: { extendRight: true }
        });
        expect(button(panel, 'Extend right').getAttribute('aria-pressed')).toBe('true');
        expect(panelOf(shown)).not.toBeNull();
        await shown.view.unmount();
    });

    test("a retracement's panel has its levels; a drawing with no options has no row for them", async () => {
        const fib = await showSelected('fibRetracement');
        await click(button(barOf(fib), 'Style'));
        const panel = panelOf(fib);
        if (!panel) throw new Error('Style opened no panel');
        await click(button(panel, 'Level 0.618'));
        const drawing = fib.viewport.drawings.selectedDrawing;
        if (drawing?.tool !== 'fibRetracement') throw new Error('The retracement is not selected');
        expect(drawing.options.levels.find((level) => level.ratio === 0.618)?.visible).toBe(false);
        await click(button(panel, 'Log price steps'));
        expect(fib.viewport.drawings.selectedDrawing).toMatchObject({ options: { spacing: 'logPrice' } });
        await fib.view.unmount();
        const ruler = await showSelected('ruler');
        await click(button(barOf(ruler), 'Style'));
        expect(panelOf(ruler)?.querySelector('[aria-label="Options"]')).toBeNull();
        await ruler.view.unmount();
    });

    test('the newer tools have their own controls: deviations, inner lines, levels and a size', async () => {
        const pressed = (panel: HTMLElement, name: string): string | null => button(panel, name).getAttribute('aria-pressed');
        const open = async (tool: DrawingTool): Promise<{ shown: Shown; panel: HTMLElement; groups: (string | null)[] }> => {
            const shown = await showSelected(tool);
            await click(button(barOf(shown), 'Style'));
            const panel = panelOf(shown);
            if (!panel) throw new Error('Style opened no panel');
            const groups = Array.from(panel.querySelectorAll('[role="group"]')).map((group) => group.getAttribute('aria-label'));
            return { shown, panel, groups };
        };
        const channel = await open('regressionChannel');
        expect(channel.groups).toEqual(['Color', 'Width', 'Line', 'Deviations', 'Options']);
        expect(pressed(channel.panel, '2 standard deviations')).toBe('true');
        await click(button(channel.panel, '1 standard deviation'));
        await click(button(channel.panel, 'Extend right'));
        expect(channel.shown.viewport.drawings.selectedDrawing?.options).toEqual({ deviations: 1, extendLeft: false, extendRight: true });
        await channel.shown.view.unmount();

        const fork = await open('pitchfork');
        await click(button(fork.panel, 'Inner lines'));
        expect(fork.shown.viewport.drawings.selectedDrawing?.options).toEqual({ innerLines: true });
        await fork.shown.view.unmount();

        const extension = await open('fibExtension');
        expect(extension.groups).toContain('Levels');
        await click(button(extension.panel, 'Level 1.618'));
        await click(button(extension.panel, 'Log price steps'));
        const drawing = extension.shown.viewport.drawings.selectedDrawing;
        if (drawing?.tool !== 'fibExtension') throw new Error('The extension is not selected');
        expect(drawing.options.levels.find((level) => level.ratio === 1.618)?.visible).toBe(false);
        expect(drawing.options.spacing).toBe('logPrice');
        await extension.shown.view.unmount();

        // A note has no line to style, and its text is edited from the row.
        const note = await open('textNote');
        expect(note.groups).toEqual(['Color', 'Size']);
        await click(button(note.panel, 'Size: large'));
        expect(note.shown.viewport.drawings.selectedDrawing?.options).toEqual({ text: 'Note', size: 'large' });
        await click(button(barOf(note.shown), 'Edit text'));
        expect(note.shown.viewport.drawings.editing).toBe('textNote');
        await note.shown.view.unmount();

        for (const [tool, name, options] of [
            ['extendedLine', 'Show the change', { measure: true }],
            ['arrow', 'Show the change', { measure: true }],
            ['horizontalRay', 'Price on the axis', { axisLabel: false }]
        ] as const) {
            const line = await open(tool);
            await click(button(line.panel, name));
            expect(line.shown.viewport.drawings.selectedDrawing?.options).toEqual(options);
            await line.shown.view.unmount();
        }
        for (const tool of ['polyline', 'ellipse'] as const) {
            const plain = await open(tool);
            expect(plain.groups).toEqual(['Color', 'Width', 'Line']);
            await plain.shown.view.unmount();
        }
    });

    test('the floating toolbar has the same controls in its row', async () => {
        const shown = await showSelected('textNote', { layout: 'floating' });
        const bar = barOf(shown);
        const names = Array.from(bar.querySelectorAll('button')).map((element) => element.getAttribute('aria-label'));
        expect(names).toEqual(expect.arrayContaining(['Size: small', 'Size: medium', 'Size: large', 'Edit text']));
        expect(names).not.toContain('Width 2');
        await click(button(bar, 'Size: small'));
        expect(shown.viewport.drawings.selectedDrawing?.options).toEqual({ text: 'Note', size: 'small' });
        await shown.view.unmount();
    });

    test('the panel closes with its button, with Escape, with Done and as the selection changes', async () => {
        const shown = await showSelected('trendLine');
        const { drawings } = shown.viewport;
        const open = async (): Promise<void> => {
            await click(button(barOf(shown), 'Style'));
            expect(panelOf(shown)).not.toBeNull();
        };
        await open();
        await click(button(barOf(shown), 'Style'));
        expect(panelOf(shown)).toBeNull();

        // Opened with a key, it takes the focus, and Escape gives it back to Style and keeps the selection.
        await open();
        expect(document.activeElement?.getAttribute('aria-label')).toBe('Color: Pencil');
        await press(button(shown.view.container, 'Color: Pencil'), 'Escape');
        expect(panelOf(shown)).toBeNull();
        expect(document.activeElement).toBe(button(barOf(shown), 'Style'));
        expect(drawings.selection).toBe('trendLine');

        // From the row, the first Escape closes the panel and the second the toolbar.
        await open();
        await press(button(barOf(shown), 'Lock'), 'Escape');
        expect(panelOf(shown)).toBeNull();
        expect(drawings.selection).toBe('trendLine');
        await press(button(barOf(shown), 'Lock'), 'Escape');
        expect(drawings.selection).toBeNull();

        await outside(() => drawings.select('trendLine'));
        await open();
        await outside(() => drawings.select('ray'));
        expect(panelOf(shown)).toBeNull();
        await outside(() => drawings.select('trendLine'));
        expect(panelOf(shown)).toBeNull();

        await open();
        await click(button(barOf(shown), 'Done'));
        await outside(() => drawings.select('trendLine'));
        expect(panelOf(shown)).toBeNull();
        await shown.view.unmount();
    });

    test('the arrow keys, Home and End move along the row, and along the panel by itself', async () => {
        const shown = await showSelected('trendLine');
        await click(button(barOf(shown), 'Style'));
        const bar = barOf(shown);
        const focused = (): string | null =>
            document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? null;
        button(bar, 'Style').focus();
        await press(button(bar, 'Style'), 'ArrowRight');
        expect(focused()).toBe('Lock');
        await press(button(bar, 'Lock'), 'End');
        expect(focused()).toBe('Done');
        await press(button(bar, 'Done'), 'ArrowRight');
        expect(focused()).toBe('Style');
        const panel = panelOf(shown);
        if (!panel) throw new Error('No panel');
        await press(button(panel, 'Color: Pencil'), 'ArrowLeft');
        expect(focused()).toBe('Show the change');
        await shown.view.unmount();
    });
});

describe('the floating toolbar', () => {
    test('ends with Close, whose shortcut is Escape, and either clears the selection and gives the focus to the chart', async () => {
        const shown = await showSelected('trendLine', { layout: 'floating' });
        const { drawings } = shown.viewport;
        expect(namesIn(barOf(shown)).at(-1)).toBe('Close');
        const close = button(barOf(shown), 'Close');
        expect(close.title).toBe('Close (Escape)');
        expect(close.getAttribute('aria-keyshortcuts')).toBe('Escape');
        await click(close);
        expect(drawings.selection).toBeNull();
        expect(document.activeElement).toBe(shown.canvas);
        await outside(() => drawings.select('trendLine'));
        await press(button(barOf(shown), 'Dashed'), 'Escape');
        expect(drawings.selection).toBeNull();
        await shown.view.unmount();
    });
});

describe('the prompt', () => {
    const promptOf = ({ view }: Shown): HTMLElement | null => view.container.querySelector('[data-tapeplot-controls="prompt"]');
    const statusOf = ({ view }: Shown): Element => {
        const status = view.container.querySelector('[role="status"]');
        if (!status) throw new Error('No live region');
        return status;
    };

    test('has an instruction for every point of every tool, and calls each tool by its own name', () => {
        for (const tool of DRAWING_TOOLS) {
            for (let placed = 0; placed < POINTS[tool]; placed++) expect(promptText(tool, placed)).toMatch(/^(Drag|Tap) .*[a-zA-Z]$/);
            // A polyline goes on until it is finished.
            if (tool === 'polyline') expect(promptText(tool, 40)).toBe('Tap the next point, or the last one again to finish');
            else expect(() => promptText(tool, POINTS[tool])).toThrow('points to place');
            if (tool === 'horizontalLine' || tool === 'verticalLine') continue;
            // The name within a sentence: lower case but for a proper noun and an acronym.
            const name = DRAWING_TOOL_NAMES[tool];
            expect(promptText(tool, 0)).toContain(PROPER_NAMES.includes(tool) ? name : name[0]!.toLowerCase() + name.slice(1));
        }
        expect(promptText('horizontalLine', 0)).toBe('Tap where the line goes');
        expect(promptText('parallelChannel', 2)).toBe('Tap to set the width');
    });

    test('shows while a tool is armed, in a live region that was there before, and Cancel puts the tool down', async () => {
        const shown = await show({ layout: 'docked' });
        const { drawings } = shown.viewport;
        const status = statusOf(shown);
        expect(status.textContent).toBe('');
        expect(promptOf(shown)).toBeNull();
        await outside(() => drawings.arm('trendLine'));
        expect(statusOf(shown)).toBe(status);
        expect(status.textContent).toBe('Drag to draw a trend line');
        await outside(() => drawings.arm('zone'));
        expect(status.textContent).toBe('Drag to draw a zone');
        const prompt = promptOf(shown);
        if (!prompt) throw new Error('No prompt');
        await click(button(prompt, 'Cancel'));
        expect(drawings.tool).toBeNull();
        expect(promptOf(shown)).toBeNull();
        expect(status.textContent).toBe('');
        expect(document.activeElement).toBe(shown.canvas);
        await shown.view.unmount();
    });

    test('lets every press but those on Cancel through to the chart', async () => {
        const shown = await show({ layout: 'docked' });
        await outside(() => shown.viewport.drawings.arm('ruler'));
        const prompt = promptOf(shown);
        if (!prompt) throw new Error('No prompt');
        expect(prompt.style.pointerEvents).toBe('none');
        const taking = Array.from(prompt.querySelectorAll<HTMLElement>('*')).filter((element) => element.style.pointerEvents === 'auto');
        expect(taking).toEqual([button(prompt, 'Cancel')]);
        await shown.view.unmount();
    });

    test("stands in the toolbar's place while a tool is armed, and the toolbar comes back once it is put down", async () => {
        const shown = await showSelected('trendLine');
        await outside(() => shown.viewport.drawings.arm('ray'));
        expect([layoutOf(shown), promptOf(shown) === null]).toEqual([null, false]);
        await click(button(shown.view.container, 'Cancel'));
        expect([layoutOf(shown), promptOf(shown) === null]).toEqual(['docked', true]);
        await shown.view.unmount();
    });

    test('without it, either layout of the toolbar still leaves the chart to the armed tool', async () => {
        for (const props of [{ layout: 'floating' }, { layout: 'docked', prompt: false }] as const) {
            const shown = await showSelected('trendLine', props);
            expect(layoutOf(shown)).toBe(props.layout);
            await outside(() => shown.viewport.drawings.arm('ray'));
            expect([layoutOf(shown), shown.viewport.drawings.selection]).toEqual([null, 'trendLine']);
            await outside(() => shown.viewport.drawings.arm(null));
            expect(layoutOf(shown)).toBe(props.layout);
            await shown.view.unmount();
        }
    });

    test('is not shown with the floating layout, when turned off, or while a callout is written', async () => {
        for (const props of [{ layout: 'floating' }, { layout: 'docked', prompt: false }] as const) {
            const shown = await show(props);
            await outside(() => shown.viewport.drawings.arm('ray'));
            expect(promptOf(shown)).toBeNull();
            await shown.view.unmount();
        }
        const shown = await showSelected('callout');
        await outside(() => shown.viewport.drawings.arm('callout'));
        expect(promptOf(shown)).not.toBeNull();
        await outside(() => shown.viewport.drawings.editText('callout'));
        expect(promptOf(shown)).toBeNull();
        await shown.view.unmount();
    });
});

describe('the rail', () => {
    const railOf = ({ view }: Shown): HTMLElement => {
        const rail = view.container.querySelector<HTMLElement>('[data-tapeplot-controls="rail"]');
        if (!rail) throw new Error('No rail');
        return rail;
    };
    /** The part of the rail that holds the pointer and the tools, and the part that holds the switches. */
    const partsOf = (rail: HTMLElement): { tools: HTMLElement; switches: HTMLElement } => {
        const parts = [button(rail, 'Pointer').parentElement, button(rail, 'Magnet').parentElement];
        const [tools, switches] = parts;
        if (!tools || !switches || tools === switches) throw new Error('The rail does not have its switches apart from its tools');
        return { tools, switches };
    };

    test('at the side it ends above the docked row, or above the time axis with the floating layout, and only its tools scroll', async () => {
        const heights: string[] = [];
        for (const layout of ['docked', 'floating'] as const) {
            const shown = await show({ layout });
            const rail = railOf(shown);
            const { tools, switches } = partsOf(rail);
            expect([tools.style.overflowY, switches.style.overflowY, rail.style.overflowY], layout).toEqual(['auto', '', '']);
            expect([tools.childElementCount, switches.childElementCount], layout).toEqual([1 + DRAWING_TOOLS.length, 4]);
            heights.push(rail.style.maxHeight);
            await shown.view.unmount();
        }
        expect(heights[0]).toContain('100% - 76px');
        expect(heights[1]).toContain('100% - 42px');
    });

    test('its switches stand beside the tools in a chart too short to have three tools above them', async () => {
        // A rail of seven buttons, the separator and the frame, and the room the chart takes above and below the rail.
        for (const [layout, coarse, least] of [
            ['floating', false, 225 + 42],
            ['docked', false, 225 + 76],
            ['docked', true, 309 + 76]
        ] as const) {
            const media = pointerMedia();
            await media.set(coarse);
            const shown = await show({ layout });
            for (const [height, direction] of [
                [least, 'column'],
                [least - 1, 'row'],
                [least, 'column']
            ] as const) {
                await chartSize(700, height);
                expect(railOf(shown).style.flexDirection, `${layout} ${height}`).toBe(direction);
                expect(partsOf(railOf(shown)).tools.style.overflowY).toBe('auto');
            }
            await shown.view.unmount();
        }
    });

    test('along the top its tools are one scrolling row beside docked controls, and wrap with the floating layout', async () => {
        for (const [layout, overflow, wrap] of [
            ['docked', 'auto', 'nowrap'],
            ['floating', '', 'wrap']
        ] as const) {
            const shown = await show({ layout, rail: 'top' });
            const rail = railOf(shown);
            const { tools, switches } = partsOf(rail);
            expect([tools.style.overflowX, rail.style.flexWrap, switches.style.overflowX], layout).toEqual([overflow, wrap, '']);
            await shown.view.unmount();
        }
    });

    test('a mouse wheel scrolls the row along the top, and is left to the page where the row fits', async () => {
        const shown = await show({ layout: 'docked', rail: 'top' });
        const { tools } = partsOf(railOf(shown));
        const turn = (init: WheelEventInit): boolean => {
            // The page's own event reads no modifier key.
            const event = Object.assign(new window.WheelEvent('wheel', { bubbles: true, cancelable: true }), init);
            tools.dispatchEvent(event as unknown as Event);
            return event.defaultPrevented;
        };
        expect([turn({ deltaY: 50 }), tools.scrollLeft]).toEqual([false, 0]);
        Object.defineProperty(tools, 'scrollWidth', { configurable: true, value: tools.clientWidth + 500 });
        expect([turn({ deltaY: 50 }), tools.scrollLeft]).toEqual([true, 50]);
        // Firefox may count lines.
        expect([turn({ deltaY: 2, deltaMode: 1 }), tools.scrollLeft]).toEqual([true, 50 + 2 * DRAWING_CHROME.button]);
        // Moved sideways, a trackpad scrolls the row by itself; with Ctrl the wheel zooms the page.
        expect([turn({ deltaX: 30, deltaY: 5 }), turn({ deltaY: 50, ctrlKey: true })]).toEqual([false, false]);
        await shown.view.unmount();
    });

    test('asks to remove every drawing among the switches', async () => {
        const shown = await show({ layout: 'docked', defaultDocument: documentOf('ray') });
        const { switches } = partsOf(railOf(shown));
        await click(button(switches, 'Remove all drawings'));
        await click(button(switches, 'Remove all 1 drawings'));
        expect(shown.viewport.drawings.document.drawings).toEqual([]);
        await shown.view.unmount();
    });
});
