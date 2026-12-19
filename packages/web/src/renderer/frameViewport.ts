import {
    DEFAULT_BEHAVIOR,
    ENGLISH_CHART_WORDS,
    SceneLabels,
    describeChart,
    type AreaStyle,
    type Bar,
    type BarRange,
    type ChartDescription,
    type ChartSubject,
    type ChartWords,
    type HistogramStyle,
    type LineSeriesStyle,
    type PaneContents,
    type PaneCoordinates,
    type PaneIndex,
    type PaneSize,
    type PriceScaleOptions,
    type Scene,
    type TimeView,
    type ValueSeriesHandle,
    type ViewportBehavior
} from '@tapeplot/core';
import { PaneStack, SlotAxis, changeBehavior, viewRange } from '@tapeplot/core/internal';
import type { DrawContext } from '../scene/renderScene';
import type { MeasureContext } from '../scene/textMeasure';
import { AXIS_FONT_FAMILY, type ChartTheme } from '../theme/tokens';
import { ChartGeometry, type SurfaceSize } from './chartGeometry';
import { ChartView } from './chartView';
import { composeFrame } from './composeFrame';
import { renderFrame, type FrameOrigin } from './frame';
import { paneCoordinates } from './paneCoordinates';
import type { OverlayAxis } from './paneOverlays';
import { settleLayout } from './settle';
import { lastPriceOf, SettledLayout, type LastPrice } from './settledLayout';
import { TimeSlots } from './timeSlots';

/** What a viewport drawn on demand is made with. */
interface FrameViewportOptions {
    /** What texts are measured with: the context the frames are drawn on, or any with the same fonts. */
    measure: MeasureContext;
    /** The chart's size in CSS pixels, and device pixels per CSS pixel. */
    width: number;
    height: number;
    pixelRatio: number;
    theme: ChartTheme;
    /** Length of one bar in seconds. */
    barIntervalSeconds: number;
    /** The IANA time zone the time axis is labeled in. */
    timeZone: string;
    /** Font stack for axis labels. Defaults to the Tapeplot axis font. */
    fontFamily?: string;
    /** The fewest decimal places prices are shown with. Defaults to 2. */
    priceDecimals?: number;
    /** Above this many markers in view, markers are merged into one mark per pixel column. Defaults to 4,000. */
    maxMarkers?: number;
}

/** The slot width limits of a viewport drawn on demand: those of the screen's, which no gesture narrows here. */
const SPACING_LIMITS = { min: 0.0005, max: 64 } as const;

/**
 * A viewport that draws only when asked, on any 2D context at any place in it, with no element, no events and no
 * animation frames: what an exported picture of a chart is drawn with. It holds the chart's state as the screen's
 * viewport does (`createCanvasViewport`), with the same time axis, panes, view, settled layout and renderer, so a chart
 * driven through it draws what the same chart draws on a screen of its size. It has no crosshair, no drawings and no
 * gestures.
 */
export class FrameViewport {
    readonly #fontFamily: string;
    readonly #maxMarkers: number;
    readonly #axis = new SlotAxis();
    readonly #panes: PaneStack;
    readonly #slots: TimeSlots;
    readonly #layout: SettledLayout;
    readonly #geometry: ChartGeometry;
    readonly #timeView: ChartView;
    /** The size the chart is drawn at; changed by `resize`. */
    readonly #size: { width: number; height: number; pixelRatio: number };
    /** Where each pane's scene labels are laid out as they are drawn. */
    readonly #labels = new WeakMap<PaneContents, SceneLabels>();
    #theme: ChartTheme;
    #behavior: ViewportBehavior = DEFAULT_BEHAVIOR;
    #settled = false;
    #destroyed = false;

