import type { PriceExtent } from './barSeries';
import type { SceneGeometry } from './markerPlacement';
import { laneCount, ribbonsInView, type RibbonLane, type Scene } from './scene';
import type { MeasureText } from './sceneStyle';

/*
 * Where the flags of a scene's trade ribbons go in a frame, so that no two cover one another; drawing and hit testing
 * read the same result. An entry flag hangs from its ribbon's left edge and an exit flag from its right, under the line
 * or over it by the trade's side. Flags are taken best first (the later exit first, an exit before its entry; an open
 * trade counts as exiting last) and each goes to the first free place inside the pane: its own side clear of the bars,
 * the other side clear of them, then either side over the bars. A flag with no free place is left out. Flags are laid
 * out only while at most `MAX_FLAGGED_RIBBONS` ribbons are in view, which bounds the O(k²) cost.
 */

/** The most ribbons in view for which flags are laid out. */
export const MAX_FLAGGED_RIBBONS = 120;

/** The sizes of a flag, in CSS pixels, as the renderer draws them. */
export interface RibbonFlagSizes {
    /** Height of the flag's body. */
    height: number;
    /** How far the notch reaches from the body to its point, which is one pixel from the mast. */
    notch: number;
    /** Space either side of the text inside the body. */
    padding: number;
    /** Distance from the line to the near edge of the body. */
    offset: number;
}

/** Two flags closer than this, in CSS pixels, count as covering one another. */
const FLAG_SPACING = 2;

/** Which flag of a ribbon. */
type RibbonEnd = 'entry' | 'exit';

/**
 * Where the flags of a scene's trade ribbons went in the last frame drawn (`SceneLabels.flags`), so a host can hit-test them.
 */
export class RibbonFlags {
    /** Flags kept by the last layout, best first. */
    count = 0;
    /** The ribbon of each kept flag, as its position in `Scene.ribbons`. */
    ribbons = new Uint32Array(0);
    /** 1 for an exit flag, 0 for an entry flag. */
    exits = new Uint8Array(0);
    /** The mast's x and the line's y, and the body's box (the notch included), in CSS pixels from the pane's top-left corner. */
    masts = new Float64Array(0);
    lines = new Float64Array(0);
    lefts = new Float64Array(0);
    rights = new Float64Array(0);
    tops = new Float64Array(0);
    bottoms = new Float64Array(0);
    /** 1 where the flag reaches right from its mast, -1 where it reaches left. */
    directions = new Int8Array(0);
    /** The width of each kept flag's text. */
    textWidths = new Float64Array(0);
    /** The scene of the last layout; null before the first. */
    private scene: Scene | null = null;
    /** Where bar 0 was, how far apart the bars were and how tall the pane was in the last layout. */
    private x0 = Number.NaN;
    private slotWidth = Number.NaN;
    private height = Number.NaN;
    private readonly extent: PriceExtent = { min: 0, max: 0 };
    /** The ribbons in view, kept between frames so a layout allocates nothing once it has grown. */
    private readonly shown: number[] = [];

    /** The scene the flags were last laid out for. */
    laidOut(): Scene | null {
        return this.scene;
    }

    /**
     * Whether the last layout was of this scene with bar 0, the slot width and the pane's height of `geometry`, so its
     * boxes stand where a frame with that geometry draws them.
     */
    laidOutFor(scene: Scene, geometry: SceneGeometry): boolean {
        return this.scene === scene && this.x0 === geometry.x0 && this.slotWidth === geometry.slotWidth && this.height === geometry.height;
    }

    /** Lays out the flags of the ribbons in view for a frame; see the rule above. */
    layout(scene: Scene, geometry: SceneGeometry, fromIndex: number, toIndex: number, measure: MeasureText, sizes: RibbonFlagSizes): void {
        this.scene = scene;
        this.x0 = geometry.x0;
        this.slotWidth = geometry.slotWidth;
        this.height = geometry.height;
        this.count = 0;
        const lane = scene.ribbons;
        if (lane.items.length === 0) return;
        const inView = laneCount(lane, fromIndex, toIndex);
        if (inView === 0 || inView > MAX_FLAGGED_RIBBONS) return;
        const shown = ribbonsInView(lane, fromIndex, toIndex, this.shown);
        // The later exit first, an open trade's (whose end is Infinity) before any; of two exits on one bar, the later ribbon.
        shown.sort((a, b) => lane.ends[b]! - lane.ends[a]! || b - a);
        this.reserve(shown.length * 2);
        for (const position of shown) {
            this.place(lane, position, 'exit', geometry, measure, sizes);
            this.place(lane, position, 'entry', geometry, measure, sizes);
        }
    }

