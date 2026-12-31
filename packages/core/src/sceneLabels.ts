import {
    BarReference,
    markerLabelGap,
    markerLabelPlacement,
    markerSizes,
    markerY,
    type MarkerSizes,
    type SceneGeometry
} from './markerPlacement';
import type { PriceExtent } from './barSeries';
import { clearOfBars, RibbonFlags } from './ribbonFlags';
import { labelOwnerIsText, labelOwnerPosition, sceneRange, type Scene, type TextItem } from './scene';
import {
    LABEL_GAP,
    SCENE_LABEL_PAD_X,
    LABEL_SPACING,
    labelHeight,
    labelLeft,
    labelTop,
    labelWidth,
    textWidthBound,
    type MeasureText,
    type SceneLabel,
    type TextPlacement
} from './sceneStyle';

/*
 * Which labels a frame shows, and where, so that no two overlap. Drawing and hit testing read the same result, so a
 * label is clickable exactly when it is drawn.
 *
 * Labels are taken best first (higher priority, then the later bar, then the later item) and each is kept unless it
 * comes within `LABEL_SPACING` of a label kept already, a trade ribbon's flag or a box in `Scene.keepClear`. A text
 * item tries its `fallbacks` in turn, and with `clearOfBars` also keeps off the bars it spans. Boxes are placed
 * relative to bar 0, so panning changes no overlap; a box that crosses the pane's edge is moved inside. Collisions are
 * judged on each text's widest possible width, so only kept labels are measured: O(k log k) for the k labels in view.
 */

/** Size of the cells of the grid that finds nearby boxes, in CSS pixels. */
const CELL_WIDTH = 64;
const CELL_HEIGHT = 32;

/** The label of an owner, its box's height, and how it is placed around its anchor. */
interface LabelPlace {
    label: SceneLabel;
    /** x of the anchor relative to bar 0, and y from the top of the pane, in CSS pixels; y is NaN when it cannot be placed. */
    x: number;
    y: number;
    radius: number;
    gap: number;
    placement: TextPlacement;
    /** Top of the box relative to the anchor. */
    top: number;
    height: number;
    /** x, relative to bar 0, the anchor may slide to along its price (`TextPlace.slideTo`); NaN for a fixed place. */
    slide: number;
}

/**
 * Where a scene's labels went in the last frame drawn, so a host can hit-test them and keep its own text clear of them.
 */
export class SceneLabels {
    /** Where the flags of the scene's trade ribbons went in the last frame, laid out by the renderer beside the labels. */
    readonly flags = new RibbonFlags();
    /** Labels kept by the last layout, best first. */
    count = 0;
    /** Labels that took part in the last layout. */
    candidates = 0;
    /** Labels whose width was asked for in the last layout. */
    measured = 0;
    /** The x of bar index 0 in the last layout; a box's left edge on screen is `x0 + lefts[k]`. */
    x0 = 0;
    /** `owners[k]` is the owner of kept label k, encoded as in `Scene.labelOwners`. */
    owners = new Uint32Array(0);
    /** Left edge relative to bar 0, top from the top of the pane, and size of each kept box, in CSS pixels. */
    lefts = new Float64Array(0);
    tops = new Float64Array(0);
    widths = new Float64Array(0);
    heights = new Float64Array(0);
    private ranks = new Int32Array(0);
    /** The boxes labels keep off without being labels: the flags of the frame's trade ribbons, relative to bar 0. */
    private obstacles = 0;
    private obstacleLefts = new Float64Array(0);
    private obstacleTops = new Float64Array(0);
    private obstacleWidths = new Float64Array(0);
    private obstacleHeights = new Float64Array(0);
    private readonly barExtent: PriceExtent = { min: 0, max: 0 };
    private cellHead = new Int32Array(0);
    private entryNext = new Int32Array(0);
    private entryBox = new Int32Array(0);
    private entries = 0;
    private columns = 0;
    private rows = 0;
    private paneLeft = 0;
    /** The scene of the last layout; null before the first. */
    private scene: Scene | null = null;
    private readonly bars = new BarReference();
    private readonly place: LabelPlace = {
        label: { text: '', color: '' },
        x: 0,
        y: 0,
        radius: 0,
        gap: 0,
        placement: 'right',
        top: 0,
        height: 0,
        slide: Number.NaN
    };

