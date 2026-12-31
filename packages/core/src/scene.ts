import type { PriceExtent } from './barSeries';
import { MarkerGrowth, anchorCode, isBarAnchor, layOutStacks, type MarkerSizes } from './markerPlacement';
import { resolveDash } from './sceneStyle';
import {
    EXTENT_BLOCK,
    labelOwnerIsText,
    labelOwnerPosition,
    type BandItem,
    type ExtentLevel,
    type MarkerItem,
    type MarkerLane,
    type PolygonItem,
    type PricedLane,
    type RibbonItem,
    type RibbonLane,
    type Scene,
    type SceneItem,
    type SceneLane,
    type SceneLayer,
    type SceneOptions,
    type ScenePoint,
    type SceneRange,
    type ShapeItem,
    type ShapeLane,
    type ShapeStyle,
    type SortedSceneItems,
    type TextItem
} from './sceneTypes';
import { assertSceneItem, readKeepClearBoxes } from './sceneValidate';
import { lowerBound, upperBound } from './search';

export { EXTENT_BLOCK, labelOwnerIsText, labelOwnerPosition, sameBox, sameBoxes } from './sceneTypes';
export type {
    BandItem,
    BarAnchor,
    ExtentLevel,
    MarkerAnchor,
    MarkerItem,
    MarkerLane,
    MarkerShape,
    MarkerSide,
    PolygonItem,
    PolygonLane,
    PriceAnchor,
    PricedLane,
    RectItem,
    RibbonFlag,
    RibbonItem,
    RibbonLane,
    Scene,
    SceneBox,
    SceneItem,
    SceneLane,
    SceneLayer,
    SceneOptions,
    ScenePoint,
    SceneRange,
    SegmentItem,
    ShapeItem,
    ShapeLane,
    ShapeStyle,
    SortedSceneItems,
    TextItem,
    TextLane,
    TextPlace
} from './sceneTypes';

function pointsIndexes(points: readonly ScenePoint[], lowest: boolean): number {
    let found = lowest ? Infinity : -Infinity;
    for (const point of points) found = lowest ? Math.min(found, point.index) : Math.max(found, point.index);
    return found;
}

const itemStart = (item: SceneItem): number => {
    switch (item.kind) {
        case 'marker':
        case 'text':
            return item.at.index;
        case 'band':
            return item.fromIndex;
        case 'polygon':
            return pointsIndexes(item.points, true);
        case 'ribbon':
            return item.entry.index - 0.5;
        default:
            return Math.min(item.from.index, item.to.index);
    }
};

/** The highest bar index an item touches: Infinity for an open trade ribbon, which runs on through the last bar. */
export const itemEnd = (item: SceneItem): number => {
    switch (item.kind) {
        case 'marker':
        case 'text':
            return item.at.index;
        case 'band':
            return item.toIndex;
        case 'polygon':
            return pointsIndexes(item.points, false);
        case 'ribbon':
            return item.exit === undefined ? Infinity : item.exit.index + 0.5;
        default:
            return Math.max(item.from.index, item.to.index);
    }
};

class LaneBuilder<T extends SceneItem> {
    readonly items: T[] = [];
    readonly starts: number[] = [];
    readonly ends: number[] = [];
    maxSpan = 0;

    add(item: T, start: number, end: number): void {
        this.items.push(item);
        this.starts.push(start);
        this.ends.push(end);
        if (end !== Infinity && end - start > this.maxSpan) this.maxSpan = end - start;
    }

    lane(): SceneLane<T> {
        const starts = Float64Array.from(this.starts);
        const ends = Float64Array.from(this.ends);
        return { items: this.items, starts, ends, sortedEnds: ends.slice().sort(), maxSpan: this.maxSpan };
    }
}

interface LabelEntry {
    priority: number;
    index: number;
    order: number;
    owner: number;
}

class MarkerLaneBuilder extends LaneBuilder<MarkerItem> {
    private readonly prices: number[] = [];
    private readonly anchors: number[] = [];
    private readonly fills: string[] = [];
    private readonly fillIds: number[] = [];
    private readonly fillIndex = new Map<string, number>();
    private barAnchored = false;
    private grows = false;
    private maxRadius = 0;

    addMarker(item: MarkerItem, index: number): void {
        let fill = this.fillIndex.get(item.fill);
        if (fill === undefined) {
            fill = this.fills.length;
            this.fillIndex.set(item.fill, fill);
            this.fills.push(item.fill);
        }
        this.fillIds.push(fill);
        const code = anchorCode(item);
        this.anchors.push(code);
        if (isBarAnchor(code)) this.barAnchored = true;
        this.prices.push('price' in item.at ? item.at.price : Number.NaN);
        this.maxRadius = Math.max(this.maxRadius, item.radius);
        if (item.radius > 0 && item.maxRadius !== undefined && item.maxRadius > item.radius) this.grows = true;
        this.add(item, index, index);
    }

