import type { PreparedCompanion, PriceFormat, UnixSeconds } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, CompanionChart, type CanvasViewportHandle, type CanvasViewportOptions, type ChartTheme } from '@tapeplot/web';
import { STORY_COMPANIONS, companionTitle, replayBehavior, type CompanionArrangement } from '@tapeplot/web/internal';
import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { ValueChip } from './chrome';
import { Chart, MainPane } from './components';
import { useViewportChart } from './replayChart';

/**
 * A story's companions under its chart (see `StoryCompanion`): small charts played on the story's clock, each drawn at
 * the story's cursor time by a `CompanionChart`, with a title chip naming its instrument and interval.
 */

/**
 * The size of an element, read before paint and again whenever it changes size (where `ResizeObserver` exists); null
 * until it has been read.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } | null {
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const read = (): void => {
            const width = element.clientWidth;
            const height = element.clientHeight;
            setSize((previous) => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
        };
        read();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(read);
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return size;
}

interface StoryCompanionsProps {
    companions: readonly PreparedCompanion[];
    arrangement: Exclude<CompanionArrangement, 'hidden'>;
    layout: 'full' | 'embedded';
    theme: ChartTheme;
    timeZone: string;
    /** The story's cursor time, which they are drawn at; null before the story's first frame, when they draw nothing. */
    cursorTime: UnixSeconds | null;
    /** Bar slots in view in each (see `CompanionChartOptions`). */
    bars?: number;
    /** Whether the trade's marks are drawn (see `CompanionChart.show`); true by default, false while a story plays blind. */
    trade?: boolean;
    /**
     * Each companion's price format, in their order, in place of its own (`PreparedCompanion.priceFormat`), as a story
     * played blind writes indexed prices from the decision (`StoryDecision.companionFormats`).
     */
    priceFormats?: readonly (PriceFormat | null)[];
    createViewport?: (options: CanvasViewportOptions) => CanvasViewportHandle;
}

/** The companions' region: a row or a column of small charts, each with its title chip. */
export function StoryCompanions(props: StoryCompanionsProps): ReactNode {
    const { companions, arrangement, layout, theme, timeZone, cursorTime, bars, trade = true, priceFormats, createViewport } = props;
    if (priceFormats !== undefined && priceFormats.length !== companions.length) {
        throw new Error(`StoryCompanions: ${priceFormats.length} price formats for ${companions.length} companions`);
    }
    const height = STORY_COMPANIONS.height[layout];
    const row = arrangement === 'row';
    return (
        <div
            role="group"
            aria-label="Companion charts"
            style={{ display: 'flex', flexDirection: row ? 'row' : 'column', gap: STORY_COMPANIONS.gap, flex: 'none' }}
            data-tapeplot-companions={arrangement}
        >
            {companions.map((companion, k) => {
                const title = companionTitle(companion);
                const format = priceFormats === undefined ? companion.priceFormat : priceFormats[k]!;
                return (
                    <div
                        key={companion.companion.id}
                        style={{ position: 'relative', flex: row ? '1 1 0' : 'none', minWidth: 0, height }}
                        data-tapeplot-companion={companion.companion.id}
                    >
                        <Chart
                            theme={theme}
                            barIntervalSeconds={companion.companion.interval.seconds}
                            timeZone={timeZone}
                            priceDecimals={companion.companion.instrument.decimals ?? 2}
                            fontFamily={AXIS_FONT_FAMILY}
                            label={`${title} price chart, at the replay's time`}
                            behavior={replayBehavior(companion.prices)}
                            style={{ position: 'absolute', inset: 0 }}
                            {...(createViewport ? { createViewport } : {})}
                        >
                            <MainPane {...(format ? { scale: { format } } : {})}>
                                <CompanionLayer companion={companion} theme={theme} cursorTime={cursorTime} bars={bars} trade={trade} />
                                <ValueChip variant="title" label={title} />
                            </MainPane>
                        </Chart>
                    </div>
                );
            })}
        </div>
    );
}

/** Draws a companion on the chart it is in, at the story's cursor time. */
function CompanionLayer(props: {
    companion: PreparedCompanion;
    theme: ChartTheme;
    cursorTime: UnixSeconds | null;
    bars: number | undefined;
    trade: boolean;
}): null {
    const { companion, theme, cursorTime, bars, trade } = props;
    const live = useViewportChart(
        theme,
        (viewport, initial) => new CompanionChart(viewport, companion, initial, bars === undefined ? {} : { bars }),
        [companion, bars]
    );
    useLayoutEffect(() => {
        if (live && !live.viewport.isDestroyed() && cursorTime !== null) live.chart.show(cursorTime, trade);
    }, [live?.chart, live?.viewport, cursorTime, theme, trade]);
    return null;
}
