import type { DrawContext } from './renderScene';

/** The path for a key, made the first time the key is met, so paths are filled in the order their keys first appear. */
export function pathFor(paths: Map<string, Path2D>, key: string): Path2D {
    let path = paths.get(key);
    if (!path) {
        path = new Path2D();
        paths.set(key, path);
    }
    return path;
}

/** Fills each path with its key as the color, in the order the keys were first met. */
export function fillAll(ctx: DrawContext, paths: Map<string, Path2D>): void {
    for (const [fill, path] of paths) {
        ctx.fillStyle = fill;
        ctx.fill(path);
    }
}

/** A CSS-pixel position moved to the nearest edge between device pixels. */
export const snapToDevice = (value: number, ratio: number): number => Math.round(value * ratio) / ratio;

/** A line width in CSS pixels rounded to whole device pixels, never below one. */
export const deviceWidth = (width: number, ratio: number): number => Math.max(1, Math.round(width * ratio)) / ratio;

/**
 * Where to put the center of a line `width` CSS pixels wide (already whole device pixels) so its edges fall on
 * device pixel edges: on a pixel's center for an odd number of device pixels, between two for an even one.
 */
export function crispCenter(value: number, width: number, ratio: number): number {
    const pixels = Math.round(width * ratio);
    return pixels % 2 === 1 ? (Math.floor(value * ratio) + 0.5) / ratio : Math.round(value * ratio) / ratio;
}
