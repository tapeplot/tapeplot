import type { PreparedStory, StoryDecision } from '@tapeplot/core';
import { sameBoxes } from '@tapeplot/core/internal';
import {
    AXIS_FONT_FAMILY,
    BlindStoryChart,
    STORY_CHROME,
    StoryChart,
    type BlindFrame,
    type CanvasViewportHandle,
    type CanvasViewportOptions,
    type CardBox,
    type ChartTheme,
    type StoryFrame
} from '@tapeplot/web';
import { STORY_COMPANIONS, replayBehavior, storyKeepClearBoxes } from '@tapeplot/web/internal';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Chart, MainPane } from './components';
import { LinkedCharts } from './link';
import { useViewportChart } from './replayChart';
import { DecisionCard, DockedCard, sameShown, type CardShown } from './storyCards';
import { StoryPaneTitles } from './storyChromeParts';
import { StoryCompanions, useElementSize } from './storyCompanions';
import type { Playback, StoryLayout } from './storyPlayback';

export interface VisibleCompanions {
    arrangement: 'column' | 'row';
    layout: 'full' | 'embedded';
}

export interface StoryStageProps {
    stageRef: RefObject<HTMLDivElement | null>;
    stageHeight: number;
    prepared: PreparedStory;
    theme: ChartTheme;
    layout: StoryLayout;
    hidden: StoryDecision | null;
    playback: Playback;
    frame: StoryFrame | null;
    priceFormat: PreparedStory['priceFormat'];
    cursorTime: number | null;
    visibleCompanions: VisibleCompanions | null;
    companionBars: number | undefined;
    createViewport: ((options: CanvasViewportOptions) => CanvasViewportHandle) | undefined;
    onBlindFrame: (frame: BlindFrame) => void;
    onFrame: (frame: StoryFrame) => void;
}

interface StageCardState {
    cardOn: boolean;
    docked: boolean;
    dockedSpec: { chart: number; dock: number } | null;
}

function resolveStageCard(params: {
    hidden: StoryDecision | null;
    frame: StoryFrame | null;
    layout: StoryLayout;
    cardShown: CardShown | null;
    dockHeight: number;
    chartHeight: number;
}): StageCardState {
    const { hidden, frame, layout, cardShown, dockHeight, chartHeight } = params;
    const hasCard = frame !== null && frame.card != null;
    const cardOn = hidden === null && hasCard && layout !== 'preview';
    const docked = cardOn && cardShown !== null && cardShown.kind === 'dock';
    const dockRoom = dockHeight > 0 ? dockHeight + STORY_COMPANIONS.gap : 0;
    return { cardOn, docked, dockedSpec: docked ? { chart: chartHeight, dock: dockRoom } : null };
}

function companionExtraProps(
    hidden: StoryDecision | null,
    companionBars: number | undefined,
    createViewport: StoryStageProps['createViewport']
): Partial<Parameters<typeof StoryCompanions>[0]> {
    return {
        ...(hidden ? { trade: false, priceFormats: hidden.companionFormats } : {}),
        ...(companionBars === undefined ? {} : { bars: companionBars }),
        ...(createViewport ? { createViewport } : {})
    };
}

export function StoryStage(props: StoryStageProps): ReactNode {
    const {
        stageRef,
        stageHeight,
        prepared,
        theme,
        layout,
        hidden,
        playback,
        frame,
        priceFormat,
        cursorTime,
        visibleCompanions,
        companionBars,
        createViewport,
        onBlindFrame,
        onFrame
    } = props;
    // The replay chart's description opens with the interval, which nothing else the player reads out says. Its
    // instrument is left out: the chart's name ("DEMO price chart, replayed") and the player's both say it already, and a
    // screen reader reads the name just before the description. The player's own description is only the price basis.
    const chartAccess = useMemo(() => ({ interval: prepared.story.interval.label }), [prepared]);
    // What is drawn over the chart, which the story's labels keep off: the lower panes' title chips and a floating card;
    // and a card that does not fit over the chart, docked under it, the chart giving up the height.
    const [chips, setChips] = useState<readonly CardBox[]>([]);
    const [cardShown, setCardShown] = useState<CardShown | null>(null);
    const [dockHeight, setDockHeight] = useState(0);
    const chartBox = useRef<HTMLDivElement>(null);
    const chartSize = useElementSize(chartBox);
    const keepClear = useMemo(() => (cardShown?.kind === 'float' ? [...chips, cardShown.box] : chips), [chips, cardShown]);
    const cardState = resolveStageCard({
        hidden,
        frame,
        layout,
        cardShown,
        dockHeight,
        chartHeight: chartSize ? chartSize.height : 0
    });
    const { companions } = prepared;
    return (
        <Linked linked={companions.length > 0}>
            <div
                ref={stageRef}
                style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, gap: STORY_COMPANIONS.gap }}
            >
                <div ref={chartBox} style={{ position: 'relative', flex: '1 1 auto', minHeight: 0 }} data-tapeplot-story-chart="">
                    <Chart
                        theme={theme}
                        barIntervalSeconds={prepared.story.interval.seconds}
                        timeZone={prepared.story.timeZone}
                        priceDecimals={prepared.story.instrument.decimals ?? 2}
                        fontFamily={AXIS_FONT_FAMILY}
                        label={`${prepared.story.instrument.label} price chart, replayed`}
                        access={chartAccess}
                        behavior={replayBehavior(prepared.prices)}
                        style={{ position: 'absolute', inset: 0 }}
                        {...(createViewport ? { createViewport } : {})}
                    >
                        <MainPane {...(priceFormat ? { scale: { format: priceFormat } } : {})}>
                            <StoryChartLayers
                                prepared={prepared}
                                hidden={hidden}
                                theme={theme}
                                playback={playback}
                                keepClear={keepClear}
                                frame={frame}
                                cardOn={cardState.cardOn}
                                chips={chips}
                                stageHeight={stageHeight}
                                dockedSpec={cardState.dockedSpec}
                                onBlindFrame={onBlindFrame}
                                onFrame={onFrame}
                                onBoxes={(next) => setChips((previous) => (sameBoxes(previous, next) ? previous : next))}
                                onCardShown={(next) => setCardShown((previous) => (sameShown(previous, next) ? previous : next))}
                            />
                        </MainPane>
                    </Chart>
                </div>
                {cardState.docked && frame && (
                    <DockedCard
                        frame={frame}
                        theme={theme}
                        maxHeight={STORY_CHROME.dockMaxShare * stageHeight}
                        onHeight={(height) => setDockHeight((previous) => (previous === height ? previous : height))}
                    />
                )}
                {visibleCompanions && (
                    <StoryCompanions
                        companions={companions}
                        arrangement={visibleCompanions.arrangement}
                        layout={visibleCompanions.layout}
                        theme={theme}
                        timeZone={prepared.story.timeZone}
                        cursorTime={cursorTime}
                        {...companionExtraProps(hidden, companionBars, createViewport)}
                    />
                )}
            </div>
        </Linked>
    );
}

