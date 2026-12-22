import {
    parseTradeStory,
    prepareStory,
    ReplayClock,
    storyCallText,
    storyDecision,
    type PreparedStory,
    type ReplayTimeline,
    type StoryCall,
    type StoryDecision,
    type Unsubscribe
} from '@tapeplot/core';
import { BLIND_WORDS } from '@tapeplot/core/internal';
import { exportStoryStill, ReplayDriver, type ReplayFrameTime, type VisibilitySource } from '@tapeplot/web';
import { companionTitle, resultHeadline, storyHeaderText } from '@tapeplot/web/internal';
import type { ChartPicture, PageLook, PageRequests, PictureOf, ReplayReport, ReplayRequest } from '../src/protocol';
import type { PageReports, PageView } from './chartPage';
import { base64Of, pictureOf } from './pictures';
import { DescriptionReports } from './reports';
import { StoryStage, type StageFrame } from './storyStage';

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

/** A story that cannot be played blind was asked to be. */
class StoryBlindError extends Error {
    constructor() {
        super(BLIND_WORDS.unavailable);
        this.name = 'StoryBlindError';
    }
}

/** One playing of a story: its storyboard, the clock on it and the charts. */
interface Playing {
    /** The decision it plays blind up to; null for the ordinary replay. */
    readonly decision: StoryDecision | null;
    readonly timeline: ReplayTimeline;
    readonly driver: ReplayDriver;
    readonly stage: StoryStage;
    readonly stopFrames: Unsubscribe;
    /** The last chapter of a blind replay whose title the app has been told; every chapter's in an ordinary one. */
    told: number;
}

/**
 * A trade story's replay: the charts and their clock. Everything said around the chart goes to the app in words.
 *
 * A story played blind is played in two parts, each with charts and a clock of its own: up to the decision, then, from the
 * viewer's call on, the ordinary replay from there. Until the call the app is told nothing of the trade, and nothing the
 * replay has not come to: only what `BlindStoryChart` shows, and the titles of the chapters it has reached.
 */
export class StoryView implements PageView {
    private readonly container: HTMLElement;
    private readonly prepared: PreparedStory;
    /** Where a blind replay stops for the viewer's call; null for a story played as usual. */
    private readonly decision: StoryDecision | null;
    private readonly reports: PageReports;
    private readonly descriptions: DescriptionReports;
    private readonly companionBars: number | null;
    private look: PageLook;
    private reducedMotion: boolean;
    private companionsShown: boolean;
    private call: StoryCall | null;
    private playing: Playing;
    private reported: { at: number; report: ReplayReport } | null = null;
    private companionsReported = '';

    constructor(container: HTMLElement, reports: PageReports, look: PageLook, opening: PageRequests['openStory']['params']) {
        const prepared = prepareStory(parseTradeStory(opening.story));
        this.decision = opening.blind ? storyDecision(prepared) : null;
        if (opening.blind && !this.decision && opening.blindFallback === 'refuse') throw new StoryBlindError();
        this.container = container;
        this.prepared = prepared;
        this.reports = reports;
        this.look = look;
        this.reducedMotion = opening.reducedMotion;
        this.companionsShown = opening.companionsShown;
        this.companionBars = opening.companionBars;
        this.call = this.decision ? opening.call : null;
        this.descriptions = new DescriptionReports(
            () => this.playing.stage.describe(),
            (text) => reports.event('description', text)
        );
        this.playing = this.start({ time: opening.time ?? 0, speed: opening.speed, playing: opening.playing });
    }

