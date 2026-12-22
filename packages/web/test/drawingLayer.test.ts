import { describe, expect, test } from 'bun:test';
import { createDrawing, indicatorPane, type Bar, type DrawingColorName } from '@tapeplot/core';
import { DRAWING_HUES, PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { ChartDrawings } from '../src/drawings/chartDrawings';
import { DrawingLayer, type DrawingLayerHost } from '../src/drawings/drawingLayer';
import { drawingColor } from '../src/drawings/drawingLook';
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
        panes: () => panes.panes,
        boxes: () => panes.panes.map((_, i) => (i === 0 ? { top: 0, height: 300 } : { top: 301 + (i - 1) * 101, height: 100 })),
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
    const addPane = (id?: string): number => {
        const index = panes.addPane(1, id);
        panes.setScaleOptions(index, { range: { min: 0, max: 100 }, decimals: 1 });
        panes.fit({ from: 0, to: 99 });
        return index;
    };
    const click = (point: ChartPoint): void => {
        handlers.press(point, mouse);
        handlers.click(point, mouse);
    };
    return { drawings, layer, handlers, host, reached, point, drag, panes, addPane, click, changes: () => changes };
}

describe('drawing on indicator panes', () => {
    const rsi = indicatorPane('rsi');
    const line = createDrawing('horizontalLine', 'rsi-line', [{ time: bars[20]!.time, price: 70 }], MINUTE, rsi);
    const on = { x: 100, y: 331 };

    test('an empty chart skips drawing layout and all named panes reuse the chart’s settled boxes', () => {
        const h = harness();
        for (const id of ['rsi', 'macd', 'atr']) h.addPane(id);
        const boxes = h.host.boxes();
        h.host.settle = () => {
            throw new Error('unexpected layout');
        };
        h.host.boxes = () => {
            throw new Error('unexpected pane measurement');
        };
        expect(h.layer.compose()).toBeNull();
        h.drawings.setDocument({ version: 1, drawings: [line] });
        expect(h.layer.compose(boxes)?.pane).toBe(1);
        h.drawings.removeAll();
        expect(h.layer.compose()).toBeNull();
        expect(h.layer.hit(100, 30, 'mouse', 1)).toBeNull();
    });

    test('a hide takes effect for hits before repaint, including edits pending a controlled host response', () => {
        for (const controlled of [false, true]) {
            const h = harness();
            h.addPane('rsi');
            h.drawings.setDocument({ version: 1, drawings: [line] });
            h.drawings.setControlled(controlled);
            h.layer.compose();
            h.drawings.apply({ type: 'update', id: line.id, changes: { hidden: true } });
            h.handlers.hover(on, mouse);
            expect(h.drawings.state.hot).toBeNull();
            h.click(on);
            expect(h.drawings.selection).toBeNull();
            expect(h.handlers.press(on, mouse)).toEqual(CHART_TERMS);
        }
    });

    test('a replacement document can reuse an id without inheriting the last frame’s hit target', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.layer.compose();
        const other = createDrawing('horizontalLine', line.id, [{ time: bars[20]!.time, price: 30 }], MINUTE, rsi);
        h.drawings.setDocument({ version: 1, drawings: [other] });
        h.click(on);
        expect(h.drawings.selection).toBeNull();
        h.layer.compose();
        h.click({ x: 100, y: 371 });
        expect(h.drawings.selectedDrawing).toEqual(other);
    });

    test('hiding or locking a drawing during a drag discards the draft and cannot commit it after release', () => {
        for (const action of ['hide', 'lock', 'hideAll']) {
            const h = harness();
            h.addPane('rsi');
            h.drawings.setDocument({ version: 1, drawings: [line] });
            h.layer.compose();
            h.handlers.press(on, mouse);
            h.handlers.drag(h.drag('start', on));
            const to = { x: 200, y: 351 };
            h.handlers.drag(h.drag('move', to));
            if (action === 'hideAll') h.drawings.setSwitches({ hideAll: true });
            else h.drawings.apply({ type: 'update', id: line.id, changes: action === 'lock' ? { locked: true } : { hidden: true } });
            h.handlers.drag(h.drag('end', to));
            expect(h.drawings.document.drawings[0]!.anchors).toEqual(line.anchors);
            expect(h.drawings.state.captured).toBe(false);
        }
    });

    test('a lower line uses the right scale, price chips, bounds and hit test alongside price drawings', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.arm('horizontalLine');
        h.click(h.point(40, 100));
        h.drawings.arm('horizontalLine');
        h.click(on);
        const lower = h.drawings.selectedDrawing!;
        expect(lower.pane).toBe(rsi);
        expect(lower.anchors).toEqual(line.anchors);
        const frame = h.layer.compose()!;
        expect(frame.pane).toBe(0);
        expect(frame.drawn).toHaveLength(1);
        const indicator = frame.additionalPanes![0]!;
        expect(indicator.pane).toBe(1);
        expect(indicator.drawn.map(({ id }) => id)).toEqual([lower.id]);
        expect(indicator.priceChips[0]?.text).toBe('70.0');
        expect(h.drawings.selectionBounds()!.top).toBeGreaterThanOrEqual(301);
        h.click({ x: 100, y: 30 });
        expect(h.drawings.selection).toBeNull();
        h.click({ x: 150, y: on.y });
        expect(h.drawings.selection).toBe(lower.id);
        h.panes.setScaleOptions(1, { decimals: 3 });
        expect(h.layer.compose()!.additionalPanes![0]!.priceChips[0]?.text).toBe('70.000');
    });

    test('keyboard nudges and toolbar copies use the selected pane even over the main chart', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.layer.compose();
        h.click(on);
        h.handlers.hover(h.point(50, 100), mouse);
        expect(h.handlers.rawKey!({ key: 'ArrowUp', modifiers: NO_KEYS })).toBe(true);
        expect(h.drawings.selectedDrawing!.anchors[0]!.price).toBe(70.1);
        h.drawings.duplicateSelection();
        expect(h.drawings.selectedDrawing!.pane).toBe(rsi);
        expect(h.drawings.selectedDrawing!.anchors[0]!.price).toBe(58.1);
        h.drawings.undo();
        h.drawings.undo();
        expect(h.drawings.document.drawings).toEqual([line]);
    });

    test('unmounted drawings wait for their named pane and follow it through equal-sized reorders', () => {
        const h = harness();
        h.addPane();
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.drawings.select(line.id);
        expect(h.layer.compose()).toBeNull();
        expect(h.drawings.selection).toBe(line.id);
        expect(h.drawings.selectionBounds()).toBeNull();
        expect(h.handlers.rawKey!({ key: 'Delete', modifiers: NO_KEYS })).toBe(false);
        h.drawings.arm('horizontalLine');
        h.click(on);
        expect(h.drawings.document.drawings).toEqual([line]);
        h.drawings.arm(null);
        h.addPane('rsi');
        const frame = h.layer.compose();
        expect(frame?.pane).toBe(2);
        expect(h.layer.compose()).toBe(frame);
        expect(h.drawings.selectionBounds()!.top).toBeGreaterThan(402);
        h.panes.movePane(2, 1);
        expect(h.layer.compose()?.pane).toBe(1);
        expect(h.drawings.selectionBounds()!.top).toBeLessThan(402);
        h.panes.removePane(1);
        expect(h.layer.compose()).toBeNull();
        expect(h.drawings.selection).toBeNull();
        expect(h.drawings.document.drawings).toEqual([line]);
        h.addPane('other');
        expect(h.layer.compose()).toBeNull();
        h.addPane('rsi');
        expect(h.layer.compose()?.pane).toBe(3);
    });

    test('dragging a handle and a touch preview use the lower scale, with the magnifier in chart coordinates', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.drawings.select(line.id);
        h.layer.compose();
        const to = { x: 160, y: 341 };
        h.handlers.press(on, touch);
        h.handlers.drag(h.drag('start', on, 'touch'));
        h.handlers.drag(h.drag('move', to, 'touch'));
        expect(h.layer.magnified()).toEqual({ finger: to, point: to });
        h.handlers.drag(h.drag('end', to, 'touch'));
        expect(h.drawings.selectedDrawing!.anchors[0]!.price).toBe(60);
        h.drawings.arm('trendLine');
        h.handlers.press(on, touch);
        h.handlers.drag(h.drag('start', on, 'touch'));
        h.handlers.drag(h.drag('move', to, 'touch'));
        expect(h.layer.magnified()).toEqual({ finger: to, point: to });
        h.handlers.drag(h.drag('end', to, 'touch'));
        expect(h.drawings.selectedDrawing!.pane).toBe(rsi);
        expect(h.drawings.selectedDrawing!.anchors.map(({ price }) => price)).toEqual([70, 60]);
    });

    test('moving a pane mid-drag or removing it mid-placement cancels the gesture without editing another pane', () => {
        const h = harness();
        h.addPane('rsi');
        h.addPane('other');
        h.drawings.setDocument({ version: 1, drawings: [line] });
        h.layer.compose();
        h.handlers.press(on, mouse);
        h.handlers.drag(h.drag('start', on));
        h.handlers.drag(h.drag('move', { x: 120, y: 351 }));
        h.panes.movePane(1, 2);
        h.handlers.drag(h.drag('end', { x: 120, y: 351 }));
        expect(h.drawings.document.drawings).toEqual([line]);
        expect(h.drawings.canUndo).toBe(false);
        h.drawings.arm('trendLine');
        h.click(on);
        h.panes.removePane(1);
        h.layer.compose();
        h.click(on);
        expect(h.drawings.document.drawings).toEqual([line]);
        h.click({ x: 200, y: 351 });
        expect(h.drawings.selectedDrawing?.pane).toBe(rsi);
    });

    test('the callout editor follows its pane and a temporary loss of scale only hides its drawing', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.arm('callout');
        h.click(on);
        h.click({ x: 200, y: 351 });
        h.layer.compose();
        const request = h.drawings.textEditRequest()!;
        expect(request.box.left).toBe(200);
        expect(request.box.top).toBeGreaterThanOrEqual(301);
        h.panes.setScaleOptions(1, { range: 'auto' });
        h.panes.fit({ from: 0, to: 99 });
        expect(h.layer.compose()).toBeNull();
        expect(h.drawings.selection).toBe(request.id);
        expect(h.drawings.textEditRequest()).toBeNull();
        h.panes.setScaleOptions(1, { range: { min: 0, max: 100 } });
        h.panes.fit({ from: 0, to: 99 });
        h.layer.compose();
        expect(h.drawings.textEditRequest()).toEqual(request);
    });
});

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

