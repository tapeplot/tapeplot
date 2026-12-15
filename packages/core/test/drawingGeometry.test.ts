import { describe, expect, test } from 'bun:test';
import {
    createDrawing,
    type Drawing,
    type DrawingPrimitive,
    type DrawnDrawing,
    type LinePrimitive,
    type PointerKind,
    type TextPrimitive
} from '../src/index';
import { calloutBox, clipLine, drawingGeometry, fibonacciPrice, layOutDrawingLabels } from '../src/drawingGeometry';
import { HANDLE_RADIUS, LINE_TOLERANCE, distanceToSegment, hitTestDrawings, insideEvenOdd } from '../src/drawingHitTest';
import { at, everyTool, generator, geometryInput, MINUTE, testSpace } from './drawingFixtures';

const rest = { hot: false, selected: false };
const selected = { hot: false, selected: true };

function drawn(drawing: Drawing, log = false, showing = rest, space = testSpace({ log })): DrawnDrawing {
    const result = drawingGeometry(drawing, geometryInput(space), showing);
    if (!result) throw new Error(`${drawing.tool} was not drawn`);
    return result;
}

const lines = (drawing: DrawnDrawing): LinePrimitive[] => drawing.primitives.filter((p): p is LinePrimitive => p.kind === 'line');
const texts = (drawing: DrawnDrawing): TextPrimitive[] => drawing.primitives.filter((p): p is TextPrimitive => p.kind === 'text');
const tool = (name: Drawing['tool']): Drawing => everyTool().find((drawing) => drawing.tool === name)!;

