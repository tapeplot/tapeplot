import { describe, expect, test } from 'bun:test';
import { BarReference, markerLabelGap, markerLabelPlacement, markerY, type SceneGeometry } from '../src/markerPlacement';
import { buildScene, labelOwnerIsText, labelOwnerPosition, type Scene, type SceneItem, type TextItem } from '../src/scene';
import type { RibbonFlagSizes } from '../src/ribbonFlags';
import { SceneLabels } from '../src/sceneLabels';
import { LABEL_GAP, LABEL_SPACING, labelHeight, labelLeft, labelTop, labelWidth, type MeasureText } from '../src/sceneStyle';
import { parkMiller } from './seededRandom';

/** Six pixels a character at medium size, the shape of a monospaced font; counts what it measures. */
function monospace(): MeasureText & { widths: string[] } {
    const widths: string[] = [];
    const advance = (size: string) => (size === 'small' ? 5.5 : size === 'large' ? 7 : 6);
    return {
        widths,
        advance,
        width: (text, size) => {
            widths.push(text);
            return text.length * advance(size);
        }
    };
}

const geometry = (x0: number, slotWidth: number, height = 400): SceneGeometry => ({
    x0,
    slotWidth,
    priceToY: (price) => height - (price - 90) * 15,
    height,
    barExtent: (from, to, out) => {
        out.min = 95 + Math.sin(from * 0.3) * 4;
        out.max = out.min + 2 + Math.cos(to * 0.7);
        return true;
    }
});

/**
 * The rule, worked out the slow way: every labeled item in view, best first by priority, then the later bar,
 * then the later item; keep each whose box stays `LABEL_SPACING` clear of every box kept before it.
 */
function reference(scene: Scene, view: SceneGeometry, from: number, to: number, measure: MeasureText) {
    interface Candidate {
        priority: number;
        index: number;
        order: number;
        left: number;
        top: number;
        width: number;
        height: number;
        text: string;
    }
    const candidates: Candidate[] = [];
    const paneLeft = view.x0 + from * view.slotWidth;
    const paneRight = view.x0 + to * view.slotWidth;
    const markersInView = scene.markers.items.filter((item) => item.at.index >= from && item.at.index <= to).length;
    const bars = new BarReference();
    for (const [order, item] of scene.items.entries()) {
        let x: number;
        let y: number;
        let radius = 0;
        let gap = LABEL_GAP;
        let label;
        let placement;
        if (item.kind === 'marker' && item.label && markersInView <= 4000) {
            const position = scene.markers.items.indexOf(item);
            x = view.x0 + item.at.index * view.slotWidth;
            y = markerY(scene.markers, position, view, bars);
            radius = item.radius;
            gap = markerLabelGap(radius);
            label = item.label;
            placement = markerLabelPlacement(item, scene.markers.anchors[position]!);
        } else if (item.kind === 'text') {
            x = view.x0 + item.at.index * view.slotWidth;
            y = view.priceToY(item.at.price);
            label = item;
            placement = item.placement ?? 'right';
        } else continue;
        if (item.at.index < from || item.at.index > to || !(x >= paneLeft && x <= paneRight && y >= 0 && y <= view.height)) continue;
        const height = labelHeight(label.size ?? 'medium');
        const width = labelWidth(label.text.length * measure.advance(label.size ?? 'medium', 'regular'));
        const top = Math.max(0, Math.min(view.height - height, y + labelTop(placement, radius, gap, height)));
        const left = Math.max(paneLeft, Math.min(paneRight - width, x + labelLeft(placement, radius, gap, width)));
        candidates.push({ priority: item.priority ?? 0, index: item.at.index, order, left, top, width, height, text: label.text });
    }
    candidates.sort((a, b) => b.priority - a.priority || b.index - a.index || b.order - a.order);
    const kept: Candidate[] = [];
    for (const candidate of candidates) {
        const clear = kept.every(
            (other) =>
                candidate.left >= other.left + other.width + LABEL_SPACING ||
                other.left >= candidate.left + candidate.width + LABEL_SPACING ||
                candidate.top >= other.top + other.height + LABEL_SPACING ||
                other.top >= candidate.top + candidate.height + LABEL_SPACING
        );
        if (clear) kept.push(candidate);
    }
    return kept.map((candidate) => `${candidate.text}@${candidate.left.toFixed(6)},${candidate.top.toFixed(6)}`).sort();
}

