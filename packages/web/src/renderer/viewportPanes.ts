import type {
    AreaStyle,
    HistogramStyle,
    LevelHandle,
    LevelLine,
    LineSeriesStyle,
    PaneCoordinates,
    PaneIndex,
    PaneSize,
    PriceScale,
    PriceScaleOptions,
    RangeSeriesHandle,
    RangeStyle,
    Scene,
    SeriesHandle,
    ValueSeriesHandle
} from '@tapeplot/core';
import type { RenderSceneStats } from '../scene/renderScene';
import { paneCoordinates } from './paneCoordinates';
import type { ViewportRuntime } from './viewportRuntime';

/**
 * Pane, series, level, scene and price-scale methods of a canvas viewport, backed by its `ViewportRuntime`.
 */
export class ViewportPanes {
    protected readonly runtime: ViewportRuntime;

    constructor(runtime: ViewportRuntime) {
        this.runtime = runtime;
    }

    paneCount(): number {
        return this.runtime.panes.count;
    }

    coordinates(pane: PaneIndex): PaneCoordinates {
        this.runtime.assertAlive();
        const contents = this.runtime.panes.pane(pane);
        return paneCoordinates({
            view: () => this.runtime.timeView.current,
            scaled: () => {
                if (!this.runtime.settle()) return null;
                const box = this.runtime.geometry.boxOf(contents);
                return contents.scale && box.height > 0 ? { height: box.height, scale: contents.scale } : null;
            },
            size: () => ({ width: this.runtime.geometry.paneWidth(), height: this.runtime.geometry.boxOf(contents).height })
        });
    }

    setScene(pane: PaneIndex, scene: Scene | null): void {
        this.runtime.assertAlive();
        this.runtime.panes.setScene(pane, scene);
        if (!scene) this.runtime.stats.set(this.runtime.panes.pane(pane), null);
    }

    sceneStats(pane: PaneIndex): RenderSceneStats | null {
        return this.runtime.stats.get(this.runtime.panes.pane(pane)) ?? null;
    }

    addPane(weight: number, id?: string): PaneIndex {
        this.runtime.assertAlive();
        return this.runtime.panes.addPane(weight, id);
    }

    removePane(pane: PaneIndex): void {
        this.runtime.assertAlive();
        this.runtime.panes.removePane(pane);
        this.runtime.remeasureAxis();
    }

    movePane(from: PaneIndex, to: PaneIndex): void {
        this.runtime.assertAlive();
        this.runtime.panes.movePane(from, to);
    }

    setPaneWeight(pane: PaneIndex, weight: number): void {
        this.runtime.assertAlive();
        this.runtime.panes.setWeight(pane, weight);
    }

    paneWeights(): number[] {
        this.runtime.assertAlive();
        return this.runtime.panes.weights();
    }

    setPaneHeight(pane: PaneIndex, height: number | null): void {
        this.runtime.assertAlive();
        this.runtime.panes.setFixedHeight(pane, height);
    }

    fixedPaneHeights(): (number | null)[] {
        this.runtime.assertAlive();
        return this.runtime.panes.fixedHeights();
    }

    paneSizes(): PaneSize[] {
        this.runtime.assertAlive();
        const width = this.runtime.geometry.paneWidth();
        return this.runtime.geometry.boxes().map((box) => ({ width, height: box.height }));
    }

    paneTop(pane: PaneIndex): number {
        this.runtime.assertAlive();
        return this.runtime.geometry.boxOf(this.runtime.panes.pane(pane)).top;
    }

    addLine(pane: PaneIndex, style: LineSeriesStyle): ValueSeriesHandle<LineSeriesStyle> {
        this.runtime.assertAlive();
        return this.runtime.panes.addLine(pane, style);
    }

    addArea(pane: PaneIndex, style: AreaStyle): ValueSeriesHandle<AreaStyle> {
        this.runtime.assertAlive();
        return this.runtime.panes.addArea(pane, style);
    }

    addHistogram(pane: PaneIndex, style: HistogramStyle): ValueSeriesHandle<HistogramStyle> {
        this.runtime.assertAlive();
        return this.runtime.panes.addHistogram(pane, style);
    }

    addRange(pane: PaneIndex, style: RangeStyle): RangeSeriesHandle {
        this.runtime.assertAlive();
        return this.runtime.panes.addRange(pane, style);
    }

    addLevel(pane: PaneIndex, level: LevelLine): LevelHandle {
        this.runtime.assertAlive();
        return this.runtime.panes.addLevel(pane, level);
    }

    setSeriesOrder(pane: PaneIndex, series: readonly SeriesHandle<unknown>[]): void {
        this.runtime.assertAlive();
        this.runtime.panes.setSeriesOrder(pane, series);
    }

    setPriceScale(pane: PaneIndex, options: Partial<PriceScaleOptions>): void {
        this.runtime.assertAlive();
        const before = this.runtime.panes.scaleOptions(pane);
        this.runtime.panes.setScaleOptions(pane, options);
        const after = this.runtime.panes.scaleOptions(pane);
        if (after.mode !== before.mode || after.decimals !== before.decimals || after.format !== before.format) {
            this.runtime.remeasureAxis();
        }
    }

    priceScaleOptions(pane: PaneIndex): PriceScaleOptions {
        this.runtime.assertAlive();
        return this.runtime.panes.scaleOptions(pane);
    }

    priceScale(pane: PaneIndex): PriceScale | null {
        this.runtime.assertAlive();
        const contents = this.runtime.panes.pane(pane);
        return this.runtime.settle() ? contents.scale : null;
    }
}
