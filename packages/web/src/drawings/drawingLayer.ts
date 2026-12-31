import {
    AnchoredVwap,
    MEASURE_ID,
    anchorSlot,
    PREVIEW_ID,
    RegressionFit,
    drawingGeometry,
    drawingTextBox,
    hitTestDrawings,
    indexToX,
    layOutDrawingLabels,
    locatePoint,
    paneLabel,
    priceChangeText,
    scaleToPrice,
    scaleToYFunction,
    slotOpenTime,
    xToIndex,
    type GeometryInput,
    type PaneBox
} from '@tapeplot/core/internal';
import type {
    BarSeries,
    DrawingHit,
    DrawingOf,
    DrawingPane,
    DrawingPriceChip,
    DrawingSpace,
    DrawingTimeChip,
    DrawnDrawing,
    InteractionEvent,
    MeasureText,
    PaneContents,
    PointerKind,
    TimeView,
    UnixSeconds
} from '@tapeplot/core';
import type { ChartPoint, GestureHandlers, KeyModifiers, PointerDetails } from '../renderer/gestures';
import type { MagnifierSpot } from '../renderer/magnifier';
import type { ChartTheme } from '../theme/tokens';
import { ChartDrawings, type DrawingBox, type DrawingView } from './chartDrawings';
import type { FrameDrawings, PaneDrawings } from './drawDrawings';
import { drawingLook } from './drawingLook';

/** What the drawing layer reads of the viewport, and nothing more. */
export interface DrawingLayerHost {
    view(): TimeView | null;
    /** Brings the scales up to date; false before there are slots. */
    settle(): boolean;
    paneWidth(): number;
    /** The panes in display order and their chart coordinates. */
    panes(): readonly PaneContents[];
    boxes(): readonly PaneBox[];
    /** The open time of every slot, oldest first. */
    times(): ArrayLike<number>;
    candles(): BarSeries | null;
    intervalSeconds: number;
    /** A time as the crosshair's time chip writes it. */
    timeText(time: UnixSeconds): string;
    theme(): ChartTheme;
    measure(): MeasureText;
    /** The rows the last-price tag takes beside the price pane, in the pane's CSS pixels; null where there is none. */
    lastPriceBand(height: number): { top: number; bottom: number } | null;
    /** The drawings changed something on screen or the cursor. */
    changed(): void;
}

const NO_KEYS: KeyModifiers = { shift: false, alt: false, ctrl: false, meta: false };

/** The last bar's values a frame's drawings read, so a frame knows when they changed. */
interface BarsKey {
    revision: number;
    length: number;
    close: number;
    high: number;
    low: number;
    volume: number;
}

/** A frame remembers the scale and location it drew, even if the pane moves or is removed before the next frame. */
interface DrawnPane {
    owner: PaneContents;
    box: PaneBox;
    scale: PaneContents['scale'];
    options: PaneContents['options'];
    hittable: DrawnDrawing[];
}

/** Older price-only hosts can omit the address. A lower pane needs an explicit id. */
function address(pane: PaneContents, index: number): DrawingPane | null {
    return pane.drawingPane ?? (index === 0 ? 'price' : null);
}

interface LocalPoint extends ChartPoint {
    index: number;
}

/** Running sums kept from frame to frame by drawing id, and let go once a frame no longer reads them. */
class SumsById<T> {
    private readonly kept = new Map<string, T>();
    private readonly seen = new Set<string>();

    /** A drawing's sums, made the first time they are read. */
    read(id: string, make: () => T): T {
        this.seen.add(id);
        const known = this.kept.get(id);
        if (known !== undefined) return known;
        const made = make();
        this.kept.set(id, made);
        return made;
    }

    /** Lets go of what was not read since the last call. */
    dropUnread(): void {
        for (const id of this.kept.keys()) if (!this.seen.has(id)) this.kept.delete(id);
        this.seen.clear();
    }

    clear(): void {
        this.kept.clear();
        this.seen.clear();
    }
}

/**
 * Puts a chart's drawings on their panes, builds each frame's drawings from the editor's and the pane's coordinates,
 * finds what is under the pointer in what the latest frame drew, and hands the chart's gestures and keys to the
 * editor before the chart's own handlers, which get only what the drawings did not take.
 *
 * A frame whose view, scale, bars, theme and drawings are all as the last one's reuses its drawings whole, so a
 * crosshair moving over many drawings costs nothing more.
 */
