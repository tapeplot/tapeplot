import { describe, expect, test } from 'bun:test';
import { DRAWING_TOOLS } from '../src/drawingDocument';
import {
    DrawingEditor,
    createDrawing,
    indicatorPane,
    type Drawing,
    type DrawingDocument,
    type DrawingTool,
    type DrawnDrawing,
    type Modifiers,
    type PointerKind
} from '../src/index';
import {
    FINGER_LINE_MIN,
    FINGER_TAP_SLOP,
    MAGNET_DISTANCE,
    NO_MODIFIERS,
    PLACEMENT_POINTS,
    PREVIEW_ID,
    locatePoint
} from '../src/drawingInteraction';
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

    /**
     * A finger's press while a tool is armed, as the web layer reports it: a drag from the moment it lands, through each
     * point given, to the lift or, with `cancel`, to whatever took it back.
     */
    finger(points: readonly [number, number][], options: { cancel?: boolean; lift?: boolean; modifiers?: Modifiers } = {}): void {
        const modifiers = options.modifiers ?? NO_MODIFIERS;
        const pointer = 'touch';
        const [first] = points;
        const last = points.at(-1);
        if (!first || !last) throw new Error('A finger needs a point to land on');
        this.send({ type: 'press', x: first[0], y: first[1], pointer, modifiers });
        this.send({ type: 'drag', phase: 'start', x: first[0], y: first[1], pointer, modifiers, canceled: false });
        for (const [x, y] of points.slice(1)) this.send({ type: 'drag', phase: 'move', x, y, pointer, modifiers, canceled: false });
        if (options.lift === false) return;
        this.send({ type: 'drag', phase: 'end', x: last[0], y: last[1], pointer, modifiers, canceled: options.cancel ?? false });
    }

    /** The preview as it is drawn now, or null. */
    preview(): Drawing | null {
        return this.editor.shownDrawings(this.space).find((drawing) => drawing.id === PREVIEW_ID) ?? null;
    }

    /** How many points are placed for good. */
    placed(): number {
        const { gesture } = this.editor.state;
        if (gesture.kind !== 'placing') throw new Error(`No tool is placing: the gesture is ${gesture.kind}`);
        return gesture.points.length;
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
    // The last point again finishes a polyline.
    if (tool === 'polyline') return [...points, points[2]!];
    return points.slice(0, PLACEMENT_POINTS[tool]);
}

