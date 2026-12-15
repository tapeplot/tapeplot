import type { PriceExtent } from './barSeries';
import { MarkerGrowth, anchorCode, isBarAnchor, layOutStacks, type MarkerSizes } from './markerPlacement';
import { lowerBound, upperBound } from './search';
import { assertLabel, isTextPlacement, resolveDash, type DashStyle, type SceneLabel, type TextPlacement } from './sceneStyle';

/**
 * The scene is everything Tapeplot draws itself: markers, labels, trade ribbons, levels, zones.
 * It is renderer-neutral. Items are positioned in data space (bar index and price) and
 * carry resolved colors, so any renderer that can turn an index into x and a price into y
 * can draw them. Any item may carry an `id`, which is what hit testing reports.
 */

/** A position in data space. `index` is a bar index and may be fractional. */
export interface ScenePoint {
    index: number;
    price: number;
}

/** The shapes a marker is drawn as. */
export type MarkerShape = 'circle' | 'square' | 'triangleUp' | 'triangleDown' | 'arrowUp' | 'arrowDown';

/** Which way a stack of markers grows from what it is anchored to. */
export type MarkerSide = 'above' | 'below';

/**
 * A marker at a price. Without `side` it is centered on the price. With a side it
 * sits `gap` CSS pixels above or below the price, and markers on the same bar, side and price stack
 * outward: what a line chart uses for a value the host gives.
 */
export interface PriceAnchor extends ScenePoint {
    side?: MarkerSide;
    /** CSS pixels between this marker and what is inward of it. Defaults to `MARKER_GAP`. Ignored without `side`. */
    gap?: number;
}

/**
 * A marker on a bar: `gap` CSS pixels above its high, below its low, or centered between the two. Markers
 * on the same bar and side stack outward in the order given, nearest the bar first. The marker's price is
 * the bar's, so it plays no part in fitting the price scale.
 */
export interface BarAnchor {
    /** A whole bar index. */
    index: number;
    bar: 'above' | 'below' | 'inside';
    /** CSS pixels between this marker and what is inward of it. Defaults to `MARKER_GAP`. */
    gap?: number;
}

/** Where a marker is: at a price on a bar, or above or below a bar. */
export type MarkerAnchor = PriceAnchor | BarAnchor;

/** A marker: a shape at a bar, with an optional label, stacked with the other markers at the same place. */
export interface MarkerItem {
    kind: 'marker';
    id?: string;
    at: MarkerAnchor;
    shape: MarkerShape;
    /** Radius in CSS pixels: half the width and height of the shape. Zero for a marker that is only its label. */
    radius: number;
    /**
     * The largest radius the marker grows to as bars are drawn wider apart, in CSS pixels. Without it, or equal
     * to `radius`, the marker keeps its size. With it, the marker is drawn at `MARKER_GROWTH` (0.35) times the
     * slot width, kept between `radius` and `maxRadius`, so it stays inside its bar's slot: no smaller than
     * `radius` on bars packed close together and no larger than `maxRadius` on a few wide bars. Its stack,
     * its label and hit testing follow the size it is drawn at. Must be finite and at least `radius`; ignored
     * by a marker whose radius is zero, which stays only its label.
     */
    maxRadius?: number;
    fill: string;
    label?: SceneLabel;
    /** When labels collide the higher priority is kept. Defaults to 0. */
    priority?: number;
}

/** Whether a shape is drawn under the bars or over them. Markers and text are always drawn over them. */
export type SceneLayer = 'below' | 'above';

/** A straight line between two points of a pane. */
export interface SegmentItem {
    kind: 'segment';
    id?: string;
    from: ScenePoint;
    to: ScenePoint;
    stroke: string;
    /** Line width in CSS pixels. */
    width: number;
    /** Defaults to solid. */
    dash?: DashStyle | readonly number[];
    /** Defaults to `above`. */
    layer?: SceneLayer;
}

