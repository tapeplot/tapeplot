import { laneCount, sceneRange, type ShapeItem, type ShapeLane } from './scene';

/*
 * Level of detail for rectangles and segments, like `markerColumns`: once more shapes are in view than a renderer can
 * draw one by one, those narrower than a CSS pixel are merged into one mark per pixel column and style. A shape
 * belongs to the column that holds its center, counted from bar 0, so panning never moves a shape between columns.
 *
 * A column of fills is drawn once, from the lowest to the highest price its shapes touch, at the style's own opacity:
 * the exact renderer fills all shapes of a style as one path, so overlaps of one style never darken there either.
 */

/** Receives one merged column. `style` indexes the lane's styles; `column` counts CSS pixels from bar index 0. */
export type ShapeColumnSink = (style: number, column: number, low: number, high: number, count: number) => void;

/** Receives a shape to draw one by one, with the position of its style in the lane's styles. */
export type ExactShapeSink = (item: ShapeItem, style: number) => void;

/** Whether a shape from `startIndex` to `endIndex` is narrower than one CSS pixel, and so may be merged. */
export const isNarrowShape = (startIndex: number, endIndex: number, slotWidth: number): boolean => (endIndex - startIndex) * slotWidth < 1;

/** The column, in CSS pixels from the x of bar index 0, that holds the center of a shape. */
export const shapeColumn = (startIndex: number, endIndex: number, slotWidth: number): number =>
    Math.floor((startIndex + endIndex) * 0.5 * slotWidth);

/**
 * Per style, a window of two columns: the column where the latest shape starts and the one after it.
 * A narrow shape's center is in one of those two, and shapes arrive in order of start, so once the
 * window moves right the columns it leaves are final and can be handed on. Memory is a few numbers
 * per style in view, whatever the pane width or the number of shapes.
 */
const STRIDE = 7;
const BASE = 0;
const LOW = 1;
const HIGH = 2;
const COUNT = 3;
/** Offset from one cell of the window to the next. */
const CELL = 3;

/**
 * Splits the shapes of one lane that are in view into those drawn exactly and those merged into
 * columns. Keep one per renderer: it reuses its buffers from frame to frame, so once warm it allocates nothing.
 */
export class ShapeColumns {
    /** Shapes that touched the range in the last {@link split}. */
    inView = 0;
    /** Of those, the ones handed to the exact sink. */
    exact = 0;
    /** Of those, the ones folded into columns. */
    merged = 0;
    /** Columns handed to the column sink. */
    columns = 0;

    /** Style to slot, or -1 when the style has no open window. */
    private slotOf = new Int32Array(0);
    private styleOf = new Int32Array(0);
    private state = new Float64Array(0);
    private slots = 0;

