import type { PreparedStory, StoryDecision, Unsubscribe } from '@tapeplot/core';
import {
    BlindStoryChart,
    createCanvasViewport,
    linkCharts,
    StoryChart,
    type CanvasViewportHandle,
    type ChartTheme,
    type ReplayFrameTime,
    type StoryFrame
} from '@tapeplot/web';
import { replayBehavior, STORY_COMPANIONS, STORY_TITLE_CHIP } from '@tapeplot/web/internal';
import { CompanionRegion, companionPlaces, filling } from './companions';
import { joinedFrames } from './pictures';

/** What a stage has drawn: of a blind replay nothing but what it may say, of an ordinary one its whole frame. */
export type StageFrame =
    | { readonly blind: true; readonly chapter: number; readonly caption: string; readonly illustrative: boolean; readonly asking: boolean }
    | { readonly blind: false; readonly frame: StoryFrame };

export interface StageOptions {
    readonly container: HTMLElement;
    readonly prepared: PreparedStory;
    /** The decision a blind replay plays up to; null for the ordinary replay. */
    readonly decision: StoryDecision | null;
    readonly theme: ChartTheme;
    readonly companionsShown: boolean;
    readonly companionBars: number | null;
    /** The charts on the stage are others than it was made with, or the companions came to have room or lost it. */
    readonly onCharts: () => void;
    /**
     * The stage is another width, as when the device is turned, and its charts have taken it. They keep the bars they had at
     * the size they had: the moment on show is to be shown again, which fits it to the width.
     */
    readonly onWidth: () => void;
}

/**
 * The charts of one replay: the story's own, drawn by the library's `StoryChart`, or by its `BlindStoryChart` while the story
 * plays blind, and the companions under it. A blind stage hands its charts the story's bars and nothing of the trade, and is
 * replaced by another once the viewer has made the call.
 */
export class StoryStage {
    private readonly options: StageOptions;
    private readonly root = document.createElement('div');
    private readonly box = document.createElement('div');
    private readonly viewport: CanvasViewportHandle;
    private readonly story:
        | { readonly blind: true; readonly chart: BlindStoryChart }
        | { readonly blind: false; readonly chart: StoryChart };
    private readonly resizes: ResizeObserver;
    private theme: ChartTheme;
    private shown: boolean;
    private region: CompanionRegion | null = null;
    private unlink: Unsubscribe | null = null;
    /** The story's cursor time, which the companions are drawn at; null before the first frame. */
    private cursorTime: number | null = null;
    private built = false;
    private room = false;
    private width: number;
    private widthFrame: number | null = null;

    constructor(options: StageOptions) {
        const { container, prepared, decision, theme, companionsShown } = options;
        const { story } = prepared;
        this.options = options;
        this.theme = theme;
        this.shown = companionsShown;
        Object.assign(this.root.style, {
            position: 'absolute',
            inset: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: `${STORY_COMPANIONS.gap}px`
        });
        Object.assign(this.box.style, { position: 'relative', flex: '1 1 auto', minHeight: '0' });
        this.root.append(this.box);
        container.append(this.root);
        this.viewport = createCanvasViewport({
            container: filling(this.box),
            theme,
            barIntervalSeconds: story.interval.seconds,
            timeZone: story.timeZone,
            label: `${story.instrument.label} price chart, replayed`,
            access: { instrument: story.instrument.label, interval: story.interval.label ?? null },
            // A finger works the replay and the app's own view speaks for it, so its description offers no keys.
            behavior: { ...replayBehavior(prepared.prices), keyboard: false },
            priceDecimals: story.instrument.decimals ?? 2
        });
        this.width = container.clientWidth;
        this.resizes = new ResizeObserver(() => this.resized());
        try {
            const format = decision ? decision.priceFormat : prepared.priceFormat;
            if (format) this.viewport.setPriceScale(0, { format });
            this.story = decision
                ? { blind: true, chart: new BlindStoryChart(this.viewport, prepared.source, decision, theme) }
                : { blind: false, chart: new StoryChart(this.viewport, prepared, theme) };
            this.arrange();
        } catch (error) {
            this.resizes.disconnect();
            this.removeRegion();
            this.viewport.destroy();
            this.root.remove();
            throw error;
        }
        this.built = true;
        this.resizes.observe(this.root);
    }

    /** Every chart on the stage, the story's first. */
    get viewports(): readonly CanvasViewportHandle[] {
        return [this.viewport, ...(this.region?.parts.map(({ viewport }) => viewport) ?? [])];
    }

