import type { BarRange, CompanionMark, PreparedCompanion, PriceExtent, ReplayView, SceneItem } from '@tapeplot/core';
import { tradeRibbonStyle, withAlpha, type ChartTheme } from '../theme/tokens';
import { barAt, STORY_LOOK } from './storyScene';

/**
 * The scene of a companion at the story's cursor: the trade as far as it has happened, quietly, with no labels, so the
 * small chart says where the trade stands in its context without competing with the story's own chart.
 *
 * - On the story's own instrument each fill is a mark at its price, in the accent (the exit in the color of its
 *   result), with a hairline at its price running right, to the exit once the trade is closed and to the edge of the view
 *   while it is open.
 * - On another instrument the entry and the exit are thin upright lines at their times, over the bars in view.
 *
 * Everything comes from the view, so nothing still to come is drawn: a mark appears when its fill is reached, and is
 * placed by bars the view shows and the slot of the bar forming at the cursor, which is there whether or not anything of
 * that bar is shown.
 */

interface CompanionSceneInput {
    readonly companion: PreparedCompanion;
    readonly view: ReplayView<CompanionMark>;
    readonly theme: ChartTheme;
    /** The bars in view, so the trade's lines run to its right edge and the upright lines span its bars. */
    readonly range: BarRange;
}

/** How strongly a companion draws the trade: quieter than the story's own chart. */
const COMPANION_LOOK = {
    /** The opacity of a fill's price hairline. */
    hairline: STORY_LOOK.dimmed,
    /** The width of a fill's hairline and of an upright line at the entry or the exit, in CSS pixels. */
    lineWidth: 1
} as const;

const extent: PriceExtent = { min: 0, max: 0 };

/**
 * The slot of a time on a companion's view: the shown bar that holds it; the slot of the bar forming at the cursor when
 * it falls in that bar, shown or not; otherwise the boundary after the last bar opened before it (a time in a gap
 * between bars, such as outside another instrument's session).
 */
function companionSlot(view: ReplayView<CompanionMark>, interval: number, time: number): number {
    const forming = view.formingOpen;
    if (forming !== null && time >= forming) return view.closedBars;
    if (view.length === 0) return -0.5;
    const index = barAt(view, time);
    const open = view.time(index);
    if (time < open) return index - 0.5;
    return time < open + interval ? index : index + 0.5;
}

/** The scene items of a companion at its view's cursor. */
export function companionSceneItems(input: CompanionSceneInput): SceneItem[] {
    const { companion, view, theme, range } = input;
    const marks = view.items();
    if (marks.length === 0) return [];
    const interval = companion.companion.interval.seconds;
    const style = tradeRibbonStyle(theme);
    const colorOf = (mark: CompanionMark): string =>
        mark.outcome === 'profit' ? style.profit.fill : mark.outcome === 'loss' ? style.loss.fill : style.line;
    const items: SceneItem[] = [];

    if (companion.companion.relation === 'other') {
        // Over the bars in view, as the price scale fits them, so the lines take nothing from the fit.
        if (!view.extent(range.from - 0.5, range.to + 0.5, extent)) return items;
        for (const mark of marks) {
            const index = companionSlot(view, interval, mark.time);
            items.push({
                kind: 'segment',
                id: mark.id,
                from: { index, price: extent.min },
                to: { index, price: extent.max },
                stroke: colorOf(mark),
                width: COMPANION_LOOK.lineWidth,
                layer: 'below'
            });
        }
        return items;
    }

    const exit = marks.find((mark) => mark.kind === 'exit');
    const exitSlot = exit ? companionSlot(view, interval, exit.time) : null;
    for (const mark of marks) {
        if (mark.price === null) throw new Error(`The fill ${mark.id} on a companion of the story's own instrument has no price`);
        const index = companionSlot(view, interval, mark.time);
        const color = colorOf(mark);
        if (mark.kind !== 'exit') {
            const end = exitSlot ?? Math.max(range.to, index);
            items.push({
                kind: 'segment',
                id: mark.id,
                from: { index, price: mark.price },
                to: { index: Math.max(end, index), price: mark.price },
                stroke: withAlpha(color, COMPANION_LOOK.hairline),
                width: COMPANION_LOOK.lineWidth,
                layer: 'below'
            });
        }
        items.push({
            kind: 'marker',
            id: mark.id,
            at: { index, price: mark.price },
            shape: 'circle',
            radius: STORY_LOOK.markRadius,
            fill: color
        });
    }
    return items;
}