    /** The label of an owner encoded as in `Scene.labelOwners`. */
    static labelOf(scene: Scene, owner: number): SceneLabel {
        const position = labelOwnerPosition(owner);
        if (labelOwnerIsText(owner)) return scene.texts.items[position]!;
        const label = scene.markers.items[position]?.label;
        if (!label) throw new Error(`Label owner ${owner} names a marker without a label`);
        return label;
    }

    /** The id of an owner, or undefined when the item has none. */
    static idOf(scene: Scene, owner: number): string | undefined {
        const position = labelOwnerPosition(owner);
        return (labelOwnerIsText(owner) ? scene.texts.items[position] : scene.markers.items[position])?.id;
    }

    /** Lays out the labels of a frame over the visible bar range `[fromIndex, toIndex]`. */
    layout(
        scene: Scene,
        geometry: SceneGeometry,
        fromIndex: number,
        toIndex: number,
        maxMarkers: number,
        measure: MeasureText | undefined
    ): void {
        const { x0, slotWidth, height } = geometry;
        this.scene = scene;
        this.x0 = x0;
        this.count = 0;
        this.candidates = 0;
        this.measured = 0;
        this.obstacles = 0;
        const markerRange = sceneRange(scene.markers, fromIndex, toIndex);
        const textRange = sceneRange(scene.texts, fromIndex, toIndex);
        const markersShown = markerRange.end - markerRange.start <= maxMarkers;
        const textsShown = textRange.end - textRange.start <= maxMarkers;
        let candidates = 0;
        const capacity = (markersShown ? markerRange.end - markerRange.start : 0) + (textsShown ? textRange.end - textRange.start : 0);
        if (this.ranks.length < capacity) this.ranks = new Int32Array(Math.max(capacity, this.ranks.length * 2));
        const ranks = this.ranks;
        if (markersShown) {
            const labelRanks = scene.markers.labelRanks;
            for (let i = markerRange.start; i < markerRange.end; i++) {
                const rank = labelRanks[i]!;
                if (rank >= 0) ranks[candidates++] = rank;
            }
        }
        if (textsShown) for (let i = textRange.start; i < textRange.end; i++) ranks[candidates++] = scene.texts.ranks[i]!;
        this.candidates = candidates;
        if (candidates === 0) return;
        if (!measure) throw new Error('The scene has labels in view, but no way to measure text was given');
        ranks.subarray(0, candidates).sort();

        const paneLeft = fromIndex * slotWidth;
        const paneRight = toIndex * slotWidth;
        this.resetGrid(paneLeft, paneRight - paneLeft, height);
        this.addFlags(scene, geometry);
        this.addKeepClear(scene, geometry);
        this.bars.reset();
        // A marker's label sits beside the shape as drawn, so beside a grown one where markers grow.
        const sizes = markerSizes(scene.markers, slotWidth);
        const place = this.place;
        for (let c = 0; c < candidates; c++) {
            const owner = scene.labelOwners[ranks[c]!]!;
            const text = labelOwnerIsText(owner) ? scene.texts.items[labelOwnerPosition(owner)]! : null;
            const places = text ? 1 + (text.fallbacks?.length ?? 0) : 1;
            for (let p = 0; p < places; p++) {
                if (text) this.locateText(text, p, geometry, place);
                else this.locate(scene, geometry, sizes, owner, place);
                if (this.tryKeep(owner, place, geometry, paneLeft, paneRight, measure, text?.clearOfBars === true)) break;
            }
        }
    }