describe('each tool’s geometry', () => {
    for (const log of [false, true]) {
        const scale = log ? 'log' : 'linear';

        test(`a trend line runs between its anchors, straight on screen (${scale})`, () => {
            const space = testSpace({ log });
            const [line] = lines(drawn(tool('trendLine'), log));
            expect(line!.x1).toBeCloseTo(space.slotX(5));
            expect(line!.y1).toBeCloseTo(space.priceY(95));
            expect(line!.x2).toBeCloseTo(space.slotX(30));
            expect(line!.y2).toBeCloseTo(space.priceY(105));
        });

        test(`every tool draws at rest and with handles when selected (${scale})`, () => {
            for (const drawing of everyTool()) {
                const atRest = drawn(drawing, log);
                expect(atRest.primitives.some((p) => p.kind === 'handle')).toBe(false);
                const chosen = drawn(drawing, log, selected);
                const handles = chosen.primitives.filter((p) => p.kind === 'handle');
                expect(handles.length).toBeGreaterThan(0);
                // Handles come last, drawn over everything of the drawing.
                expect(chosen.primitives.slice(-handles.length).every((p) => p.kind === 'handle')).toBe(true);
                for (const p of chosen.primitives)
                    if (p.kind !== 'text' && p.kind !== 'handle') expect(Number.isFinite(p.kind === 'line' ? p.y1 : p.ys[0]!)).toBe(true);
            }
        });
    }

    test('on a log scale the middle of a line on screen is at the geometric mean of its prices', () => {
        const space = testSpace({ log: true, top: 200, bottom: 50 });
        const drawing = createDrawing('trendLine', 't', [at(10, 60), at(30, 180)], MINUTE);
        const [line] = lines(drawn(drawing, true, rest, space));
        expect(space.yToPrice((line!.y1 + line!.y2) / 2)).toBeCloseTo(Math.sqrt(60 * 180), 6);
    });

    test('a ray and extended lines are clipped to the pane', () => {
        const space = testSpace();
        const [ray] = lines(drawn(tool('ray')));
        expect(ray!.x1).toBeCloseTo(space.slotX(10));
        expect(Math.max(ray!.x2, ray!.y2 === 0 ? space.width : 0)).toBeCloseTo(space.width);
        const extended = { ...tool('trendLine'), options: { extendLeft: true, extendRight: true, measure: false } } as Drawing;
        const [both] = lines(drawn(extended));
        for (const [x, y] of [
            [both!.x1, both!.y1],
            [both!.x2, both!.y2]
        ] as const) {
            const onEdge =
                Math.abs(x) < 1e-6 || Math.abs(x - space.width) < 1e-6 || Math.abs(y) < 1e-6 || Math.abs(y - space.height) < 1e-6;
            expect(onEdge).toBe(true);
        }
    });

    test('clipLine keeps the part inside the box and nothing of a line outside it', () => {
        expect(clipLine(-10, 5, 10, 5, 0, 1, 4, 10)).toEqual([0, 5, 4, 5]);
        expect(clipLine(-10, 50, 10, 50, -Infinity, Infinity, 4, 10)).toBeNull();
        expect(clipLine(1, 1, 2, 2, 0, Infinity, 10, 10)).toEqual([1, 1, 10, 10]);
    });

    test('horizontal and vertical lines span the pane and carry axis chips', () => {
        const space = testSpace();
        const horizontal = drawn(tool('horizontalLine'));
        expect(lines(horizontal)[0]).toMatchObject({ x1: 0, x2: space.width });
        expect(horizontal.priceChip).toMatchObject({ price: 101, text: '101.00' });
        const vertical = drawn(tool('verticalLine'));
        expect(lines(vertical)[0]).toMatchObject({ y1: 0, y2: space.height });
        expect(vertical.timeChip!.x).toBeCloseTo(space.slotX(45));
        const quiet = drawn({ ...tool('horizontalLine'), options: { axisLabel: false } } as Drawing);
        expect(quiet.priceChip).toBeNull();
    });

    test('a drawing wholly out of view, hidden, or unplaceable on a log scale is not drawn', () => {
        const input = geometryInput(testSpace());
        expect(drawingGeometry(createDrawing('trendLine', 'far', [at(500, 100), at(600, 101)], MINUTE), input, rest)).toBeNull();
        expect(drawingGeometry(createDrawing('zone', 'left', [at(-200, 100), at(-150, 101)], MINUTE), input, rest)).toBeNull();
        expect(drawingGeometry({ ...tool('zone'), hidden: true }, input, rest)).toBeNull();
        expect(drawingGeometry(createDrawing('horizontalLine', 'off', [at(1, 500)], MINUTE), input, rest)).toBeNull();
        const logInput = geometryInput(testSpace({ log: true }));
        expect(drawingGeometry(createDrawing('trendLine', 'neg', [at(1, -5), at(5, 100)], MINUTE), logInput, rest)).toBeNull();
        // A ray far left of the view still reaches into it.
        expect(drawingGeometry(createDrawing('ray', 'r', [at(-300, 100), at(-299, 100)], MINUTE), input, rest)).not.toBeNull();
    });

    test('Fibonacci levels are linear in price by default, or even in log price, and their labels keep off each other', () => {
        expect(fibonacciPrice(100, 200, 0.5, 'price')).toBe(150);
        expect(fibonacciPrice(100, 200, 0, 'price')).toBe(200);
        expect(fibonacciPrice(100, 200, 1, 'price')).toBe(100);
        expect(fibonacciPrice(100, 400, 0.5, 'logPrice')).toBeCloseTo(200);
        expect(fibonacciPrice(-1, 400, 0.5, 'logPrice')).toBeNaN();
        const fib = drawn(tool('fibRetracement'));
        const levels = lines(fib).filter((line) => line.y1 === line.y2);
        expect(levels).toHaveLength(7);
        // A narrow retracement crowds its labels: those that would overlap are left out.
        const narrow = drawn(createDrawing('fibRetracement', 'n', [at(20, 100), at(40, 100.6)], MINUTE));
        const labels = texts(narrow);
        expect(labels.length).toBeLessThan(7);
        for (let i = 0; i < labels.length; i++)
            for (let j = i + 1; j < labels.length; j++) expect(overlap(labels[i]!, labels[j]!)).toBe(false);
        expect(labels.map((label) => label.lines[0]!.split(' ')[0])).toContain('0');
    });

    test('Fibonacci labels are grounded, left of the levels where they fit, else just inside above their lines', () => {
        const input = geometryInput(testSpace());
        const level = (picture: DrawnDrawing, ratio: string): TextPrimitive | undefined =>
            texts(picture).find((label) => label.lines[0]!.startsWith(`${ratio}  `));
        // Room on the left: every label ends left of the levels, centered on its line, on the pane's ground.
        const roomy = drawn(createDrawing('fibRetracement', 'f', [at(40, 92), at(70, 108)], MINUTE));
        const levelsLeft = Math.min(
            ...lines(roomy)
                .filter((line) => line.y1 === line.y2)
                .map((line) => line.x1)
        );
        expect(texts(roomy)).toHaveLength(7);
        for (const label of texts(roomy)) {
            expect(label.left + label.width).toBeLessThanOrEqual(levelsLeft);
            expect(label.background).toBe(input.look.bg);
            expect(label.border).toBeNull();
            expect(label.lines).toHaveLength(1);
        }
        const half = level(roomy, '0.5')!;
        expect(half.top + half.height / 2).toBeCloseTo(input.projection.priceY(100));
        // No room left of a retracement starting at the pane's left edge: inside, above its line, clear of it.
        const tight = drawn(createDrawing('fibRetracement', 't', [at(0, 92), at(30, 108)], MINUTE));
        for (const label of texts(tight)) {
            expect(label.left).toBeGreaterThanOrEqual(0);
            const ratio = Number(label.lines[0]!.split(' ')[0]);
            const y = input.projection.priceY(108 + (92 - 108) * ratio);
            expect(label.top + label.height).toBeLessThan(y);
        }
        // Crowded levels: 0 and 1 are kept first, and no two labels overlap.
        const crowded = drawn(createDrawing('fibRetracement', 'c', [at(0, 100), at(30, 100.8)], MINUTE));
        const kept = texts(crowded);
        expect(kept.length).toBeLessThan(7);
        expect(level(crowded, '0')).toBeDefined();
        expect(level(crowded, '1')).toBeDefined();
        for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) expect(overlap(kept[i]!, kept[j]!)).toBe(false);
    });

    test('an anchored VWAP labels its last drawn point on a ground, clear of its line and of the last-price tag', () => {
        const space = testSpace();
        const vwap = createDrawing('anchoredVwap', 'v', [at(15, 100)], MINUTE);
        const labelOf = (picture: DrawnDrawing): TextPrimitive => texts(picture)[0]!;
        const pathOf = (picture: DrawnDrawing) => picture.primitives.find((p) => p.kind === 'path')!;
        /** Whether no sampled point of the line lies inside the label. */
        const clearOfLine = (picture: DrawnDrawing): boolean => {
            const label = labelOf(picture);
            const path = pathOf(picture);
            if (path.kind !== 'path') throw new Error('The VWAP draws a path');
            return path.xs.every(
                (x, i) =>
                    x < label.left || x > label.left + label.width || path.ys[i]! < label.top || path.ys[i]! > label.top + label.height
            );
        };
        const atRest = drawingGeometry(vwap, geometryInput(space), rest)!;
        const label = labelOf(atRest);
        const path = pathOf(atRest);
        if (path.kind !== 'path') throw new Error('The VWAP draws a path');
        const endX = path.xs[path.xs.length - 1]!;
        const endY = path.ys[path.ys.length - 1]!;
        expect(label.left + label.width).toBeCloseTo(endX);
        expect(label.background).toBe(geometryInput(space).look.bg);
        expect(clearOfLine(atRest)).toBe(true);
        // The side with more room: above when the end is in the lower half, below when in the upper.
        expect(label.top < endY).toBe(endY > space.height / 2);
        // A last-price tag's rows over that side send the label to the other.
        const band = { top: label.top - 1, bottom: label.top + label.height + 1 };
        const input = geometryInput(space);
        const moved = labelOf(drawingGeometry(vwap, { ...input, sources: { ...input.sources, lastPriceBand: band } }, rest)!);
        expect(moved.top + moved.height <= band.top || moved.top >= band.bottom).toBe(true);
        expect(moved.top < endY).not.toBe(label.top < endY);
        // A line running on past the pane's right edge is labeled at that edge.
        const narrow = testSpace({ width: 600 });
        const cut = labelOf(drawingGeometry(vwap, geometryInput(narrow), rest)!);
        expect(cut.left + cut.width).toBeCloseTo(600);
        // Its value goes to the price axis only while it is selected or under the pointer.
        expect(atRest.priceChip).toBeNull();
        const hot = drawingGeometry(vwap, geometryInput(space), { hot: true, selected: false })!;
        expect(hot.priceChip?.color).toBe(input.look.stroke(vwap.style.color));
        expect(drawingGeometry(vwap, geometryInput(space), selected)!.priceChip?.text).toBe(label.lines[0]!.replace('VWAP ', ''));
    });

    test('a channel draws its base, its parallel side, a dashed midline and a fill between', () => {
        const channel = drawn({ ...tool('parallelChannel'), style: { ...tool('parallelChannel').style, fill: 0.1 } } as Drawing);
        const drawnLines = lines(channel);
        expect(drawnLines).toHaveLength(3);
        expect(drawnLines[2]!.dash).not.toBeNull();
        expect(channel.primitives.some((p) => p.kind === 'fill')).toBe(true);
        const [base, parallel] = drawnLines as [LinePrimitive, LinePrimitive];
        expect((base.y2 - base.y1) / (base.x2 - base.x1)).toBeCloseTo((parallel.y2 - parallel.y1) / (parallel.x2 - parallel.x1));
    });

    test('a position shows target and stop zones, its labels and what happened', () => {
        const position = drawn(tool('position'));
        const fills = position.primitives.filter((p) => p.kind === 'fill');
        expect(fills.length).toBeGreaterThanOrEqual(2);
        const words = texts(position)
            .flatMap((label) => label.lines)
            .join(' | ');
        expect(words).toMatch(/Target 104\.00/);
        expect(words).toMatch(/Stop 98\.00/);
        expect(words).toMatch(/R:R 2\.00/);
        expect(position.outcome).not.toBeNull();
    });

    test('a callout’s box is sized to its text and joined to its point', () => {
        const callout = drawn(tool('callout'));
        const box = calloutBox(callout)!;
        expect(box.width).toBe('second line'.length * 6 + 16);
        expect(box.height).toBe(2 * (11 + 4) + 12);
        expect(lines(callout)).toHaveLength(1);
    });

    test('the ruler labels price change, percent, bars and elapsed time', () => {
        const words = texts(drawn(tool('ruler')))
            .flatMap((label) => label.lines)
            .join(' ');
        expect(words).toContain('6.00 (6.19%)');
        expect(words).toContain('20 bars · 20m');
    });

    test('labels of several drawings are kept clear of each other, callouts always kept', () => {
        const a = drawn(createDrawing('trendLine', 'a', [at(5, 95), at(30, 100)], MINUTE));
        const one = {
            ...createDrawing('trendLine', 'a', [at(5, 95), at(30, 100)], MINUTE),
            options: { extendLeft: false, extendRight: false, measure: true }
        } as Drawing;
        const two = { ...one, id: 'b' } as Drawing;
        const both = [drawn(one), drawn(two)];
        expect(a.primitives.some((p) => p.kind === 'text')).toBe(false);
        layOutDrawingLabels(both);
        expect(texts(both[0]!)).toHaveLength(1);
        expect(texts(both[1]!)).toHaveLength(0);
    });
});

