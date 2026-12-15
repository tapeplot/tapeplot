import { describe, expect, test } from 'bun:test';
import { DRAWING_TOOLS } from '../src/drawingDocument';
import {
    DrawingEditor,
    createDrawing,
    type Drawing,
    type DrawingDocument,
    type DrawingTool,
    type DrawnDrawing,
    type Modifiers,
    type PointerKind
} from '../src/index';
import { MAGNET_DISTANCE, NO_MODIFIERS, PLACEMENT_POINTS, PREVIEW_ID, locatePoint } from '../src/drawingInteraction';
import { drawingGeometry } from '../src/drawingGeometry';
import { hitTestDrawings } from '../src/drawingHitTest';
import { at, documentOf, everyTool, geometryInput, MINUTE, testSpace } from './drawingFixtures';

/** An editor on a test pane, with each event's hit test taken from what the drawings would draw. */
class Harness {
    readonly space = testSpace();
    readonly editor: DrawingEditor;
    private readonly input = geometryInput(this.space);

    constructor(document?: DrawingDocument) {
        this.editor = new DrawingEditor(document ? { document } : {});
    }

    drawn(): DrawnDrawing[] {
        const { editor } = this;
        const out: DrawnDrawing[] = [];
        for (const drawing of editor.shownDrawings(this.space)) {
            const picture = drawingGeometry(drawing, this.input, {
                hot: editor.state.hot?.id === drawing.id,
                selected: editor.selection === drawing.id || drawing.id === PREVIEW_ID
            });
            if (picture) out.push(picture);
        }
        return out;
    }

    private send(event: Parameters<DrawingEditor['handle']>[0]): boolean {
        const drawn = this.drawn();
        return this.editor.handle(event, this.space, (x, y, pointer) => hitTestDrawings(drawn, x, y, pointer)).handled;
    }

    x(slot: number): number {
        return this.space.slotX(slot);
    }

    y(price: number): number {
        return this.space.priceY(price);
    }

    hover(x: number, y: number, modifiers: Modifiers = NO_MODIFIERS, pointer: PointerKind = 'mouse'): boolean {
        return this.send({ type: 'hover', x, y, pointer, modifiers });
    }

    leave(): boolean {
        return this.send({ type: 'leave' });
    }

    /** A press and release in place, as a click: the press, then the click. */
    click(x: number, y: number, modifiers: Modifiers = NO_MODIFIERS, pointer: PointerKind = 'mouse'): boolean {
        const pressed = this.send({ type: 'press', x, y, pointer, modifiers });
        const clicked = this.send({ type: 'click', x, y, pointer, modifiers });
        return pressed || clicked;
    }

    /** A press, a drag through to (x2, y2), and the release. Returns whether the press was taken. */
    drag(
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        options: { modifiers?: Modifiers; pointer?: PointerKind; cancel?: boolean } = {}
    ): boolean {
        const modifiers = options.modifiers ?? NO_MODIFIERS;
        const pointer = options.pointer ?? 'mouse';
        const taken = this.send({ type: 'press', x: x1, y: y1, pointer, modifiers });
        this.send({ type: 'drag', phase: 'start', x: x1 + 1, y: y1, pointer, modifiers, canceled: false });
        this.send({ type: 'drag', phase: 'move', x: (x1 + x2) / 2, y: (y1 + y2) / 2, pointer, modifiers, canceled: false });
        this.send({ type: 'drag', phase: 'move', x: x2, y: y2, pointer, modifiers, canceled: false });
        this.send({ type: 'drag', phase: 'end', x: x2, y: y2, pointer, modifiers, canceled: options.cancel ?? false });
        return taken;
    }

    key(key: string, modifiers: Partial<Modifiers> = {}): boolean {
        return this.send({ type: 'key', key, modifiers: { ...NO_MODIFIERS, ...modifiers } });
    }

    get drawings(): Drawing[] {
        return this.editor.document.drawings;
    }
}