    /**
     * Keeps an owner's label at the place located, unless its anchor is outside the pane or its box is not free there.
     * A box that crosses an edge is moved inside first. Returns whether it was kept.
     */
    private tryKeep(
        owner: number,
        place: LabelPlace,
        geometry: SceneGeometry,
        paneLeft: number,
        paneRight: number,
        measure: MeasureText,
        keepOffBars: boolean
    ): boolean {
        const { y, label } = place;
        const { height } = geometry;
        if (!(y >= 0 && y <= height)) return false;
        // A sliding place may move its anchor from where it is toward `slide`, within the pane.
        const sliding = !Number.isNaN(place.slide);
        const near = sliding ? Math.max(paneLeft, Math.min(paneRight, place.x)) : place.x;
        if (!(near >= paneLeft && near <= paneRight)) return false;
        const size = label.size ?? 'medium';
        const weight = label.weight ?? 'regular';
        const boxHeight = place.height;
        const top = Math.max(0, Math.min(height - boxHeight, y + place.top));
        // The widest the text can be stands in for its width until the label is known to be kept, so
        // labels that lose are never measured and the answer does not depend on what has been measured.
        const bound = labelWidth(textWidthBound(label.text, measure.advance(size, weight)));
        if (sliding) {
            const far = Math.max(paneLeft, Math.min(paneRight, place.slide));
            const offset = labelLeft(place.placement, place.radius, place.gap, bound);
            const anchor = this.freeAnchor({ near, far, offset, top, width: bound, height: boxHeight }, paneLeft, paneRight);
            if (anchor === null) return false;
            place.x = anchor;
        }
        const boundLeft = this.boxLeft(place, bound, paneLeft, paneRight);
        if (this.collides(boundLeft, top, bound, boxHeight)) return false;
        if (keepOffBars && !this.clearOfBars(geometry, boundLeft, top, bound, boxHeight)) return false;
        this.measured++;
        const width = labelWidth(measure.width(label.text, size, weight));
        if (width > paneRight - paneLeft) return false;
        const left = this.boxLeft(place, width, paneLeft, paneRight);
        // A string wider than its bound (characters wider than the font's widest measured one) is checked again.
        if (width > bound) {
            if (this.collides(left, top, width, boxHeight)) return false;
            if (keepOffBars && !this.clearOfBars(geometry, left, top, width, boxHeight)) return false;
        }
        this.keep(owner, left, top, width, boxHeight);
        return true;
    }

    /**
     * The anchor x from `near` toward `far` nearest `near` at which a box `offset` from it, `width` by `height` at `top`
     * (moved inside the pane as every box is), touches no box kept or entered before; null when every one does. The
     * boxes in its band each forbid an open run of lefts; the free lefts nearest are the ends of those runs.
     */
    private freeAnchor(
        box: { near: number; far: number; offset: number; top: number; width: number; height: number },
        paneLeft: number,
        paneRight: number
    ): number | null {
        const { near, far, offset, top, width, height } = box;
        const inside = (anchor: number): number => Math.max(paneLeft, Math.min(paneRight - width, anchor + offset));
        const low = Math.min(inside(near), inside(far));
        const high = Math.max(inside(near), inside(far));
        const wanted = inside(near);
        const runs: number[] = [];
        const forbid = (left: number, otherTop: number, otherWidth: number, otherHeight: number): void => {
            if (!(top < otherTop + otherHeight + LABEL_SPACING && otherTop < top + height + LABEL_SPACING)) return;
            runs.push(left - width - LABEL_SPACING, left + otherWidth + LABEL_SPACING);
        };
        for (let k = 0; k < this.count; k++) forbid(this.lefts[k]!, this.tops[k]!, this.widths[k]!, this.heights[k]!);
        for (let o = 0; o < this.obstacles; o++) {
            forbid(this.obstacleLefts[o]!, this.obstacleTops[o]!, this.obstacleWidths[o]!, this.obstacleHeights[o]!);
        }
        let best: number | null = null;
        const consider = (left: number): void => {
            if (left < low || left > high) return;
            for (let r = 0; r < runs.length; r += 2) if (left > runs[r]! && left < runs[r + 1]!) return;
            if (best === null || Math.abs(left - wanted) < Math.abs(best - wanted)) best = left;
        };
        consider(wanted);
        consider(low);
        consider(high);
        for (const edge of runs) consider(edge);
        // Back from the box's left to its anchor, whose box is then this left once moved inside the pane.
        return best === null ? null : best - offset;
    }

