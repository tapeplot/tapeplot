import { describe, expect, test } from 'bun:test';
import { createDrawing, type Bar, type DrawingColorName } from '@tapeplot/core';
import { PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { ChartDrawings } from '../src/drawings/chartDrawings';
import { DrawingLayer, type DrawingLayerHost } from '../src/drawings/drawingLayer';
import { DRAWING_HUES, drawingColor } from '../src/drawings/drawingLook';
import type { ChartPoint, DragIntent, GestureHandlers, KeyModifiers, PointerDetails } from '../src/renderer/gestures';
import { contrastRatio, darkTheme, lightTheme } from '../src/theme/tokens';

const MINUTE = 60;
const bars: Bar[] = Array.from({ length: 100 }, (_, i) => ({
    time: 1_800_000_000 + i * MINUTE,
    open: 100,
    high: 101 + (i % 5) * 0.1,
    low: 99 - (i % 3) * 0.1,
    close: 100 + (i % 7) * 0.1 - 0.3,
    volume: 10
}));
const NO_KEYS: KeyModifiers = { shift: false, alt: false, ctrl: false, meta: false };
const mouse: PointerDetails = { pointerType: 'mouse', modifiers: NO_KEYS };

/** A layer over a 500 by 300 price pane of 100 bars, 5 pixels apart, with the chart's own handlers recording what reaches them. */
function harness() {
    const axis = new SlotAxis();
    const panes = new PaneStack(axis, 2, () => {});
    panes.setBars(bars);
    panes.fit({ from: 0, to: 99 });
    const view = { from: 0, slotWidth: 5 };
    let changes = 0;
    const host: DrawingLayerHost = {
        view: () => view,
        settle: () => true,
        paneWidth: () => 500,
        mainPane: () => panes.pane(0),
        mainBox: () => ({ top: 0, height: 300 }),
        times: () => axis.time,
        candles: () => axis.candles,
        intervalSeconds: MINUTE,
        timeText: (time) => String(time),
        theme: () => darkTheme,
        measure: () => ({ advance: () => 6, width: (text) => text.length * 6 }),
        lastPriceBand: () => null,
        changed: () => {
            changes++;
        }
    };
    const drawings = new ChartDrawings();
    const layer = new DrawingLayer(host, drawings);
    const reached: string[] = [];
    const base: GestureHandlers = {
        hover: (point) => void reached.push(point ? 'hover' : 'leave'),
        press: () => void reached.push('press'),
        click: () => void reached.push('click'),
        doubleClick: () => void reached.push('doubleClick'),
        drag: (intent: DragIntent) => {
            reached.push(`drag ${intent.phase}`);
            return true;
        },
        wheel: () => {
            reached.push('wheel');
            return true;
        },
        pinch: () => void reached.push('pinch'),
        glide: () => {
            reached.push('glide');
            return false;
        },
        key: () => {
            reached.push('key');
            return true;
        },
        rawKey: () => {
            reached.push('rawKey');
            return false;
        },
        requestFrame: () => undefined
    };
    const handlers = layer.handlers(base);
    const scale = panes.pane(0).scale;
    if (!scale) throw new Error('The pane has no scale');
    const y = (price: number): number => ((scale.max - price) / (scale.max - scale.min)) * 300;
    const point = (slot: number, price: number): ChartPoint => ({ x: slot * 5, y: y(price) });
    const drag = (phase: DragIntent['phase'], at: ChartPoint): DragIntent => ({
        phase,
        point: at,
        origin: at,
        dx: 0,
        dy: 0,
        pointerType: 'mouse',
        modifiers: NO_KEYS,
        canceled: false
    });
    return { drawings, layer, handlers, reached, point, drag, changes: () => changes };
}

describe('the drawing layer hands gestures to the drawings first', () => {
    test('a press and drag on a drawing move it, and the chart never pans', () => {
        const h = harness();
        h.drawings.setDocument({
            version: 1,
            drawings: [createDrawing('horizontalLine', 'line', [{ time: bars[50]!.time, price: 100 }], MINUTE)]
        });
        h.layer.compose();
        const on = h.point(50, 100);
        h.handlers.press!(on, mouse);
        expect(h.drawings.selection).toBe('line');
        h.handlers.drag(h.drag('start', on));
        h.handlers.drag(h.drag('move', h.point(50, 100.5)));
        h.handlers.drag(h.drag('end', h.point(50, 100.5)));
        expect(h.reached.filter((event) => event.startsWith('drag'))).toEqual([]);
        const moved = h.drawings.document.drawings[0]!;
        expect(moved.anchors[0]!.price).toBeCloseTo(100.5, 1);
    });

    test('a drag off every drawing pans the chart as before', () => {
        const h = harness();
        h.layer.compose();
        const off = h.point(20, 100);
        h.handlers.press!(off, mouse);
        h.handlers.drag(h.drag('start', off));
        h.handlers.drag(h.drag('move', h.point(30, 100)));
        h.handlers.drag(h.drag('end', h.point(30, 100)));
        expect(h.reached.filter((event) => event.startsWith('drag'))).toEqual(['drag start', 'drag move', 'drag end']);
    });

    test('while a tool is armed a click places a point and never reaches the chart; wheel and pinch still do', () => {
        const h = harness();
        h.drawings.arm('horizontalLine');
        h.layer.compose();
        const at = h.point(40, 100.2);
        h.handlers.press!(at, mouse);
        h.handlers.click(at, mouse);
        expect(h.reached).not.toContain('click');
        expect(h.drawings.document.drawings.map((drawing) => drawing.tool)).toEqual(['horizontalLine']);
        expect(h.drawings.tool).toBeNull();
        h.drawings.arm('trendLine');
        h.handlers.wheel({ kind: 'zoom', point: at, factor: 1.2, pinch: false });
        h.handlers.pinch({ phase: 'move', origin: at, center: at, dx: 0, dy: 0, scale: 1.2 });
        expect(h.reached).toContain('wheel');
        expect(h.reached).toContain('pinch');
    });

    test('a key the drawings use is theirs; one they do not use goes on to the chart', () => {
        const h = harness();
        h.drawings.setDocument({
            version: 1,
            drawings: [createDrawing('horizontalLine', 'line', [{ time: bars[50]!.time, price: 100 }], MINUTE)]
        });
        h.drawings.select('line');
        expect(h.handlers.rawKey!({ key: 'Delete', modifiers: NO_KEYS })).toBe(true);
        expect(h.drawings.document.drawings).toEqual([]);
        expect(h.reached).not.toContain('rawKey');
        expect(h.handlers.rawKey!({ key: 'q', modifiers: NO_KEYS })).toBe(false);
        expect(h.reached).toContain('rawKey');
    });

    test('a frame whose view, scale, bars and drawings are as before reuses its drawings', () => {
        const h = harness();
        h.drawings.setDocument({
            version: 1,
            drawings: [createDrawing('horizontalLine', 'line', [{ time: bars[50]!.time, price: 100 }], MINUTE)]
        });
        const first = h.layer.compose();
        expect(h.layer.compose()).toBe(first);
        h.drawings.select('line');
        expect(h.layer.compose()).not.toBe(first);
    });

    test('the selection and a callout being edited have boxes in chart pixels', () => {
        const h = harness();
        const callout = createDrawing(
            'callout',
            'note',
            [
                { time: bars[30]!.time, price: 99.5 },
                { time: bars[40]!.time, price: 100.8 }
            ],
            MINUTE
        );
        h.drawings.setDocument({ version: 1, drawings: [callout] });
        h.drawings.editText('note');
        h.layer.compose();
        const request = h.drawings.textEditRequest();
        expect(request?.text).toBe('Note');
        expect(request?.box.left).toBe(200);
        const bounds = h.drawings.selectionBounds();
        expect(bounds).not.toBeNull();
        expect(bounds!.left).toBeLessThanOrEqual(150);
    });
});

describe("the drawings' colors", () => {
    test('every named color is at least 3:1 against the ground of both themes, as a line must be', () => {
        for (const theme of [darkTheme, lightTheme]) {
            for (const name of ['neutral', 'ink', ...Object.keys(DRAWING_HUES.dark)] as DrawingColorName[]) {
                expect(contrastRatio(drawingColor(name, theme), theme.bg), `${name} on ${theme.bg}`).toBeGreaterThanOrEqual(3);
            }
        }
    });

    test('a color of its own is drawn as given', () => {
        expect(drawingColor('#123456', darkTheme)).toBe('#123456');
    });
});