const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };

/** Slots and prices for each placement point of a tool, all in view and clear of each other. */
function placementPoints(tool: DrawingTool): [number, number][] {
    const points: [number, number][] = [
        [20, 97],
        [40, 103],
        [30, 106]
    ];
    return points.slice(0, PLACEMENT_POINTS[tool]);
}

describe('placing each tool', () => {
    for (const tool of DRAWING_TOOLS) {
        test(`${tool} by click, move, click`, () => {
            const h = new Harness();
            h.editor.arm(tool);
            const points = placementPoints(tool);
            points.forEach(([slot, price], i) => {
                if (i > 0) {
                    h.hover(h.x(slot), h.y(price));
                    // The preview follows the pointer before the click.
                    expect(h.editor.shownDrawings(h.space).at(-1)!.id).toBe(PREVIEW_ID);
                }
                expect(h.click(h.x(slot), h.y(price))).toBe(true);
            });
            expect(h.drawings).toHaveLength(1);
            const [drawing] = h.drawings;
            expect(drawing!.tool).toBe(tool);
            expect(drawing!.anchors[0]).toEqual(at(points[0]![0], points[0]![1]));
            // Back to the pointer, with the new drawing selected, as one step of history.
            expect(h.editor.tool).toBeNull();
            expect(h.editor.selection).toBe(drawing!.id);
            h.editor.undo();
            expect(h.drawings).toHaveLength(0);
            if (tool === 'callout') expect(h.editor.editing).toBeNull();
        });

        if (PLACEMENT_POINTS[tool] >= 2) {
            test(`${tool} by press, drag, release`, () => {
                const h = new Harness();
                h.editor.arm(tool);
                const [[s1, p1], [s2, p2], third] = placementPoints(tool) as [
                    [number, number],
                    [number, number],
                    [number, number] | undefined
                ];
                expect(h.drag(h.x(s1), h.y(p1), h.x(s2), h.y(p2))).toBe(true);
                if (third) {
                    expect(h.drawings).toHaveLength(0);
                    h.click(h.x(third[0]), h.y(third[1]));
                }
                expect(h.drawings).toHaveLength(1);
                const [drawing] = h.drawings;
                expect(drawing!.anchors[0]).toEqual(at(s1, p1));
                if (tool !== 'position') expect(drawing!.anchors[1]).toEqual(at(s2, p2));
            });
        }
    }

    test('a callout opens its text for editing once placed', () => {
        const h = new Harness();
        h.editor.arm('callout');
        h.click(h.x(20), h.y(97));
        h.click(h.x(25), h.y(104));
        expect(h.editor.editing).toBe(h.drawings[0]!.id);
        h.editor.commitText('Breakout\nheld');
        expect(h.drawings[0]!.options).toEqual({ text: 'Breakout\nheld' });
        h.editor.editText(h.drawings[0]!.id);
        h.editor.commitText('   ');
        expect(h.drawings[0]!.options).toEqual({ text: 'Breakout\nheld' });
    });

    test('a position’s second point sets its right edge and target, with the stop at half the distance', () => {
        const h = new Harness();
        h.editor.arm('position');
        h.click(h.x(20), h.y(100));
        h.click(h.x(40), h.y(104));
        const [entry, stop, target] = h.drawings[0]!.anchors as [Drawing['anchors'][0], Drawing['anchors'][0], Drawing['anchors'][0]];
        expect(entry).toEqual(at(20, 100));
        expect(target).toEqual(at(40, 104));
        expect(stop).toEqual(at(40, 98));
    });

    test('Escape cancels a placement, then disarms, then deselects', () => {
        const h = new Harness(documentOf(everyTool()));
        h.editor.select('zone');
        h.editor.arm('trendLine');
        h.click(h.x(20), h.y(97));
        expect(h.key('Escape')).toBe(true);
        expect(h.drawings).toHaveLength(11);
        expect(h.editor.tool).toBe('trendLine');
        expect(h.key('Escape')).toBe(true);
        expect(h.editor.tool).toBeNull();
        h.editor.select('zone');
        expect(h.key('Escape')).toBe(true);
        expect(h.editor.selection).toBeNull();
        expect(h.key('Escape')).toBe(false);
    });

    test('the pointer leaving keeps a placement under way as it was, and takes away the shape of one not begun', () => {
        const h = new Harness();
        h.editor.arm('horizontalLine');
        h.hover(h.x(20), h.y(100));
        expect(h.editor.shownDrawings(h.space).map((drawing) => drawing.id)).toEqual([PREVIEW_ID]);
        h.leave();
        expect(h.editor.shownDrawings(h.space)).toEqual([]);
        h.editor.arm('trendLine');
        h.click(h.x(20), h.y(97));
        h.hover(h.x(40), h.y(102));
        h.leave();
        const shown = h.editor.shownDrawings(h.space);
        expect(shown.map((drawing) => drawing.id)).toEqual([PREVIEW_ID]);
        expect(shown[0]!.anchors[1]!.price).toBeCloseTo(102, 5);
    });

    test('keep drawing leaves the tool armed after a placement', () => {
        const h = new Harness();
        h.editor.setSwitches({ keepDrawing: true });
        h.editor.arm('horizontalLine');
        h.click(h.x(10), h.y(100));
        h.click(h.x(10), h.y(104));
        expect(h.drawings).toHaveLength(2);
        expect(h.editor.tool).toBe('horizontalLine');
    });

    test('on touch, taps place points and a drag pans the chart', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        expect(h.drag(h.x(10), h.y(100), h.x(30), h.y(104), { pointer: 'touch' })).toBe(false);
        expect(h.drawings).toHaveLength(0);
        h.click(h.x(10), h.y(100), NO_MODIFIERS, 'touch');
        h.click(h.x(30), h.y(104), NO_MODIFIERS, 'touch');
        expect(h.drawings).toHaveLength(1);
    });
});