/** A filled rectangle between two points of a pane, such as a zone. */
export interface RectItem {
    kind: 'rect';
    id?: string;
    from: ScenePoint;
    to: ScenePoint;
    fill: string;
    /** Defaults to `above`. */
    layer?: SceneLayer;
}

/** A shape that spans the whole height of the pane between two bar indexes, such as session shading. */
export interface BandItem {
    kind: 'band';
    id?: string;
    /** Left and right edges as bar indexes; may be fractional (a session starts at index - 0.5). */
    fromIndex: number;
    toIndex: number;
    fill: string;
    /** Defaults to `below`. */
    layer?: SceneLayer;
}

/** A filled shape through any number of points, such as a projected wedge, with an optional outline. */
export interface PolygonItem {
    kind: 'polygon';
    id?: string;
    /** At least three. The last joins the first. */
    points: readonly ScenePoint[];
    fill: string;
    /** Color of the outline; none when absent. */
    stroke?: string;
    /** Outline width in CSS pixels. Defaults to 1. */
    width?: number;
    dash?: DashStyle | readonly number[];
    /** Defaults to `above`. */
    layer?: SceneLayer;
}

/** Another place a text item may go: an anchor (the item's own when absent) and a placement about it. */
export interface TextPlace {
    at?: ScenePoint;
    placement: TextPlacement;
    /**
     * A bar index to slide toward: the anchor may move along its price from `at` to here, and the label takes the free
     * position nearest `at`, as a level's name finds room anywhere along its line. None by default: the place is fixed.
     */
    slideTo?: number;
}

/**
 * A free-standing label at a bar index and price, such as the name at the end of a level. Drawn over the bars.
 *
 * Where it goes is decided with every other label of the frame (see `SceneLabels`): its own place first, then each of
 * `fallbacks` in order, and it takes the first that covers no label kept before it and no flag of a trade ribbon (and,
 * with `clearOfBars`, no bar). With none free it is left out.
 */
export interface TextItem extends SceneLabel {
    kind: 'text';
    id?: string;
    at: ScenePoint;
    /** When labels collide the higher priority is kept. Defaults to 0. */
    priority?: number;
    /** Places tried in order when its own is taken. None by default: a label whose place is taken is left out. */
    fallbacks?: readonly TextPlace[];
    /**
     * CSS pixels between the anchor and the box, for a label beside something drawn at its anchor, such as a marker.
     * Defaults to `LABEL_GAP`; a centered label has none.
     */
    gap?: number;
    /**
     * Keeps the box off the bars as drawn: a place whose box comes within reach of the highs and lows of the bars whose
     * slots it spans is taken, as a trade ribbon's flag keeps off them. Defaults to false.
     */
    clearOfBars?: boolean;
}

/** A flag on a trade ribbon: its text, the fill of the flag and its mast, and the color of the text. */
export interface RibbonFlag {
    text: string;
    fill: string;
    ink: string;
}

/**
 * A trade as a ribbon: its span tinted from the slot of the entry bar to the slot of the exit bar, the full height of
 * the pane, under the bars; a hairline at the entry price and one at the exit price across the span; and a flag at
 * each end on a mast at the ribbon's edge, pointing at it, laid out so flags never cover one another (see
 * `RibbonFlags`). The entry and exit bars are whole bar indexes. The two prices count towards auto-fit.
 *
 * A trade still open has no `exit`: its span runs from the entry bar's slot through the slot of the chart's last bar,
 * following new bars as they come, with the entry's hairline across it and the entry flag; it has no exit hairline,
 * no exit flag and no mast at its right edge, and only the entry price counts towards auto-fit.
 */
export interface RibbonItem {
    kind: 'ribbon';
    id?: string;
    entry: ScenePoint;
    /** Where the trade closed; absent while it is open. */
    exit?: ScenePoint;
    /** Which way the trade was: a long trade's entry flag goes under its line and its exit flag over, a short one's the other way, where there is room. */
    side: 'long' | 'short';
    /** The tint of the span. Usually translucent. */
    fill: string;
    /** The color of the hairlines at the entry and exit prices. */
    line: string;
    entryFlag?: RibbonFlag;
    exitFlag?: RibbonFlag;
}