    /** Whether a box, its left relative to bar 0, keeps `LABEL_SPACING` off the bars drawn in the slots it spans. */
    private clearOfBars(geometry: SceneGeometry, left: number, top: number, width: number, height: number): boolean {
        const x = geometry.x0 + left;
        return clearOfBars(
            geometry,
            this.barExtent,
            x - LABEL_SPACING,
            x + width + LABEL_SPACING,
            top - LABEL_SPACING,
            top + height + LABEL_SPACING
        );
    }

    /** Enters the flags laid out for this scene and geometry as boxes every label keeps off. */
    private addFlags(scene: Scene, geometry: SceneGeometry): void {
        const flags = this.flags;
        if (flags.count === 0 || !flags.laidOutFor(scene, geometry)) return;
        for (let k = 0; k < flags.count; k++) {
            this.addObstacle(
                flags.lefts[k]! - geometry.x0,
                flags.tops[k]!,
                flags.rights[k]! - flags.lefts[k]!,
                flags.bottoms[k]! - flags.tops[k]!
            );
        }
    }

    /** Enters the boxes the scene keeps clear as boxes every label keeps off, relative to bar 0 as the rest are. */
    private addKeepClear(scene: Scene, geometry: SceneGeometry): void {
        for (const box of scene.keepClear) {
            this.addObstacle(box.left - geometry.x0, box.top, box.right - box.left, box.bottom - box.top);
        }
    }

    /** Enters a box no label may come near: its left relative to bar 0. */
    private addObstacle(left: number, top: number, width: number, height: number): void {
        if (this.obstacles === this.obstacleLefts.length) {
            const size = Math.max(16, this.obstacleLefts.length * 2);
            this.obstacleLefts = grow(this.obstacleLefts, new Float64Array(size));
            this.obstacleTops = grow(this.obstacleTops, new Float64Array(size));
            this.obstacleWidths = grow(this.obstacleWidths, new Float64Array(size));
            this.obstacleHeights = grow(this.obstacleHeights, new Float64Array(size));
        }
        const o = this.obstacles++;
        this.obstacleLefts[o] = left;
        this.obstacleTops[o] = top;
        this.obstacleWidths[o] = width;
        this.obstacleHeights[o] = height;
        // An obstacle is entered as box -1 - o, so it is never mistaken for a kept label.
        this.enter(-1 - o, left, top, width, height);
    }

    /** Left edge of a box `width` wide placed about its anchor, moved inside the pane if it would cross an edge. */
    private boxLeft(place: LabelPlace, width: number, paneLeft: number, paneRight: number): number {
        return Math.max(paneLeft, Math.min(paneRight - width, place.x + labelLeft(place.placement, place.radius, place.gap, width)));
    }

    /** The best kept label whose box is within `tolerance` CSS pixels of a point on screen, or -1. */
    find(x: number, y: number, tolerance: number): number {
        return this.nearest(x, y, tolerance, false);
    }

    /**
     * The id of the best kept label with an id whose box is within `tolerance` CSS pixels of a point on screen,
     * or undefined when there is none. Labels never overlap, so best first is also topmost where two are in reach.
     */
    idAt(x: number, y: number, tolerance: number): string | undefined {
        const k = this.nearest(x, y, tolerance, true);
        return k < 0 ? undefined : SceneLabels.idOf(this.laidOut(), this.owners[k]!);
    }