export class DrawingLayer implements DrawingView {
    readonly drawings: ChartDrawings;
    private readonly host: DrawingLayerHost;
    private readonly order: DrawnDrawing[] = [];
    private frameDrawings: FrameDrawings | null = null;
    /** What the latest frame's drawings were built from. */
    private key: {
        view: TimeView;
        width: number;
        panes: DrawnPane[];
        document: ChartDrawings['document'];
        revision: number;
        theme: ChartTheme;
        bars: BarsKey | null;
        bandTop: number;
        bandBottom: number;
    } | null = null;
    /** The running sums of the anchored VWAPs and regression channels in view, by drawing id. */
    private readonly vwaps = new SumsById<AnchoredVwap>();
    private readonly regressions = new SumsById<RegressionFit>();
    /** Whether the drawings took the drag under way. */
    private dragging = false;
    /** A drag stays in its original coordinate system, even if the pointer leaves the pane. */
    private capture: { owner: PaneContents; index: number; top: number } | null = null;
    private finger: { at: LocalPoint; modifiers: KeyModifiers } | null = null;

    constructor(host: DrawingLayerHost, drawings: ChartDrawings) {
        this.host = host;
        this.drawings = drawings;
        drawings.attachView(this);
        drawings.onViewChange(() => host.changed());
    }

    /** The cursor the drawings ask for, or null to leave it to the chart. */
    get cursor(): string | null {
        return this.drawings.cursor;
    }

    private paneIndex(id: DrawingPane): number {
        return this.host.panes().findIndex((pane, index) => address(pane, index) === id);
    }

    /** Keys and toolbar actions use the selected drawing's pane, independently of where the pointer is. */
    space(pane: DrawingPane = this.drawings.selectedDrawing?.pane ?? 'price'): DrawingSpace | null {
        return this.paneSpace(this.paneIndex(pane));
    }

    private paneSpace(index: number): DrawingSpace | null {
        const { host } = this;
        if (!host.settle()) return null;
        const view = host.view();
        const box = host.boxes()[index];
        return view && box ? this.projection(index, view, box.height) : null;
    }

    /** During painting the layout has already settled once for the whole stack. */
    private projection(index: number, view: TimeView, height: number): DrawingSpace | null {
        const { host } = this;
        const pane = host.panes()[index]!;
        const id = address(pane, index);
        if (!id) return null;
        const { scale } = pane;
        const times = host.times();
        if (!scale || !(height > 0) || times.length === 0) return null;
        const width = host.paneWidth();
        const interval = host.intervalSeconds;
        const candles = id === 'price' ? host.candles() : null;
        return {
            pane: id,
            width,
            height,
            slotWidth: view.slotWidth,
            fromSlot: view.from,
            toSlot: view.from + width / view.slotWidth,
            intervalSeconds: interval,
            priceDecimals: pane.options.decimals,
            slotX: (slot) => indexToX(view, slot),
            xToSlot: (x) => xToIndex(view, x),
            priceY: scaleToYFunction(scale, height),
            yToPrice: (y) => (Number.isFinite(y) ? scaleToPrice(scale, height, y) : Number.NaN),
            anchorSlot: (anchor, drawnInterval) => anchorSlot(anchor.time, drawnInterval, interval, times),
            slotTime: (slot) => slotOpenTime(slot, interval, times),
            bar: (slot) =>
                candles && slot >= 0 && slot < candles.length
                    ? { open: candles.open[slot]!, high: candles.high[slot]!, low: candles.low[slot]!, close: candles.close[slot]! }
                    : null
        };
    }

    private hasVisibleDrawings(): boolean {
        const { gesture } = this.drawings.state;
        const preview =
            gesture.kind === 'measuring' || (gesture.kind === 'placing' && (gesture.points.length > 0 || gesture.preview !== null));
        return preview || (this.drawings.document.drawings.length > 0 && !this.drawings.switches.hideAll);
    }