    /**
     * Visits the shapes of `lane` that touch `[fromIndex, toIndex]`. When no more than `maxShapes` of them
     * are in view, every one goes to `exact` in scene order, exactly as an unmerged renderer would draw them.
     * Otherwise shapes narrower than one CSS pixel go to `column`, merged, and the rest to `exact`.
     *
     * Deciding costs O(log n). Merging costs O(1) per shape in view, read from typed arrays without
     * touching the item objects, and hands on at most one column per style and pixel of the range.
     */
    split(
        lane: ShapeLane,
        fromIndex: number,
        toIndex: number,
        slotWidth: number,
        maxShapes: number,
        exact: ExactShapeSink,
        column: ShapeColumnSink
    ): void {
        if (!(slotWidth > 0) || !Number.isFinite(slotWidth)) throw new Error(`Slot width must be positive and finite, got ${slotWidth}`);
        if (!(maxShapes >= 0)) throw new Error(`maxShapes must be zero or more, got ${maxShapes}`);
        this.inView = laneCount(lane, fromIndex, toIndex);
        this.exact = 0;
        this.merged = 0;
        this.columns = 0;
        const range = sceneRange(lane, fromIndex, toIndex);
        const { items, ends, styleIds } = lane;

        if (this.inView <= maxShapes) {
            for (let i = range.start; i < range.end; i++) {
                if (ends[i]! < fromIndex) continue;
                exact(items[i]!, styleIds[i]!);
            }
            this.exact = this.inView;
            return;
        }

        this.release();
        if (this.slotOf.length < lane.styles.length) this.slotOf = new Int32Array(lane.styles.length).fill(-1);
        const { starts, lows, highs } = lane;
        const slotOf = this.slotOf;
        // The hot loop works on locals; `state` is read again only when opening a window has grown it.
        let state = this.state;
        let merged = 0;
        for (let i = range.start; i < range.end; i++) {
            const end = ends[i]!;
            if (end < fromIndex) continue;
            const start = starts[i]!;
            const style = styleIds[i]!;
            if ((end - start) * slotWidth >= 1) {
                exact(items[i]!, style);
                this.exact++;
                continue;
            }
            const startColumn = Math.floor(start * slotWidth);
            let slot = slotOf[style]!;
            if (slot < 0) {
                slot = this.open(style, startColumn);
                state = this.state;
            }
            const at = slot * STRIDE;
            const base = state[at + BASE]!;
            if (startColumn > base) this.advance(slot, base, startColumn, column);
            const offset = shapeColumn(start, end, slotWidth) - Math.max(base, startColumn);
            if (offset !== 0 && offset !== 1) {
                throw new Error(
                    `Shape from bar ${start} to ${end} falls outside its merge window; shapes must be narrow and in order of start`
                );
            }
            const cell = at + offset * CELL;
            const low = lows[i]!;
            const high = highs[i]!;
            if (low < state[cell + LOW]!) state[cell + LOW] = low;
            if (high > state[cell + HIGH]!) state[cell + HIGH] = high;
            state[cell + COUNT] = state[cell + COUNT]! + 1;
            merged++;
        }
        this.merged = merged;
        for (let slot = 0; slot < this.slots; slot++) {
            this.flush(slot, 0, column);
            this.flush(slot, 1, column);
        }
        this.release();
    }

    /** Moves a window right so it starts at `startColumn`, handing on the columns it leaves. */
    private advance(slot: number, base: number, startColumn: number, sink: ShapeColumnSink): void {
        const at = slot * STRIDE;
        const state = this.state;
        this.flush(slot, 0, sink);
        if (startColumn === base + 1) {
            state[at + LOW] = state[at + CELL + LOW]!;
            state[at + HIGH] = state[at + CELL + HIGH]!;
            state[at + COUNT] = state[at + CELL + COUNT]!;
            this.clear(at + CELL);
        } else {
            this.flush(slot, 1, sink);
        }
        state[at + BASE] = startColumn;
    }

    private open(style: number, startColumn: number): number {
        const slot = this.slots++;
        if (this.state.length < this.slots * STRIDE) {
            const state = new Float64Array(Math.max(16, this.slots * 2) * STRIDE);
            state.set(this.state);
            this.state = state;
            const styleOf = new Int32Array(Math.max(16, this.slots * 2));
            styleOf.set(this.styleOf);
            this.styleOf = styleOf;
        }
        this.slotOf[style] = slot;
        this.styleOf[slot] = style;
        const at = slot * STRIDE;
        this.state[at + BASE] = startColumn;
        this.clear(at);
        this.clear(at + CELL);
        return slot;
    }

    private flush(slot: number, cell: number, sink: ShapeColumnSink): void {
        const at = slot * STRIDE + cell * CELL;
        const state = this.state;
        const count = state[at + COUNT]!;
        if (count === 0) return;
        sink(this.styleOf[slot]!, state[slot * STRIDE + BASE]! + cell, state[at + LOW]!, state[at + HIGH]!, count);
        this.columns++;
        this.clear(at);
    }

    private clear(cell: number): void {
        this.state[cell + LOW] = Infinity;
        this.state[cell + HIGH] = -Infinity;
        this.state[cell + COUNT] = 0;
    }

    /** Closes every window, including any left open by a sink that threw. */
    private release(): void {
        for (let slot = 0; slot < this.slots; slot++) this.slotOf[this.styleOf[slot]!] = -1;
        this.slots = 0;
    }
}
