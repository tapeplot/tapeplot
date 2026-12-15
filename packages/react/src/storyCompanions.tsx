import type { PreparedCompanion, PriceFormat, UnixSeconds } from '@tapeplot/core';
import { formatDuration } from '@tapeplot/core/internal';
import { AXIS_FONT_FAMILY, CompanionChart, type CanvasViewportHandle, type CanvasViewportOptions, type ChartTheme } from '@tapeplot/web';
import { replayBehavior } from '@tapeplot/web/internal';
import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { ValueChip } from './chrome';
import { Chart, MainPane } from './components';
import { useViewportChart } from './replayChart';

/**
 * A story's companions under its chart (see `StoryCompanion`): small charts played on the story's clock, each drawn at
 * the story's cursor time by a `CompanionChart`, with a title chip naming its instrument and interval.
 */

/** The sizes of the companions' region, in CSS pixels. */
export const STORY_COMPANIONS = {
    /** The height of one companion in the full layout, and in the embedded layout. */
    height: { full: 180, embedded: 140 },
    /** The narrowest a companion is drawn in a row; narrower, the full layout stacks them in a column. */
    minWidth: 280,
    /** The space between the story's chart and the companions, and between companions. */
    gap: 12,
    /** The least height the story's own chart keeps above the companions in the embedded layout. */
    embeddedChartMin: 240
} as const;

/**
 * How the companions are laid out: in a `row` under the story's chart, in a `column` (stacked, the full layout when the
 * player is narrow), or `hidden`.
 */
type CompanionArrangement = 'row' | 'column' | 'hidden';

/**
 * Where the companions go, given the layout, how many there are, and the size of the area the story's chart and the
 * companions share (null, or a width of 0, while it is not known):
 *
 * - `full`: a row when each companion gets `minWidth` or more, else a column; a row while the width is not known.
 * - `embedded`: a row when each companion gets `minWidth` or more and the area is tall enough for the story's chart to
 *   keep `embeddedChartMin` above a row of `height.embedded`; otherwise hidden, as it is while the size is not known. So
 *   at the layout's own 800 by 500 they are hidden; a host that makes the embedded player taller shows them.
 * - `preview`: hidden.
 */
export function companionArrangement(
    layout: 'full' | 'embedded' | 'preview',
    count: number,
    area: { width: number; height: number } | null
): CompanionArrangement {
    if (layout === 'preview' || count === 0) return 'hidden';
    const known = area !== null && area.width > 0;
    const rowFits = known && area.width >= count * STORY_COMPANIONS.minWidth + (count - 1) * STORY_COMPANIONS.gap;
    if (layout === 'full') return !known || rowFits ? 'row' : 'column';
    const tallEnough = known && area.height >= STORY_COMPANIONS.embeddedChartMin + STORY_COMPANIONS.gap + STORY_COMPANIONS.height.embedded;
    return rowFits && tallEnough ? 'row' : 'hidden';
}

/** The height the companions add under the story's chart, the gap above them included; 0 when hidden. */
export function companionRegionHeight(arrangement: CompanionArrangement, count: number, layout: 'full' | 'embedded'): number {
    if (arrangement === 'hidden') return 0;
    const { gap } = STORY_COMPANIONS;
    const height = STORY_COMPANIONS.height[layout];
    return gap + (arrangement === 'row' ? height : count * height + (count - 1) * gap);
}

/** "DEMO · 1D": a companion's instrument and interval, as its title chip names it. */
function companionTitle(companion: PreparedCompanion): string {
    const { instrument, interval } = companion.companion;
    return `${instrument.label} · ${interval.label ?? formatDuration(interval.seconds)}`;
}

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