    private matchesCachedKey(input: {
        view: TimeView;
        width: number;
        panes: readonly PaneContents[];
        boxes: readonly PaneBox[];
        theme: ChartTheme;
        candles: BarSeries | null;
        bandTop: number;
        bandBottom: number;
    }): boolean {
        const key = this.key;
        return (
            key !== null &&
            key.view.from === input.view.from &&
            key.view.slotWidth === input.view.slotWidth &&
            key.width === input.width &&
            samePanes(key.panes, input.panes, input.boxes) &&
            key.revision === this.drawings.revision &&
            key.theme === input.theme &&
            sameBars(key.bars, input.candles) &&
            Object.is(key.bandTop, input.bandTop) &&
            Object.is(key.bandBottom, input.bandBottom)
        );
    }

    private clearComposed(): void {
        if (!this.key) return;
        this.key = null;
        this.frameDrawings = null;
        this.vwaps.clear();
        this.regressions.clear();
        this.order.length = 0;
    }

    /** The drawings of the frame about to be drawn; null when there are none to draw. */
    compose(settledBoxes?: readonly PaneBox[]): FrameDrawings | null {
        const { host, drawings } = this;
        const view = this.hasVisibleDrawings() && (settledBoxes || host.settle()) ? host.view() : null;
        if (!view) {
            this.clearComposed();
            return null;
        }
        const panes = host.panes();
        const boxes = settledBoxes ?? host.boxes();
        const theme = host.theme();
        const candles = host.candles();
        const width = host.paneWidth();
        const band = host.lastPriceBand(boxes[0]!.height);
        const bandTop = band ? band.top : Number.NaN;
        const bandBottom = band ? band.bottom : Number.NaN;
        if (this.matchesCachedKey({ view, width, panes, boxes, theme, candles, bandTop, bandBottom })) {
            return this.frameDrawings;
        }
        this.reconcilePanes();
        const snapshots: DrawnPane[] = panes.map((owner, index) => ({
            owner,
            box: { ...boxes[index]! },
            scale: owner.scale ? { ...owner.scale } : null,
            options: owner.options,
            hittable: []
        }));
        this.key = {
            view: { ...view },
            width,
            panes: snapshots,
            document: drawings.document,
            revision: drawings.revision,
            theme,
            bars: candles && candles.length > 0 ? barsKey(candles) : null,
            bandTop,
            bandBottom
        };
        const layers: PaneDrawings[] = [];
        for (const [index, snapshot] of snapshots.entries()) {
            if (!address(snapshot.owner, index)) continue;
            const layer = this.build(index, snapshot, view, index === 0 ? band : null);
            if (layer) layers.push(layer);
        }
        this.vwaps.dropUnread();
        this.regressions.dropUnread();
        this.frameDrawings = layers.length > 1 ? { ...layers[0]!, additionalPanes: layers.slice(1) } : (layers[0] ?? null);
        return this.frameDrawings;
    }

    private build(
        index: number,
        snapshot: DrawnPane,
        view: TimeView,
        lastPriceBand: { top: number; bottom: number } | null
    ): PaneDrawings | null {
        const { drawings, host } = this;
        const space = this.projection(index, view, snapshot.box.height);
        if (!space) return null;
        const shown = drawings.shownDrawings(space);
        if (shown.length === 0) return null;
        const pane = snapshot.owner;
        const scale = pane.scale;
        if (!scale) return null;
        const candles = index === 0 ? host.candles() : null;
        const drawn: DrawnDrawing[] = [];
        const input: GeometryInput = {
            projection: space,
            text: {
                price: (value) => paneLabel(scale, value, pane.options),
                change: (from, to) => priceChangeText(from, to, pane.options),
                time: (time) => host.timeText(time),
                measure: host.measure()
            },
            look: drawingLook(host.theme()),
            sources: {
                bars: candles,
                lastSlot: host.times().length - 1,
                vwap: (drawing, anchorBar) => this.vwap(drawing, anchorBar, candles),
                regression: (drawing, from, to) => this.regression(drawing, from, to, candles, scale.mode === 'log'),
                lastPriceBand
            }
        };
        const { state } = drawings;
        const dragged = state.gesture.kind === 'dragging' ? state.gesture.id : null;
        const hot = state.hot && dragged === null ? state.hot.id : null;
        const selection = drawings.selection;
        let selected: DrawnDrawing | null = null;
        for (const drawing of shown) {
            const placing = drawing.id === PREVIEW_ID;
            const picture = drawingGeometry(drawing, input, { hot: hot === drawing.id, selected: placing || selection === drawing.id });
            if (!picture) continue;
            drawn.push(picture);
            if (!placing && drawing.id !== MEASURE_ID) snapshot.hittable.push(picture);
            if (drawing.id === selection) selected = picture;
        }
        // Labels are kept clear of each other: the selected drawing's first, then from the top of the drawing order down.
        const order = this.order;
        order.length = 0;
        if (selected) order.push(selected);
        for (let i = drawn.length - 1; i >= 0; i--) if (drawn[i] !== selected) order.push(drawn[i]!);
        layOutDrawingLabels(order);
        const priceChips: DrawingPriceChip[] = [];
        const timeChips: DrawingTimeChip[] = [];
        for (const picture of drawn) {
            if (picture.priceChip) priceChips.push(picture.priceChip);
            if (picture.timeChip) timeChips.push(picture.timeChip);
        }
        return { pane: index, drawn, priceChips, timeChips };
    }