function laidOut(scene: Scene, labels: SceneLabels): string[] {
    const result: string[] = [];
    for (let k = 0; k < labels.count; k++) {
        const owner = labels.owners[k]!;
        const text = labelOwnerIsText(owner)
            ? scene.texts.items[labelOwnerPosition(owner)]!.text
            : scene.markers.items[labelOwnerPosition(owner)]!.label!.text;
        result.push(`${text}@${(labels.x0 + labels.lefts[k]!).toFixed(6)},${labels.tops[k]!.toFixed(6)}`);
    }
    return result.sort();
}

function randomLabels(random: () => number, count: number, bars: number): SceneItem[] {
    const placements = ['above', 'below', 'left', 'right', 'center'] as const;
    const items: SceneItem[] = [];
    for (let i = 0; i < count; i++) {
        const index = Math.floor(random() * bars);
        const text = `L${i}${'x'.repeat(Math.floor(random() * 6))}`;
        const size = (['small', 'medium', 'large'] as const)[Math.floor(random() * 3)]!;
        const priority = random() < 0.2 ? Math.floor(random() * 3) : undefined;
        const pick = random();
        if (pick < 0.6) {
            items.push({
                kind: 'marker',
                at:
                    random() < 0.7
                        ? { index, bar: (['above', 'below', 'inside'] as const)[Math.floor(random() * 3)]! }
                        : { index, price: 92 + random() * 12 },
                shape: 'circle',
                radius: random() < 0.2 ? 0 : 2 + Math.floor(random() * 4),
                fill: 'f',
                label: { text, color: 'c', size, ...(random() < 0.3 ? { placement: placements[Math.floor(random() * 5)]! } : {}) },
                ...(priority === undefined ? {} : { priority })
            });
        } else {
            items.push({
                kind: 'text',
                at: { index, price: 92 + random() * 12 },
                text,
                color: 'c',
                size,
                ...(random() < 0.5 ? { placement: placements[Math.floor(random() * 5)]! } : {}),
                ...(priority === undefined ? {} : { priority })
            });
        }
    }
    return items;
}