    markerLane(labelRanks: Int32Array): MarkerLane {
        const count = this.items.length;
        const starts = Float64Array.from(this.starts);
        const prices = Float64Array.from(this.prices);
        const anchors = Uint8Array.from(this.anchors);
        let lows = prices;
        let highs = prices;
        if (this.barAnchored) {
            lows = prices.map((price, i) => (isBarAnchor(anchors[i]!) ? Infinity : price));
            highs = prices.map((price, i) => (isBarAnchor(anchors[i]!) ? -Infinity : price));
        }
        const radii = Float64Array.from(this.items, (item) => item.radius);
        const offsets = new Float64Array(count);
        const labelTops = new Float64Array(count);
        layOutStacks(this.items, starts, anchors, radii, offsets, labelTops);
        const maxRadii = this.grows
            ? Float64Array.from(this.items, (item) => (item.radius === 0 ? 0 : (item.maxRadius ?? item.radius)))
            : radii;
        const sizes: MarkerSizes = { radii, offsets, labelTops, maxRadius: this.maxRadius };
        const fillIds = Uint32Array.from(this.fillIds);
        const fillCounts = new Uint32Array(this.fills.length);
        for (const fill of fillIds) fillCounts[fill]!++;
        const fillPositions = Array.from(fillCounts, (fillCount) => new Uint32Array(fillCount));
        fillCounts.fill(0);
        for (let i = 0; i < count; i++) {
            const fill = fillIds[i]!;
            fillPositions[fill]![fillCounts[fill]!++] = i;
        }
        return {
            items: this.items,
            starts,
            ends: starts,
            sortedEnds: starts,
            maxSpan: 0,
            lows,
            highs,
            extentLevels: extentLevels(starts, lows, highs),
            fills: this.fills,
            fillIds,
            fillPositions,
            anchors,
            prices,
            offsets,
            labelTops,
            radii,
            labelRanks,
            maxRadius: this.maxRadius,
            maxRadii,
            growth: this.grows ? new MarkerGrowth(this.items, starts, anchors, sizes, maxRadii) : null
        };
    }
}

class ShapeLaneBuilder extends LaneBuilder<ShapeItem> {
    private readonly lows: number[] = [];
    private readonly highs: number[] = [];
    private readonly styles: ShapeStyle[] = [];
    private readonly styleIds: number[] = [];
    private readonly styleIndex = new Map<string, number>();

    addShape(item: ShapeItem, start: number, end: number, dash: readonly number[] | null): void {
        const color = item.kind === 'rect' ? item.fill : item.stroke;
        const width = item.kind === 'rect' ? 0 : item.width;
        const pattern = dash === null ? '' : `|${dash.join(',')}`;
        const id = `${item.kind}|${color}|${width}${pattern}`;
        let style = this.styleIndex.get(id);
        if (style === undefined) {
            style = this.styles.length;
            this.styleIndex.set(id, style);
            this.styles.push({ kind: item.kind, color, width, dash, key: item.kind === 'rect' ? color : `${color}|${width}${pattern}` });
        }
        this.styleIds.push(style);
        this.lows.push(Math.min(item.from.price, item.to.price));
        this.highs.push(Math.max(item.from.price, item.to.price));
        this.add(item, start, end);
    }

    shapeLane(): ShapeLane {
        const lane = this.lane();
        const lows = Float64Array.from(this.lows);
        const highs = Float64Array.from(this.highs);
        return {
            ...lane,
            lows,
            highs,
            extentLevels: extentLevels(lane.ends, lows, highs),
            styles: this.styles,
            styleIds: Uint32Array.from(this.styleIds)
        };
    }
}

class PricedLaneBuilder<T extends PolygonItem | TextItem | RibbonItem> extends LaneBuilder<T> {
    private readonly lows: number[] = [];
    private readonly highs: number[] = [];

    addPriced(item: T, start: number, end: number, low: number, high: number): void {
        this.lows.push(low);
        this.highs.push(high);
        this.add(item, start, end);
    }

    pricedLane(): PricedLane<T> {
        const lane = this.lane();
        const lows = Float64Array.from(this.lows);
        const highs = Float64Array.from(this.highs);
        return { ...lane, lows, highs, extentLevels: extentLevels(lane.ends, lows, highs) };
    }
}

