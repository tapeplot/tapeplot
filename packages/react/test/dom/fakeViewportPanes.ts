import type {
    AreaStyle,
    BarRange,
    HistogramStyle,
    LevelHandle,
    LevelLine,
    LineSeriesStyle,
    PaneCoordinates,
    PaneIndex,
    PanedViewportEvents,
    PaneSize,
    PriceScale,
    PriceScaleOptions,
    RangeSeriesHandle,
    RangeStyle,
    Scene,
    SeriesHandle,
    ValueSeriesHandle
} from '@tapeplot/core';
import { PaneStack, SlotAxis, scaleToPrice, scaleToY, stackPanes } from '@tapeplot/core/internal';
import { ChartDrawings, type CanvasViewportOptions, type ChartTheme, type RenderSceneStats } from '@tapeplot/web';

/** The width of every pane and the height the panes share, in CSS pixels. */
export const FAKE_WIDTH = 1000;
export const FAKE_HEIGHT = 600;
/** The price axis width a fake needs until a test says otherwise: the real renderer's narrowest. */
export const FAKE_AXIS_WIDTH = 56;

export type FakeListeners = { [K in keyof PanedViewportEvents]: Set<(payload: PanedViewportEvents[K]) => void> };

/**
 * Pane, series, level, scene and scale operations for `FakeViewport`, mirroring the `ViewportPanes` base class
 * of the real `CanvasViewport`.
 */
export abstract class FakeViewportPanes {
    /** Every call, in order, as short text such as `addPane(0.25) = 1` or `#2.setValue(5, 1.5)`. */
    readonly calls: string[] = [];
    /** Drawings as the real viewport keeps them, never drawn: their boxes on screen are always null. */
    readonly drawings = new ChartDrawings();
    readonly options: CanvasViewportOptions;
    theme: ChartTheme;
    destroyed = false;
    protected readonly axis = new SlotAxis();
    protected readonly panes: PaneStack;
    protected view: BarRange | null = null;
    protected readonly listeners: FakeListeners = {
        visibleRangeChange: new Set(),
        pointerMove: new Set(),
        click: new Set(),
        priceScaleChange: new Set(),
        paneResize: new Set(),
        draw: new Set(),
        neededPriceAxisWidthChange: new Set(),
        itemHover: new Set(),
        itemClick: new Set(),
        crosshairChange: new Set()
    };
    /** The core's handle behind each handle this fake gave out. */
    private readonly inner = new Map<object, SeriesHandle<unknown>>();
    private readonly ids = new Map<object, string>();
    private nextId = 1;

    constructor(options: CanvasViewportOptions) {
        if (!(options.barIntervalSeconds > 0)) throw new Error(`Bar interval must be positive, got ${options.barIntervalSeconds}`);
        this.options = options;
        this.theme = options.theme;
        this.panes = new PaneStack(this.axis, options.priceDecimals ?? 2, () => {});
    }

    paneCount(): number {
        return this.panes.count;
    }

    coordinates(pane: PaneIndex): PaneCoordinates {
        this.assertAlive();
        const contents = this.panes.pane(pane);
        const scaled = (): { scale: PriceScale; height: number } | null => {
            const view = this.view;
            if (!view) return null;
            this.panes.fit(view);
            const index = this.panes.panes.indexOf(contents);
            const height = this.heights()[index] ?? 0;
            return contents.scale && height > 0 ? { scale: contents.scale, height } : null;
        };
        const spacing = (): number | null => (this.view ? FAKE_WIDTH / (this.view.to - this.view.from) : null);
        return {
            indexToX: (index) => {
                const width = spacing();
                return width === null || !this.view ? null : (index - this.view.from) * width;
            },
            xToIndex: (x) => {
                const width = spacing();
                return width === null || !this.view ? null : this.view.from + x / width;
            },
            priceToY: (price) => {
                const scaledPane = scaled();
                return scaledPane ? scaleToY(scaledPane.scale, scaledPane.height, price) : null;
            },
            yToPrice: (y) => {
                const scaledPane = scaled();
                return scaledPane ? scaleToPrice(scaledPane.scale, scaledPane.height, y) : null;
            },
            slotWidth: spacing,
            size: () => ({ width: FAKE_WIDTH, height: this.heights()[this.panes.panes.indexOf(contents)] ?? 0 })
        };
    }

