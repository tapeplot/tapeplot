import { parseTradeStory, prepareStory, ReplayClock, type PreparedStory, type Unsubscribe } from '@tapeplot/core';
import {
    createCanvasViewport,
    exportStoryStill,
    ReplayDriver,
    StoryChart,
    type CanvasViewportHandle,
    type ReplayFrameTime,
    type StoryFrame,
    type VisibilitySource
} from '@tapeplot/web';
import { replayBehavior, storyHeaderText } from '@tapeplot/web/internal';
import type { ChartPicture, PageLook, PageRequests, PictureOf, ReplayReport, ReplayRequest } from '../src/protocol';
import type { PageReports, PageView } from './chartPage';
import { base64Of, pictureOf } from './pictures';
import { DescriptionReports } from './reports';

/** The least time between two reports of a replay that is playing and shows the same chapter, in milliseconds. */
const REPLAY_REPORT_MS = 66;

/** Whether the replay may run, as the driver asks a page: hidden while the page is, or while the app says it is away. */
class AppVisibility implements VisibilitySource {
    private readonly listeners = new Set<() => void>();
    private away = false;

    constructor() {
        document.addEventListener('visibilitychange', () => this.tell());
    }

    get visibilityState(): DocumentVisibilityState {
        return this.away ? 'hidden' : document.visibilityState;
    }

    setAway(away: boolean): void {
        if (away === this.away) return;
        this.away = away;
        this.tell();
    }

    addEventListener(_type: 'visibilitychange', listener: () => void): void {
        this.listeners.add(listener);
    }

    removeEventListener(_type: 'visibilitychange', listener: () => void): void {
        this.listeners.delete(listener);
    }

    private tell(): void {
        for (const listener of [...this.listeners]) listener();
    }
}

const visibility = new AppVisibility();

/** A trade story's replay: the chart and its clock. Everything said around the chart goes to the app in words. */
export class StoryView implements PageView {
    private readonly prepared: PreparedStory;
    private readonly viewport: CanvasViewportHandle;
    private readonly chart: StoryChart;
    private readonly driver: ReplayDriver;
    private readonly reports: PageReports;
    private readonly descriptions: DescriptionReports;
    private readonly stopFrames: Unsubscribe;
    private look: PageLook;
    private reported: { at: number; report: ReplayReport } | null = null;

    constructor(container: HTMLElement, reports: PageReports, look: PageLook, opening: PageRequests['openStory']['params']) {
        const prepared = prepareStory(parseTradeStory(opening.story));
        const { story, timeline } = prepared;
        this.prepared = prepared;
        this.reports = reports;
        this.look = look;
        this.viewport = createCanvasViewport({
            container,
            theme: look.theme,
            barIntervalSeconds: story.interval.seconds,
            timeZone: story.timeZone,
            label: `${story.instrument.label} price chart, replayed`,
            access: { instrument: story.instrument.label, interval: story.interval.label ?? null },
            // A finger works the replay and the app's own view speaks for it, so its description offers no keys.
            behavior: { ...replayBehavior(prepared.prices), keyboard: false },
            priceDecimals: story.instrument.decimals ?? 2
        });
        try {
            if (prepared.priceFormat) this.viewport.setPriceScale(0, { format: prepared.priceFormat });
            this.chart = new StoryChart(this.viewport, prepared, look.theme);
        } catch (error) {
            this.viewport.destroy();
            throw error;
        }
        this.driver = new ReplayDriver(new ReplayClock(timeline.duration), {
            chapterEnd: (time) => timeline.timeOf(timeline.positionAt(time, true)),
            reducedMotion: opening.reducedMotion,
            host: { document: visibility }
        });
        this.driver.setSpeed(opening.speed);
        if (opening.time !== null) this.driver.seek(opening.time);
        this.descriptions = new DescriptionReports(this.viewport, (text) => reports.event('description', text));
        reports.event('story', {
            duration: timeline.duration,
            marks: timeline.chapters.map((chapter, i) => ({
                time: timeline.chapterStart(i),
                kind: chapter.kind ?? null,
                title: chapter.title
            })),
            label: `${story.instrument.label} trade replay`
        });
        this.stopFrames = this.driver.subscribe((frame) => this.show(frame));
        this.show(this.driver.current());
        if (opening.playing) this.driver.play();
    }

    replay(request: ReplayRequest): null {
        const { driver } = this;
        const { timeline } = this.prepared;
        switch (request.action) {
            case 'play':
                driver.play();
                break;
            case 'pause':
                driver.pause();
                break;
            case 'seek':
                driver.seek(Math.min(request.time, timeline.duration));
                break;
            case 'step':
                driver.pause();
                driver.seek(timeline.stepTime(driver.current().time, request.direction));
                break;
            case 'setSpeed':
                driver.setSpeed(request.speed);
        }
        return null;
    }

    setReducedMotion(reduced: boolean): null {
        this.driver.setReducedMotion(reduced);
        return null;
    }

    setLook(look: PageLook): void {
        this.look = look;
        this.chart.setTheme(look.theme);
        this.redraw();
    }

    redraw(): void {
        this.reported = null;
        this.show(this.driver.current());
    }

    setActive(active: boolean): void {
        visibility.setAway(!active);
    }

    async picture(of: PictureOf): Promise<ChartPicture> {
        if (of === 'screen') return pictureOf(this.viewport.captureFrame(), this.viewport.description().text);
        const { png, width, height, drawn } = await exportStoryStill(this.prepared, {
            format: of,
            theme: this.look.theme,
            time: this.driver.current().time
        });
        return { base64: await base64Of(png), width, height, description: drawn.texts.join('. ') };
    }

    destroy(): void {
        this.stopFrames();
        this.descriptions.stop();
        this.driver.dispose();
        this.chart.dispose();
        this.viewport.destroy();
    }

    private show(time: ReplayFrameTime): void {
        const frame = this.chart.show(time.time, time.playing && time.reducedMotion);
        const report = this.reportOf(time, frame);
        const now = performance.now();
        const last = this.reported;
        if (last && time.playing && last.report.playing && last.report.chapter === report.chapter && now - last.at < REPLAY_REPORT_MS)
            return;
        this.reported = { at: now, report };
        this.reports.event('replay', report);
    }

    private reportOf({ time, playing }: ReplayFrameTime, frame: StoryFrame): ReplayReport {
        const { prepared } = this;
        const { name, basis, headline, facts } = storyHeaderText({
            prepared,
            result: frame.result,
            theme: this.look.theme,
            illustrative: frame.illustrative,
            blind: false,
            basis: prepared.priceBasis
        });
        const evidence = frame.card?.evidence;
        return {
            time,
            playing,
            speed: this.driver.clock.speed,
            chapter: frame.chapter,
            caption: frame.caption,
            name,
            basis,
            headline,
            facts,
            decision: evidence
                ? { role: evidence.role, label: evidence.label, detail: evidence.detail ?? null, lines: evidence.lines ?? [] }
                : null,
            readings: frame.panes.map(({ title, value, color }) => ({ title, value, color }))
        };
    }
}