class RibbonLaneBuilder extends PricedLaneBuilder<RibbonItem> {
    private readonly open: number[] = [];

    addRibbon(item: RibbonItem, start: number, end: number): void {
        if (item.exit === undefined) this.open.push(this.items.length);
        const exitPrice = item.exit?.price ?? item.entry.price;
        this.addPriced(item, start, end, Math.min(item.entry.price, exitPrice), Math.max(item.entry.price, exitPrice));
    }

    ribbonLane(): RibbonLane {
        return { ...this.pricedLane(), open: Uint32Array.from(this.open) };
    }
}

function extentLevels(ends: Float64Array, lows: Float64Array, highs: Float64Array): ExtentLevel[] {
    const levels: ExtentLevel[] = [];
    if (ends.length === 0) return levels;
    let count = Math.ceil(ends.length / EXTENT_BLOCK);
    let level: ExtentLevel = {
        low: new Float64Array(count),
        high: new Float64Array(count),
        minEnd: new Float64Array(count),
        maxEnd: new Float64Array(count)
    };
    for (let block = 0; block < count; block++) {
        let low = Infinity;
        let high = -Infinity;
        let minEnd = Infinity;
        let maxEnd = -Infinity;
        const last = Math.min(ends.length, (block + 1) * EXTENT_BLOCK);
        for (let i = block * EXTENT_BLOCK; i < last; i++) {
            low = Math.min(low, lows[i]!);
            high = Math.max(high, highs[i]!);
            minEnd = Math.min(minEnd, ends[i]!);
            maxEnd = Math.max(maxEnd, ends[i]!);
        }
        level.low[block] = low;
        level.high[block] = high;
        level.minEnd[block] = minEnd;
        level.maxEnd[block] = maxEnd;
    }
    levels.push(level);
    while (count > 1) {
        const below = level;
        count = Math.ceil(count / 2);
        level = {
            low: new Float64Array(count),
            high: new Float64Array(count),
            minEnd: new Float64Array(count),
            maxEnd: new Float64Array(count)
        };
        for (let j = 0; j < count; j++) {
            const a = 2 * j;
            const b = Math.min(a + 1, below.low.length - 1);
            level.low[j] = Math.min(below.low[a]!, below.low[b]!);
            level.high[j] = Math.max(below.high[a]!, below.high[b]!);
            level.minEnd[j] = Math.min(below.minEnd[a]!, below.minEnd[b]!);
            level.maxEnd[j] = Math.max(below.maxEnd[a]!, below.maxEnd[b]!);
        }
        levels.push(level);
    }
    return levels;
}

interface SceneAccumulators {
    markers: MarkerLaneBuilder;
    shapes: Record<SceneLayer, ShapeLaneBuilder>;
    bands: Record<SceneLayer, LaneBuilder<BandItem>>;
    polygons: Record<SceneLayer, PricedLaneBuilder<PolygonItem>>;
    polygonDashes: Record<SceneLayer, (readonly number[] | null)[]>;
    texts: PricedLaneBuilder<TextItem>;
    ribbons: RibbonLaneBuilder;
    labels: LabelEntry[];
}

function addItemToLane(acc: SceneAccumulators, item: SceneItem, order: number, start: number, end: number): void {
    switch (item.kind) {
        case 'marker':
            if (item.label) acc.labels.push({ priority: item.priority ?? 0, index: start, order, owner: acc.markers.items.length * 2 });
            acc.markers.addMarker(item, start);
            break;
        case 'text':
            acc.labels.push({ priority: item.priority ?? 0, index: start, order, owner: acc.texts.items.length * 2 + 1 });
            acc.texts.addPriced(item, start, end, item.at.price, item.at.price);
            break;
        case 'band':
            if (item.toIndex < item.fromIndex) throw new Error(`Band ${order} is reversed: ${item.fromIndex} to ${item.toIndex}`);
            acc.bands[item.layer ?? 'below'].add(item, start, end);
            break;
        case 'ribbon':
            acc.ribbons.addRibbon(item, start, end);
            break;
        case 'polygon': {
            let low = Infinity;
            let high = -Infinity;
            for (const point of item.points) {
                low = Math.min(low, point.price);
                high = Math.max(high, point.price);
            }
            const layer = item.layer ?? 'above';
            acc.polygons[layer].addPriced(item, start, end, low, high);
            acc.polygonDashes[layer].push(
                item.stroke === undefined ? null : resolveDash(item.dash, item.width ?? 1, `Scene item ${order} (polygon)`)
            );
            break;
        }
        default:
            acc.shapes[item.layer ?? 'above'].addShape(
                item,
                start,
                end,
                item.kind === 'segment' ? resolveDash(item.dash, item.width, `Scene item ${order} (segment)`) : null
            );
    }
}