function overlap(p: TextPrimitive, q: TextPrimitive): boolean {
    return p.left < q.left + q.width && q.left < p.left + p.width && p.top < q.top + q.height && q.top < p.top + p.height;
}

/** How far a point is outside a primitive's picture, and how far a pointer's reach goes past it. */
function outside(primitive: DrawingPrimitive, x: number, y: number, pointer: PointerKind): { distance: number; reach: number } {
    switch (primitive.kind) {
        case 'line':
            return {
                distance: Math.max(
                    0,
                    distanceToSegment(x, y, primitive.x1, primitive.y1, primitive.x2, primitive.y2) - primitive.width / 2
                ),
                reach: LINE_TOLERANCE[pointer]
            };
        case 'path': {
            let best = Infinity;
            for (let i = 1; i < primitive.xs.length; i++)
                best = Math.min(
                    best,
                    distanceToSegment(x, y, primitive.xs[i - 1]!, primitive.ys[i - 1]!, primitive.xs[i]!, primitive.ys[i]!)
                );
            return { distance: Math.max(0, best - primitive.width / 2), reach: LINE_TOLERANCE[pointer] };
        }
        case 'fill': {
            if (insideEvenOdd(x, y, primitive.xs, primitive.ys)) return { distance: 0, reach: 0 };
            let best = Infinity;
            const n = primitive.xs.length;
            for (let i = 0; i < n; i++)
                best = Math.min(
                    best,
                    distanceToSegment(x, y, primitive.xs[i]!, primitive.ys[i]!, primitive.xs[(i + 1) % n]!, primitive.ys[(i + 1) % n]!)
                );
            return { distance: best, reach: 0 };
        }
        case 'text': {
            const dx = Math.max(primitive.left - x, 0, x - primitive.left - primitive.width);
            const dy = Math.max(primitive.top - y, 0, y - primitive.top - primitive.height);
            return { distance: Math.hypot(dx, dy), reach: 0 };
        }
        case 'handle':
            return { distance: Math.hypot(x - primitive.x, y - primitive.y), reach: HANDLE_RADIUS[pointer] };
    }
}