describe('selecting and changing drawings', () => {
    test('a press on a drawing selects it and a drag moves it as one step; elsewhere the chart pans', () => {
        const h = new Harness(documentOf([createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE)]));
        expect(h.drag(h.x(50), h.y(100), h.x(60), h.y(102))).toBe(true);
        expect(h.editor.selection).toBe('h');
        expect(h.drawings[0]!.anchors[0]!.price).toBe(102);
        h.editor.undo();
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
        // A drag off the drawing is the chart's.
        expect(h.drag(h.x(50), h.y(95), h.x(60), h.y(96))).toBe(false);
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
    });

    test('a handle drag moves one end; Shift holds a line level', () => {
        const h = new Harness(documentOf([createDrawing('trendLine', 't', [at(10, 96), at(30, 104)], MINUTE)]));
        h.click(h.x(20), h.y(100));
        expect(h.editor.selection).toBe('t');
        h.drag(h.x(30), h.y(104), h.x(40), h.y(106));
        expect(h.drawings[0]!.anchors).toEqual([at(10, 96), at(40, 106)]);
        h.drag(h.x(40), h.y(106), h.x(45), h.y(108), { modifiers: SHIFT });
        expect(h.drawings[0]!.anchors).toEqual([at(10, 96), at(45, 96)]);
    });

    test('a canceled drag or Escape during one puts the drawing back and records nothing', () => {
        const h = new Harness(documentOf([createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE)]));
        h.drag(h.x(50), h.y(100), h.x(60), h.y(102), { cancel: true });
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
        expect(h.editor.canUndo).toBe(false);
        h.hover(0, 0);
        const send = (h as unknown as { send(event: unknown): boolean }).send.bind(h);
        send({ type: 'press', x: h.x(50), y: h.y(100), pointer: 'mouse', modifiers: NO_MODIFIERS });
        send({ type: 'drag', phase: 'start', x: h.x(51), y: h.y(100), pointer: 'mouse', modifiers: NO_MODIFIERS, canceled: false });
        send({ type: 'drag', phase: 'move', x: h.x(51), y: h.y(103), pointer: 'mouse', modifiers: NO_MODIFIERS, canceled: false });
        expect(h.editor.shownDrawings(h.space)[0]!.anchors[0]!.price).toBe(103);
        expect(h.key('Escape')).toBe(true);
        expect(h.editor.shownDrawings(h.space)[0]!.anchors[0]!.price).toBe(100);
        send({ type: 'drag', phase: 'end', x: h.x(51), y: h.y(103), pointer: 'mouse', modifiers: NO_MODIFIERS, canceled: false });
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
        expect(h.editor.canUndo).toBe(false);
    });

    test('a locked drawing can be selected but not moved, nudged or reshaped, and its drag does not pan', () => {
        const locked = { ...createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE), locked: true };
        const h = new Harness(documentOf([locked]));
        expect(h.drag(h.x(50), h.y(100), h.x(60), h.y(102))).toBe(true);
        expect(h.editor.selection).toBe('h');
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
        h.key('ArrowUp');
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100);
        expect(h.editor.canUndo).toBe(false);
        // It can still be removed.
        expect(h.key('Delete')).toBe(true);
        expect(h.drawings).toHaveLength(0);
    });

    test('hidden drawings are not hit, and hiding all hides and deselects every drawing', () => {
        const hidden = { ...createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE), hidden: true };
        const h = new Harness(documentOf([hidden, createDrawing('horizontalLine', 'v', [at(10, 104)], MINUTE)]));
        expect(h.click(h.x(50), h.y(100))).toBe(false);
        expect(h.editor.selection).toBeNull();
        h.click(h.x(50), h.y(104));
        expect(h.editor.selection).toBe('v');
        h.editor.setSwitches({ hideAll: true });
        expect(h.editor.selection).toBeNull();
        expect(h.editor.shownDrawings(h.space)).toHaveLength(0);
        expect(h.click(h.x(50), h.y(104))).toBe(false);
    });

    test('hover marks a drawing hot and sets the cursor', () => {
        const h = new Harness(documentOf([createDrawing('trendLine', 't', [at(10, 96), at(30, 104)], MINUTE)]));
        h.hover(h.x(20), h.y(100));
        expect(h.editor.state.hot).toEqual({ id: 't', handle: null });
        expect(h.editor.cursor).toBe('move');
        h.editor.select('t');
        h.hover(h.x(10), h.y(96));
        expect(h.editor.cursor).toBe('grab');
        h.hover(h.x(80), h.y(92));
        expect(h.editor.cursor).toBeNull();
        h.editor.arm('ray');
        expect(h.editor.cursor).toBe('crosshair');
    });

    test('the keyboard: delete, undo, redo, duplicate and nudges, each handled only when it acts', () => {
        const h = new Harness(documentOf([createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE)]));
        expect(h.key('Delete')).toBe(false);
        expect(h.key('ArrowUp')).toBe(false);
        expect(h.key('z', CTRL)).toBe(false);
        h.editor.select('h');
        expect(h.key('ArrowUp')).toBe(true);
        expect(h.drawings[0]!.anchors[0]!.price).toBe(100.01);
        expect(h.key('ArrowDown', { shift: true })).toBe(true);
        expect(h.drawings[0]!.anchors[0]!.price).toBe(99.91);
        expect(h.key('ArrowRight')).toBe(true);
        expect(h.drawings[0]!.anchors[0]!.time).toBe(at(11, 0).time);
        expect(h.key('d', { meta: true })).toBe(true);
        expect(h.drawings).toHaveLength(2);
        expect(h.editor.selection).toBe(h.drawings[1]!.id);
        expect(h.key('Backspace')).toBe(true);
        expect(h.drawings).toHaveLength(1);
        expect(h.key('z', { meta: true })).toBe(true);
        expect(h.drawings).toHaveLength(2);
        expect(h.key('z', { meta: true, shift: true })).toBe(true);
        expect(h.drawings).toHaveLength(1);
        expect(h.key('z', CTRL)).toBe(true);
        expect(h.key('y', CTRL)).toBe(true);
        expect(h.drawings).toHaveLength(1);
    });

    test('single-letter shortcuts are off unless the host turns them on', () => {
        const h = new Harness();
        expect(h.key('t')).toBe(false);
        h.editor.setShortcuts({ t: 'trendLine', h: 'horizontalLine', v: 'pointer' });
        expect(h.key('t')).toBe(true);
        expect(h.editor.tool).toBe('trendLine');
        expect(h.key('v')).toBe(true);
        expect(h.editor.tool).toBeNull();
        expect(h.key('f')).toBe(false);
        expect(h.key('t', { ctrl: true })).toBe(false);
        expect(() => h.editor.setShortcuts({ T: 'ray' })).toThrow(/lower-case/);
    });

    test('Shift and a drag on an empty chart measures without leaving a drawing', () => {
        const h = new Harness();
        expect(h.drag(h.x(10), h.y(100), h.x(30), h.y(104), { modifiers: SHIFT })).toBe(true);
        const shown = h.editor.shownDrawings(h.space);
        expect(shown).toHaveLength(1);
        expect(shown[0]!.tool).toBe('ruler');
        expect(h.drawings).toHaveLength(0);
        expect(h.editor.canUndo).toBe(false);
        // The next press clears it.
        h.click(h.x(50), h.y(95));
        expect(h.editor.shownDrawings(h.space)).toHaveLength(0);
    });
});

