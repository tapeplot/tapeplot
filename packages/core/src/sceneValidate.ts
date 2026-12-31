import { assertLabel, isTextPlacement } from './sceneStyle';
import type { MarkerItem, MarkerShape, PolygonItem, RibbonItem, SceneBox, SceneItem, SceneLayer, ShapeItem, TextItem } from './sceneTypes';

const MARKER_SHAPES: ReadonlySet<string> = new Set<MarkerShape>(['circle', 'square', 'triangleUp', 'triangleDown', 'arrowUp', 'arrowDown']);
const LAYERS: ReadonlySet<string> = new Set<SceneLayer>(['below', 'above']);

function assertPrice(price: number, where: string): void {
    if (!Number.isFinite(price)) throw new Error(`${where} has a non-finite price`);
}

function assertGap(gap: number | undefined, where: string): void {
    if (gap !== undefined && !(Number.isFinite(gap) && gap >= 0))
        throw new Error(`${where} has a gap of ${gap}; it must be finite and not negative`);
}

function assertMarker(item: MarkerItem, where: string): void {
    if (!MARKER_SHAPES.has(item.shape)) throw new Error(`${where} has unknown shape "${item.shape}"`);
    if (!(Number.isFinite(item.radius) && item.radius >= 0))
        throw new Error(`${where} has a radius of ${item.radius}; it must be finite and not negative`);
    if (item.maxRadius !== undefined && !(Number.isFinite(item.maxRadius) && item.maxRadius >= item.radius)) {
        throw new Error(`${where} has a maxRadius of ${item.maxRadius}; it must be finite and at least its radius of ${item.radius}`);
    }
    if (item.label) assertLabel(item.label, `${where}'s label`);
    else if (item.radius === 0) throw new Error(`${where} has no size and no label, so there is nothing to draw`);
    const at = item.at;
    assertGap(at.gap, where);
    if ('bar' in at) {
        if (at.bar !== 'above' && at.bar !== 'below' && at.bar !== 'inside')
            throw new Error(`${where} has unknown bar anchor "${String(at.bar)}"`);
        if (Number.isFinite(at.index) && !Number.isInteger(at.index))
            throw new Error(`${where} is anchored to bar ${at.index}, which is not a whole bar index`);
        return;
    }
    assertPrice(at.price, where);
    if (at.side !== undefined && at.side !== 'above' && at.side !== 'below')
        throw new Error(`${where} has unknown side "${String(at.side)}"`);
}

function assertTextPlaces(item: TextItem, where: string): void {
    assertGap(item.gap, where);
    if (item.fallbacks === undefined) return;
    if (!Array.isArray(item.fallbacks)) throw new Error(`${where} has fallbacks that are not a list`);
    for (const [k, place] of item.fallbacks.entries()) {
        if (!isTextPlacement(place.placement))
            throw new Error(`${where}'s fallback ${k} has unknown placement "${String(place.placement)}"`);
        if (place.slideTo !== undefined && !Number.isFinite(place.slideTo))
            throw new Error(`${where}'s fallback ${k} slides to a non-finite bar index`);
        if (place.at === undefined) continue;
        if (!Number.isFinite(place.at.index)) throw new Error(`${where}'s fallback ${k} has a non-finite bar index`);
        assertPrice(place.at.price, `${where}'s fallback ${k}`);
    }
}

function assertRibbon(item: RibbonItem, where: string): void {
    for (const [name, point] of [
        ['entry', item.entry],
        ['exit', item.exit]
    ] as const) {
        if (point === undefined) {
            if (name === 'entry') throw new Error(`${where} has no entry`);
            continue;
        }
        if (!Number.isInteger(point.index))
            throw new Error(`${where} has its ${name} at bar ${point.index}, which is not a whole bar index`);
        assertPrice(point.price, `${where}'s ${name}`);
    }
    if (item.exit === undefined && item.exitFlag !== undefined) throw new Error(`${where} is open, so it cannot have an exit flag`);
    if (item.exit !== undefined && item.exit.index < item.entry.index)
        throw new Error(`${where} exits at bar ${item.exit.index}, before it enters at ${item.entry.index}`);
    if (item.side !== 'long' && item.side !== 'short') throw new Error(`${where} has unknown side "${String(item.side)}"`);
    for (const [name, color] of [
        ['fill', item.fill],
        ['line', item.line]
    ] as const) {
        if (typeof color !== 'string' || color === '') throw new Error(`${where} has no ${name} color`);
    }
    for (const [name, flag] of [
        ['entry flag', item.entryFlag],
        ['exit flag', item.exitFlag]
    ] as const) {
        if (flag === undefined) continue;
        assertLabel({ text: flag.text, color: flag.ink }, `${where}'s ${name}`);
        if (typeof flag.fill !== 'string' || flag.fill === '') throw new Error(`${where}'s ${name} has no fill`);
    }
}

function assertPolygon(item: PolygonItem, where: string): void {
    if (!Array.isArray(item.points) || item.points.length === 0) throw new Error(`${where} has no points`);
    if (item.points.length < 3) throw new Error(`${where} has ${item.points.length} points; a polygon needs at least three`);
    for (const point of item.points) {
        if (!Number.isFinite(point.index)) throw new Error(`${where} has a non-finite bar index`);
        assertPrice(point.price, where);
    }
    if (item.width !== undefined && !(Number.isFinite(item.width) && item.width > 0)) {
        throw new Error(`${where} has an outline width of ${item.width}; it must be finite and positive`);
    }
}

function assertShape(item: ShapeItem, where: string): void {
    if (!Number.isFinite(item.from.price) || !Number.isFinite(item.to.price)) throw new Error(`${where} has a non-finite price`);
    if (item.kind === 'segment' && item.dash !== undefined && !(Number.isFinite(item.width) && item.width > 0)) {
        throw new Error(`${where} is dashed with a width of ${item.width}; it must be finite and positive`);
    }
}

export function assertSceneItem(item: SceneItem, i: number): void {
    const where = `Scene item ${i} (${item.kind})`;
    if (item.id !== undefined && (typeof item.id !== 'string' || item.id === ''))
        throw new Error(`${where} has an id that is not a non-empty string`);
    if ('layer' in item && item.layer !== undefined && !LAYERS.has(item.layer))
        throw new Error(`${where} has unknown layer "${item.layer}"`);
    if ('priority' in item && item.priority !== undefined && !Number.isFinite(item.priority)) {
        throw new Error(`${where} has a priority of ${item.priority}; it must be finite`);
    }
    switch (item.kind) {
        case 'marker':
            assertMarker(item, where);
            break;
        case 'text':
            assertLabel(item, where);
            assertPrice(item.at.price, where);
            assertTextPlaces(item, where);
            break;
        case 'band':
            break;
        case 'ribbon':
            assertRibbon(item, where);
            break;
        case 'polygon':
            assertPolygon(item, where);
            break;
        default:
            assertShape(item, where);
    }
}

export function readKeepClearBoxes(boxes: readonly SceneBox[] | undefined): SceneBox[] {
    return (boxes ?? []).map((box, k): SceneBox => {
        const { left, top, right, bottom } = box;
        if (![left, top, right, bottom].every(Number.isFinite) || right < left || bottom < top) {
            throw new Error(`Keep-clear box ${k} needs finite edges, right of left and below top, got ${JSON.stringify(box)}`);
        }
        return { left, top, right, bottom };
    });
}
