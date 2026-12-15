import type { PaneCoordinates, PaneIndex, PaneSize } from '@tapeplot/core';
import type { CardBox } from './decisionCard';
import type { StoryFrame, StoryKeepClear } from './storyChart';
import { STORY_CHROME } from './storyChrome';

/**
 * Where a story's decision card and the lower panes' title chips stand against the chart, worked out from a viewport's
 * layout alone: the player's, on a screen, and an exported picture's, drawn off it, place them by the same rules.
 */

/** The parts of a viewport that placing a card reads: each pane's coordinates, its top and its size. */
export interface CardViewport {
    coordinates(pane: PaneIndex): PaneCoordinates;
    paneTop(pane: PaneIndex): number;
    paneSizes(): PaneSize[];
}

/**
 * A bar index and value in pane `pane` as a position from the main pane's top-left corner, with the height of the
 * panes from the main pane's top to the bottom of the last. Null while the pane has no layout or no price scale.
 */
export function storyStackPoint(
    viewport: CardViewport,
    pane: PaneIndex,
    index: number,
    price: number
): { x: number; y: number; stackHeight: number } | null {
    const sizes = viewport.paneSizes();
    const lastIndex = sizes.length - 1;
    if (pane > lastIndex) return null;
    const coordinates = viewport.coordinates(pane);
    const x = coordinates.indexToX(index);
    const y = coordinates.priceToY(price);
    if (x === null || y === null) return null;
    const top = viewport.paneTop(0);
    return { x, y: viewport.paneTop(pane) - top + y, stackHeight: viewport.paneTop(lastIndex) + sizes[lastIndex]!.height - top };
}

/** Boxes given from the main pane's top-left corner (a card, the title chips) as the boxes of each pane they cross. */
export function storyKeepClearBoxes(viewport: CardViewport, boxes: readonly CardBox[]): StoryKeepClear[] {
    const out: StoryKeepClear[] = [];
    const top = viewport.paneTop(0);
    for (const [pane, size] of viewport.paneSizes().entries()) {
        const offset = viewport.paneTop(pane) - top;
        for (const box of boxes) {
            if (box.bottom <= offset || box.top >= offset + size.height) continue;
            out.push({ pane, left: box.left, top: box.top - offset, right: box.right, bottom: box.bottom - offset });
        }
    }
    return out;
}

/**
 * What a card keeps off, from the main pane's top-left corner: `avoid`, the bars of `StoryFrame.card.avoid`, from high
 * to low over their slots; before them (`keepOff`, see `decisionCardPlacement`), the lit marks and labels of
 * `StoryFrame.card.clear`, each moved inside its pane as the layout moves a label that would cross an edge, the title
 * chips, and, anchored in a lower pane, room for its reading (`STORY_CHROME.cardReadingRoom`); and before everything
 * (`protect`), the trade's own of `StoryFrame.card.clear`: its flags, turned back at a pane's edge as the layout turns
 * them, and its executions' marks and labels. Null while a pane has no layout.
 */
export function storyCardAvoid(
    viewport: CardViewport,
    card: NonNullable<StoryFrame['card']>,
    point: { x: number; y: number },
    chips: readonly CardBox[]
): { avoid: CardBox[]; keepOff: CardBox[]; protect: CardBox[] } | null {
    const coordinates = viewport.coordinates(0);
    const avoid: CardBox[] = [];
    const keepOff: CardBox[] = [...chips];
    const protect: CardBox[] = [];
    for (const bar of card.avoid) {
        const left = coordinates.indexToX(bar.index - 0.5);
        const right = coordinates.indexToX(bar.index + 0.5);
        const top = coordinates.priceToY(bar.high);
        const bottom = coordinates.priceToY(bar.low);
        if (left === null || right === null || top === null || bottom === null) return null;
        avoid.push({ left, right, top: Math.min(top, bottom), bottom: Math.max(top, bottom) });
    }
    const top = viewport.paneTop(0);
    const sizes = viewport.paneSizes();
    for (const clear of card.clear) {
        const pane = viewport.coordinates(clear.pane);
        const size = sizes[clear.pane];
        const x = pane.indexToX(clear.index);
        const y = pane.priceToY(clear.price);
        if (x === null || y === null || !size) continue;
        // Where the layout draws the box: a flag turned back at the pane's edge, a label moved inside its pane.
        const turned = clear.flips && (x + clear.left < 0 || x + clear.right > size.width);
        const from = turned ? x - clear.right : x + clear.left;
        const left = Math.max(0, Math.min(size.width - (clear.right - clear.left), from));
        const below = Math.max(0, Math.min(size.height - (clear.bottom - clear.top), y + clear.top));
        const offset = viewport.paneTop(clear.pane) - top;
        (clear.trade ? protect : keepOff).push({
            left,
            right: left + clear.right - clear.left,
            top: offset + below,
            bottom: offset + below + clear.bottom - clear.top
        });
    }
    if (card.pane !== 0) {
        const room = STORY_CHROME.cardReadingRoom;
        keepOff.push({ left: point.x - room.x, right: point.x + room.x, top: point.y - room.y, bottom: point.y + room.y });
    }
    return { avoid, keepOff, protect };
}