/** Anything a scene draws on a pane: `buildScene` takes a list of them. */
export type SceneItem = MarkerItem | SegmentItem | RectItem | BandItem | PolygonItem | TextItem | RibbonItem;

/** The items that are anchored at two prices and two bar indexes. */
export type ShapeItem = RectItem | SegmentItem;

/** Items sorted by the bar index where each starts, so a range query is a binary search. */
export interface SortedSceneItems<T extends SceneItem = SceneItem> {
    /** Sorted by the index where each item starts. */
    readonly items: readonly T[];
    /** `starts[i]` is the lowest bar index item `i` touches. */
    readonly starts: Float64Array;
    /** The widest item, in bars. Bounds how far left of a range an item can start and still reach it. */
    readonly maxSpan: number;
}

/**
 * The items of one kind and layer, kept apart so a frame visits only what the pass it is drawing needs,
 * with their positions held in typed arrays so the hot loops do not chase item objects.
 */
export interface SceneLane<T extends SceneItem> extends SortedSceneItems<T> {
    /** `ends[i]` is the highest bar index item `i` touches. */
    readonly ends: Float64Array;
    /** Every end in ascending order, so the items touching a range can be counted in O(log n). */
    readonly sortedEnds: Float64Array;
}

/** One level of the summary that answers {@link sceneExtent}: entry `j` covers `EXTENT_BLOCK * 2^level` items. */
export interface ExtentLevel {
    readonly low: Float64Array;
    readonly high: Float64Array;
    readonly minEnd: Float64Array;
    readonly maxEnd: Float64Array;
}

/**
 * A lane whose items have prices: markers, rectangles, segments, polygons and text. An item placed in pixels
 * from a bar has no price of its own: its low is Infinity and its high -Infinity, so it adds nothing to an extent.
 */
export interface PricedLane<T extends SceneItem> extends SceneLane<T> {
    /** `lows[i]` and `highs[i]` are the lowest and highest price item `i` touches. */
    readonly lows: Float64Array;
    readonly highs: Float64Array;
    /** Level 0 summarizes blocks of `EXTENT_BLOCK` items; each level above halves the count, up to one entry. */
    readonly extentLevels: readonly ExtentLevel[];
}

/** What a merged column of shapes is drawn with: a fill for rectangles, a stroke, width and dash for segments. */
export interface ShapeStyle {
    readonly kind: ShapeItem['kind'];
    readonly color: string;
    /** Line width in CSS pixels; zero for rectangles. */
    readonly width: number;
    /** On and off lengths in CSS pixels, or null for a solid line and for rectangles. */
    readonly dash: readonly number[] | null;
    /** Groups shapes that share one path: the fill of a rectangle, or the stroke, width and dash of a segment. */
    readonly key: string;
}

/**
 * The markers, with their sizes as given: `radii`, `offsets`, `labelTops` and `maxRadius` are those of each
 * marker at its own `radius`. Read the sizes a frame draws through `markerSizes`, which gives markers that grow
 * with the slot width the size they have grown to.
 */
export interface MarkerLane extends PricedLane<MarkerItem>, MarkerSizes {
    /** Every fill the markers use, in the order first met. */
    readonly fills: readonly string[];
    /** `fillIds[i]` is the position of item `i`'s fill in `fills`. */
    readonly fillIds: Uint32Array;
    /** `fillPositions[f]` lists, in order, the positions of the markers whose fill is `fills[f]`. */
    readonly fillPositions: readonly Uint32Array[];
    /** The anchor code of each marker (`ANCHOR_*` in `markerPlacement`). */
    readonly anchors: Uint8Array;
    /** The price a marker is anchored to, or NaN for a marker on a bar. */
    readonly prices: Float64Array;
    /** Each marker's place in `Scene.labelOwners`, or -1 when it has no label. */
    readonly labelRanks: Int32Array;
    /** The largest radius each marker grows to: its `maxRadius`, or its radius when it keeps its size or is only a label. */
    readonly maxRadii: Float64Array;
    /** @internal The markers that grow with the slot width, laid out again as it changes; null when none do. */
    readonly growth: MarkerGrowth | null;
}

