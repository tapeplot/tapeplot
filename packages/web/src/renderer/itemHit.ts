import { hitScenePass, viewRange, type SceneHit, type SceneHitOptions } from '@tapeplot/core/internal';
import { placePriceTags } from './drawAxes';
import { levelBox } from './drawPriceLines';
import { paneToY, scenePlacement, type Frame, type FramePane } from './frame';

/**
 * Which item with an id lies under a point of a drawn frame. It reads the frame alone, through the same
 * placement helpers the frame was drawn with: the scene's projection and limits, the labels the frame laid
 * out, the level lines' boxes and the price tags. So it answers for what is on screen, not for what the
 * data would draw next.
 *
 * In a pane, the topmost item is taken in drawing order, last drawn first: the scene's `above` pass (its
 * labels, markers and the layer over the bars), then level lines and their labels inside the pane, then the scene's
 * `below` pass. Of two level lines in reach, the later one in the pane is taken. On the price axis, a level's tag names the level, unless
 * a tag drawn after it covers the point.
 */

/** How far from a mark, in CSS pixels, a point still hits it. */
export const ITEM_TOLERANCE = 3;

/** Whether a pane of a frame has anything a point could name: a scene item or a level line with an id. */
export function paneHasItems(pane: FramePane): boolean {
    return pane.scene?.hasIds === true || pane.levels.some((level) => level.id !== undefined);
}

/**
 * The id of the topmost item with an id within `tolerance` of a point in pane `index` of a drawn frame, in
 * CSS pixels from the pane's top-left corner; null when there is none, or when something without an id that
 * stops the search, such as a merged column of markers, is on top.
 */
function hitPaneLevels(
    frame: Frame,
    pane: Frame['panes'][number],
    toY: (price: number) => number,
    x: number,
    y: number,
    tolerance: number
): string | null {
    const { pixelRatio: ratio, paneWidth } = frame;
    for (let i = pane.levels.length - 1; i >= 0; i--) {
        const level = pane.levels[i]!;
        if (level.id === undefined) continue;
        const box = levelBox(level, Math.round(toY(level.price) * ratio) / ratio, paneWidth, ratio);
        const end = Math.max(box.end, box.start + 1 / ratio);
        if (x >= box.start - tolerance && x <= end + tolerance && y >= box.top - tolerance && y <= box.top + box.height + tolerance) {
            return level.id;
        }
    }
    for (const label of pane.levelLabels ?? []) {
        const id = pane.levels[label.level]?.id;
        if (id !== undefined && x >= label.left && x <= label.right && y >= label.top && y <= label.bottom) return id;
    }
    return null;
}

export function paneItemAt(frame: Frame, index: number, x: number, y: number, tolerance: number): string | null {
    const pane = frame.panes[index];
    if (!pane) throw new Error(`The frame has no pane ${index} to find an item in`);
    const toY = paneToY(pane);
    if (!toY || x < 0 || x > frame.paneWidth || y < 0 || y > pane.height) return null;
    const { scene, sceneLabels } = pane;
    let pass: (layer: 'above' | 'below') => SceneHit = () => undefined;
    if (scene) {
        if (!sceneLabels && scene.labelOwners.length > 0) {
            throw new Error(`Pane ${index} of the frame has scene labels but not the buffer they were laid out in`);
        }
        const { projection, ...limits } = scenePlacement(frame, pane, toY, viewRange(frame.view, frame.paneWidth));
        const options: SceneHitOptions = { ...limits, tolerance, ...(sceneLabels ? { drawnLabels: sceneLabels } : {}) };
        pass = (layer) => hitScenePass(scene, projection, x, y, layer, options);
    }
    const above = pass('above');
    if (above !== undefined) return above;
    const levelHit = hitPaneLevels(frame, pane, toY, x, y, tolerance);
    if (levelHit !== null) return levelHit;
    return pass('below') ?? null;
}

/**
 * The id of the level whose tag on the price axis is under a point beside pane `index`, `y` from the frame's
 * top; null when no tag is there, or the tag on top there is not a level's with an id.
 */
export function tagItemAt(frame: Frame, index: number, y: number): string | null {
    const tags = placePriceTags(frame, frame.panes.map(paneToY))[index];
    if (!tags) throw new Error(`The frame has no pane ${index} to find a tag beside`);
    // Later tags are drawn over earlier ones, so the last one under the point is the one seen.
    for (let i = tags.length - 1; i >= 0; i--) {
        const tag = tags[i]!;
        if (y >= tag.top && y < tag.top + tag.height) return tag.item;
    }
    return null;
}
