import { describe, expect, test } from 'bun:test';
import { createDrawing, type Bar, type DrawingColorName } from '@tapeplot/core';
import { PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { ChartDrawings } from '../src/drawings/chartDrawings';
import { DrawingLayer, type DrawingLayerHost } from '../src/drawings/drawingLayer';
import { DRAWING_HUES, drawingColor } from '../src/drawings/drawingLook';
import type { ChartPoint, DragIntent, GestureHandlers, KeyModifiers, PointerDetails, PressTerms } from '../src/renderer/gestures';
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
const touch: PointerDetails = { pointerType: 'touch', modifiers: NO_KEYS };
/** What the chart makes of a press the drawings leave it. */
const CHART_TERMS: PressTerms = { page: 'vertical', holds: true, places: false };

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
        press: () => {
            reached.push('press');
            return CHART_TERMS;
        },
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
    const drag = (phase: DragIntent['phase'], at: ChartPoint, pointerType: DragIntent['pointerType'] = 'mouse'): DragIntent => ({
        phase,
        point: at,
        origin: at,
        dx: 0,
        dy: 0,
        pointerType,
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
        h.handlers.press(on, mouse);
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
        h.handlers.press(off, mouse);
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
        h.handlers.press(at, mouse);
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

describe('a finger on the drawings', () => {
    const line = createDrawing('horizontalLine', 'line', [{ time: bars[50]!.time, price: 100 }], MINUTE);

    test('a press is the chart’s as it says, unless a tool is armed or the selected drawing is under it', () => {
        const h = harness();
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.layer.compose();
        const on = h.point(50, 100);
        const off = h.point(20, 100.9);
        expect(h.handlers.press(off, touch)).toEqual(CHART_TERMS);
        // Not selected yet, so a swipe over it is still the page's or the chart's.
        expect(h.handlers.press(on, touch)).toEqual(CHART_TERMS);
        h.drawings.select('line');
        h.layer.compose();
        expect(h.handlers.press(on, touch)).toEqual({ page: 'none', holds: false, places: false });
        h.drawings.arm('trendLine');
        expect(h.handlers.press(off, touch)).toEqual({ page: 'none', holds: false, places: true });
        // Outside the price pane an armed tool places nothing, but the touch is still not the page's.
        h.drawings.arm('trendLine');
        expect(h.handlers.press({ x: 520, y: 100 }, touch)).toEqual({ page: 'none', holds: false, places: false });
        // A mouse and a pen place on the press itself.
        expect(h.handlers.press(off, mouse).places).toBe(false);
    });

    test('drawing by a drag never reaches the chart, and the crosshair it clears does not take the preview', () => {
        const h = harness();
        h.drawings.arm('trendLine');
        const from = h.point(20, 99.5);
        const to = h.point(60, 100.5);
        h.handlers.press(from, touch);
        h.handlers.hover(null);
        h.handlers.drag(h.drag('start', from, 'touch'));
        expect(h.drawings.shownDrawings(h.layer.space())).toHaveLength(1);
        h.handlers.drag(h.drag('move', to, 'touch'));
        h.handlers.drag(h.drag('end', to, 'touch'));
        expect(h.drawings.document.drawings).toHaveLength(1);
        expect(h.reached).toEqual(['press', 'leave']);
    });

    test('after a pinch takes a press back, the finger left pans the chart and places nothing', () => {
        const h = harness();
        h.drawings.arm('horizontalLine');
        const at = h.point(20, 99.5);
        h.handlers.press(at, touch);
        h.handlers.drag(h.drag('start', at, 'touch'));
        h.handlers.drag({ ...h.drag('end', at, 'touch'), canceled: true });
        h.handlers.drag(h.drag('start', at, 'touch'));
        h.handlers.drag(h.drag('end', h.point(40, 99.5), 'touch'));
        expect(h.reached).toEqual(['press', 'drag start', 'drag end']);
        expect(h.drawings.document.drawings).toHaveLength(0);
        expect(h.drawings.tool).toBe('horizontalLine');
    });

    test('the magnifier shows for a finger placing a point, at the snapped point, and goes when it lifts', () => {
        const h = harness();
        h.drawings.arm('trendLine');
        const at = h.point(20, 99.5);
        const off = { x: at.x + 2, y: at.y };
        expect(h.layer.magnified()).toBeNull();
        h.handlers.press(off, touch);
        h.handlers.drag(h.drag('start', off, 'touch'));
        const first = h.layer.magnified();
        expect(first!.finger).toEqual(off);
        expect(first!.point.x).toBeCloseTo(at.x, 6);
        expect(first!.point.y).toBeCloseTo(at.y, 0);
        const to = h.point(60, 100.5);
        h.handlers.drag(h.drag('move', to, 'touch'));
        expect(h.layer.magnified()!.point.x).toBeCloseTo(to.x, 6);
        h.handlers.drag(h.drag('end', to, 'touch'));
        expect(h.layer.magnified()).toBeNull();
        // Taken back by a second finger or the browser.
        h.drawings.arm('trendLine');
        h.handlers.press(off, touch);
        h.handlers.drag(h.drag('start', off, 'touch'));
        h.handlers.drag({ ...h.drag('end', off, 'touch'), canceled: true });
        expect(h.layer.magnified()).toBeNull();
        // Put down from outside while the finger is down.
        h.handlers.press(off, touch);
        h.handlers.drag(h.drag('start', off, 'touch'));
        h.drawings.arm(null);
        expect(h.layer.magnified()).toBeNull();
    });

    test('the magnifier shows for a handle and not for a body, and never for a mouse or a pen', () => {
        for (const [pointerType, part, shown] of [
            ['touch', 'handle', true],
            ['touch', 'body', false],
            ['mouse', 'handle', false],
            ['pen', 'handle', false]
        ] as const) {
            const h = harness();
            const ends = [
                { time: bars[20]!.time, price: 99.5 },
                { time: bars[80]!.time, price: 100.5 }
            ];
            h.drawings.setDocument({ version: 1, drawings: [createDrawing('trendLine', 'trend', ends, MINUTE)] });
            h.drawings.select('trend');
            h.layer.compose();
            const on = part === 'handle' ? h.point(80, 100.5) : h.point(50, 100);
            h.handlers.press(on, { pointerType, modifiers: NO_KEYS });
            h.handlers.drag(h.drag('start', on, pointerType));
            const to = { x: on.x, y: on.y - 20 };
            h.handlers.drag(h.drag('move', to, pointerType));
            expect(h.layer.magnified() !== null, `${pointerType} on the ${part}`).toBe(shown);
            h.handlers.drag(h.drag('end', to, pointerType));
            expect(h.layer.magnified()).toBeNull();
        }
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
