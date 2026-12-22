import { darkTheme } from '@tapeplot/web';
import type { ChartPicture, PageEvents, PageLook, PageRequest, PictureOf } from '../src/protocol';
import { ChartView } from './chartView';
import { loadFonts } from './fonts';
import { StoryView } from './storyView';
import { TouchWatch } from './touchWatch';

/** What the page tells the app. */
export interface PageReports {
    event<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void;
}

/** What a chart or a replay on the page can do whichever it is. */
export interface PageView {
    setLook(look: PageLook): void;
    /** The page's faces changed, so what was drawn with others is drawn again. */
    redraw(): void;
    setActive(active: boolean): void;
    picture(of: PictureOf): Promise<ChartPicture>;
    destroy(): void;
}

const FIRST_LOOK: PageLook = { theme: darkTheme, textScale: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } };

/** The page: one chart or one replay at a time in the whole of it, as the app's requests say. */
export class ChartPage {
    private readonly container: HTMLElement;
    private readonly reports: PageReports;
    private look = FIRST_LOOK;
    private view: ChartView | StoryView | null = null;
    private active = true;

    constructor(container: HTMLElement, reports: PageReports) {
        this.container = container;
        this.reports = reports;
        new TouchWatch(container, (held) => reports.event('touch', held));
        this.applyLook();
    }

    /** Carries out a request. Returns its result, or a promise of it. */
    handle(request: PageRequest): unknown {
        switch (request.type) {
            case 'look':
                this.look = request.params;
                this.applyLook();
                this.view?.setLook(this.look);
                return null;
            case 'fonts':
                return loadFonts(request.params.faces).then(() => this.view?.redraw() ?? null);
            case 'openChart':
                this.close();
                return this.show(new ChartView(this.container, this.reports, this.look, request.params));
            case 'openStory':
                this.close();
                return this.show(new StoryView(this.container, this.reports, this.look, request.params));
            case 'close':
                this.close();
                return null;
            case 'picture':
                return this.shown().picture(request.params.of);
            case 'setActive':
                this.active = request.params.active;
                this.view?.setActive(this.active);
                return null;
            case 'replay':
                return this.story().replay(request.params);
            case 'setReducedMotion':
                return this.story().setReducedMotion(request.params.reduced);
            case 'setCompanionsShown':
                return this.story().setCompanionsShown(request.params.shown);
            case 'setBars':
                return this.chart().setBars(request.params.bars);
            case 'updateBars':
                return this.chart().updateBars(request.params.bars);
            case 'setBehavior':
                return this.chart().setBehavior(request.params.changes);
            case 'dispatch':
                return this.chart().dispatch(request.params.command);
            case 'setStudyData':
                return this.chart().setStudyData(request.params.study, request.params.outputs);
            case 'setStudyValue':
                return this.chart().setStudyValue(request.params);
            case 'drawings':
                return this.chart().drawing(request.params);
        }
    }

    private show(view: ChartView | StoryView): null {
        this.view = view;
        if (!this.active) view.setActive(false);
        return null;
    }

    private close(): void {
        const { view } = this;
        this.view = null;
        view?.destroy();
    }

    private shown(): PageView {
        if (!this.view) throw new Error('Nothing is open on the chart page');
        return this.view;
    }

    private chart(): ChartView {
        if (this.view instanceof ChartView) return this.view;
        throw new Error('No chart is open on the chart page');
    }

    private story(): StoryView {
        if (this.view instanceof StoryView) return this.view;
        throw new Error('No story is open on the chart page');
    }

    /**
     * Larger text is a page zoomed by the viewport's scale: the chart is laid out in fewer, larger CSS pixels, so its text,
     * marks and touch targets grow together. `pixelRatio` tells the chart, which reads `devicePixelRatio`, of the zoom, so
     * its canvas still has one pixel for each of the screen's.
     */
    private applyLook(): void {
        const { theme, textScale, insets } = this.look;
        const viewport = document.querySelector('meta[name=viewport]');
        if (!viewport) throw new Error('The chart page has no viewport');
        // With no width named, the page is as wide as the WebView at this scale. Naming the device's would have WebKit lay out a
        // page wider than its view.
        const content = `initial-scale=${textScale}, minimum-scale=${textScale}, maximum-scale=${textScale}, user-scalable=no`;
        if (viewport.getAttribute('content') !== content) viewport.setAttribute('content', content);
        pixelRatio.scale = textScale;
        document.documentElement.style.background = theme.bg;
        const edge = (points: number): string => `${points / textScale}px`;
        Object.assign(this.container.style, {
            top: edge(insets.top),
            right: edge(insets.right),
            bottom: edge(insets.bottom),
            left: edge(insets.left)
        });
    }
}

/** The page's zoom, which `main.ts` puts into `devicePixelRatio`. */
export const pixelRatio = { scale: 1 };
