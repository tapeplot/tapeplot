import type { MarkerGrowth, MarkerSizes } from './markerPlacement';
import type { DashStyle, SceneLabel, TextPlacement } from './sceneStyle';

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
