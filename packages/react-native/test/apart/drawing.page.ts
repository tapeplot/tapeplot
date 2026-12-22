import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { DRAWING_ANCHOR_COUNTS, DRAWING_TOOLS } from '@tapeplot/core/internal';
import { drawingToolAllowed, indicatorPane, type ChartLayout, type Drawing, type DrawingTool } from '@tapeplot/core';
import { everyTool, MINUTE, syntheticBars, T0 } from '../../../core/test/drawingFixtures';
import { ChartPage } from '../../page/chartPage';
import { PageChannel } from '../../page/channel';
import { TapeplotSession } from '../../src/session';
import { layoutOf, outcome } from '../fixtures';

// Every drawing tool over the bridge: the app's session and the page with the real library in it, joined by the text that crosses.

const settled = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The main pane with an indicator pane under it. */
const layout: ChartLayout = {
    ...layoutOf(),
    panes: [...layoutOf().panes, { id: 'rsi', size: { weight: 1 }, scale: { mode: 'linear', range: { min: 0, max: 100 } }, studies: [] }]
};
const RSI = indicatorPane('rsi');

let session: TapeplotSession;
let errors: Error[];
let canvas: HTMLCanvasElement;

beforeEach(async () => {
    session = new TapeplotSession();
    errors = [];
    session.onError((error) => errors.push(error));
    const container = document.getElementById('chart')!;
    container.replaceChildren();
    const { page: number } = session.snapshot();
    const channel: PageChannel = new PageChannel({ postMessage: (frame) => session.receive(number, frame) }, (request) =>
        page.handle(request)
    );
    const page = new ChartPage(container, channel);
    const opened = session.openChart({
        barIntervalSeconds: MINUTE,
        timeZone: 'UTC',
        bars: syntheticBars(100),
        state: { version: 1, layout }
    });
    session.connect(number, (frame) => channel.receive(frame));
    channel.ready();
    await opened;
    await settled(50);
    canvas = [...container.querySelectorAll('canvas')].find(({ style }) => style.touchAction !== '')!;
});

afterEach(() => session.dispose());

const chart = () => session.snapshot().chart!;
const drawn = (): readonly Drawing[] => chart().state.drawings?.drawings ?? [];

/** A finger that comes down and goes up in the same place. */
async function tap(x: number, y: number): Promise<void> {
    for (const type of ['pointerdown', 'pointerup'])
        canvas.dispatchEvent(
            new window.PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y })
        );
    await settled(20);
}

const arm = async (tool: DrawingTool | null): Promise<void> => {
    await session.dispatch({ type: 'armTool', tool });
    await settled();
};

describe('each of the twenty tools', () => {
    test('there are twenty', () => expect(DRAWING_TOOLS).toHaveLength(20));

    for (const drawing of everyTool()) {
        const { tool, id } = drawing;
        test(`${tool} is added, changed, copied, removed and put back`, async () => {
            await session.dispatch({ type: 'drawings', command: { type: 'add', drawing } });
            await session.dispatch({ type: 'selectDrawing', id });
            await settled(20);
            expect(drawn()).toEqual([drawing]);
            expect(chart()).toMatchObject({ selection: id, tool: null, placed: 0 });
            await session.dispatch({ type: 'drawings', command: { type: 'update', id, changes: { style: { color: 'violet' } } } });
            await session.duplicateSelection();
            await settled(20);
            expect(drawn().map((each) => [each.tool, each.style.color])).toEqual([
                [tool, 'violet'],
                [tool, 'violet']
            ]);
            await session.removeSelection();
            await session.dispatch({ type: 'undo' });
            await settled(20);
            expect(drawn()).toHaveLength(2);
            expect(errors).toEqual([]);
        });

        test(`${tool} is drawn with taps, which count its points`, async () => {
            await arm(tool);
            expect(chart()).toMatchObject({ tool, placed: 0 });
            const points = { polyline: 4, position: 2 }[tool as string] ?? DRAWING_ANCHOR_COUNTS[tool];
            for (let i = 1; i <= points; i++) {
                await tap(60 + i * 50, i % 2 ? 80 : 160);
                if (i < points || tool === 'polyline') expect(chart()).toMatchObject({ tool, placed: i });
            }
            if (tool === 'polyline') await session.finishPolyline();
            await settled(20);
            expect(drawn().map((each) => [each.tool, each.pane, each.anchors.length])).toEqual([
                [tool, 'price', tool === 'polyline' ? 4 : DRAWING_ANCHOR_COUNTS[tool]]
            ]);
            expect(chart()).toMatchObject({ tool: null, placed: 0, selection: drawn()[0]!.id });
            expect(errors).toEqual([]);
        });

        const allowed = drawingToolAllowed(tool, RSI);
        test(`${tool} is ${allowed ? 'drawn' : 'refused'} on an indicator pane`, async () => {
            const there = { ...drawing, pane: RSI, anchors: drawing.anchors.map((anchor) => ({ ...anchor, price: 50 })) } as Drawing;
            const asked = await outcome(session.dispatch({ type: 'drawings', command: { type: 'add', drawing: there } }));
            await settled(20);
            expect(asked.state).toBe(allowed ? 'done' : 'failed');
            expect(drawn().map(({ pane }) => pane)).toEqual(allowed ? [RSI] : []);
        });
    }
});