function StoryChartLayers(props: {
    prepared: PreparedStory;
    hidden: StoryDecision | null;
    theme: ChartTheme;
    playback: Playback;
    keepClear: readonly CardBox[];
    frame: StoryFrame | null;
    cardOn: boolean;
    chips: readonly CardBox[];
    stageHeight: number;
    dockedSpec: { chart: number; dock: number } | null;
    onBlindFrame: (frame: BlindFrame) => void;
    onFrame: (frame: StoryFrame) => void;
    onBoxes: (boxes: readonly CardBox[]) => void;
    onCardShown: (shown: CardShown | null) => void;
}): ReactNode {
    const {
        prepared,
        hidden,
        theme,
        playback,
        keepClear,
        frame,
        cardOn,
        chips,
        stageHeight,
        dockedSpec,
        onBlindFrame,
        onFrame,
        onBoxes,
        onCardShown
    } = props;
    const chapterSteps = playback.reducedMotion && playback.playing;
    const showTitles = hidden === null && frame !== null && frame.panes.length > 0;
    return (
        <>
            {hidden ? (
                <BlindLayer
                    prepared={prepared}
                    decision={hidden}
                    theme={theme}
                    time={playback.time}
                    chapterSteps={chapterSteps}
                    onFrame={onBlindFrame}
                />
            ) : (
                <StoryLayer
                    prepared={prepared}
                    theme={theme}
                    time={playback.time}
                    chapterSteps={chapterSteps}
                    keepClear={keepClear}
                    onFrame={onFrame}
                />
            )}
            {showTitles && <StoryPaneTitles panes={frame.panes} onBoxes={onBoxes} />}
            {cardOn && frame && (
                <DecisionCard frame={frame} theme={theme} chips={chips} stage={stageHeight} docked={dockedSpec} onShown={onCardShown} />
            )}
        </>
    );
}

/** Its children inside one `<LinkedCharts>` when `linked`, so the crosshair follows the time across them; else as they are. */
function Linked({ linked, children }: { linked: boolean; children: ReactNode }): ReactNode {
    return linked ? <LinkedCharts>{children}</LinkedCharts> : children;
}

/**
 * Draws the story on the chart it is in, at the time given, and reports each frame. Its labels keep off `keepClear`,
 * what the player draws over the chart (the floating card, the lower panes' title chips), given as boxes from the main
 * pane's top-left corner across every pane.
 */
function StoryLayer(props: {
    prepared: PreparedStory;
    theme: ChartTheme;
    time: number;
    chapterSteps: boolean;
    keepClear: readonly CardBox[];
    onFrame: (frame: StoryFrame) => void;
}): null {
    const { prepared, theme, time, chapterSteps, keepClear, onFrame } = props;
    const live = useViewportChart(theme, (viewport, initial) => new StoryChart(viewport, prepared, initial), [prepared]);
    const report = useRef(onFrame);
    report.current = onFrame;
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) live.chart.keepClear(storyKeepClearBoxes(live.viewport, keepClear));
    }, [live?.chart, live?.viewport, keepClear]);
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) report.current(live.chart.show(time, chapterSteps));
    }, [live?.chart, live?.viewport, time, chapterSteps, theme]);
    return null;
}

/** Draws a story played blind on the chart it is in, at the time given, and reports each frame. */
function BlindLayer(props: {
    prepared: PreparedStory;
    decision: StoryDecision;
    theme: ChartTheme;
    time: number;
    chapterSteps: boolean;
    onFrame: (frame: BlindFrame) => void;
}): null {
    const { prepared, decision, theme, time, chapterSteps, onFrame } = props;
    // Given the story's bars only, never the story.
    const live = useViewportChart(theme, (viewport, initial) => new BlindStoryChart(viewport, prepared.source, decision, initial), [
        prepared.source,
        decision
    ]);
    const report = useRef(onFrame);
    report.current = onFrame;
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed()) report.current(live.chart.show(time, chapterSteps));
    }, [live?.chart, live?.viewport, time, chapterSteps, theme]);
    return null;
}