describe('the magnet', () => {
    test('time always snaps to a slot; price snaps to the nearest open, high, low or close only with the magnet on', () => {
        const h = new Harness();
        const bar = h.space.bar(20)!;
        // Just above the high, so the high is the nearest of the four.
        const y = h.y(bar.high) - 3;
        const off = locatePoint(h.space, h.x(20) + 2.5, y, false);
        expect(off.slot).toBe(20);
        expect(off.price).not.toBe(bar.high);
        expect(locatePoint(h.space, h.x(20) + 2.5, y, true).price).toBe(bar.high);
        // Beyond the magnet's reach the price stays where the pointer is.
        const far = locatePoint(
            h.space,
            h.x(20),
            Math.max(h.y(bar.high), h.y(bar.open), h.y(bar.close), h.y(bar.low)) + MAGNET_DISTANCE + 20,
            true
        );
        expect([bar.open, bar.high, bar.low, bar.close]).not.toContain(far.price);
    });

    test('Ctrl or Cmd turns the magnet the other way for the gesture', () => {
        const h = new Harness();
        const bar = h.space.bar(20)!;
        // Just above the high, so the high is the nearest of the four.
        const y = h.y(bar.high) - 3;
        h.editor.arm('horizontalLine');
        h.click(h.x(20), y, CTRL);
        expect(h.drawings[0]!.anchors[0]!.price).toBe(bar.high);
        h.editor.setSwitches({ magnet: true });
        h.editor.arm('horizontalLine');
        h.click(h.x(20), y, CTRL);
        expect(h.drawings[1]!.anchors[0]!.price).not.toBe(bar.high);
        h.editor.arm('horizontalLine');
        h.click(h.x(20), y);
        expect(h.drawings[2]!.anchors[0]!.price).toBe(bar.high);
    });

    test('Shift holds the second point of a line level while placing', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        h.click(h.x(10), h.y(98));
        h.hover(h.x(30), h.y(104), SHIFT);
        expect(h.editor.shownDrawings(h.space).at(-1)!.anchors[1]!.price).toBe(98);
        h.click(h.x(30), h.y(104), SHIFT);
        expect(h.drawings[0]!.anchors[1]).toEqual(at(30, 98));
    });
});