    private vwap(drawing: DrawingOf<'anchoredVwap'>, anchorBar: number, candles: BarSeries | null): AnchoredVwap | null {
        if (!candles) return null;
        const vwap = this.vwaps.read(drawing.id, () => new AnchoredVwap(anchorBar));
        vwap.setAnchor(anchorBar);
        vwap.sync(candles);
        return vwap;
    }

    private regression(
        drawing: DrawingOf<'regressionChannel'>,
        from: number,
        to: number,
        candles: BarSeries | null,
        log: boolean
    ): RegressionFit | null {
        if (!candles) return null;
        const fit = this.regressions.read(drawing.id, () => new RegressionFit());
        fit.sync(candles, from, to, log);
        return fit;
    }

    /** Only inspect pictures in this pane, with the same owner it had when last drawn. */
    hit(x: number, y: number, pointer: PointerKind, index = 0): DrawingHit | null {
        const pane = this.key?.panes[index];
        if (!pane || pane.owner !== this.host.panes()[index] || this.key?.document !== this.drawings.document) return null;
        return hitTestDrawings(pane.hittable, x, y, pointer);
    }

    private picture(id: string): { drawn: DrawnDrawing; box: PaneBox } | null {
        if (!this.key || this.key.document !== this.drawings.document) return null;
        for (const [index, pane] of this.key.panes.entries()) {
            if (pane.owner !== this.host.panes()[index]) continue;
            const drawn = pane.hittable.find((picture) => picture.id === id);
            if (drawn) return { drawn, box: pane.box };
        }
        return null;
    }

    bounds(id: string): DrawingBox | null {
        const picture = this.picture(id);
        if (!picture) return null;
        const { drawn, box } = picture;
        const paneWidth = this.host.paneWidth();
        // Kept to the pane: what lies outside it is not on screen.
        const left = Math.max(0, drawn.left);
        const right = Math.min(paneWidth, drawn.right);
        const top = Math.max(0, drawn.top);
        const bottom = Math.min(box.height, drawn.bottom);
        if (right < left || bottom < top) return null;
        return { left, top: top + box.top, width: right - left, height: bottom - top };
    }

    calloutBox(id: string): DrawingBox | null {
        const picture = this.picture(id);
        if (!picture) return null;
        const box = drawingTextBox(picture.drawn);
        return box ? { ...box, top: box.top + picture.box.top } : null;
    }

    /**
     * What the magnifier shows: where a finger is that places a point or drags a drawing's handle, and the point it picks,
     * snapped, both in chart pixels. Null at any other time, and always for a mouse or a pen.
     */
    magnified(): MagnifierSpot | null {
        const { finger, drawings } = this;
        if (!finger || !drawings.state.captured || !this.sameCapture()) return null;
        const { gesture } = drawings.state;
        const placing = gesture.kind === 'placing' && gesture.finger !== null;
        if (!placing && !(gesture.kind === 'dragging' && gesture.handle !== null)) return null;
        const space = this.paneSpace(finger.at.index);
        if (!space) return null;
        const { at, modifiers } = finger;
        const magnet = drawings.switches.magnet !== (modifiers.ctrl || modifiers.meta);
        const picked = (placing && gesture.preview) || locatePoint(space, at.x, at.y, magnet);
        const top = this.host.boxes()[at.index]!.top;
        const point = { x: space.slotX(picked.slot), y: space.priceY(picked.price) + top };
        // A price the scale cannot place, as zero on a log scale, has no point to show.
        return Number.isFinite(point.y) ? { finger: { x: at.x, y: at.y + top }, point } : null;
    }