describe('drawings are scoped to a pane', () => {
    const lower = indicatorPane('oscillator');

    test('every non-price tool previews and lands only in its pane', () => {
        for (const tool of DRAWING_TOOLS) {
            const h = new Harness();
            h.space.pane = lower;
            h.editor.arm(tool);
            h.hover(h.x(20), h.y(97));
            const priceOnly = tool === 'anchoredVwap' || tool === 'position' || tool === 'regressionChannel';
            expect(h.preview()?.pane).toBe(priceOnly ? undefined : lower);
            for (const [slot, price] of placementPoints(tool)) h.click(h.x(slot), h.y(price));
            expect(h.drawings.map((drawing) => drawing.pane)).toEqual(priceOnly ? [] : [lower]);
            expect(h.editor.shownDrawings(testSpace())).toHaveLength(0);
            if (priceOnly) expect(h.editor.tool).toBe(tool);
        }
    });

    test('the first placed point pins a shape, unlike a preview, and a different pane cannot complete it', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        h.hover(h.x(10), h.y(100));
        expect(h.preview()?.pane).toBe('price');
        h.space.pane = lower;
        h.hover(h.x(15), h.y(99));
        expect(h.preview()?.pane).toBe(lower);
        h.click(h.x(20), h.y(97));
        h.space.pane = 'price';
        h.hover(h.x(30), h.y(101));
        h.click(h.x(30), h.y(101));
        expect(h.preview()).toBeNull();
        expect(h.drawings).toHaveLength(0);
        h.space.pane = lower;
        h.click(h.x(40), h.y(103));
        expect(h.drawings[0]?.anchors).toEqual([at(20, 97), at(40, 103)]);
        expect(h.drawings[0]?.pane).toBe(lower);
    });

    test('a ruler follows the measured pane and never snaps to candles', () => {
        const h = new Harness();
        h.space.pane = lower;
        h.editor.setSwitches({ magnet: true });
        const y = h.y(h.space.bar(20)!.high) - 3;
        h.drag(h.x(20), y, h.x(30), h.y(104), { modifiers: SHIFT });
        const [ruler] = h.editor.shownDrawings(h.space);
        expect(ruler?.pane).toBe(lower);
        expect(ruler?.anchors[0]?.price).toBe(locatePoint(h.space, h.x(20), y, false).price);
        expect(h.editor.shownDrawings(testSpace())).toHaveLength(0);
        expect(h.editor.canUndo).toBe(false);
    });

    test('stale hits and edits on the wrong scale leave the document alone', () => {
        const line = createDrawing('horizontalLine', 'on-indicator', [at(20, 97)], MINUTE, lower);
        const h = new Harness(documentOf([line]));
        const press = { type: 'press', x: h.x(20), y: h.y(97), pointer: 'mouse', modifiers: NO_MODIFIERS } as const;
        const hit = () => ({ id: line.id, handle: null });
        expect(h.editor.handle(press, h.space, hit).handled).toBe(false);
        expect(h.editor.selection).toBeNull();
        h.editor.select(line.id);
        expect(h.key('ArrowUp')).toBe(false);
        expect(h.key('d', { ctrl: true })).toBe(false);
        h.editor.handle(press, { ...h.space, pane: lower }, hit);
        h.editor.handle({ ...press, type: 'drag', phase: 'end', y: h.y(100), canceled: false }, h.space, hit);
        expect(h.drawings).toEqual([line]);
        expect(h.editor.canUndo).toBe(false);
    });
});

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
            if (tool === 'callout' || tool === 'textNote') expect(h.editor.editing).toBeNull();
        });

        if (PLACEMENT_POINTS[tool] >= 2) {
            test(`${tool} by press, drag, release`, () => {
                const h = new Harness();
                h.editor.arm(tool);
                const [[s1, p1], [s2, p2], ...later] = placementPoints(tool) as [[number, number], [number, number], ...[number, number][]];
                expect(h.drag(h.x(s1), h.y(p1), h.x(s2), h.y(p2))).toBe(true);
                for (const [slot, price] of later) {
                    expect(h.drawings).toHaveLength(0);
                    h.click(h.x(slot), h.y(price));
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

    test('a text note takes one point, opens its text for editing, and keeps its size as the text changes', () => {
        const h = new Harness();
        h.editor.arm('textNote');
        h.click(h.x(20), h.y(97));
        const { id } = h.drawings[0]!;
        expect(h.editor.editing).toBe(id);
        h.editor.commitText('Gap\nfilled');
        h.editor.apply({ type: 'update', id, changes: { options: { size: 'large' } } });
        h.editor.editText(id);
        h.editor.commitText('Gap filled');
        expect(h.drawings[0]!.options).toEqual({ text: 'Gap filled', size: 'large' });
        // A double click opens it again.
        expect(h.editor.editing).toBeNull();
        const event = { type: 'doubleClick', x: h.x(20) + 8, y: h.y(97) + 6, pointer: 'mouse' } as const;
        expect(h.editor.handle(event, h.space, (x, y, pointer) => hitTestDrawings(h.drawn(), x, y, pointer)).handled).toBe(true);
        expect(h.editor.editing).toBe(id);
        h.editor.cancelText();
        expect(() => new Harness(documentOf(everyTool())).editor.editText('zone')).toThrow(/not a callout or a text note/);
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
        expect(h.drawings).toHaveLength(DRAWING_TOOLS.length);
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
});

describe('placing a polyline', () => {
    const armed = (...points: [number, number][]): Harness => {
        const h = new Harness();
        h.editor.arm('polyline');
        for (const [slot, price] of points) h.click(h.x(slot), h.y(price));
        return h;
    };
    const three: [number, number][] = [
        [20, 97],
        [30, 103],
        [40, 99]
    ];
    const anchors = three.map(([slot, price]) => at(slot, price));

    test('a double click ends it at the point it is on, without adding one', () => {
        const h = armed(...three.slice(0, 2));
        // The first click of the pair places the point and the second, a pixel off, ends the line.
        h.click(h.x(40), h.y(99));
        h.click(h.x(40) + 1, h.y(99) + 1);
        expect(h.drawings).toHaveLength(1);
        expect(h.drawings[0]!.anchors).toEqual(anchors);
        const event = { type: 'doubleClick', x: h.x(40) + 1, y: h.y(99) + 1, pointer: 'mouse' } as const;
        h.editor.handle(event, h.space, () => null);
        expect(h.drawings).toHaveLength(1);
        expect(h.editor.tool).toBeNull();
        expect(h.editor.selection).toBe(h.drawings[0]!.id);
        h.editor.undo();
        expect(h.drawings).toHaveLength(0);
        expect(h.editor.canUndo).toBe(false);
    });

    test('a double click on a slot wider than the reach ends it wherever on the slot it lands', () => {
        const space = testSpace({ slotWidth: 80 });
        const editor = new DrawingEditor({});
        editor.arm('polyline');
        const click = (x: number, y: number): void => {
            for (const type of ['press', 'click'] as const)
                editor.handle({ type, x, y, pointer: 'mouse', modifiers: NO_MODIFIERS }, space, () => null);
        };
        click(space.slotX(2), 100);
        for (let n = 0; n < 2; n++) click(space.slotX(5) + 30, 200);
        expect(editor.document.drawings[0]!.anchors.map((anchor) => anchor.time)).toEqual([at(2, 0).time, at(5, 0).time]);
    });

    test('Enter ends it with the points placed, not the one under the pointer', () => {
        const h = armed(...three);
        h.hover(h.x(60), h.y(105));
        expect(h.preview()!.anchors).toHaveLength(4);
        expect(h.key('Enter')).toBe(true);
        expect(h.drawings[0]!.anchors).toEqual(anchors);
        // With nothing being placed, Enter is the page's.
        expect(h.key('Enter')).toBe(false);
        h.editor.arm('polyline');
        expect(h.key('Enter')).toBe(false);
        h.editor.arm('trendLine');
        h.click(h.x(10), h.y(100));
        expect(h.key('Enter')).toBe(false);
    });

    test('one point is no line: the point again, or Enter, changes nothing and the tool stays armed', () => {
        const h = armed([20, 97], [20, 97]);
        expect(h.placed()).toBe(1);
        expect(h.key('Enter')).toBe(true);
        expect(h.placed()).toBe(1);
        expect(h.drawings).toHaveLength(0);
        h.click(h.x(30), h.y(103));
        expect(h.key('Enter')).toBe(true);
        expect(h.drawings[0]!.anchors).toEqual(anchors.slice(0, 2));
    });

    test('near the last point nothing more is shown, so what a click there ends is what is seen', () => {
        const h = armed(...three);
        h.hover(h.x(50), h.y(104));
        expect(h.preview()!.anchors).toHaveLength(4);
        h.hover(h.x(40) + 3, h.y(99) - 3);
        expect(h.preview()!.anchors).toEqual(anchors);
    });

    test('press, drag and let go places the next point, and a drag back to the point it began at places none', () => {
        const h = armed(three[0]!);
        h.drag(h.x(30), h.y(103), h.x(40), h.y(99));
        expect(h.placed()).toBe(3);
        h.drag(h.x(50), h.y(104), h.x(50) + 2, h.y(104));
        expect(h.placed()).toBe(4);
        h.key('Enter');
        expect(h.drawings[0]!.anchors).toEqual([...anchors, at(50, 104)]);
    });

    test('Escape drops the points and then puts the tool down; keep drawing starts another', () => {
        const h = armed(...three);
        expect(h.key('Escape')).toBe(true);
        expect(h.preview()).toBeNull();
        expect(h.editor.tool).toBe('polyline');
        h.key('Escape');
        expect(h.editor.tool).toBeNull();
        const kept = new Harness();
        kept.editor.setSwitches({ keepDrawing: true });
        kept.editor.arm('polyline');
        for (const [slot, price] of [...three, three[2]!]) kept.click(kept.x(slot), kept.y(price));
        expect(kept.drawings).toHaveLength(1);
        expect(kept.editor.tool).toBe('polyline');
        expect(kept.placed()).toBe(0);
    });

    test('Shift holds a point level with the one before it, placing and dragging', () => {
        const h = armed([20, 97], [30, 103]);
        h.click(h.x(40), h.y(99), SHIFT);
        h.key('Enter');
        expect(h.drawings[0]!.anchors[2]).toEqual(at(40, 103));
        h.drag(h.x(20), h.y(97), h.x(15), h.y(95), { modifiers: SHIFT });
        expect(h.drawings[0]!.anchors[0]).toEqual(at(15, 103));
        h.drag(h.x(30), h.y(103), h.x(30), h.y(100));
        expect(h.drawings[0]!.anchors).toEqual([at(15, 103), at(30, 100), at(40, 103)]);
    });

    test('the 500th point ends it', () => {
        const h = new Harness();
        h.editor.arm('polyline');
        // Up and down between two slots far enough apart that no point is on the last.
        for (let i = 0; i < 499; i++) h.click(h.x(i % 2 ? 60 : 20), h.y(92 + (i % 16)));
        expect(h.placed()).toBe(499);
        h.click(h.x(60), h.y(108));
        expect(h.drawings[0]!.anchors).toHaveLength(500);
        expect(h.editor.tool).toBeNull();
    });

    test('a finger ends it by lifting on the last point, and can drag onto it', () => {
        const spot = (h: Harness, [slot, price]: [number, number]): [number, number] => [h.x(slot), h.y(price)];
        for (const ending of ['tap', 'drag'] as const) {
            const h = new Harness();
            h.editor.arm('polyline');
            h.finger([spot(h, three[0]!), spot(h, three[1]!)]);
            expect(h.placed()).toBe(2);
            h.finger([spot(h, three[2]!)]);
            expect(h.placed()).toBe(3);
            const last = spot(h, three[2]!);
            const near: [number, number] = [last[0] + 12, last[1] - 12];
            h.finger(ending === 'tap' ? [near] : [spot(h, [70, 95]), near], { lift: false });
            expect(h.preview()!.anchors).toEqual(anchors);
            h.finger(ending === 'tap' ? [near] : [spot(h, [70, 95]), near]);
            expect(h.drawings[0]!.anchors).toEqual(anchors);
            expect(h.editor.state.captured).toBe(false);
        }
    });

    test('a finger on the only point changes nothing', () => {
        const h = new Harness();
        h.editor.arm('polyline');
        for (let n = 0; n < 2; n++) h.finger([[h.x(20), h.y(97)]]);
        expect(h.placed()).toBe(1);
        expect(h.drawings).toHaveLength(0);
    });
});

describe('moving the newer tools', () => {
    const select = (tool: DrawingTool): Harness => {
        const h = new Harness(documentOf([everyTool().find((drawing) => drawing.tool === tool)!]));
        h.editor.select(tool);
        return h;
    };
    const anchorsOf = (h: Harness) => h.drawings[0]!.anchors;

    test('a handle moves its own point', () => {
        for (const [tool, handle] of [
            ['extendedLine', 1],
            ['arrow', 0],
            ['horizontalRay', 0],
            ['polyline', 2],
            ['ellipse', 1],
            ['pitchfork', 2],
            ['fibExtension', 2],
            ['textNote', 0]
        ] as const) {
            const h = select(tool);
            const before = structuredClone(anchorsOf(h));
            const spot = h.drawn()[0]!.primitives.find((p) => p.kind === 'handle' && p.handle === handle)!;
            if (spot.kind !== 'handle') throw new Error('Not a handle');
            h.drag(spot.x, spot.y, h.x(44), h.y(99));
            expect(anchorsOf(h)[handle], tool).toEqual(at(44, 99));
            for (const [i, anchor] of before.entries()) if (i !== handle) expect(anchorsOf(h)[i], tool).toEqual(anchor);
            h.editor.undo();
            expect(anchorsOf(h)).toEqual(before);
            h.editor.redo();
            expect(anchorsOf(h)[handle]).toEqual(at(44, 99));
        }
    });

    test('an ellipse’s other corners move one side of each anchor, as a zone’s do', () => {
        const h = select('ellipse');
        h.drag(h.x(34), h.y(96), h.x(30), h.y(98));
        expect(anchorsOf(h)).toEqual([at(30, 92), at(48, 98)]);
        h.drag(h.x(48), h.y(92), h.x(50), h.y(91));
        expect(anchorsOf(h)).toEqual([at(30, 91), at(50, 98)]);
    });

    test('Shift holds an end of an extended line or an arrow level with the other', () => {
        const h = select('arrow');
        h.drag(h.x(82), h.y(97), h.x(88), h.y(99), { modifiers: SHIFT });
        expect(anchorsOf(h)[1]).toEqual(at(88, 93));
        const placed = new Harness();
        placed.editor.arm('extendedLine');
        placed.click(placed.x(10), placed.y(98));
        placed.click(placed.x(30), placed.y(104), SHIFT);
        expect(anchorsOf(placed)).toEqual([at(10, 98), at(30, 98)]);
    });

    test('a regression channel moves through time only: its body, its handles and the arrow keys', () => {
        const h = select('regressionChannel');
        const line = h.drawn()[0]!.primitives.filter((p) => p.kind === 'line')[1]!;
        const middle = [(line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2] as const;
        h.drag(...middle, middle[0] + 80, middle[1] + 50);
        expect(anchorsOf(h)).toEqual([at(30, 100), at(70, 100)]);
        const [handle] = h.drawn()[0]!.primitives.filter((p) => p.kind === 'handle');
        h.drag(handle!.x, handle!.y, h.x(25), h.y(92));
        expect(anchorsOf(h)).toEqual([at(25, 100), at(70, 100)]);
        h.key('ArrowRight');
        expect(anchorsOf(h)).toEqual([at(26, 100), at(71, 100)]);
        expect(h.key('ArrowUp')).toBe(true);
        expect(anchorsOf(h)).toEqual([at(26, 100), at(71, 100)]);
        // Up and down were no steps of undo.
        h.editor.undo();
        expect(anchorsOf(h)).toEqual([at(25, 100), at(70, 100)]);
    });

    test('a body drag moves every point of the others by the same slots and pixels, on a log scale too', () => {
        for (const log of [false, true]) {
            const space = testSpace({ log });
            for (const tool of [
                'extendedLine',
                'horizontalRay',
                'arrow',
                'polyline',
                'ellipse',
                'pitchfork',
                'fibExtension',
                'textNote'
            ] as const) {
                const drawing = everyTool().find((each) => each.tool === tool)!;
                const editor = new DrawingEditor({ document: documentOf([drawing]) });
                const hit = () => ({ id: tool, handle: null });
                const event = { x: 300, y: 200, pointer: 'mouse', modifiers: NO_MODIFIERS } as const;
                editor.handle({ type: 'press', ...event }, space, hit);
                editor.handle({ type: 'drag', phase: 'start', ...event, canceled: false }, space, hit);
                editor.handle({ type: 'drag', phase: 'end', ...event, x: 324, y: 190, canceled: false }, space, hit);
                for (const [i, anchor] of editor.document.drawings[0]!.anchors.entries()) {
                    expect(anchor.time - drawing.anchors[i]!.time).toBe(3 * MINUTE);
                    expect(space.priceY(anchor.price) - space.priceY(drawing.anchors[i]!.price)).toBeCloseTo(-10, 0);
                }
            }
        }
    });
});

describe('placing with a finger', () => {
    for (const tool of DRAWING_TOOLS) {
        test(`${tool} by taps, each wobbling a little`, () => {
            const h = new Harness();
            h.editor.arm(tool);
            for (const [slot, price] of placementPoints(tool)) {
                const at: [number, number] = [h.x(slot), h.y(price)];
                h.finger([at, [at[0] + 2, at[1] + 1], at]);
            }
            expect(h.drawings.map((drawing) => drawing.tool)).toEqual([tool]);
            expect(h.drawings[0]!.anchors[0]).toEqual(at(...placementPoints(tool)[0]!));
            expect(h.editor.tool).toBeNull();
            expect(h.editor.state.captured).toBe(false);
            h.editor.undo();
            expect(h.drawings).toHaveLength(0);
            expect(h.editor.canUndo).toBe(false);
        });
    }

    test('a press and drag draws from where the finger landed to where it lifts, as one step', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        h.finger(
            [
                [h.x(20), h.y(97)],
                [h.x(30), h.y(100)],
                [h.x(40), h.y(103)]
            ],
            { lift: false }
        );
        // While the finger is down nothing is placed, and the line shows.
        expect(h.placed()).toBe(0);
        expect(h.preview()!.anchors).toEqual([at(20, 97), at(40, 103)]);
        expect(h.drawings).toHaveLength(0);
        h.editor.arm('trendLine');
        h.finger([
            [h.x(20), h.y(97)],
            [h.x(40), h.y(103)]
        ]);
        expect(h.drawings[0]!.anchors).toEqual([at(20, 97), at(40, 103)]);
        h.editor.undo();
        expect(h.drawings).toHaveLength(0);
        expect(h.editor.canUndo).toBe(false);
    });

    test('a channel takes two points from a drag, then its third from the next press', () => {
        const h = new Harness();
        h.editor.arm('parallelChannel');
        h.finger([
            [h.x(20), h.y(97)],
            [h.x(40), h.y(103)]
        ]);
        expect(h.placed()).toBe(2);
        h.finger(
            [
                [h.x(25), h.y(104)],
                [h.x(30), h.y(106)]
            ],
            { lift: false }
        );
        expect(h.preview()!.anchors[2]).toEqual(at(30, 106));
        h.finger([
            [h.x(25), h.y(104)],
            [h.x(30), h.y(106)]
        ]);
        expect(h.drawings[0]!.anchors).toEqual([at(20, 97), at(40, 103), at(30, 106)]);
    });

    test('the straight distance from where it landed tells a tap from a line, not the way it went', () => {
        const x = 200;
        const y = 150;
        const lineShown = (dx: number): boolean => {
            const h = new Harness();
            h.editor.arm('trendLine');
            h.finger(
                [
                    [x, y],
                    [x + dx, y]
                ],
                { lift: false }
            );
            const { gesture } = h.editor.state;
            return gesture.kind === 'placing' && gesture.finger!.drawing;
        };
        expect(lineShown(FINGER_TAP_SLOP - 1)).toBe(false);
        expect(lineShown(FINGER_TAP_SLOP)).toBe(true);

        // A finger that rocks back and forth for far more than the slop is still a tap where it landed.
        const rocking = new Harness();
        rocking.editor.arm('trendLine');
        rocking.finger([[x, y], ...Array.from({ length: 20 }, (_, i): [number, number] => [x + (i % 2 ? 6 : -6), y])]);
        expect(rocking.placed()).toBe(1);

        for (const [distance, points] of [
            [FINGER_LINE_MIN - 1, 1],
            [FINGER_LINE_MIN, 0]
        ] as const) {
            const h = new Harness();
            h.editor.arm('trendLine');
            h.finger([
                [x, y],
                [x, y + 60],
                [x, y + distance]
            ]);
            expect(h.drawings, `a drag that ends ${distance}px away`).toHaveLength(points === 0 ? 1 : 0);
            if (points > 0) expect(h.placed()).toBe(points);
        }
    });

    test('a tool with one point, and every later point, shows under the finger at once and lands where it lifts', () => {
        const h = new Harness();
        h.editor.arm('horizontalLine');
        h.finger([[h.x(20), h.y(100)]], { lift: false });
        expect(h.preview()!.anchors).toEqual([at(20, 100)]);
        h.finger(
            [
                [h.x(20), h.y(100)],
                [h.x(20), h.y(100) - 2]
            ],
            { lift: false }
        );
        expect(h.preview()!.anchors[0]!.price).toBeGreaterThan(100);
        h.editor.arm('horizontalLine');
        h.finger([
            [h.x(20), h.y(100)],
            [h.x(50), h.y(105)]
        ]);
        expect(h.drawings[0]!.anchors).toEqual([at(50, 105)]);

        h.editor.arm('zone');
        h.finger([[h.x(20), h.y(97)]]);
        expect(h.placed()).toBe(1);
        h.finger([[h.x(40), h.y(103)]], { lift: false });
        expect(h.preview()!.anchors).toEqual([at(20, 97), at(40, 103)]);
        expect(h.placed()).toBe(1);
    });

    test('a press taken back places nothing and keeps the points placed before it', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        h.finger(
            [
                [h.x(20), h.y(97)],
                [h.x(40), h.y(103)]
            ],
            { cancel: true }
        );
        expect(h.placed()).toBe(0);
        expect(h.preview()).toBeNull();
        h.finger([[h.x(20), h.y(97)]]);
        h.finger([[h.x(40), h.y(103)]], { cancel: true });
        expect(h.editor.tool).toBe('trendLine');
        expect(h.placed()).toBe(1);
        expect(h.drawings).toHaveLength(0);
        h.finger([[h.x(40), h.y(103)]]);
        expect(h.drawings[0]!.anchors).toEqual([at(20, 97), at(40, 103)]);
        expect(h.editor.canUndo).toBe(true);
    });

    test('Escape or putting the tool down during a press leaves nothing for the lift to place', () => {
        const h = new Harness();
        h.editor.arm('trendLine');
        const end = {
            type: 'drag',
            phase: 'end',
            x: h.x(40),
            y: h.y(103),
            pointer: 'touch',
            modifiers: NO_MODIFIERS,
            canceled: false
        } as const;
        const line: [number, number][] = [
            [h.x(20), h.y(97)],
            [h.x(40), h.y(103)]
        ];
        h.finger(line, { lift: false });
        expect(h.key('Escape')).toBe(true);
        expect(h.editor.tool).toBe('trendLine');
        h.editor.handle(end, h.space, () => null);
        expect(h.placed()).toBe(0);
        h.finger(line, { lift: false });
        h.editor.arm(null);
        h.editor.handle(end, h.space, () => null);
        expect(h.drawings).toHaveLength(0);
    });

    test('a chart that lost its slots during the press places nothing and forgets the finger', () => {
        const h = new Harness();
        h.editor.arm('horizontalLine');
        h.finger([[h.x(20), h.y(97)]], { lift: false });
        h.editor.handle(
            { type: 'drag', phase: 'end', x: h.x(20), y: h.y(97), pointer: 'touch', modifiers: NO_MODIFIERS, canceled: false },
            null,
            () => null
        );
        expect(h.drawings).toHaveLength(0);
        expect(h.preview()).toBeNull();
        expect(h.editor.state.captured).toBe(false);
    });

    test('keep drawing, the callout editor, Shift and the magnet work as with a mouse', () => {
        const h = new Harness();
        h.editor.setSwitches({ keepDrawing: true });
        h.editor.arm('trendLine');
        for (const price of [97, 99])
            h.finger(
                [
                    [h.x(20), h.y(price)],
                    [h.x(40), h.y(price + 3)]
                ],
                { modifiers: SHIFT }
            );
        expect(h.drawings.map((drawing) => drawing.anchors)).toEqual([
            [at(20, 97), at(40, 97)],
            [at(20, 99), at(40, 99)]
        ]);
        expect(h.editor.tool).toBe('trendLine');
        expect(h.placed()).toBe(0);
        h.editor.setSwitches({ keepDrawing: false });

        h.editor.arm('callout');
        h.finger([
            [h.x(20), h.y(97)],
            [h.x(40), h.y(104)]
        ]);
        expect(h.editor.editing).toBe(h.drawings.at(-1)!.id);

        const bar = h.space.bar(20)!;
        const nearHigh = h.y(bar.high) - 3;
        h.editor.arm('horizontalLine');
        h.finger([[h.x(20), nearHigh]], { modifiers: CTRL });
        expect(h.drawings.at(-1)!.anchors[0]!.price).toBe(bar.high);
        h.editor.setSwitches({ magnet: true });
        h.editor.arm('trendLine');
        h.finger([
            [h.x(20), nearHigh],
            [h.x(40), h.y(90)]
        ]);
        expect(h.drawings.at(-1)!.anchors[0]!.price).toBe(bar.high);
    });

    test('a click that began before the tool was armed places nothing', () => {
        const h = new Harness();
        h.editor.arm('horizontalLine');
        h.editor.handle({ type: 'click', x: 100, y: 100, pointer: 'touch', modifiers: NO_MODIFIERS }, h.space, () => null);
        expect(h.drawings).toHaveLength(0);
        expect(h.editor.tool).toBe('horizontalLine');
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
