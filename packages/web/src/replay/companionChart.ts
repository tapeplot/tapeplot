import {
    buildScene,
    cameraRange,
    type BarRange,
    type CompanionMark,
    type PreparedCompanion,
    type ReplayCursor,
    type UnixSeconds
} from '@tapeplot/core';
import type { ChartTheme } from '../theme/tokens';
import { companionSceneItems } from './companionScene';
import { MirroredBars } from './mirror';
import { replayBehavior, type ReplayViewport } from './storyChart';

/** The slots a companion shows by default: its newest bars, the forming bar's slot included. */
export const COMPANION_BARS = 40;

/** The fewest slots a companion may show: a closed bar and the forming bar's slot. */
const FEWEST_BARS = 2;

/** The parts of a viewport a companion chart drives. */
export type CompanionViewport = ReplayViewport;

/** Options of a `CompanionChart`. */
export interface CompanionChartOptions {
    /** How many bar slots are in view, the forming bar's slot the last; a whole number of 2 or more. Defaults to `COMPANION_BARS`. */
    readonly bars?: number;
}

/** What a frame of a companion shows. */
export interface CompanionFrame {
    readonly cursorTime: UnixSeconds;
    /** Its bars closed by then. */
    readonly closedBars: number;
    /** Whether something of the bar forming then is shown, built from its finer bars. */
    readonly forming: boolean;
    /** The bars in view, or null while it has no bar to show. */
    readonly range: BarRange | null;
}

/**
 * Draws one of a story's companions (`StoryCompanion`) on a viewport at a market time, the story's cursor time, so it
 * plays on the story's clock. `show(cursorTime)` shows what the companion's market held then: its bars closed by then,
 * the bar forming from its finer bars closed by then (nothing of it without them), the trade so far
 * (`companionSceneItems`), and its newest `bars` slots. A frame depends only on the time shown.
 */
export class CompanionChart {
    readonly companion: PreparedCompanion;
    readonly bars: number;
    readonly #viewport: CompanionViewport;
    readonly #cursor: ReplayCursor<CompanionMark>;
    readonly #mirror: MirroredBars;
    #theme: ChartTheme;
    #disposed = false;

    constructor(viewport: CompanionViewport, companion: PreparedCompanion, theme: ChartTheme, options: CompanionChartOptions = {}) {
        const bars = options.bars ?? COMPANION_BARS;
        if (!Number.isInteger(bars) || bars < FEWEST_BARS) {
            throw new Error(`A companion shows a whole number of ${FEWEST_BARS} or more bars, got ${bars}`);
        }
        this.bars = bars;
        this.companion = companion;
        this.#viewport = viewport;
        this.#theme = theme;
        this.#cursor = companion.source.cursor(0);
        viewport.setBehavior(replayBehavior(companion.prices));
        viewport.setBars([]);
        this.#mirror = new MirroredBars(viewport);
    }

    /**
     * Draws the companion at market time `cursorTime`, the story's cursor time. Without `trade` its bars only, none of
     * the trade's marks: a story played blind shows nothing of the trade before the viewer's call, not even a fill
     * reached at the very moment of the decision.
     */
    show(cursorTime: UnixSeconds, trade = true): CompanionFrame {
        if (this.#disposed) throw new Error('This companion chart has been disposed');
        this.#cursor.seekTime(cursorTime);
        const view = this.#cursor.view;
        this.#mirror.sync(view);
        const range = cameraRange({ span: this.bars, room: 1 }, view.closedBars);
        this.#viewport.setScene(
            0,
            buildScene(trade ? companionSceneItems({ companion: this.companion, view, theme: this.#theme, range }) : [])
        );
        this.#viewport.measurePriceAxis();
        const shown = view.length > 0;
        if (shown) this.#viewport.setVisibleRange(range);
        return { cursorTime: view.cursorTime, closedBars: view.closedBars, forming: view.forming !== null, range: shown ? range : null };
    }

    setTheme(theme: ChartTheme): void {
        this.#theme = theme;
        this.#viewport.setTheme(theme);
    }

    /** Leaves the viewport to its owner, with the companion's scene taken off it. */
    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        if (this.#viewport.isDestroyed()) return;
        this.#viewport.setScene(0, null);
    }
}