    replay(request: ReplayRequest): null {
        const { driver, timeline } = this.playing;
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
                break;
            case 'call':
                this.makeCall(request.call);
                break;
            case 'replayBlind':
                if (!this.decision || this.call === null) throw new Error('Only a blind replay whose call was made is replayed blind');
                this.call = null;
                this.restart(0);
        }
        return null;
    }

    setReducedMotion(reduced: boolean): null {
        this.reducedMotion = reduced;
        this.playing.driver.setReducedMotion(reduced);
        return null;
    }

    setCompanionsShown(shown: boolean): null {
        this.companionsShown = shown;
        this.playing.stage.setCompanionsShown(shown);
        this.reportCompanions();
        return null;
    }

    setLook(look: PageLook): void {
        this.look = look;
        this.playing.stage.setTheme(look.theme);
        this.redraw();
    }

    redraw(): void {
        this.reported = null;
        this.show(this.playing, this.playing.driver.current());
    }

    setActive(active: boolean): void {
        visibility.setAway(!active);
    }

    async picture(of: PictureOf): Promise<ChartPicture> {
        const { stage, driver, decision } = this.playing;
        if (of === 'screen') return pictureOf(stage.capture(), stage.describe());
        if (decision)
            throw new Error(`A "${of}" picture shows the trade, so there is none until the viewer of a blind replay has made the call`);
        const { png, width, height, drawn } = await exportStoryStill(this.prepared, {
            format: of,
            theme: this.look.theme,
            time: driver.current().time
        });
        return { base64: await base64Of(png), width, height, description: drawn.texts.join('. ') };
    }

    destroy(): void {
        this.descriptions.stop();
        this.stop(this.playing);
    }

    private makeCall(call: StoryCall): void {
        const { decision, driver, timeline } = this.playing;
        if (!decision) throw new Error('There is no call to make: the story is not playing blind');
        if (timeline.positionAt(driver.current().time) < decision.position)
            throw new Error('The call is made once the replay has come to the decision');
        this.call = call;
        // The ordinary replay carries on from the decision: its storyboard stands there at the blind one's end.
        this.restart(timeline.duration);
    }

    /** Plays the part of the story that the call now says, from `time`, at the speed it had. */
    private restart(time: number): void {
        const { speed } = this.playing.driver.clock;
        this.stop(this.playing);
        this.reported = null;
        this.playing = this.start({ time, speed, playing: true });
    }

    /** Puts the charts and the clock of a part of the story on the page: blind up to the decision until the call, else all of it. */
    private start({ time, speed, playing }: { time: number; speed: number; playing: boolean }): Playing {
        const { prepared, container, companionsShown, companionBars } = this;
        const decision = this.call === null ? this.decision : null;
        const { timeline } = decision ?? prepared;
        const stage = new StoryStage({
            container,
            prepared,
            decision,
            theme: this.look.theme,
            companionsShown,
            companionBars,
            onCharts: () => this.chartsChanged(),
            onWidth: () => this.redraw()
        });
        const driver = new ReplayDriver(new ReplayClock(timeline.duration), {
            chapterEnd: (at) => timeline.timeOf(timeline.positionAt(at, true)),
            reducedMotion: this.reducedMotion,
            host: { document: visibility }
        });
        driver.setSpeed(speed);
        driver.seek(Math.min(time, timeline.duration));
        const started: Playing = {
            decision,
            timeline,
            driver,
            stage,
            told: decision ? timeline.chapterAt(driver.current().time) : timeline.chapters.length - 1,
            stopFrames: driver.subscribe((frame) => this.show(started, frame))
        };
        this.playing = started;
        this.reportStory(started);
        this.show(started, driver.current());
        this.chartsChanged();
        if (playing) driver.play();
        return started;
    }

    private stop({ stopFrames, driver, stage }: Playing): void {
        stopFrames();
        driver.dispose();
        stage.destroy();
    }

    /** The charts on the stage are others, or have more room or less. */
    private chartsChanged(): void {
        const { stage } = this.playing;
        this.descriptions.watch(stage.viewports);
        // At once: the words before are of charts that are gone, and a screen reader may read them before the next are due.
        this.descriptions.now();
        this.reportCompanions();
    }

    /** Tells the app the companions there are, whether they are wanted and whether they fit, unless it was told that last. */
    private reportCompanions(): void {
        const { companions } = this.prepared;
        if (companions.length === 0) return;
        const report = { titles: companions.map(companionTitle), shown: this.companionsShown, room: this.playing.stage.hasRoom };
        const text = JSON.stringify(report);
        if (text === this.companionsReported) return;
        this.companionsReported = text;
        this.reports.event('companions', report);
    }

    /** Tells the app the storyboard: of a blind replay, no title of a chapter it has not reached. */
    private reportStory({ timeline, told }: Playing): void {
        this.reports.event('story', {
            duration: timeline.duration,
            marks: timeline.chapters.map(({ kind, title }, i) => ({
                time: timeline.chapterStart(i),
                kind: i <= told ? (kind ?? null) : null,
                title: i <= told ? title : ''
            })),
            label: `${this.prepared.story.instrument.label} trade replay`
        });
    }

    private show(playing: Playing, time: ReplayFrameTime): void {
        const frame = playing.stage.show(time);
        const report = this.reportOf(playing, time, frame);
        const now = performance.now();
        const last = this.reported;
        if (last && time.playing && last.report.playing && last.report.chapter === report.chapter && now - last.at < REPLAY_REPORT_MS)
            return;
        if (report.chapter > playing.told) {
            playing.told = report.chapter;
            this.reportStory(playing);
        }
        this.reported = { at: now, report };
        this.reports.event('replay', report);
    }

    private reportOf({ decision, driver }: Playing, { time, playing }: ReplayFrameTime, drawn: StageFrame): ReplayReport {
        const { prepared, call } = this;
        const { theme } = this.look;
        const result = drawn.blind ? ({ state: 'flat' } as const) : drawn.frame.result;
        const { name, basis, headline, facts } = storyHeaderText({
            prepared,
            result,
            theme,
            illustrative: drawn.blind ? drawn.illustrative : drawn.frame.illustrative,
            blind: drawn.blind,
            basis: decision ? decision.priceBasis : prepared.priceBasis
        });
        const shown = { time, playing, speed: driver.clock.speed, name, basis, headline, facts };
        if (drawn.blind) {
            const { chapter, caption, asking } = drawn;
            return { ...shown, chapter, caption, decision: null, readings: [], blind: { asking, call: null, text: null } };
        }
        const { frame } = drawn;
        const evidence = frame.card?.evidence;
        const closed = result.state === 'closed' ? resultHeadline(result, theme).text : null;
        return {
            ...shown,
            chapter: frame.chapter,
            caption: frame.caption,
            decision: evidence
                ? { role: evidence.role, label: evidence.label, detail: evidence.detail ?? null, lines: evidence.lines ?? [] }
                : null,
            readings: frame.panes.map(({ title, value, color }) => ({ title, value, color })),
            blind: call === null ? null : { asking: false, call, text: storyCallText(call, prepared.story.side, closed) }
        };
    }
}