describe('a polyline by touch', () => {
    test('ends with a tap on its last point', async () => {
        await arm('polyline');
        await tap(100, 100);
        await tap(180, 150);
        await tap(260, 90);
        await tap(260, 90);
        expect(drawn().map(({ anchors }) => anchors.length)).toEqual([3]);
        expect(chart()).toMatchObject({ tool: null, placed: 0 });
    });

    test('is finished on the indicator pane it was begun on', async () => {
        await arm('polyline');
        // The chart is 600 high with two panes of one weight.
        await tap(100, 400);
        await tap(180, 450);
        await session.finishPolyline();
        await settled(20);
        expect(drawn().map(({ pane, anchors }) => [pane, anchors.length])).toEqual([[RSI, 2]]);
    });

    test('is not finished with one point, and says so', async () => {
        await arm('polyline');
        await tap(100, 100);
        expect(await outcome(session.finishPolyline())).toMatchObject({
            state: 'failed',
            error: { message: 'No polyline with two points or more is being placed' }
        });
        expect(chart()).toMatchObject({ tool: 'polyline', placed: 1 });
        await arm(null);
        expect(chart()).toMatchObject({ tool: null, placed: 0 });
        expect(drawn()).toEqual([]);
    });
});

describe('text by touch', () => {
    for (const [tool, taps] of [
        ['textNote', 1],
        ['callout', 2]
    ] as const)
        test(`a ${tool} asks for its text, keeps it, and is edited again`, async () => {
            await arm(tool);
            for (let i = 1; i <= taps; i++) await tap(80 * i, 100);
            expect(session.snapshot().textEdit).toEqual({ text: 'Note' });
            await session.endTextEdit('Range\nhigh');
            await settled(20);
            expect(session.snapshot().textEdit).toBeNull();
            expect(drawn()[0]?.options).toMatchObject({ text: 'Range\nhigh' });
            await session.editText();
            await settled(20);
            expect(session.snapshot().textEdit).toEqual({ text: 'Range\nhigh' });
            await session.endTextEdit(null);
            await settled(20);
            expect(drawn()[0]?.options).toMatchObject({ text: 'Range\nhigh' });
            expect(errors).toEqual([]);
        });

    test('nothing without text is edited', async () => {
        expect(await outcome(session.editText())).toMatchObject({ state: 'failed' });
        const [line] = everyTool();
        await session.dispatch({ type: 'drawings', command: { type: 'add', drawing: line! } });
        await session.dispatch({ type: 'selectDrawing', id: line!.id });
        expect(await outcome(session.editText())).toMatchObject({
            state: 'failed',
            error: { message: expect.stringContaining('text note') }
        });
    });
});

describe('a drawing that is not one', () => {
    const base = everyTool().find(({ tool }) => tool === 'regressionChannel')!;
    test.each<[string, unknown]>([
        ['a tool there is not', { ...base, tool: 'laser' }],
        ['an option of another tool', { ...base, options: { ...base.options, midline: true } }],
        ['deviations below nothing', { ...base, options: { ...base.options, deviations: -1 } }],
        ['a point too few', { ...base, anchors: [{ time: T0, price: 100 }] }],
        ['a pane that is no address', { ...base, tool: 'ellipse', options: {}, pane: 'rsi' }]
    ])('%s is refused, and the chart is as it was', async (_name, drawing) => {
        expect(await outcome(session.dispatch({ type: 'drawings', command: { type: 'add', drawing } } as never))).toMatchObject({
            state: 'failed'
        });
        expect(drawn()).toEqual([]);
    });
});