    constructor(options: FrameViewportOptions) {
        if (!(options.barIntervalSeconds > 0)) throw new Error(`Bar interval must be positive, got ${options.barIntervalSeconds}`);
        assertSize(options.width, options.height, options.pixelRatio);
        this.#size = { width: options.width, height: options.height, pixelRatio: options.pixelRatio };
        this.#theme = options.theme;
        this.#fontFamily = options.fontFamily ?? AXIS_FONT_FAMILY;
        this.#maxMarkers = options.maxMarkers ?? 4000;
        this.#panes = new PaneStack(this.#axis, options.priceDecimals ?? 2, () => this.#invalidate());
        this.#slots = new TimeSlots(options.barIntervalSeconds, options.timeZone, undefined);
        this.#layout = new SettledLayout(options.measure, this.#fontFamily);
        const size: SurfaceSize = this.#size;
        this.#geometry = new ChartGeometry(size, this.#layout, this.#panes, () => false);
        this.#timeView = new ChartView(
            {
                slots: () => this.#axis.length,
                rightMargin: () => this.#behavior.rightMargin,
                paneWidth: () => this.#geometry.paneWidth(),
                changed: () => this.#invalidate()
            },
            SPACING_LIMITS
        );
    }

    /** Draws the chart at another size, keeping its view's right edge, as a resized screen chart does. Returns whether the size changed. */
    resize(width: number, height: number, pixelRatio: number): boolean {
        this.#assertAlive();
        assertSize(width, height, pixelRatio);
        const size = this.#size;
        if (size.width === width && size.height === height && size.pixelRatio === pixelRatio) return false;
        const before = this.#geometry.paneWidth();
        size.width = width;
        size.height = height;
        size.pixelRatio = pixelRatio;
        this.#timeView.followWidth(before, 'rightEdge');
        this.#invalidate();
        return true;
    }

    setBehavior(changes: Partial<ViewportBehavior>): void {
        this.#assertAlive();
        const before = this.#behavior;
        const next = changeBehavior(before, changes);
        this.#behavior = next;
        if (next.lastPrice !== before.lastPrice || next.lastPriceChange !== before.lastPriceChange) this.#remeasureAxis();
        if (next.rightMargin !== before.rightMargin) this.#timeView.followRightMargin();
        this.#invalidate();
    }

    setBars(bars: readonly Bar[]): void {
        this.#assertAlive();
        const switched = this.#axis.mode !== 'bars';
        this.#panes.setBars(bars);
        const { time } = this.#axis;
        this.#slots.load(time);
        if (switched) this.#panes.resetScales();
        this.#layout.measure(this.#panes.panes, this.#axis.candles, this.#lastPrice());
        if (time.length === 0) this.#timeView.clear();
        else this.#timeView.afterLoad(switched ? null : this.#timeView.current);
        this.#invalidate();
    }

    updateBar(bar: Bar): void {
        this.#assertAlive();
        if (this.#axis.mode === 'bars' && !this.#slots.index) {
            this.setBars([bar]);
            return;
        }
        if (this.#panes.updateBar(bar) === 'appended') {
            this.#slots.append(bar.time);
            this.#timeView.followAppended();
        }
        this.#invalidate();
    }

    setScene(pane: PaneIndex, scene: Scene | null): void {
        this.#assertAlive();
        this.#panes.setScene(pane, scene);
    }

    measurePriceAxis(): void {
        this.#assertAlive();
        this.#remeasureAxis();
    }

    setVisibleRange(range: BarRange): void {
        this.#assertAlive();
        if (!this.#timeView.current) throw new Error('Cannot set the visible range before any bars are set');
        this.#timeView.setRange(range);
    }

    setTheme(theme: ChartTheme): void {
        this.#assertAlive();
        this.#theme = theme;
    }

    isDestroyed(): boolean {
        return this.#destroyed;
    }

    addArea(pane: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        this.#assertAlive();
        return this.#panes.addArea(pane, style);
    }

    addLine(pane: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        this.#assertAlive();
        return this.#panes.addLine(pane, style);
    }

    addHistogram(pane: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        this.#assertAlive();
        return this.#panes.addHistogram(pane, style);
    }

    addPane(weight: number, id?: string): PaneIndex {
        this.#assertAlive();
        return this.#panes.addPane(weight, id);
    }

    removePane(pane: PaneIndex): void {
        this.#assertAlive();
        this.#panes.removePane(pane);
        this.#remeasureAxis();
    }

    paneWeights(): number[] {
        this.#assertAlive();
        return this.#panes.weights();
    }

    setPriceScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void {
        this.#assertAlive();
        const before = this.#panes.scaleOptions(pane);
        this.#panes.setScaleOptions(pane, options);
        const after = this.#panes.scaleOptions(pane);
        if (after.mode !== before.mode || after.decimals !== before.decimals || after.format !== before.format) this.#remeasureAxis();
    }

    /**
     * What the chart shows as the screen chart's description reads it (`describeChart`), settled first as it is drawn:
     * a picture's alternative text. `subject` names the instrument and interval; the series named are those whose style
     * has a `name`. It never says how to use keys, as a picture takes none.
     */
    describe(subject: ChartSubject, words: ChartWords = ENGLISH_CHART_WORDS): ChartDescription {
        this.#assertAlive();
        const view = this.#timeView.current;
        if (view) this.#settle();
        return describeChart(
            {
                subject,
                candles: this.#axis.candles,
                times: this.#axis.time,
                panes: this.#panes.panes,
                range: view ? viewRange(view, this.#geometry.paneWidth()) : null,
                keyboard: false,
                timeText: (time) => this.#slots.fullLabel(time).replace(/\s+/g, ' ')
            },
            words
        );
    }

    /** Each pane's size in CSS pixels, top to bottom. */
    paneSizes(): PaneSize[] {
        this.#assertAlive();
        const width = this.#geometry.paneWidth();
        return this.#geometry.boxes().map((box) => ({ width, height: box.height }));
    }

    /** A pane's top, in CSS pixels from the chart's top. */
    paneTop(pane: PaneIndex): number {
        this.#assertAlive();
        return this.#geometry.boxOf(this.#panes.pane(pane)).top;
    }

    /** Converts between data and a pane's CSS pixels as the next frame draws them. */
    coordinates(pane: PaneIndex): PaneCoordinates {
        this.#assertAlive();
        const contents = this.#panes.pane(pane);
        return paneCoordinates({
            view: () => this.#timeView.current,
            scaled: () => {
                if (!this.#settle()) return null;
                const box = this.#geometry.boxOf(contents);
                return contents.scale && box.height > 0 ? { height: box.height, scale: contents.scale } : null;
            },
            size: () => ({ width: this.#geometry.paneWidth(), height: this.#geometry.boxOf(contents).height })
        });
    }

    /**
     * Draws the chart on `ctx` with its top-left corner at `origin`, in whole device pixels: its background over its whole
     * box, then, once it has bars, the frame the screen's viewport would draw at this size with no crosshair.
     */
    draw(ctx: DrawContext, origin: FrameOrigin): void {
        this.#assertAlive();
        const { width, height, pixelRatio } = this.#size;
        const view = this.#timeView.current;
        if (!view || !this.#settle()) {
            ctx.setTransform(pixelRatio, 0, 0, pixelRatio, origin.x, origin.y);
            ctx.fillStyle = this.#theme.bg;
            ctx.fillRect(0, 0, width, height);
            return;
        }
        const settledView = this.#timeView.current ?? view;
        const boxes = this.#geometry.boxes();
        const contents = this.#panes.panes;
        const panes = this.#layout.framePanes({
            contents,
            boxes,
            candles: this.#axis.candles,
            lastPrice: this.#lastPrice(),
            dotsAt: null,
            labelsOf: (pane) => this.#labelsOf(pane)
        });
        const { frame } = composeFrame({
            width,
            height,
            pixelRatio,
            paneWidth: this.#geometry.paneWidth(),
            view: settledView,
            boxes,
            panes,
            theme: this.#theme,
            fontFamily: this.#fontFamily,
            maxMarkers: this.#maxMarkers,
            slots: this.#slots,
            periodBands: this.#behavior.periodBands,
            barStyle: this.#behavior.barStyle,
            crosshair: {
                target: null,
                linkedTime: null,
                panes: contents,
                crosshairPrice: this.#behavior.crosshairPrice,
                keyboardPrice: () => null
            },
            drawings: null
        });
        renderFrame(ctx, frame, origin);
    }

    /** Lets go of the chart's state; every other call then throws. */
    destroy(): void {
        if (this.#destroyed) return;
        this.#destroyed = true;
        this.#panes.destroy();
    }

    #labelsOf(pane: PaneContents): SceneLabels {
        let labels = this.#labels.get(pane);
        if (!labels) {
            labels = new SceneLabels();
            this.#labels.set(pane, labels);
        }
        return labels;
    }

    #settle(): boolean {
        const view = this.#timeView.current;
        if (!view) return false;
        if (this.#settled) return true;
        settleLayout(
            {
                panes: this.#panes,
                geometry: this.#geometry,
                layout: this.#layout,
                timeView: this.#timeView,
                overlayAxis: (current) => this.#overlayAxis(current),
                lastPrice: this.#lastPrice()
            },
            view
        );
        this.#settled = true;
        return true;
    }

    #remeasureAxis(): void {
        const before = this.#geometry.paneWidth();
        this.#layout.measure(this.#panes.panes, this.#axis.candles, this.#lastPrice());
        this.#timeView.followWidth(before, 'rightEdge');
        this.#invalidate();
    }

    #lastPrice(): LastPrice | null {
        const { lastPrice, lastPriceChange, barStyle } = this.#behavior;
        return lastPriceOf(this.#axis.candles, lastPrice, lastPriceChange, barStyle);
    }

    #overlayAxis(view: TimeView): OverlayAxis {
        return { view, paneWidth: this.#geometry.paneWidth(), slots: this.#slots.index, candles: this.#axis.candles };
    }

    #invalidate(): void {
        this.#settled = false;
    }

    #assertAlive(): void {
        if (this.#destroyed) throw new Error('This viewport has been destroyed');
    }
}

function assertSize(width: number, height: number, pixelRatio: number): void {
    for (const value of [width, height]) {
        if (!(Number.isFinite(value) && value >= 1)) throw new Error(`A chart is drawn at least 1 CSS pixel across, not ${value}`);
    }
    if (!(Number.isFinite(pixelRatio) && pixelRatio > 0)) throw new Error(`A pixel ratio is a positive number, not ${pixelRatio}`);
}