/** A scene's rectangles and segments with their styles, laid out for drawing (`Scene.shapes`). */
export interface ShapeLane extends PricedLane<ShapeItem> {
    readonly styles: readonly ShapeStyle[];
    /** `styleIds[i]` is the position of item `i`'s style in `styles`. */
    readonly styleIds: Uint32Array;
}

/** A scene's polygons with their outline dashes, laid out for drawing (`Scene.polygons`). */
export interface PolygonLane extends PricedLane<PolygonItem> {
    /** The outline's dash in CSS pixels, or null for a solid outline or none. */
    readonly dashes: readonly (readonly number[] | null)[];
}

/**
 * The trade ribbons. An open ribbon has no end of its own, so its end in `ends` is Infinity and it is left out of
 * `maxSpan`; `open` lists where the open ones are, so a range query finds those that start left of the range with
 * `ribbonsInView`.
 */
export interface RibbonLane extends PricedLane<RibbonItem> {
    /** The positions of the open ribbons in the lane, ascending. */
    readonly open: Uint32Array;
}

/** A scene's text items, laid out for drawing (`Scene.texts`). */
export interface TextLane extends PricedLane<TextItem> {
    /** Each item's place in `Scene.labelOwners`. */
    readonly ranks: Int32Array;
}

/** Items sorted for fast range queries. Build one with {@link buildScene}. */
export interface Scene extends SortedSceneItems {
    readonly markers: MarkerLane;
    /** Rectangles and segments, by the layer they are drawn in. */
    readonly shapes: Readonly<Record<SceneLayer, ShapeLane>>;
    readonly bands: Readonly<Record<SceneLayer, SceneLane<BandItem>>>;
    readonly polygons: Readonly<Record<SceneLayer, PolygonLane>>;
    /** Text items. They have no layer: all text is drawn last, over everything else. */
    readonly texts: TextLane;
    /** Trade ribbons: their tints are drawn in the `below` pass, their hairlines and flags in the `above` pass. */
    readonly ribbons: RibbonLane;
    /**
     * Every labeled marker and text item, best first, by the rule that decides which of two colliding labels
     * is kept: higher priority, then the later bar, then the later item. Entry `r` names the owner of rank `r`
     * as its position in its lane times two, plus one for a text item. Worked out once here, so a frame only
     * sorts small integers.
     */
    readonly labelOwners: Uint32Array;
    /** Whether any item has an id, so a viewport can skip hit testing a scene where nothing can be named. */
    readonly hasIds: boolean;
    /** Boxes of the pane its labels keep off, as they keep off a ribbon's flag (`SceneOptions.keepClear`). */
    readonly keepClear: readonly SceneBox[];
}

