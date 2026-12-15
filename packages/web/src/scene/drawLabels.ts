import { SceneLabels, type Scene } from '@tapeplot/core';
import { labelTextLeft } from '@tapeplot/core/internal';
import { fillAll, pathFor, snapToDevice } from './paths';
import type { DrawContext } from './renderScene';
import { labelFont } from './textMeasure';

/**
 * Draws the labels a layout kept: every background first, one path per color, then the text. Kept labels
 * never overlap, so the order among them does not matter. Text is set on whole device pixels, centered
 * down its box, so it is as sharp as the axis labels.
 */
export function drawLabels(ctx: DrawContext, scene: Scene, labels: SceneLabels, fontFamily: string, ratio: number): void {
    const backgrounds = new Map<string, Path2D>();
    for (let k = 0; k < labels.count; k++) {
        const label = SceneLabels.labelOf(scene, labels.owners[k]!);
        if (label.background === undefined) continue;
        const left = snapToDevice(labels.x0 + labels.lefts[k]!, ratio);
        const top = snapToDevice(labels.tops[k]!, ratio);
        const right = snapToDevice(labels.x0 + labels.lefts[k]! + labels.widths[k]!, ratio);
        const bottom = snapToDevice(labels.tops[k]! + labels.heights[k]!, ratio);
        pathFor(backgrounds, label.background).rect(left, top, right - left, bottom - top);
    }
    fillAll(ctx, backgrounds);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let font = '';
    let color = '';
    for (let k = 0; k < labels.count; k++) {
        const label = SceneLabels.labelOf(scene, labels.owners[k]!);
        const wanted = labelFont(label.size ?? 'medium', label.weight ?? 'regular', fontFamily);
        if (wanted !== font) {
            ctx.font = wanted;
            font = wanted;
        }
        if (label.color !== color) {
            ctx.fillStyle = label.color;
            color = label.color;
        }
        const top = snapToDevice(labels.tops[k]!, ratio);
        ctx.fillText(
            label.text,
            snapToDevice(labelTextLeft(labels.x0 + labels.lefts[k]!), ratio),
            snapToDevice(top + labels.heights[k]! / 2, ratio)
        );
    }
}