describe('a regression channel on a chart', () => {
    const channel = createDrawing(
        'regressionChannel',
        'fit',
        [
            { time: bars[20]!.time, price: 100 },
            { time: bars[60]!.time, price: 100 }
        ],
        MINUTE
    );
    const showing = (upTo: number, document = { version: 1 as const, drawings: [channel] }) => {
        const h = harness();
        h.panes.setBars(bars.slice(0, upTo));
        h.panes.fit({ from: 0, to: 99 });
        h.drawings.setDocument(document);
        return h;
    };
    const linesOf = (h: ReturnType<typeof harness>) => h.layer.compose()?.drawn[0]?.primitives.filter((p) => p.kind === 'line') ?? [];

    test('is fitted to the bars the chart holds, so in a replay it ends at the cursor and grows with it', () => {
        const h = showing(41);
        expect(linesOf(h).map((line) => line.x2)).toEqual([200, 200, 200]);
        h.panes.updateBar(bars[41]!);
        h.panes.fit({ from: 0, to: 99 });
        const grown = linesOf(h);
        expect(grown.map((line) => line.x2)).toEqual([205, 205, 205]);
        // The same as a chart that has only ever held those bars, whatever is still to come.
        expect(grown).toEqual(linesOf(showing(42)));
        // Before its first bar is played there is nothing to draw.
        expect(linesOf(showing(20))).toEqual([]);
    });

    test('going back in a replay forgets the bars taken away', () => {
        const h = showing(61);
        const all = linesOf(h);
        h.panes.setBars(bars.slice(0, 41));
        h.panes.fit({ from: 0, to: 99 });
        expect(linesOf(h)).toEqual(linesOf(showing(41)));
        h.panes.setBars(bars.slice(0, 61));
        h.panes.fit({ from: 0, to: 99 });
        expect(linesOf(h)).toEqual(all);
    });

    test('is placed by two clicks through time and selected by its lines', () => {
        const h = harness();
        h.drawings.arm('regressionChannel');
        h.click(h.point(20, 99.6));
        h.click(h.point(60, 100.4));
        const placed = h.drawings.document.drawings[0]!;
        expect(placed.anchors.map((anchor) => anchor.time)).toEqual([bars[20]!.time, bars[60]!.time]);
        h.layer.compose();
        h.drawings.select(null);
        const [, middle] = linesOf(h);
        h.click({ x: (middle!.x1 + middle!.x2) / 2, y: (middle!.y1 + middle!.y2) / 2 });
        expect(h.drawings.selection).toBe(placed.id);
    });

    test('belongs to the price pane', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.arm('regressionChannel');
        for (const x of [100, 200]) h.click({ x, y: 340 });
        expect(h.drawings.document.drawings).toHaveLength(0);
    });
});