    /** The scene of the last layout. Throws before any layout, when there is nothing to answer from. */
    laidOut(): Scene {
        if (!this.scene) throw new Error('These labels have not been laid out for any scene yet');
        return this.scene;
    }

    /**
     * The lowest k among kept boxes within reach of a point, found through the grid the layout built: only the
     * cells the reach covers are visited, so the cost follows the labels near the point, not those in view.
     */
    private nearest(x: number, y: number, tolerance: number, withId: boolean): number {
        if (this.count === 0) return -1;
        const relative = x - this.x0;
        const scene = withId ? this.laidOut() : null;
        let best = -1;
        const lastColumn = this.column(relative + tolerance);
        const lastRow = this.row(y + tolerance);
        for (let row = this.row(y - tolerance); row <= lastRow; row++) {
            for (let column = this.column(relative - tolerance); column <= lastColumn; column++) {
                for (let entry = this.cellHead[row * this.columns + column]!; entry >= 0; entry = this.entryNext[entry]!) {
                    const k = this.entryBox[entry]!;
                    // A flag is not a label: hit testing finds flags from their own layout.
                    if (k < 0 || (best >= 0 && k >= best)) continue;
                    const left = this.lefts[k]!;
                    const top = this.tops[k]!;
                    if (
                        relative < left - tolerance ||
                        relative > left + this.widths[k]! + tolerance ||
                        y < top - tolerance ||
                        y > top + this.heights[k]! + tolerance
                    ) {
                        continue;
                    }
                    if (scene && SceneLabels.idOf(scene, this.owners[k]!) === undefined) continue;
                    best = k;
                }
            }
        }
        return best;
    }

    /** Where a text item's label goes in its place `p`: 0 its own, then each of its fallbacks. */
    private locateText(item: TextItem, p: number, geometry: SceneGeometry, out: LabelPlace): void {
        const fallback = p === 0 ? null : item.fallbacks![p - 1]!;
        const at = fallback?.at ?? item.at;
        const placement = fallback ? fallback.placement : (item.placement ?? 'right');
        const gap = placement === 'center' ? 0 : (item.gap ?? LABEL_GAP);
        out.label = item;
        out.x = at.index * geometry.slotWidth;
        out.y = geometry.priceToY(at.price);
        out.radius = 0;
        out.gap = gap;
        out.placement = placement;
        out.height = labelHeight(item.size ?? 'medium');
        out.top = labelTop(placement, 0, gap, out.height);
        out.slide = fallback?.slideTo === undefined ? Number.NaN : fallback.slideTo * geometry.slotWidth;
    }

    /** Where a marker's label goes, before its width is known; `sizes` are the markers' at the geometry's slot width. */
    private locate(scene: Scene, geometry: SceneGeometry, sizes: MarkerSizes, owner: number, out: LabelPlace): void {
        const position = labelOwnerPosition(owner);
        const lane = scene.markers;
        const item = lane.items[position]!;
        const label = item.label;
        if (!label) throw new Error(`Label owner ${owner} names a marker without a label`);
        out.label = label;
        out.x = lane.starts[position]! * geometry.slotWidth;
        const radius = sizes.radii[position]!;
        out.y = markerY(lane, position, geometry, this.bars, sizes);
        out.radius = radius;
        out.gap = markerLabelGap(radius);
        out.placement = markerLabelPlacement(item, lane.anchors[position]!);
        out.height = labelHeight(label.size ?? 'medium');
        out.top = sizes.labelTops[position]!;
        out.slide = Number.NaN;
    }