    /** Whether the companions fit under the story's chart. */
    get hasRoom(): boolean {
        return this.places() !== null;
    }

    /** What the charts show, in words. */
    describe(): string {
        const companions = this.region?.parts.map(({ title, viewport }) => `${title}: ${viewport.description().text}`) ?? [];
        return [this.viewport.description().text, ...companions].join(' ');
    }

    show({ time, playing, reducedMotion }: ReplayFrameTime): StageFrame {
        const steps = playing && reducedMotion;
        if (this.story.blind) {
            const { chart } = this.story;
            const { chapter, caption, illustrative, cursorTime, position } = chart.show(time, steps);
            this.showCompanions(cursorTime);
            return { blind: true, chapter, caption, illustrative, asking: position >= chart.decision.position };
        }
        const frame = this.story.chart.show(time, steps);
        this.showCompanions(frame.cursorTime);
        return { blind: false, frame };
    }

    setTheme(theme: ChartTheme): void {
        this.theme = theme;
        this.story.chart.setTheme(theme);
        this.region?.setTheme(theme);
    }

    setCompanionsShown(shown: boolean): void {
        this.shown = shown;
        this.arrange();
    }

    /** The stage as it is on screen. */
    capture(): HTMLCanvasElement {
        const { region, theme } = this;
        const own = this.viewport.captureFrame();
        if (!region) return own;
        const charts = [
            { box: this.box, frame: own },
            ...region.parts.map(({ box, viewport }) => ({ box, frame: viewport.captureFrame() }))
        ];
        return joinedFrames(this.root, theme.bg, charts, (context, place) => {
            const { height, paddingX, insetTop, insetLeft, title: type } = STORY_TITLE_CHIP;
            context.font = `${type.weight} ${type.size}px ${type.family}`;
            context.textBaseline = 'middle';
            for (const { box, title } of region.parts) {
                const { left, top, width } = place(box);
                const words = title.toUpperCase();
                const chip = Math.min(context.measureText(words).width + 2 * paddingX, width - 2 * insetLeft);
                context.fillStyle = theme.panel;
                context.fillRect(left + insetLeft, top + insetTop, chip, height);
                context.fillStyle = theme.label;
                context.fillText(words, left + insetLeft + paddingX, top + insetTop + height / 2, chip - 2 * paddingX);
            }
        });
    }

    destroy(): void {
        this.resizes.disconnect();
        if (this.widthFrame !== null) cancelAnimationFrame(this.widthFrame);
        this.removeRegion();
        this.story.chart.dispose();
        this.viewport.destroy();
        this.root.remove();
    }

    private resized(): void {
        this.arrange();
        const width = this.options.container.clientWidth;
        if (width === this.width || this.widthFrame !== null) return;
        // In the next frame: the charts learn of the size from observers of their own, some of them after this one.
        this.widthFrame = requestAnimationFrame(() => {
            this.widthFrame = null;
            this.width = width;
            this.options.onWidth();
        });
    }

    private places(): ReturnType<typeof companionPlaces> {
        const { container, prepared } = this.options;
        return companionPlaces(prepared.companions.length, { width: container.clientWidth, height: container.clientHeight });
    }

    /** Puts the companions where they go now, or takes them off. */
    private arrange(): void {
        const room = this.places();
        const places = this.shown ? room : null;
        if (places && this.region) {
            this.region.place(places);
            return;
        }
        // Only its size changed, of a stage with no companions on it.
        if (this.built && !places && !this.region && this.room === (room !== null)) return;
        this.room = room !== null;
        this.removeRegion();
        if (places) {
            const { prepared, decision, companionBars } = this.options;
            const { companions, story } = prepared;
            this.region = new CompanionRegion(
                {
                    parent: this.root,
                    companions,
                    formats: decision ? decision.companionFormats : companions.map((companion) => companion.priceFormat),
                    timeZone: story.timeZone,
                    theme: this.theme,
                    bars: companionBars
                },
                places
            );
            this.unlink = linkCharts(this.viewports);
            if (this.cursorTime !== null) this.showCompanions(this.cursorTime);
        }
        if (this.built) this.options.onCharts();
    }

    private showCompanions(cursorTime: number): void {
        this.cursorTime = cursorTime;
        this.region?.show(cursorTime, !this.story.blind);
    }

    private removeRegion(): void {
        this.unlink?.();
        this.unlink = null;
        this.region?.destroy();
        this.region = null;
    }
}