    /**
     * The chart's gesture handlers with the drawings first: a press, click, double click or drag the drawings take never
     * reaches the chart, and a key they use is not the chart's. The pointer still moves the crosshair, and wheel, pinch
     * and glides are always the chart's, so it zooms and pans while a tool is armed. A press the drawings took, and any
     * press while a tool is armed, is never the page's and never becomes the hold that shows the crosshair.
     */
    handlers(base: GestureHandlers): GestureHandlers {
        return {
            ...base,
            hover: (point, details) => {
                const local = point ? this.local(point, true) : null;
                if (local)
                    this.send(
                        {
                            type: 'hover',
                            x: local.x,
                            y: local.y,
                            pointer: details?.pointerType ?? 'mouse',
                            modifiers: details?.modifiers ?? NO_KEYS
                        },
                        local.index
                    );
                else if (!this.dragging) this.send({ type: 'leave' });
                base.hover(point, details);
            },
            press: (point, details) => {
                this.dragging = false;
                this.capture = null;
                this.finger = null;
                this.reconcilePanes();
                // Asked first: a mouse press can place a tool's last point and so put the tool down.
                const armed = this.drawings.tool !== null;
                const local = this.local(point, true);
                if (local) {
                    const { index, x, y } = local;
                    const owner = this.host.panes()[index]!;
                    const top = this.host.boxes()[index]!.top;
                    this.send({ type: 'press', x, y, pointer: details.pointerType, modifiers: details.modifiers }, index);
                    if (this.drawings.state.captured) this.capture = { owner, index, top };
                }
                const terms = base.press(point, details);
                const { captured, gesture } = this.drawings.state;
                const taken = local !== null && captured;
                if (!taken && !armed) return terms;
                const places = taken && gesture.kind === 'placing' && gesture.finger !== null;
                // So that the crosshair a finger clears as it starts to place does not take its preview away.
                this.dragging = places;
                return { page: 'none', holds: false, places };
            },
            click: (point, details) => {
                if (this.pointerEvent('click', point, details)) return;
                base.click(point, details);
            },
            doubleClick: (point, details) => {
                if (this.pointerEvent('doubleClick', point, details)) return;
                base.doubleClick(point, details);
            },
            drag: (intent) => {
                if (intent.phase === 'start') this.dragging = this.drawings.state.captured;
                if (!this.dragging) return base.drag(intent);
                const local = this.local(intent.point, false);
                if (!local) {
                    this.reconcilePanes();
                    if (intent.phase === 'end') this.dragging = false;
                    return false;
                }
                this.finger = intent.pointerType === 'touch' && intent.phase !== 'end' ? { at: local, modifiers: intent.modifiers } : null;
                this.send(
                    {
                        type: 'drag',
                        phase: intent.phase,
                        x: local.x,
                        y: local.y,
                        pointer: intent.pointerType,
                        modifiers: intent.modifiers,
                        canceled: intent.canceled
                    },
                    local.index
                );
                if (intent.phase === 'end') this.dragging = false;
                return false;
            },
            rawKey: (key) => {
                // The manager can select an unmounted drawing. A canvas key must not delete it out of view.
                const selected = this.drawings.selectedDrawing;
                if ((key.key === 'Delete' || key.key === 'Backspace') && selected && this.paneIndex(selected.pane) < 0) return false;
                // Enter finishes a polyline in the pane it is being placed in, whichever pane the selection is in.
                const { gesture } = this.drawings.state;
                const placing =
                    key.key === 'Enter' && gesture.kind === 'placing' && gesture.pane ? this.paneIndex(gesture.pane) : undefined;
                if (this.send({ type: 'key', key: key.key, modifiers: key.modifiers }, placing)) return true;
                return base.rawKey?.(key) ?? false;
            }
        };
    }