/** A box in a pane, in CSS pixels from the pane's top-left corner. */
export interface SceneBox {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** Whether two boxes have the same edges. */
export const sameBox = (a: SceneBox, b: SceneBox): boolean =>
    a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;

/** Whether two lists hold boxes with the same edges in the same order. */
export const sameBoxes = (a: readonly SceneBox[], b: readonly SceneBox[]): boolean =>
    a.length === b.length && a.every((box, k) => sameBox(box, b[k]!));

/** Options of `buildScene`. */
export interface SceneOptions {
    /**
     * Boxes of the pane no label is placed over, fixed in the pane rather than to bars: what a host draws over the pane
     * itself, such as a title chip or a note. A label whose places all touch one is left out, as one with no free place
     * is. None by default.
     */
    readonly keepClear?: readonly SceneBox[];
}

/** Decodes an entry of `Scene.labelOwners`. */
export const labelOwnerIsText = (owner: number): boolean => (owner & 1) === 1;
export const labelOwnerPosition = (owner: number): number => owner >>> 1;

/** A half-open range of positions in `Scene.items`, or in the items of a lane. */
export interface SceneRange {
    start: number;
    end: number;
}

/** Items per entry of the lowest summary level. Small enough to scan, large enough to keep the summary to a few percent of the lane. */
export const EXTENT_BLOCK = 32;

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

/** Collects one lane while {@link buildScene} walks the sorted items. */
class LaneBuilder<T extends SceneItem> {
    readonly items: T[] = [];
    readonly starts: number[] = [];
    readonly ends: number[] = [];
    maxSpan = 0;

    add(item: T, start: number, end: number): void {
        this.items.push(item);
        this.starts.push(start);
        this.ends.push(end);
        // An item open to the right is found apart from the span (see `RibbonLane`), so it would make every query a scan.
        if (end !== Infinity && end - start > this.maxSpan) this.maxSpan = end - start;
    }

    lane(): SceneLane<T> {
        const starts = Float64Array.from(this.starts);
        const ends = Float64Array.from(this.ends);
        return { items: this.items, starts, ends, sortedEnds: ends.slice().sort(), maxSpan: this.maxSpan };
    }
}

/** Labeled items waiting for their ranks, which are known only once every one has been seen. */
interface LabelEntry {
    priority: number;
    index: number;
    /** Position in the sorted items, so that of two otherwise equal labels the later one wins. */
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