/** Points on a primitive's picture: along a line or path, inside a fill or box, at a handle. */
function pointsOn(primitive: DrawingPrimitive, random: () => number): [number, number][] {
    const points: [number, number][] = [];
    for (let i = 0; i < 12; i++) {
        const t = random();
        switch (primitive.kind) {
            case 'line':
                points.push([primitive.x1 + t * (primitive.x2 - primitive.x1), primitive.y1 + t * (primitive.y2 - primitive.y1)]);
                break;
            case 'path': {
                const k = 1 + Math.floor(random() * (primitive.xs.length - 1));
                points.push([
                    primitive.xs[k - 1]! + t * (primitive.xs[k]! - primitive.xs[k - 1]!),
                    primitive.ys[k - 1]! + t * (primitive.ys[k]! - primitive.ys[k - 1]!)
                ]);
                break;
            }
            case 'fill': {
                // A point between the shape's first corner and another, which for the convex shapes drawn is inside.
                const k = 1 + Math.floor(random() * (primitive.xs.length - 1));
                const u = 0.05 + 0.9 * random();
                const cx = primitive.xs.reduce((sum, v) => sum + v, 0) / primitive.xs.length;
                const cy = primitive.ys.reduce((sum, v) => sum + v, 0) / primitive.ys.length;
                points.push([cx + u * (primitive.xs[k]! - cx) * 0.95, cy + u * (primitive.ys[k]! - cy) * 0.95]);
                break;
            }
            case 'text':
                points.push([primitive.left + t * primitive.width, primitive.top + random() * primitive.height]);
                break;
            case 'handle':
                points.push([primitive.x, primitive.y]);
                break;
        }
    }
    return points;
}