    setScene(pane: PaneIndex, scene: Scene | null): void {
        this.record(`setScene(${pane}, ${scene ? `${scene.items.length} items` : 'null'})`);
        this.panes.setScene(pane, scene);
    }

    /** The scene last given to a pane, or null for none. */
    sceneOf(pane: PaneIndex): Scene | null {
        return this.panes.pane(pane).scene;
    }

    sceneStats(pane: PaneIndex): RenderSceneStats | null {
        this.panes.pane(pane);
        return null;
    }

    addPane(weight: number, id?: string): PaneIndex {
        this.assertAlive();
        const pane = this.panes.addPane(weight, id);
        this.calls.push(`addPane(${weight}) = ${pane}`);
        return pane;
    }

    removePane(pane: PaneIndex): void {
        this.record(`removePane(${pane})`);
        this.panes.removePane(pane);
    }

    movePane(from: PaneIndex, to: PaneIndex): void {
        this.record(`movePane(${from}, ${to})`);
        this.panes.movePane(from, to);
    }

    setPaneWeight(pane: PaneIndex, weight: number): void {
        this.record(`setPaneWeight(${pane}, ${weight})`);
        this.panes.setWeight(pane, weight);
    }

    paneWeights(): number[] {
        return this.panes.weights();
    }

    setPaneHeight(pane: PaneIndex, height: number | null): void {
        this.record(`setPaneHeight(${pane}, ${height})`);
        this.panes.setFixedHeight(pane, height);
    }

    fixedPaneHeights(): (number | null)[] {
        this.assertAlive();
        return this.panes.fixedHeights();
    }

    paneSizes(): PaneSize[] {
        return this.heights().map((height) => ({ width: FAKE_WIDTH, height }));
    }

    paneTop(pane: PaneIndex): number {
        this.panes.pane(pane);
        return this.heights()
            .slice(0, pane)
            .reduce((sum, height) => sum + height, 0);
    }

    addLine(pane: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        this.assertAlive();
        return this.valueHandle(`line(${pane})`, this.panes.addLine(pane, style));
    }

    addArea(pane: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        this.assertAlive();
        return this.valueHandle(`area(${pane})`, this.panes.addArea(pane, style));
    }

    addHistogram(pane: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        this.assertAlive();
        return this.valueHandle(`histogram(${pane})`, this.panes.addHistogram(pane, style));
    }

    addRange(pane: PaneIndex, style: RangeStyle): RangeSeriesHandle {
        this.assertAlive();
        const inner = this.panes.addRange(pane, style);
        const id = this.named(`range(${pane})`);
        const handle: RangeSeriesHandle = {
            ...this.commonHandle(id, inner),
            setValues: (first, second) => {
                this.record(`${id}.setValues(${first.length}, ${second.length})`);
                inner.setValues(first, second);
            },
            setPoints: (points) => {
                this.record(`${id}.setPoints(${points.length})`);
                inner.setPoints(points);
            },
            setValue: (index, first, second) => {
                this.record(`${id}.setValue(${index}, ${first}, ${second})`);
                inner.setValue(index, first, second);
            }
        };
        this.inner.set(handle, inner);
        this.ids.set(handle, id);
        return handle;
    }

    addLevel(pane: PaneIndex, level: LevelLine): LevelHandle {
        this.assertAlive();
        const inner = this.panes.addLevel(pane, level);
        const id = this.named(`level(${pane}, ${level.price})`);
        return {
            pane: () => inner.pane(),
            update: (next) => {
                this.record(`${id}.update(${next.price}, ${next.color})`);
                inner.update(next);
            },
            remove: () => {
                this.record(`${id}.remove`);
                inner.remove();
            }
        };
    }

    setSeriesOrder(pane: PaneIndex, series: readonly SeriesHandle<unknown>[]): void {
        this.record(`setSeriesOrder(${pane}, ${series.map((handle) => this.idOf(handle)).join(' ')})`);
        this.panes.setSeriesOrder(
            pane,
            series.map((handle) => {
                const inner = this.inner.get(handle);
                if (!inner) throw new Error('The fake was given a series handle it did not make');
                return inner;
            })
        );
    }

    setPriceScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void {
        this.record(`setPriceScale(${pane}, ${JSON.stringify(options)})`);
        this.panes.setScaleOptions(pane, options);
    }

    priceScaleOptions(pane: PaneIndex): PriceScaleOptions {
        return this.panes.scaleOptions(pane);
    }

    priceScale(pane: PaneIndex): PriceScale | null {
        const contents = this.panes.pane(pane);
        if (!this.view) return null;
        this.panes.fit(this.view);
        return contents.scale;
    }

    /** The series in a pane, bottom first, each as its kind and color, such as `line:#ff0000`. */
    seriesIn(pane: PaneIndex): string[] {
        return this.panes.pane(pane).series.map((series) => {
            switch (series.kind) {
                case 'range':
                    return `range:${series.style.fill}`;
                case 'histogram':
                    return `histogram:${series.style.colors.by}`;
                case 'line':
                case 'area':
                    return `${series.kind}:${series.style.color}`;
                default:
                    throw new Error('The fake met a kind of series it does not know');
            }
        });
    }

    /** The weights of every pane, top to bottom: a way to tell panes apart in tests. */
    weights(): number[] {
        return this.panes.weights();
    }

    /** The core's view of a pane, for reading its series and levels. */
    pane(pane: PaneIndex): ReturnType<PaneStack['pane']> {
        return this.panes.pane(pane);
    }

    protected heights(): number[] {
        return stackPanes(this.panes.weights(), FAKE_HEIGHT, 1, 0, this.panes.fixedHeights()).map((box) => box.height);
    }

    /** Throws unless pane `pane` holds a scene item or a level line with this id, as one the real viewport could report. */
    protected assertItem(pane: PaneIndex, item: string): void {
        const contents = this.panes.pane(pane);
        const inScene = contents.scene?.items.some((sceneItem) => sceneItem.id === item) === true;
        if (!inScene && !contents.levels.some((level) => level.id === item)) {
            throw new Error(`Pane ${pane} has no scene item or level line with id ${JSON.stringify(item)}`);
        }
    }

    /** Writes a call down, even one made after `destroy`, so a test sees it, then refuses it as the real viewport would. */
    protected record(call: string): void {
        this.calls.push(call);
        this.assertAlive();
    }

    protected assertAlive(): void {
        if (this.destroyed) throw new Error('This viewport has been destroyed');
    }

    protected emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void {
        this.assertAlive();
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        for (const handler of handlers) handler(payload);
    }

    private valueHandle<TStyle>(name: string, inner: ValueSeriesHandle<TStyle>): ValueSeriesHandle<TStyle> {
        const id = this.named(name);
        const handle: ValueSeriesHandle<TStyle> = {
            ...this.commonHandle(id, inner),
            setValues: (values) => {
                this.record(`${id}.setValues(${values.length})`);
                inner.setValues(values);
            },
            setPoints: (points) => {
                this.record(`${id}.setPoints(${points.length})`);
                inner.setPoints(points);
            },
            setValue: (index, value) => {
                this.record(`${id}.setValue(${index}, ${value})`);
                inner.setValue(index, value);
            }
        };
        this.inner.set(handle, inner);
        this.ids.set(handle, id);
        return handle;
    }

    private commonHandle<TStyle>(id: string, inner: SeriesHandle<TStyle>): SeriesHandle<TStyle> {
        return {
            pane: () => inner.pane(),
            setStyle: (style) => {
                this.record(`${id}.setStyle(${JSON.stringify(style)})`);
                inner.setStyle(style);
            },
            remove: () => {
                this.record(`${id}.remove`);
                inner.remove();
            }
        };
    }

    /** Gives a new handle an id and records it being added as `kind(pane) #id`. */
    private named(added: string): string {
        const id = `#${this.nextId++}`;
        this.calls.push(`${added} ${id}`);
        return id;
    }

    private idOf(handle: SeriesHandle<unknown>): string {
        const id = this.ids.get(handle);
        if (!id) throw new Error('The fake was given a series handle it did not make');
        return id;
    }
}