    /**
     * A marker is a point, so its ends are its starts, already sorted. A marker at a price has that price as
     * its low and high; while there are no markers on bars the lows and highs share one array.
     */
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
        // A marker that is only its label never grows, so its largest radius is its radius of zero.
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
        // A solid segment's key has no dash pattern, so solid segments of one color and width share a path.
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

/** Collects a lane whose items carry a price range, for polygons, text and ribbons. */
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

/** Collects the ribbon lane, noting where the open ribbons are. */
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

/** Builds the pyramid of block summaries over a lane, bottom level first. */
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
            // A lone last entry has no partner; it summarizes itself.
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

/** Throws for a text item's gap or other places that cannot be used. */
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

/** Throws a specific error for anything in an item the scene cannot draw. Run before sorting, so `i` is the caller's position. */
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

function assertItem(item: SceneItem, i: number): void {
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
            if (!Array.isArray(item.points) || item.points.length === 0) throw new Error(`${where} has no points`);
            if (item.points.length < 3) throw new Error(`${where} has ${item.points.length} points; a polygon needs at least three`);
            for (const point of item.points) {
                if (!Number.isFinite(point.index)) throw new Error(`${where} has a non-finite bar index`);
                assertPrice(point.price, where);
            }
            if (item.width !== undefined && !(Number.isFinite(item.width) && item.width > 0)) {
                throw new Error(`${where} has an outline width of ${item.width}; it must be finite and positive`);
            }
            break;
        default:
            if (!Number.isFinite(item.from.price) || !Number.isFinite(item.to.price)) throw new Error(`${where} has a non-finite price`);
            if (item.kind === 'segment' && item.dash !== undefined && !(Number.isFinite(item.width) && item.width > 0)) {
                throw new Error(`${where} is dashed with a width of ${item.width}; it must be finite and positive`);
            }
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
    for (let i = 0; i < items.length; i++) assertItem(items[i]!, i);
    const keepClear = (options.keepClear ?? []).map((box, k): SceneBox => {
        const { left, top, right, bottom } = box;
        if (![left, top, right, bottom].every(Number.isFinite) || right < left || bottom < top) {
            throw new Error(`Keep-clear box ${k} needs finite edges, right of left and below top, got ${JSON.stringify(box)}`);
        }
        return { left, top, right, bottom };
    });
    const sorted = [...items].sort((a, b) => itemStart(a) - itemStart(b));
    const starts = new Float64Array(sorted.length);
    let maxSpan = 0;
    const markers = new MarkerLaneBuilder();
    const shapes = { below: new ShapeLaneBuilder(), above: new ShapeLaneBuilder() };
    const bands = { below: new LaneBuilder<BandItem>(), above: new LaneBuilder<BandItem>() };
    const polygons = { below: new PricedLaneBuilder<PolygonItem>(), above: new PricedLaneBuilder<PolygonItem>() };
    const polygonDashes: Record<SceneLayer, (readonly number[] | null)[]> = { below: [], above: [] };
    const texts = new PricedLaneBuilder<TextItem>();
    const ribbons = new RibbonLaneBuilder();
    const labels: LabelEntry[] = [];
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
        switch (item.kind) {
            case 'marker':
                if (item.label) labels.push({ priority: item.priority ?? 0, index: start, order: i, owner: markers.items.length * 2 });
                markers.addMarker(item, start);
                break;
            case 'text':
                labels.push({ priority: item.priority ?? 0, index: start, order: i, owner: texts.items.length * 2 + 1 });
                texts.addPriced(item, start, end, item.at.price, item.at.price);
                break;
            case 'band':
                if (item.toIndex < item.fromIndex) throw new Error(`Band ${i} is reversed: ${item.fromIndex} to ${item.toIndex}`);
                bands[item.layer ?? 'below'].add(item, start, end);
                break;
            case 'ribbon':
                ribbons.addRibbon(item, start, end);
                break;
            case 'polygon': {
                let low = Infinity;
                let high = -Infinity;
                for (const point of item.points) {
                    low = Math.min(low, point.price);
                    high = Math.max(high, point.price);
                }
                const layer = item.layer ?? 'above';
                polygons[layer].addPriced(item, start, end, low, high);
                polygonDashes[layer].push(
                    item.stroke === undefined ? null : resolveDash(item.dash, item.width ?? 1, `Scene item ${i} (polygon)`)
                );
                break;
            }
            default:
                shapes[item.layer ?? 'above'].addShape(
                    item,
                    start,
                    end,
                    item.kind === 'segment' ? resolveDash(item.dash, item.width, `Scene item ${i} (segment)`) : null
                );
        }
    }
    labels.sort((a, b) => b.priority - a.priority || b.index - a.index || b.order - a.order);
    const labelOwners = Uint32Array.from(labels, (label) => label.owner);
    const markerRanks = new Int32Array(markers.items.length).fill(-1);
    const textRanks = new Int32Array(texts.items.length);
    for (let rank = 0; rank < labelOwners.length; rank++) {
        const owner = labelOwners[rank]!;
        (labelOwnerIsText(owner) ? textRanks : markerRanks)[labelOwnerPosition(owner)] = rank;
    }
    return {
        items: sorted,
        starts,
        maxSpan,
        markers: markers.markerLane(markerRanks),
        shapes: { below: shapes.below.shapeLane(), above: shapes.above.shapeLane() },
        bands: { below: bands.below.lane(), above: bands.above.lane() },
        polygons: {
            below: { ...polygons.below.pricedLane(), dashes: polygonDashes.below },
            above: { ...polygons.above.pricedLane(), dashes: polygonDashes.above }
        },
        texts: { ...texts.pricedLane(), ranks: textRanks },
        ribbons: ribbons.ribbonLane(),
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

/** Running result of {@link sceneExtent}, kept outside the call so a frame allocates nothing. */
const found: PriceExtent = { min: Infinity, max: -Infinity };

/**
 * Folds into `found` the prices of the items among the first `limit` of a lane that end at or after
 * `fromIndex`. A summary entry is taken whole when all its items qualify and skipped when none do,
 * so only entries that mix the two are opened.
 */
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
