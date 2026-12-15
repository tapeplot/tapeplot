import {
    AnchoredVwap,
    MEASURE_ID,
    anchorSlot,
    PREVIEW_ID,
    calloutBox,
    drawingGeometry,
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
import type { FrameDrawings } from './drawDrawings';
import { drawingLook } from './drawingLook';

/** What the drawing layer reads of the viewport, and nothing more. */
export interface DrawingLayerHost {
    view(): TimeView | null;
    /** Brings the scales up to date; false before there are slots. */
    settle(): boolean;
    paneWidth(): number;
    /** The price pane and its box. */
    mainPane(): PaneContents;
    mainBox(): PaneBox;
    /** The open time of every slot, oldest first. */
    times(): ArrayLike<number>;
    candles(): BarSeries | null;
    intervalSeconds: number;
    /** A time as the crosshair's time chip writes it. */
    timeText(time: UnixSeconds): string;
    theme(): ChartTheme;
    measure(): MeasureText;
    /** The rows the last-price tag takes beside the price pane, in the pane's CSS pixels; null where there is none. */
    lastPriceBand(): { top: number; bottom: number } | null;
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

/**
 * Puts a chart's drawings on its price pane: builds each frame's drawings from the editor's and the pane's coordinates,
 * finds what is under the pointer in what the latest frame drew, and hands the chart's gestures and keys to the
 * editor before the chart's own handlers, which get only what the drawings did not take.
 *
 * A frame whose view, scale, bars, theme and drawings are all as the last one's reuses its drawings whole, so a
 * crosshair moving over many drawings costs nothing more.
 */
export class DrawingLayer implements DrawingView {
    readonly drawings: ChartDrawings;
    private readonly host: DrawingLayerHost;
    /** What the latest frame drew, in drawing order, and the part of it the pointer can take (no preview or measure). */
    private drawn: DrawnDrawing[] = [];
    private readonly hittable: DrawnDrawing[] = [];
    private readonly order: DrawnDrawing[] = [];
    private frameDrawings: FrameDrawings | null = null;
    private paneTop = 0;
    /** What the latest frame's drawings were built from. */
    private key: {
        view: TimeView;
        width: number;
        height: number;
        scale: PaneContents['scale'];
        revision: number;
        theme: ChartTheme;
        bars: BarsKey | null;
        bandTop: number;
        bandBottom: number;
    } | null = null;
    private readonly vwaps = new Map<string, AnchoredVwap>();
    private readonly vwapsSeen = new Set<string>();
    /** Whether the drawings took the drag under way. */
    private dragging = false;
    /** Where the finger whose drag the drawings took is now, in the price pane's pixels; null for a mouse, a pen or none. */
    private finger: { at: ChartPoint; modifiers: KeyModifiers } | null = null;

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

    /** The price pane's coordinates for drawings now; null before the pane has slots, a scale and a height. */
    space(): DrawingSpace | null {
        const { host } = this;
        const view = host.view();
        if (!view || !host.settle()) return null;
        const pane = host.mainPane();
        const box = host.mainBox();
        const { scale } = pane;
        const times = host.times();
        if (!scale || !(box.height > 0) || times.length === 0) return null;
        const width = host.paneWidth();
        const height = box.height;
        const interval = host.intervalSeconds;
        const candles = host.candles();
        return {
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

    /** The drawings of the frame about to be drawn; null when there are none to draw. */
    compose(): FrameDrawings | null {
        const { host, drawings } = this;
        const view = host.view();
        const box = host.mainBox();
        const pane = host.mainPane();
        const theme = host.theme();
        const candles = host.candles();
        const width = host.paneWidth();
        const band = host.lastPriceBand();
        const bandTop = band ? band.top : Number.NaN;
        const bandBottom = band ? band.bottom : Number.NaN;
        const key = this.key;
        this.paneTop = box.top;
        if (
            key &&
            view &&
            key.view.from === view.from &&
            key.view.slotWidth === view.slotWidth &&
            key.width === width &&
            key.height === box.height &&
            sameScale(key.scale, pane.scale) &&
            key.revision === drawings.revision &&
            key.theme === theme &&
            sameBars(key.bars, candles) &&
            Object.is(key.bandTop, bandTop) &&
            Object.is(key.bandBottom, bandBottom)
        ) {
            return this.frameDrawings;
        }
        const bars = candles && candles.length > 0 ? barsKey(candles) : null;
        this.key = view
            ? {
                  view: { ...view },
                  width,
                  height: box.height,
                  scale: pane.scale ? { ...pane.scale } : null,
                  revision: drawings.revision,
                  theme,
                  bars,
                  bandTop,
                  bandBottom
              }
            : null;
        this.frameDrawings = this.build(band);
        return this.frameDrawings;
    }

    private build(lastPriceBand: { top: number; bottom: number } | null): FrameDrawings | null {
        const { drawings, host } = this;
        this.drawn = [];
        this.hittable.length = 0;
        const space = this.space();
        if (!space) return null;
        const shown = drawings.shownDrawings(space);
        if (shown.length === 0) return null;
        const pane = host.mainPane();
        const scale = pane.scale;
        if (!scale) return null;
        const candles = host.candles();
        this.vwapsSeen.clear();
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
            this.drawn.push(picture);
            if (!placing && drawing.id !== MEASURE_ID) this.hittable.push(picture);
            if (drawing.id === selection) selected = picture;
        }
        for (const id of this.vwaps.keys()) if (!this.vwapsSeen.has(id)) this.vwaps.delete(id);
        // Labels are kept clear of each other: the selected drawing's first, then from the top of the drawing order down.
        const order = this.order;
        order.length = 0;
        if (selected) order.push(selected);
        for (let i = this.drawn.length - 1; i >= 0; i--) if (this.drawn[i] !== selected) order.push(this.drawn[i]!);
        layOutDrawingLabels(order);
        const priceChips: DrawingPriceChip[] = [];
        const timeChips: DrawingTimeChip[] = [];
        for (const picture of this.drawn) {
            if (picture.priceChip) priceChips.push(picture.priceChip);
            if (picture.timeChip) timeChips.push(picture.timeChip);
        }
        return { pane: 0, drawn: this.drawn, priceChips, timeChips };
    }

    private vwap(drawing: DrawingOf<'anchoredVwap'>, anchorBar: number, candles: BarSeries | null): AnchoredVwap | null {
        if (!candles) return null;
        let vwap = this.vwaps.get(drawing.id);
        if (vwap) vwap.setAnchor(anchorBar);
        else {
            vwap = new AnchoredVwap(anchorBar);
            this.vwaps.set(drawing.id, vwap);
        }
        this.vwapsSeen.add(drawing.id);
        vwap.sync(candles);
        return vwap;
    }

    /** The drawing under a point of the price pane in what the latest frame drew. */
    hit(x: number, y: number, pointer: PointerKind): DrawingHit | null {
        return hitTestDrawings(this.hittable, x, y, pointer);
    }

    bounds(id: string): DrawingBox | null {
        const drawn = this.drawn.find((picture) => picture.id === id);
        if (!drawn) return null;
        const paneWidth = this.host.paneWidth();
        const paneHeight = this.host.mainBox().height;
        // Kept to the pane: what lies outside it is not on screen.
        const left = Math.max(0, drawn.left);
        const right = Math.min(paneWidth, drawn.right);
        const top = Math.max(0, drawn.top);
        const bottom = Math.min(paneHeight, drawn.bottom);
        if (right < left || bottom < top) return null;
        return { left, top: top + this.paneTop, width: right - left, height: bottom - top };
    }

    calloutBox(id: string): DrawingBox | null {
        const drawn = this.drawn.find((picture) => picture.id === id);
        const box = drawn ? calloutBox(drawn) : null;
        return box ? { ...box, top: box.top + this.paneTop } : null;
    }

    /**
     * What the magnifier shows: where a finger is that places a point or drags a drawing's handle, and the point it picks,
     * snapped, both in chart pixels. Null at any other time, and always for a mouse or a pen.
     */
    magnified(): MagnifierSpot | null {
        const { finger, drawings } = this;
        if (!finger || !drawings.state.captured) return null;
        const { gesture } = drawings.state;
        const placing = gesture.kind === 'placing' && gesture.finger !== null;
        if (!placing && !(gesture.kind === 'dragging' && gesture.handle !== null)) return null;
        const space = this.space();
        if (!space) return null;
        const { at, modifiers } = finger;
        const magnet = drawings.switches.magnet !== (modifiers.ctrl || modifiers.meta);
        const picked = (placing && gesture.preview) || locatePoint(space, at.x, at.y, magnet);
        const top = this.host.mainBox().top;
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
                    this.send({
                        type: 'hover',
                        x: local.x,
                        y: local.y,
                        pointer: details?.pointerType ?? 'mouse',
                        modifiers: details?.modifiers ?? NO_KEYS
                    });
                else if (!this.dragging) this.send({ type: 'leave' });
                base.hover(point, details);
            },
            press: (point, details) => {
                this.dragging = false;
                // Asked first: a mouse press can place a tool's last point and so put the tool down.
                const armed = this.drawings.tool !== null;
                const local = this.local(point, true);
                if (local) this.send({ type: 'press', x: local.x, y: local.y, pointer: details.pointerType, modifiers: details.modifiers });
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
                const local = this.local(intent.point, false)!;
                this.finger = intent.pointerType === 'touch' && intent.phase !== 'end' ? { at: local, modifiers: intent.modifiers } : null;
                this.send({
                    type: 'drag',
                    phase: intent.phase,
                    x: local.x,
                    y: local.y,
                    pointer: intent.pointerType,
                    modifiers: intent.modifiers,
                    canceled: intent.canceled
                });
                if (intent.phase === 'end') this.dragging = false;
                return false;
            },
            rawKey: (key) => {
                if (this.send({ type: 'key', key: key.key, modifiers: key.modifiers })) return true;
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
        if (!local) return false;
        return type === 'click'
            ? this.send({ type: 'click', x: local.x, y: local.y, pointer, modifiers })
            : this.send({ type: 'doubleClick', x: local.x, y: local.y, pointer });
    }

    /** A point of the chart in the price pane's pixels; with `inside`, null for a point outside the pane. */
    private local(point: ChartPoint, inside: boolean): ChartPoint | null {
        const box = this.host.mainBox();
        const x = point.x;
        const y = point.y - box.top;
        if (inside && !(x >= 0 && x <= this.host.paneWidth() && y >= 0 && y <= box.height)) return null;
        return { x, y };
    }

    private send(event: InteractionEvent): boolean {
        const { handled } = this.drawings.handle(event, this.space(), (x, y, pointer) => this.hit(x, y, pointer));
        this.host.changed();
        return handled;
    }

    /** Called after each frame is drawn. */
    framed(): void {
        this.drawings.framed();
    }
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