/**
 * Sorts the items and splits them into lanes by kind and layer. Cost is one check of every item, one sort
 * of the items, one pass to split them, one numeric sort of the ends of the wider items, and one sort of
 * the labeled items by rank.
 *
 * Throws a specific error for anything it cannot draw: a non-finite number, a reversed band, an empty
 * polygon, a dash with a negative length or nothing drawn, empty text, a marker with nothing to show.
 */
export function buildScene(items: readonly SceneItem[], options: SceneOptions = {}): Scene {
    for (let i = 0; i < items.length; i++) assertSceneItem(items[i]!, i);
    const keepClear = readKeepClearBoxes(options.keepClear);
    const sorted = [...items].sort((a, b) => itemStart(a) - itemStart(b));
    const starts = new Float64Array(sorted.length);
    let maxSpan = 0;
    const acc: SceneAccumulators = {
        markers: new MarkerLaneBuilder(),
        shapes: { below: new ShapeLaneBuilder(), above: new ShapeLaneBuilder() },
        bands: { below: new LaneBuilder<BandItem>(), above: new LaneBuilder<BandItem>() },
        polygons: { below: new PricedLaneBuilder<PolygonItem>(), above: new PricedLaneBuilder<PolygonItem>() },
        polygonDashes: { below: [], above: [] },
        texts: new PricedLaneBuilder<TextItem>(),
        ribbons: new RibbonLaneBuilder(),
        labels: []
    };
    let hasIds = false;
    for (let i = 0; i < sorted.length; i++) {
        const item = sorted[i]!;
        if (item.id !== undefined) hasIds = true;
        const start = itemStart(item);
        const end = itemEnd(item);
        const open = item.kind === 'ribbon' && item.exit === undefined;
        if (!Number.isFinite(start) || (!Number.isFinite(end) && !open)) throw new Error(`Scene item ${i} has a non-finite bar index`);
        starts[i] = start;
        if (!open) maxSpan = Math.max(maxSpan, end - start);
        addItemToLane(acc, item, i, start, end);
    }
    acc.labels.sort((a, b) => b.priority - a.priority || b.index - a.index || b.order - a.order);
    const labelOwners = Uint32Array.from(acc.labels, (label) => label.owner);
    const markerRanks = new Int32Array(acc.markers.items.length).fill(-1);
    const textRanks = new Int32Array(acc.texts.items.length);
    for (let rank = 0; rank < labelOwners.length; rank++) {
        const owner = labelOwners[rank]!;
        (labelOwnerIsText(owner) ? textRanks : markerRanks)[labelOwnerPosition(owner)] = rank;
    }
    return {
        items: sorted,
        starts,
        maxSpan,
        markers: acc.markers.markerLane(markerRanks),
        shapes: { below: acc.shapes.below.shapeLane(), above: acc.shapes.above.shapeLane() },
        bands: { below: acc.bands.below.lane(), above: acc.bands.above.lane() },
        polygons: {
            below: { ...acc.polygons.below.pricedLane(), dashes: acc.polygonDashes.below },
            above: { ...acc.polygons.above.pricedLane(), dashes: acc.polygonDashes.above }
        },
        texts: { ...acc.texts.pricedLane(), ranks: textRanks },
        ribbons: acc.ribbons.ribbonLane(),
        labelOwners,
        hasIds,
        keepClear
    };
}

function assertRange(fromIndex: number, toIndex: number): void {
    if (!(toIndex >= fromIndex)) throw new Error(`Bar range is reversed: ${fromIndex} to ${toIndex}`);
}

/**
 * The items that can touch the bar range `[fromIndex, toIndex]`, found in O(log n).
 * Every item that touches the range is inside the result. A few that end just left of
 * it may be too, so a renderer still checks {@link itemEnd} for items wider than a point.
 * Works on a whole scene or on one of its lanes.
 */
export function sceneRange(scene: SortedSceneItems, fromIndex: number, toIndex: number): SceneRange {
    assertRange(fromIndex, toIndex);
    return {
        start: lowerBound(scene.starts, fromIndex - scene.maxSpan),
        end: upperBound(scene.starts, toIndex)
    };
}

/**
 * The positions of the ribbons that touch the bar range `[fromIndex, toIndex]`, in lane order (by where each starts),
 * into `out`, which is cleared first. Open ribbons run on to the right, so one that started left of the range is found
 * through `RibbonLane.open`; the rest by the range query. Cost is O(log n) plus the ribbons found and the open ones.
 */