    private resetGrid(paneLeft: number, width: number, height: number): void {
        this.paneLeft = paneLeft;
        this.columns = Math.max(1, Math.ceil(width / CELL_WIDTH) + 1);
        this.rows = Math.max(1, Math.ceil(height / CELL_HEIGHT) + 1);
        const cells = this.columns * this.rows;
        if (this.cellHead.length < cells) this.cellHead = new Int32Array(cells);
        this.cellHead.fill(-1, 0, cells);
        this.entries = 0;
    }

    private column(x: number): number {
        return Math.max(0, Math.min(this.columns - 1, Math.floor((x - this.paneLeft) / CELL_WIDTH)));
    }

    private row(y: number): number {
        return Math.max(0, Math.min(this.rows - 1, Math.floor(y / CELL_HEIGHT)));
    }

    private collides(left: number, top: number, width: number, height: number): boolean {
        const right = left + width;
        const bottom = top + height;
        const lastColumn = this.column(right);
        const lastRow = this.row(bottom);
        for (let row = this.row(top); row <= lastRow; row++) {
            for (let column = this.column(left); column <= lastColumn; column++) {
                for (let entry = this.cellHead[row * this.columns + column]!; entry >= 0; entry = this.entryNext[entry]!) {
                    const k = this.entryBox[entry]!;
                    const obstacle = k < 0 ? -1 - k : -1;
                    const otherLeft = obstacle >= 0 ? this.obstacleLefts[obstacle]! : this.lefts[k]!;
                    const otherTop = obstacle >= 0 ? this.obstacleTops[obstacle]! : this.tops[k]!;
                    const otherWidth = obstacle >= 0 ? this.obstacleWidths[obstacle]! : this.widths[k]!;
                    const otherHeight = obstacle >= 0 ? this.obstacleHeights[obstacle]! : this.heights[k]!;
                    if (
                        left < otherLeft + otherWidth + LABEL_SPACING &&
                        otherLeft < right + LABEL_SPACING &&
                        top < otherTop + otherHeight + LABEL_SPACING &&
                        otherTop < bottom + LABEL_SPACING
                    ) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private keep(owner: number, left: number, top: number, width: number, height: number): void {
        const k = this.count++;
        if (this.owners.length < this.count) {
            const size = Math.max(16, this.count * 2);
            this.owners = grow(this.owners, new Uint32Array(size));
            this.lefts = grow(this.lefts, new Float64Array(size));
            this.tops = grow(this.tops, new Float64Array(size));
            this.widths = grow(this.widths, new Float64Array(size));
            this.heights = grow(this.heights, new Float64Array(size));
        }
        this.owners[k] = owner;
        this.lefts[k] = left;
        this.tops[k] = top;
        this.widths[k] = width;
        this.heights[k] = height;
        this.enter(k, left, top, width, height);
    }

    /** Enters box `k` in every cell within the spacing of it, so a query need only look at the cells it covers. */
    private enter(k: number, left: number, top: number, width: number, height: number): void {
        const lastColumn = this.column(left + width + LABEL_SPACING);
        const lastRow = this.row(top + height + LABEL_SPACING);
        for (let row = this.row(top - LABEL_SPACING); row <= lastRow; row++) {
            for (let column = this.column(left - LABEL_SPACING); column <= lastColumn; column++) {
                const entry = this.entries++;
                if (this.entryNext.length < this.entries) {
                    const size = Math.max(64, this.entries * 2);
                    this.entryNext = grow(this.entryNext, new Int32Array(size));
                    this.entryBox = grow(this.entryBox, new Int32Array(size));
                }
                const cell = row * this.columns + column;
                this.entryNext[entry] = this.cellHead[cell]!;
                this.entryBox[entry] = k;
                this.cellHead[cell] = entry;
            }
        }
    }
}

function grow<T extends Uint32Array | Int32Array | Float64Array>(from: T, to: T): T {
    to.set(from);
    return to;
}

/** Where a label's text starts inside its box. */
export const labelTextLeft = (boxLeft: number): number => boxLeft + SCENE_LABEL_PAD_X;