    /** The id of the ribbon whose flag is under a point, or undefined when no flag with an id is there. */
    idAt(x: number, y: number, tolerance: number): string | undefined {
        const scene = this.scene;
        if (!scene) return undefined;
        // Flags never cover one another, so the first under the point is the only one.
        for (let k = 0; k < this.count; k++) {
            if (x < this.lefts[k]! - tolerance || x > this.rights[k]! + tolerance) continue;
            const mastTop = Math.min(this.lines[k]!, this.tops[k]!);
            const mastBottom = Math.max(this.lines[k]!, this.bottoms[k]!);
            const onBody = y >= this.tops[k]! - tolerance && y <= this.bottoms[k]! + tolerance;
            const onMast = Math.abs(x - this.masts[k]!) <= tolerance && y >= mastTop - tolerance && y <= mastBottom + tolerance;
            if (onBody || onMast) {
                const id = scene.ribbons.items[this.ribbons[k]!]!.id;
                if (id !== undefined) return id;
            }
        }
        return undefined;
    }

    private reserve(size: number): void {
        if (this.ribbons.length >= size) return;
        this.ribbons = new Uint32Array(size);
        this.exits = new Uint8Array(size);
        this.masts = new Float64Array(size);
        this.lines = new Float64Array(size);
        this.lefts = new Float64Array(size);
        this.rights = new Float64Array(size);
        this.tops = new Float64Array(size);
        this.bottoms = new Float64Array(size);
        this.directions = new Int8Array(size);
        this.textWidths = new Float64Array(size);
    }

    private place(
        lane: RibbonLane,
        position: number,
        end: RibbonEnd,
        geometry: SceneGeometry,
        measure: MeasureText,
        sizes: RibbonFlagSizes
    ): void {
        const ribbon = lane.items[position]!;
        const flag = end === 'exit' ? ribbon.exitFlag : ribbon.entryFlag;
        const point = end === 'exit' ? ribbon.exit : ribbon.entry;
        if (!flag || !point) return;
        const { x0, slotWidth, priceToY, height } = geometry;
        const width = geometry.width ?? Infinity;
        const mast = x0 + (end === 'exit' ? point.index + 0.5 : point.index - 0.5) * slotWidth;
        const line = priceToY(point.price);
        if (!(mast >= 0 && mast <= width && line >= 0 && line <= height)) return;
        const textWidth = measure.width(flag.text, 'medium', 'medium');
        const reach = 1 + sizes.notch + textWidth + 2 * sizes.padding;
        // Into the ribbon: right from the entry, left from the exit; out of it where that would cross the pane's edge.
        let direction = end === 'entry' ? 1 : -1;
        if ((direction === 1 && mast + reach > width) || (direction === -1 && mast - reach < 0)) direction = -direction;
        const left = direction === 1 ? mast : mast - reach;
        const right = left + reach;
        const own = (end === 'entry') === (ribbon.side === 'long') ? 'below' : 'above';
        const other = own === 'below' ? 'above' : 'below';
        const topOn = (side: 'above' | 'below'): number => (side === 'below' ? line + sizes.offset : line - sizes.offset - sizes.height);
        const fits = (top: number): boolean => top >= 0 && top + sizes.height <= height && this.free(left, right, top, top + sizes.height);
        let chosen: number | null = null;
        for (const top of [topOn(own), topOn(other)]) {
            if (fits(top) && clearOfBars(geometry, this.extent, left, right, top, top + sizes.height)) {
                chosen = top;
                break;
            }
        }
        if (chosen === null) {
            for (const top of [topOn(own), topOn(other)]) {
                if (fits(top)) {
                    chosen = top;
                    break;
                }
            }
        }
        if (chosen === null) return;
        const k = this.count++;
        this.ribbons[k] = position;
        this.exits[k] = end === 'exit' ? 1 : 0;
        this.masts[k] = mast;
        this.lines[k] = line;
        this.lefts[k] = left;
        this.rights[k] = right;
        this.tops[k] = chosen;
        this.bottoms[k] = chosen + sizes.height;
        this.directions[k] = direction;
        this.textWidths[k] = textWidth;
    }

    /** Whether a box keeps `FLAG_SPACING` from every flag kept so far. */
    private free(left: number, right: number, top: number, bottom: number): boolean {
        for (let k = 0; k < this.count; k++) {
            if (
                left < this.rights[k]! + FLAG_SPACING &&
                right > this.lefts[k]! - FLAG_SPACING &&
                top < this.bottoms[k]! + FLAG_SPACING &&
                bottom > this.tops[k]! - FLAG_SPACING
            )
                return false;
        }
        return true;
    }
}

/**
 * Whether a box, in CSS pixels from the pane's top-left corner, keeps off the highs and lows of the bars whose slots it
 * spans; true in a pane without bars. `extent` is scratch space. Reads only the bars the geometry draws.
 */
export function clearOfBars(
    geometry: SceneGeometry,
    extent: PriceExtent,
    left: number,
    right: number,
    top: number,
    bottom: number
): boolean {
    const { barExtent, x0, slotWidth, priceToY } = geometry;
    if (!barExtent) return true;
    const first = Math.ceil((left - x0) / slotWidth - 0.5);
    const last = Math.floor((right - x0) / slotWidth + 0.5);
    if (last < first || !barExtent(first, last, extent)) return true;
    const high = priceToY(extent.max);
    const low = priceToY(extent.min);
    return bottom < Math.min(high, low) || top > Math.max(high, low);
}