describe('the hit area is the picture', () => {
    test('property: points on each primitive find the drawing, points beyond twice the tolerance do not', () => {
        const random = generator(19);
        for (const log of [false, true]) {
            const space = testSpace({ log });
            for (const drawing of everyTool()) {
                for (const showing of [rest, selected, { hot: true, selected: false }]) {
                    const picture = drawingGeometry(drawing, geometryInput(space), showing)!;
                    for (const pointer of ['mouse', 'touch'] as PointerKind[]) {
                        for (const primitive of picture.primitives) {
                            if (primitive.kind === 'fill' && !(primitive.xs.length >= 3)) continue;
                            for (const [x, y] of pointsOn(primitive, random)) {
                                const hit = hitTestDrawings([picture], x, y, pointer);
                                expect(hit?.id ?? `missed ${drawing.tool} ${primitive.kind} at ${x},${y}`).toBe(drawing.id);
                                if (primitive.kind === 'handle') expect(hit!.handle).toBe(primitive.handle);
                            }
                        }
                        for (let i = 0; i < 300; i++) {
                            const x = random() * space.width;
                            const y = random() * space.height;
                            const far = picture.primitives.every((primitive) => {
                                const { distance, reach } = outside(primitive, x, y, pointer);
                                return distance > 2 * reach + 2 * drawing.style.width && distance > 0;
                            });
                            if (far) expect(hitTestDrawings([picture], x, y, pointer)).toBeNull();
                        }
                    }
                }
            }
        }
    });

    test('a touch reaches further than a mouse, and handles are at least 22 pixels on touch', () => {
        expect(LINE_TOLERANCE.touch).toBeGreaterThan(LINE_TOLERANCE.mouse);
        expect(HANDLE_RADIUS.touch).toBeGreaterThanOrEqual(22);
        const picture = drawn(createDrawing('horizontalLine', 'h', [at(10, 100)], MINUTE));
        const y = lines(picture)[0]!.y1;
        expect(hitTestDrawings([picture], 100, y + 8, 'mouse')).toBeNull();
        expect(hitTestDrawings([picture], 100, y + 8, 'touch')).toEqual({ id: 'h', handle: null });
    });

    test('the topmost drawing is found first, and a selected drawing’s handle before any body', () => {
        const under = drawn(createDrawing('zone', 'under', [at(10, 95), at(40, 105)], MINUTE));
        const over = drawn(createDrawing('zone', 'over', [at(20, 97), at(30, 103)], MINUTE));
        const space = testSpace();
        expect(hitTestDrawings([under, over], space.slotX(25), space.priceY(100), 'mouse')!.id).toBe('over');
        const chosenUnder = drawn(createDrawing('zone', 'under', [at(10, 95), at(40, 105)], MINUTE), false, selected);
        expect(hitTestDrawings([chosenUnder, over], space.slotX(10), space.priceY(95), 'mouse')).toEqual({ id: 'under', handle: 0 });
    });
});