describe('the newer tools on every price scale', () => {
    const price = { time: bars[20]!.time, price: 99.4 };
    const next = { time: bars[40]!.time, price: 100.6 };
    const last = { time: bars[50]!.time, price: 99.8 };
    const drawings = (
        [
            ['extendedLine', 2],
            ['horizontalRay', 1],
            ['arrow', 2],
            ['polyline', 3],
            ['ellipse', 2],
            ['regressionChannel', 2],
            ['pitchfork', 3],
            ['fibExtension', 3],
            ['textNote', 1]
        ] as const
    ).map(([tool, count]) => createDrawing(tool, tool, [price, next, last].slice(0, count), MINUTE));

    test('each is drawn on a linear, a log and a percent scale, and a percent scale draws as the linear one', () => {
        const drawn = (mode: 'linear' | 'log' | 'percent') => {
            const h = harness();
            h.panes.setScaleOptions(0, { mode });
            h.panes.fit({ from: 0, to: 99 });
            h.drawings.setDocument({ version: 1, drawings });
            const shown = h.layer.compose()?.drawn ?? [];
            expect(shown.map(({ id }) => id)).toEqual(drawings.map(({ id }) => id));
            return shown.map(({ primitives }) => primitives);
        };
        const linear = drawn('linear');
        expect(drawn('log')).not.toEqual(linear);
        // The same places on the screen; only the axis is written in percent.
        const places = (shown: ReturnType<typeof drawn>) => shown.map((primitives) => primitives.filter((p) => p.kind !== 'text'));
        expect(places(drawn('percent'))).toEqual(places(linear));
    });
});

