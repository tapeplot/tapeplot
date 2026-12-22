import type { PreparedCompanion } from '@tapeplot/core';
import { deepFreeze, formatDuration } from '@tapeplot/core/internal';

/*
 * Where a story's companions go under its chart and what names them: the one source for the players of the React and the
 * React Native packages.
 */

/** The sizes of the companions' region, in CSS pixels. */
export const STORY_COMPANIONS = /* @__PURE__ */ deepFreeze({
    /** The height of one companion in the full layout, and in the embedded layout. */
    height: { full: 180, embedded: 140 },
    /** The narrowest a companion is drawn in a row; narrower, the full layout stacks them in a column. */
    minWidth: 280,
    /** The space between the story's chart and the companions, and between companions. */
    gap: 12,
    /** The least height the story's own chart keeps above the companions in the embedded layout. */
    embeddedChartMin: 240
} as const);

/**
 * How the companions are laid out: in a `row` under the story's chart, in a `column` (stacked, the full layout when the
 * player is narrow), or `hidden`.
 */
export type CompanionArrangement = 'row' | 'column' | 'hidden';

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
export function companionTitle(companion: PreparedCompanion): string {
    const { instrument, interval } = companion.companion;
    return `${instrument.label} · ${interval.label ?? formatDuration(interval.seconds)}`;
}