export function ribbonsInView(lane: RibbonLane, fromIndex: number, toIndex: number, out: number[]): number[] {
    out.length = 0;
    const range = sceneRange(lane, fromIndex, toIndex);
    for (const position of lane.open) if (position < range.start) out.push(position);
    for (let i = range.start; i < range.end; i++) if (lane.ends[i]! >= fromIndex) out.push(i);
    return out;
}

/**
 * Where a ribbon's span ends, as a bar index: half a slot after its exit bar, or for an open ribbon half a slot after
 * the chart's last bar (`lastIndex`, never before its own entry bar), or past `toIndex` when the last bar is unknown.
 */
export function ribbonEnd(lane: RibbonLane, position: number, lastIndex: number | undefined, toIndex: number): number {
    const end = lane.ends[position]!;
    if (end !== Infinity) return end;
    const entry = lane.items[position]!.entry.index;
    return Math.max(entry, lastIndex ?? Math.ceil(toIndex)) + 0.5;
}

/**
 * How many items of a lane touch the bar range `[fromIndex, toIndex]`, in O(log n).
 * Every item that ends left of the range also starts at or before its right edge, so the answer
 * is the items starting at or before the right edge less those ending before the left edge.
 */
export function laneCount(lane: SceneLane<SceneItem>, fromIndex: number, toIndex: number): number {
    assertRange(fromIndex, toIndex);
    return upperBound(lane.starts, toIndex) - lowerBound(lane.sortedEnds, fromIndex);
}

const found: PriceExtent = { min: Infinity, max: -Infinity };

function visitExtent(lane: PricedLane<SceneItem>, level: number, entry: number, limit: number, fromIndex: number): void {
    const size = EXTENT_BLOCK * 2 ** level;
    const first = entry * size;
    if (first >= limit) return;
    const summary = lane.extentLevels[level]!;
    if (summary.maxEnd[entry]! < fromIndex) return;
    const last = Math.min(first + size, lane.ends.length);
    if (last <= limit && summary.minEnd[entry]! >= fromIndex) {
        found.min = Math.min(found.min, summary.low[entry]!);
        found.max = Math.max(found.max, summary.high[entry]!);
        return;
    }
    if (level === 0) {
        const stop = Math.min(last, limit);
        for (let i = first; i < stop; i++) {
            if (lane.ends[i]! < fromIndex) continue;
            found.min = Math.min(found.min, lane.lows[i]!);
            found.max = Math.max(found.max, lane.highs[i]!);
        }
        return;
    }
    visitExtent(lane, level - 1, 2 * entry, limit, fromIndex);
    visitExtent(lane, level - 1, 2 * entry + 1, limit, fromIndex);
}

function laneExtent(lane: PricedLane<SceneItem>, fromIndex: number, toIndex: number): void {
    const limit = upperBound(lane.starts, toIndex);
    if (limit === 0) return;
    visitExtent(lane, lane.extentLevels.length - 1, 0, limit, fromIndex);
}

/**
 * Lowest and highest price touched by the scene's markers, segments, rectangles, polygons, text and ribbons between two
 * bar indexes; false when there are none. Bands have no price and are ignored. So is anything placed in
 * pixels from a bar, such as a marker above a bar's high: the bars already bring that price, and the pixels
 * do not scale. A marker or label offset in pixels from a price counts at that price.
 *
 * An item that touches the range counts with its whole price span, so a sloped segment that only
 * crosses the range contributes both of its ends. `out` is left untouched when the result is false.
 *
 * Cost is O(log n) per lane for the items that start inside the range, however many there are, plus
 * O(log n) for each item that starts left of the range and reaches into it, because only summary
 * entries that hold such an item are opened.
 */
export function sceneExtent(scene: Scene, fromIndex: number, toIndex: number, out: PriceExtent): boolean {
    assertRange(fromIndex, toIndex);
    found.min = Infinity;
    found.max = -Infinity;
    laneExtent(scene.markers, fromIndex, toIndex);
    laneExtent(scene.shapes.below, fromIndex, toIndex);
    laneExtent(scene.shapes.above, fromIndex, toIndex);
    laneExtent(scene.polygons.below, fromIndex, toIndex);
    laneExtent(scene.polygons.above, fromIndex, toIndex);
    laneExtent(scene.texts, fromIndex, toIndex);
    laneExtent(scene.ribbons, fromIndex, toIndex);
    if (found.min > found.max) return false;
    out.min = found.min;
    out.max = found.max;
    return true;
}