describe('a polyline and a text note on a chart', () => {
    test('Enter finishes a polyline on the pane it is being drawn on, wherever the pointer is', () => {
        const h = harness();
        h.addPane('rsi');
        h.drawings.arm('polyline');
        h.click({ x: 100, y: 331 });
        h.click({ x: 200, y: 351 });
        h.handlers.hover(h.point(50, 100), mouse);
        expect(h.handlers.rawKey!({ key: 'Enter', modifiers: NO_KEYS })).toBe(true);
        const [line] = h.drawings.document.drawings;
        expect(line).toMatchObject({ tool: 'polyline', pane: 'pane:rsi' });
        expect(line!.anchors.map((anchor) => anchor.price)).toEqual([70, 50]);
        // Finished, Enter is the chart's again.
        expect(h.handlers.rawKey!({ key: 'Enter', modifiers: NO_KEYS })).toBe(false);
    });

    test('a button finishes a polyline as Enter does, and says when there is none to finish', () => {
        const h = harness();
        h.addPane('rsi');
        expect(() => h.drawings.finishPolyline()).toThrow('No polyline');
        h.drawings.arm('polyline');
        h.click({ x: 100, y: 331 });
        expect(() => h.drawings.finishPolyline()).toThrow('two points');
        h.click({ x: 200, y: 351 });
        h.drawings.finishPolyline();
        const [line] = h.drawings.document.drawings;
        expect(line).toMatchObject({ tool: 'polyline', pane: 'pane:rsi' });
        expect(line!.anchors).toHaveLength(2);
        expect(h.drawings.tool).toBeNull();
    });

    test('a double click finishes a polyline and never reaches the chart as a click', () => {
        const h = harness();
        h.drawings.arm('polyline');
        h.click(h.point(20, 100));
        h.click(h.point(40, 100.5));
        h.click(h.point(40, 100.5));
        h.handlers.doubleClick(h.point(40, 100.5), mouse);
        expect(h.drawings.document.drawings.map((drawing) => drawing.anchors.length)).toEqual([2]);
        expect(h.reached).not.toContain('click');
    });

    test('a text note asks for its editor over its own text', () => {
        const h = harness();
        h.drawings.arm('textNote');
        h.click(h.point(40, 100));
        h.layer.compose();
        const request = h.drawings.textEditRequest()!;
        expect(request.text).toBe('Note');
        expect(request.box.left).toBe(200);
        expect(request.box.top).toBeCloseTo(h.point(40, 100).y);
        h.drawings.commitText('Held');
        expect(h.drawings.document.drawings[0]!.options).toEqual({ text: 'Held', size: 'medium' });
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