    /** A click or double click for the drawings; true when they took it. */
    private pointerEvent(type: 'click' | 'doubleClick', point: ChartPoint, details: PointerDetails | undefined): boolean {
        const pointer = details?.pointerType ?? 'mouse';
        const modifiers = details?.modifiers ?? NO_KEYS;
        // A click that ends a press the drawings took is theirs wherever it lands.
        const local = this.local(point, !this.drawings.state.captured);
        if (!local) {
            if (!this.drawings.state.captured) return false;
            this.reconcilePanes();
            return true;
        }
        return type === 'click'
            ? this.send({ type: 'click', x: local.x, y: local.y, pointer, modifiers }, local.index)
            : this.send({ type: 'doubleClick', x: local.x, y: local.y, pointer }, local.index);
    }

    /** A drag cannot continue across a stack change. Its origin was in the old pane's coordinates. */
    private sameCapture(): boolean {
        const { capture, host } = this;
        return !!capture && host.panes()[capture.index] === capture.owner && host.boxes()[capture.index]?.top === capture.top;
    }

    private reconcilePanes(): void {
        const { drawings, key } = this;
        const { captured, gesture, hot } = drawings.state;
        if (!captured) this.capture = null;
        if (hot && key?.panes.some(({ owner }, index) => owner !== this.host.panes()[index]))
            drawings.handle({ type: 'leave' }, null, () => null);
        const pane = gesture.kind === 'placing' || gesture.kind === 'measuring' ? gesture.pane : null;
        if ((captured && this.capture && !this.sameCapture()) || (pane && this.paneIndex(pane) < 0)) {
            drawings.arm(drawings.tool);
            this.capture = null;
            this.finger = null;
        }
        const selected = drawings.selectedDrawing;
        if (selected && this.paneIndex(selected.pane) < 0 && key?.panes.some(({ owner }) => owner.drawingPane === selected.pane))
            drawings.select(null);
    }

    /** A free point picks a pane. A captured point stays in the pane that took its press. */
    private local(point: ChartPoint, inside: boolean): LocalPoint | null {
        const { host } = this;
        const { x, y } = point;
        if (!inside) {
            if (!this.capture || !this.sameCapture()) return null;
            return { x, y: y - this.capture.top, index: this.capture.index };
        }
        if (x < 0 || x > host.paneWidth()) return null;
        for (const [index, box] of host.boxes().entries()) {
            if (box.height <= 0 || y < box.top || y > box.top + box.height) continue;
            if (!address(host.panes()[index]!, index)) return null;
            return { x, y: y - box.top, index };
        }
        return null;
    }

    private send(event: InteractionEvent, index?: number): boolean {
        const { handled } = this.drawings.handle(event, index === undefined ? this.space() : this.paneSpace(index), (x, y, pointer) =>
            this.hit(x, y, pointer, index)
        );
        this.host.changed();
        return handled;
    }

    /** Called after each frame is drawn. */
    framed(): void {
        this.drawings.framed();
    }
}

function samePanes(previous: readonly DrawnPane[], panes: readonly PaneContents[], boxes: readonly PaneBox[]): boolean {
    if (previous.length !== panes.length) return false;
    for (let i = 0; i < panes.length; i++) {
        const before = previous[i]!;
        const pane = panes[i]!;
        const box = boxes[i]!;
        if (
            before.owner !== pane ||
            before.options !== pane.options ||
            before.box.top !== box.top ||
            before.box.height !== box.height ||
            !sameScale(before.scale, pane.scale)
        )
            return false;
    }
    return true;
}

function barsKey(candles: BarSeries): BarsKey {
    const last = candles.length - 1;
    return {
        revision: candles.revision,
        length: candles.length,
        close: candles.close[last]!,
        high: candles.high[last]!,
        low: candles.low[last]!,
        volume: candles.volume[last]!
    };
}

/** Whether the bars are as they were when `key` was taken, read without making anything. */
function sameBars(key: BarsKey | null, candles: BarSeries | null): boolean {
    if (key === null || candles === null || candles.length === 0) return key === null && (candles === null || candles.length === 0);
    const last = candles.length - 1;
    return (
        key.revision === candles.revision &&
        key.length === candles.length &&
        key.close === candles.close[last] &&
        key.high === candles.high[last] &&
        key.low === candles.low[last] &&
        key.volume === candles.volume[last]
    );
}

function sameScale(a: PaneContents['scale'], b: PaneContents['scale']): boolean {
    if (a === null || b === null) return a === b;
    return a.min === b.min && a.max === b.max && a.mode === b.mode && a.base === b.base;
}
