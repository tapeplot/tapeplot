import type { DrawingPrimitive, DrawnDrawing } from './drawingGeometry';
import { deepFreeze } from './deepFreeze';

/**
 * Finding the drawing under a point, from the primitives a frame drew and nothing else, so what a pointer finds is
 * what is on screen. A line or path is found within a tolerance of its stroke, a fill or a text box anywhere inside
 * it, and a handle within a radius of its center. All distances are in CSS pixels.
 */

/** How the pointer is pointing: a touch is coarser than a mouse or a pen, so it is given more room. */
export type PointerKind = 'mouse' | 'pen' | 'touch';

/** How far from a line's stroke a point still finds it: half the line's width plus this, in CSS pixels. */
export const LINE_TOLERANCE: Readonly<Record<PointerKind, number>> = /* @__PURE__ */ deepFreeze({ mouse: 4, pen: 4, touch: 10 });

/** How far from a handle's center a point still finds it, in CSS pixels. A touch gets at least 22. */
export const HANDLE_RADIUS: Readonly<Record<PointerKind, number>> = /* @__PURE__ */ deepFreeze({ mouse: 6, pen: 6, touch: 22 });

/** What a point found: a handle of a drawing, or its body. */
export interface DrawingHit {
    id: string;
    /** The handle's index (see `HandlePrimitive.handle`), or null for the body. */
    handle: number | null;
}

/** The distance from a point to the segment between two points. */
export function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Whether a point is inside a closed shape by the even-odd rule, which drawings are filled with. */
export function insideEvenOdd(px: number, py: number, xs: readonly number[], ys: readonly number[]): boolean {
    let inside = false;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
        const xi = xs[i]!;
        const yi = ys[i]!;
        const xj = xs[j]!;
        const yj = ys[j]!;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/** Whether one primitive, other than a handle, is under the point. */
function primitiveHit(primitive: DrawingPrimitive, x: number, y: number, pointer: PointerKind): boolean {
    const tolerance = LINE_TOLERANCE[pointer];
    switch (primitive.kind) {
        case 'line':
            return distanceToSegment(x, y, primitive.x1, primitive.y1, primitive.x2, primitive.y2) <= primitive.width / 2 + tolerance;
        case 'path': {
            const { xs, ys } = primitive;
            const reach = primitive.width / 2 + tolerance;
            for (let i = 1; i < xs.length; i++) if (distanceToSegment(x, y, xs[i - 1]!, ys[i - 1]!, xs[i]!, ys[i]!) <= reach) return true;
            return false;
        }
        case 'fill':
            return insideEvenOdd(x, y, primitive.xs, primitive.ys);
        case 'text':
            return (
                x >= primitive.left && x <= primitive.left + primitive.width && y >= primitive.top && y <= primitive.top + primitive.height
            );
        case 'handle':
            return Math.hypot(x - primitive.x, y - primitive.y) <= HANDLE_RADIUS[pointer];
    }
}

/**
 * The drawing under a point among those a frame drew, given in drawing order (the last on top): a handle of a selected
 * drawing first, since handles are drawn over everything, then the topmost drawing any of whose primitives is under it.
 * A locked drawing is found like any other; whether it can then be moved is for the caller. Each drawing is first
 * tested against its bounding box grown by the reach, so a point far from it costs four comparisons.
 */
export function hitTestDrawings(drawn: readonly DrawnDrawing[], x: number, y: number, pointer: PointerKind): DrawingHit | null {
    const radius = HANDLE_RADIUS[pointer];
    for (let i = drawn.length - 1; i >= 0; i--) {
        const { primitives, id } = drawn[i]!;
        // Nearest handle first, so two handles close together resolve to the one pointed at.
        let best = -1;
        let bestDistance = Infinity;
        for (const primitive of primitives) {
            if (primitive.kind !== 'handle') continue;
            const distance = Math.hypot(x - primitive.x, y - primitive.y);
            if (distance <= radius && distance < bestDistance) {
                best = primitive.handle;
                bestDistance = distance;
            }
        }
        if (best >= 0) return { id, handle: best };
    }
    for (let i = drawn.length - 1; i >= 0; i--) {
        const drawing = drawn[i]!;
        const reach = LINE_TOLERANCE[pointer] + drawing.drawing.style.width + radius;
        if (x < drawing.left - reach || x > drawing.right + reach || y < drawing.top - reach || y > drawing.bottom + reach) continue;
        for (const primitive of drawing.primitives) {
            if (primitive.kind !== 'handle' && primitiveHit(primitive, x, y, pointer)) return { id: drawing.id, handle: null };
        }
    }
    return null;
}