describe('SceneLabels', () => {
    test('keeps exactly what the rule keeps, over random scenes, spacings and views', () => {
        const random = parkMiller(37);
        const labels = new SceneLabels();
        for (let round = 0; round < 120; round++) {
            const items = randomLabels(random, 20 + Math.floor(random() * 300), 600);
            const scene = buildScene(items);
            const slotWidth = [0.7, 2, 6, 15][round % 4]!;
            const from = Math.floor(random() * 300) - 10;
            const to = from + 800 / slotWidth;
            const view = geometry(-from * slotWidth, slotWidth);
            const measure = monospace();
            labels.layout(scene, view, from, to, 4000, measure);
            expect(laidOut(scene, labels)).toEqual(reference(scene, view, from, to, measure));
            expect(labels.measured).toBe(labels.count);
        }
    });

    test('the higher priority wins a collision, then the later bar, then the later item', () => {
        const text = (index: number, label: string, priority?: number): SceneItem => ({
            kind: 'text',
            at: { index, price: 100 },
            text: label,
            color: 'c',
            placement: 'center',
            ...(priority === undefined ? {} : { priority })
        });
        const kept = (items: SceneItem[]) => {
            const scene = buildScene(items);
            const labels = new SceneLabels();
            labels.layout(scene, geometry(0, 4), 0, 100, 4000, monospace());
            return laidOut(scene, labels).map((entry) => entry.split('@')[0]);
        };
        expect(kept([text(10, 'older', 1), text(11, 'newer')])).toEqual(['older']);
        expect(kept([text(10, 'older'), text(11, 'newer')])).toEqual(['newer']);
        expect(kept([text(10, 'first'), text(10, 'second')])).toEqual(['second']);
        // Far enough apart, both stay.
        expect(kept([text(10, 'a'), text(40, 'b')]).sort()).toEqual(['a', 'b']);
    });

    test('gives the same answer every time, and the same after a pan by any part of a bar', () => {
        const random = parkMiller(43);
        const items = randomLabels(random, 400, 2000);
        // No label near the edges of the view, so none enters or leaves while panning by less than a bar.
        const inside = items
            .filter((item) => item.kind === 'text' || item.kind === 'marker')
            .filter((item) => item.at.index > 520 && item.at.index < 880);
        const scene = buildScene(inside);
        const slotWidth = 3;
        const layout = (shift: number) => {
            const labels = new SceneLabels();
            const from = 500 + shift;
            labels.layout(scene, geometry(-from * slotWidth, slotWidth), from, from + 400, 4000, monospace());
            const result: string[] = [];
            for (let k = 0; k < labels.count; k++)
                result.push(`${labels.owners[k]}@${labels.lefts[k]!.toFixed(9)},${labels.tops[k]!.toFixed(9)}`);
            return result;
        };
        const still = layout(0);
        expect(still.length).toBeGreaterThan(20);
        expect(layout(0)).toEqual(still);
        for (const shift of [0.013, 0.25, 0.5, 0.731, 0.999]) expect(layout(shift)).toEqual(still);
    });

    test('measures only kept labels, and nothing when the markers are merged or too many texts are in view', () => {
        const markers: SceneItem[] = Array.from({ length: 500 }, (_, i) => ({
            kind: 'marker',
            at: { index: i, bar: 'above' },
            shape: 'circle',
            radius: 3,
            fill: 'f',
            label: { text: `label ${i}`, color: 'c' }
        }));
        const scene = buildScene(markers);
        const labels = new SceneLabels();
        const measure = monospace();
        labels.layout(scene, geometry(0, 2), 0, 499, 4000, measure);
        expect(labels.candidates).toBe(500);
        expect(labels.count).toBeLessThan(150);
        expect(measure.widths.length).toBe(labels.count);

        const merged = monospace();
        labels.layout(scene, geometry(0, 2), 0, 499, 499, merged);
        expect(labels.candidates).toBe(0);
        expect(merged.widths).toEqual([]);

        const texts = buildScene(
            Array.from({ length: 50 }, (_, i): SceneItem => ({ kind: 'text', at: { index: i * 10, price: 100 }, text: 't', color: 'c' }))
        );
        labels.layout(texts, geometry(0, 2), 0, 499, 49, monospace());
        expect(labels.candidates).toBe(0);
        labels.layout(texts, geometry(0, 2), 0, 499, 50, monospace());
        expect(labels.count).toBe(50);
    });

    test('a box crossing an edge of the pane is moved inside; an anchor outside the pane shows no label', () => {
        const scene = buildScene([
            { kind: 'text', at: { index: 99, price: 100 }, text: 'right edge', color: 'c', placement: 'right' },
            { kind: 'text', at: { index: 50, price: 116.5 }, text: 'top', color: 'c', placement: 'above' },
            { kind: 'text', at: { index: 50, price: 200 }, text: 'off the top', color: 'c' },
            { kind: 'text', at: { index: 101, price: 100 }, text: 'off the side', color: 'c' }
        ]);
        const labels = new SceneLabels();
        labels.layout(scene, geometry(0, 4), 0, 100, 4000, monospace());
        const boxes = laidOut(scene, labels);
        expect(boxes).toEqual(
            [
                `right edge@${(400 - labelWidth(60)).toFixed(6)},${(400 - 150 - labelHeight('medium') / 2).toFixed(6)}`,
                'top@188.000000,0.000000'
            ].sort()
        );
    });

    test('keeps every label off the flags laid out for the frame, and off none laid out for another', () => {
        const sizes: RibbonFlagSizes = { height: 16, notch: 5, padding: 6, offset: 4 };
        const ribbon: SceneItem = {
            kind: 'ribbon',
            entry: { index: 20, price: 100 },
            exit: { index: 40, price: 104 },
            side: 'long',
            fill: 'f',
            line: 'l',
            entryFlag: { text: 'L 100.00', fill: 'b', ink: 'c' },
            exitFlag: { text: '+4.00%', fill: 'b', ink: 'c' }
        };
        // A label centered where the exit flag stands.
        const onFlag: SceneItem = {
            kind: 'text',
            at: { index: 40, price: 105.5 },
            text: 'over the flag',
            color: 'c',
            placement: 'center'
        };
        const scene = buildScene([ribbon, onFlag]);
        const view = geometry(0, 8);
        const labels = new SceneLabels();
        labels.flags.layout(scene, view, 0, 100, monospace(), sizes);
        expect(labels.flags.count).toBe(2);
        const flag = labels.flags.exits[0] === 1 ? 0 : 1;
        const flagBox = {
            left: labels.flags.lefts[flag]!,
            right: labels.flags.rights[flag]!,
            top: labels.flags.tops[flag]!,
            bottom: labels.flags.bottoms[flag]!
        };
        // The label's own box would cover the flag ...
        const width = labelWidth(13 * 6);
        const height = labelHeight('medium');
        const left = 40 * 8 - width / 2;
        const top = view.priceToY(105.5) - height / 2;
        expect(left < flagBox.right && left + width > flagBox.left && top < flagBox.bottom && top + height > flagBox.top).toBe(true);
        // ... so it is left out ...
        labels.layout(scene, view, 0, 100, 4000, monospace());
        expect(labels.count).toBe(0);
        // ... and a fallback clear of the flag takes it.
        const moved = buildScene([ribbon, { ...onFlag, fallbacks: [{ at: { index: 40, price: 92 }, placement: 'below' }] }]);
        labels.flags.layout(moved, view, 0, 100, monospace(), sizes);
        labels.layout(moved, view, 0, 100, 4000, monospace());
        expect(laidOut(moved, labels)).toEqual([`over the flag@${left.toFixed(6)},${(view.priceToY(92) + LABEL_GAP).toFixed(6)}`]);
        // A flag is never found as a label.
        expect(labels.find(flagBox.left + 1, flagBox.top + 1, 0)).toBe(-1);
        // Flags laid out at another slot width stand elsewhere, so they are not obstacles to this frame.
        labels.flags.layout(scene, geometry(0, 4), 0, 100, monospace(), sizes);
        labels.layout(scene, view, 0, 100, 4000, monospace());
        expect(labels.count).toBe(1);
    });

    test('a text item takes the first free place of its own and its fallbacks, in order, or none', () => {
        const blocker: SceneItem = {
            kind: 'text',
            at: { index: 50, price: 100 },
            text: 'blocker',
            color: 'c',
            placement: 'center',
            priority: 5
        };
        const placed = (fallbacks: TextItem['fallbacks'], gap?: number) => {
            const scene = buildScene([
                blocker,
                {
                    kind: 'text',
                    at: { index: 50, price: 100 },
                    text: 'mover',
                    color: 'c',
                    placement: 'center',
                    ...(fallbacks === undefined ? {} : { fallbacks }),
                    ...(gap === undefined ? {} : { gap })
                }
            ]);
            const labels = new SceneLabels();
            labels.layout(scene, geometry(0, 8), 0, 100, 4000, monospace());
            return laidOut(scene, labels).filter((entry) => entry.startsWith('mover'));
        };
        const view = geometry(0, 8);
        const y = view.priceToY(100);
        const height = labelHeight('medium');
        // Its own place is taken and it has no other: left out.
        expect(placed(undefined)).toEqual([]);
        // The first fallback is taken too (left of bar 52 is still on the blocker); the second is free.
        expect(
            placed([
                { placement: 'left', at: { index: 52, price: 100 } },
                { placement: 'above', at: { index: 50, price: 102 } }
            ])
        ).toEqual([`mover@${(400 - labelWidth(30) / 2).toFixed(6)},${(view.priceToY(102) - LABEL_GAP - height).toFixed(6)}`]);
        // With no gap below its anchor it would touch the blocker; a gap moves the box that much off the anchor.
        expect(placed([{ placement: 'below' }])).toEqual([]);
        expect(placed([{ placement: 'below' }], 20)).toEqual([`mover@${(400 - labelWidth(30) / 2).toFixed(6)},${(y + 20).toFixed(6)}`]);
    });

    test('a text item that keeps clear of bars takes no place whose box reaches the bars it spans', () => {
        // One bar from 95 to 105 at index 10, none elsewhere.
        const view: SceneGeometry = {
            ...geometry(0, 10),
            barExtent: (from, to, out) => {
                if (from > 10 || to < 10) return false;
                out.min = 95;
                out.max = 105;
                return true;
            }
        };
        const badge = (clearOfBars: boolean): SceneItem => ({
            kind: 'text',
            at: { index: 10, price: 100 },
            text: '3',
            color: 'c',
            placement: 'center',
            fallbacks: [
                { at: { index: 10, price: 105 }, placement: 'above' },
                { at: { index: 10, price: 95 }, placement: 'below' }
            ],
            clearOfBars
        });
        const place = (item: SceneItem) => {
            const scene = buildScene([item]);
            const labels = new SceneLabels();
            labels.layout(scene, view, 0, 30, 4000, monospace());
            return laidOut(scene, labels);
        };
        const height = labelHeight('medium');
        const left = (100 - labelWidth(6) / 2).toFixed(6);
        // Not asked to, it sits on the bar; asked to, it goes over the bar, a gap above its high.
        expect(place(badge(false))).toEqual([`3@${left},${(view.priceToY(100) - height / 2).toFixed(6)}`]);
        expect(place(badge(true))).toEqual([`3@${left},${(view.priceToY(105) - LABEL_GAP - height).toFixed(6)}`]);
    });

    test('refuses places it cannot use, saying which', () => {
        const text = (extra: Record<string, unknown>): SceneItem =>
            ({ kind: 'text', at: { index: 1, price: 100 }, text: 't', color: 'c', ...extra }) as TextItem;
        expect(() => buildScene([text({ fallbacks: [{ placement: 'sideways' }] })])).toThrow('fallback 0 has unknown placement "sideways"');
        expect(() => buildScene([text({ fallbacks: [{ placement: 'above', at: { index: 1, price: Number.NaN } }] })])).toThrow(
            'fallback 0 has a non-finite price'
        );
        expect(() => buildScene([text({ gap: -1 })])).toThrow('has a gap of -1');
    });

    test('keeps every label off the boxes its scene keeps clear, in pane pixels, taking a fallback or none', () => {
        // Bar 0 at x 40, so a box in pane pixels is 40 to the right of the same box relative to bar 0.
        const view = geometry(40, 8);
        const height = labelHeight('medium');
        const y = view.priceToY(100);
        const item: SceneItem = {
            kind: 'text',
            at: { index: 20, price: 100 },
            text: 'reading',
            color: 'c',
            placement: 'right',
            fallbacks: [{ placement: 'left' }]
        };
        const placed = (keepClear: { left: number; top: number; right: number; bottom: number }[], items: SceneItem[] = [item]) => {
            const scene = buildScene(items, { keepClear });
            const labels = new SceneLabels();
            labels.layout(scene, view, 0, 100, 4000, monospace());
            return laidOut(scene, labels);
        };
        const anchor = 40 + 20 * 8;
        const width = labelWidth(7 * 6);
        const right = `reading@${(anchor + LABEL_GAP).toFixed(6)},${(y - height / 2).toFixed(6)}`;
        const left = `reading@${(anchor - LABEL_GAP - width).toFixed(6)},${(y - height / 2).toFixed(6)}`;
        expect(placed([])).toEqual([right]);
        // A card over its own place, to the right of the anchor: the label goes to the left.
        const card = { left: anchor + 10, top: y - 40, right: anchor + 200, bottom: y + 40 };
        expect(placed([card])).toEqual([left]);
        // A box within LABEL_SPACING counts as touching, as another label's would.
        expect(placed([{ ...card, left: anchor + LABEL_GAP + width + LABEL_SPACING - 0.5 }])).toEqual([left]);
        expect(placed([{ ...card, left: anchor + LABEL_GAP + width + LABEL_SPACING + 0.5 }])).toEqual([right]);
        // Both sides covered: left out, and never found where the box is.
        expect(placed([card, { left: anchor - 200, top: y - 40, right: anchor - 10, bottom: y + 40 }])).toEqual([]);
        // A box away from it changes nothing.
        expect(placed([{ left: 0, top: 0, right: 30, bottom: 30 }])).toEqual([right]);
        // Each frame's own boxes: a scene with none keeps none from an earlier one.
        const labels = new SceneLabels();
        labels.layout(buildScene([item], { keepClear: [card] }), view, 0, 100, 4000, monospace());
        const plain = buildScene([item]);
        labels.layout(plain, view, 0, 100, 4000, monospace());
        expect(laidOut(plain, labels)).toEqual([right]);
    });

    test('a sliding place takes the free position along its price nearest its anchor, within the pane, or none', () => {
        const view = geometry(0, 10);
        const y = view.priceToY(100);
        const height = labelHeight('medium');
        const width = labelWidth(5 * 6);
        // Labels kept first, on the line's row: one by its end (bar 40), one from bar 15 to 25.
        const block = (index: number, text: string): SceneItem => ({
            kind: 'text',
            at: { index, price: 100 },
            text,
            color: 'c',
            placement: 'center',
            priority: 5
        });
        const level = (slideTo: number | undefined, extra: SceneItem[] = []) => {
            const scene = buildScene([
                block(40, 'xxxxxxxx'),
                ...extra,
                {
                    kind: 'text',
                    at: { index: 40, price: 100 },
                    text: 'level',
                    color: 'c',
                    placement: 'center',
                    fallbacks: [{ placement: 'center', ...(slideTo === undefined ? {} : { slideTo }) }]
                }
            ]);
            const labels = new SceneLabels();
            labels.layout(scene, view, 0, 60, 4000, monospace());
            return laidOut(scene, labels).filter((entry) => entry.startsWith('level'));
        };
        const row = (y - height / 2).toFixed(6);
        // Fixed, its place is taken: left out.
        expect(level(undefined)).toEqual([]);
        // Sliding toward bar 0, it stops just clear of the blocker, LABEL_SPACING off its left edge.
        const blockerLeft = 400 - labelWidth(8 * 6) / 2;
        expect(level(0)).toEqual([`level@${(blockerLeft - LABEL_SPACING - width).toFixed(6)},${row}`]);
        // A second blocker leaving too narrow a gap: it goes past it to the nearest free room.
        const second = block(33, 'yyyyyyyyyyyy');
        const secondLeft = 330 - labelWidth(12 * 6) / 2;
        expect(level(0, [second])).toEqual([`level@${(secondLeft - LABEL_SPACING - width).toFixed(6)},${row}`]);
        // Sliding away from the blockers, toward the pane's right edge, it stops at the edge's first free room.
        expect(level(60)).toEqual([`level@${(400 + labelWidth(8 * 6) / 2 + LABEL_SPACING).toFixed(6)},${row}`]);
        // No free room on its way: left out.
        expect(level(39)).toEqual([]);
        // A slide to a non-finite bar is refused.
        expect(() =>
            buildScene([
                {
                    kind: 'text',
                    at: { index: 1, price: 100 },
                    text: 't',
                    color: 'c',
                    fallbacks: [{ placement: 'above', slideTo: Number.NaN }]
                }
            ])
        ).toThrow('slides to a non-finite bar index');
    });

    test('refuses a box to keep clear without finite edges in order', () => {
        const box = (extra: Partial<{ left: number; top: number; right: number; bottom: number }>) => ({
            left: 0,
            top: 0,
            right: 10,
            bottom: 10,
            ...extra
        });
        expect(buildScene([], { keepClear: [box({})] }).keepClear).toEqual([box({})]);
        expect(buildScene([]).keepClear).toEqual([]);
        expect(() => buildScene([], { keepClear: [box({ right: -1 })] })).toThrow('Keep-clear box 0');
        expect(() => buildScene([], { keepClear: [box({}), box({ bottom: Number.NaN })] })).toThrow('Keep-clear box 1');
    });

    test('shows no label wider than the pane, which no place could show whole', () => {
        const scene = buildScene([
            { kind: 'text', at: { index: 5, price: 100 }, text: 'x'.repeat(20), color: 'c', placement: 'right' },
            { kind: 'text', at: { index: 5, price: 104 }, text: 'x'.repeat(19), color: 'c', placement: 'right' }
        ]);
        const labels = new SceneLabels();
        // Ten bars of 12: 120 pixels, where twenty characters take 126 and nineteen 120.
        labels.layout(scene, geometry(0, 12), 0, 10, 4000, monospace());
        expect(laidOut(scene, labels).map((entry) => entry.split('@')[0])).toEqual(['x'.repeat(19)]);
    });

    test('a scene with labels in view and no way to measure them throws', () => {
        const scene = buildScene([{ kind: 'text', at: { index: 1, price: 100 }, text: 't', color: 'c' }]);
        expect(() => new SceneLabels().layout(scene, geometry(0, 4), 0, 10, 4000, undefined)).toThrow('no way to measure text');
    });
});
