/**
 * Canvas pixels as a video frame's planes: RGBA in the canvas's sRGB-encoded values, as BT.709 Y'CbCr at limited
 * ("video") range, 4:2:0, the layout WebCodecs calls I420: the full-size luma plane, then the blue-difference and
 * red-difference planes at half the width and half the height. Limited range is what video apps and their transcoders
 * take a frame to be when nothing says otherwise; a browser given the canvas itself chooses for it (Chrome and WebKit
 * encode it at full range).
 */

import type { Mp4Color } from './mp4';

/** BT.709 luma weights (ITU-R BT.709-6, item 3.2). */
const KR = 0.2126;
const KB = 0.0722;
const KG = 1 - KR - KB;

/** Limited range in 8 bits: luma from 16 to 235 (219 steps), chroma 128 ± 112 (224 steps). */
const Y_SCALE = 219 / 255;
const C_SCALE = 224 / 255;

/** Luma from 8-bit R'G'B', as a whole level. */
const Y_R = KR * Y_SCALE;
const Y_G = KG * Y_SCALE;
const Y_B = KB * Y_SCALE;
/** Cb and Cr from 8-bit R'G'B': (B' − Y') / 1.8556 and (R' − Y') / 1.5748 at chroma scale. */
const CB_R = (-KR / (2 * (1 - KB))) * C_SCALE;
const CB_G = (-KG / (2 * (1 - KB))) * C_SCALE;
const CB_B = 0.5 * C_SCALE;
const CR_R = 0.5 * C_SCALE;
const CR_G = (-KG / (2 * (1 - KR))) * C_SCALE;
const CR_B = (-KB / (2 * (1 - KR))) * C_SCALE;

/** The bytes of an I420 frame of `width` by `height`, both even. */
export function i420Size(width: number, height: number): number {
    if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0))
        throw new Error(`An I420 frame has even, positive sides, not ${width} by ${height}`);
    return width * height + 2 * (width / 2) * (height / 2);
}

/**
 * Writes `rgba`, `width` by `height` pixels of 8-bit RGBA (alpha ignored), into `out` as I420 at BT.709 limited range.
 * Each chroma sample is taken from the mean of the 2 by 2 pixels it covers, so a flat patch keeps its color exactly.
 */
export function rgbaToI420(rgba: Uint8ClampedArray, width: number, height: number, out: Uint8Array): void {
    const size = i420Size(width, height);
    if (rgba.length !== width * height * 4) throw new Error(`${rgba.length} bytes are not ${width} by ${height} RGBA pixels`);
    if (out.length !== size) throw new Error(`An I420 frame of ${width} by ${height} takes ${size} bytes, not ${out.length}`);
    const half = width / 2;
    const cbStart = width * height;
    const crStart = cbStart + half * (height / 2);
    for (let row = 0; row < height; row += 2) {
        const top = row * width;
        const below = top + width;
        const chromaRow = (row / 2) * half;
        for (let column = 0; column < width; column += 2) {
            const a = (top + column) * 4;
            const b = a + 4;
            const c = (below + column) * 4;
            const d = c + 4;
            const r0 = rgba[a]!,
                g0 = rgba[a + 1]!,
                b0 = rgba[a + 2]!;
            const r1 = rgba[b]!,
                g1 = rgba[b + 1]!,
                b1 = rgba[b + 2]!;
            const r2 = rgba[c]!,
                g2 = rgba[c + 1]!,
                b2 = rgba[c + 2]!;
            const r3 = rgba[d]!,
                g3 = rgba[d + 1]!,
                b3 = rgba[d + 2]!;
            out[top + column] = 16.5 + Y_R * r0 + Y_G * g0 + Y_B * b0;
            out[top + column + 1] = 16.5 + Y_R * r1 + Y_G * g1 + Y_B * b1;
            out[below + column] = 16.5 + Y_R * r2 + Y_G * g2 + Y_B * b2;
            out[below + column + 1] = 16.5 + Y_R * r3 + Y_G * g3 + Y_B * b3;
            const r = (r0 + r1 + r2 + r3) / 4;
            const g = (g0 + g1 + g2 + g3) / 4;
            const bl = (b0 + b1 + b2 + b3) / 4;
            const chroma = chromaRow + column / 2;
            out[cbStart + chroma] = 128.5 + CB_R * r + CB_G * g + CB_B * bl;
            out[crStart + chroma] = 128.5 + CR_R * r + CR_G * g + CR_B * bl;
        }
    }
}

/**
 * The color space of the frames `rgbaToI420` writes, as WebCodecs names it. The transfer is the canvas's own, sRGB: a
 * clip tagged with the BT.709 transfer instead played up to 13 levels lighter in mid-tones in WebKit's player, which
 * converts between the two, and the same in Chrome's and Firefox's, which do not.
 */
export const I420_COLOR_SPACE = {
    primaries: 'bt709',
    transfer: 'iec61966-2-1',
    matrix: 'bt709',
    fullRange: false
} as const satisfies VideoColorSpaceInit;

/**
 * The same color space as the code points of ISO/IEC 23091-2 the file's `colr` box holds: BT.709 primaries (1), the
 * sRGB transfer (13), the BT.709 matrix (1), limited range. The file says what the frames are, whatever the browser's
 * encoder writes in the stream (Firefox's leaves the transfer and matrix unspecified).
 */
export const I420_MP4_COLOR: Readonly<Mp4Color> = { primaries: 1, transfer: 13, matrix: 1, fullRange: false };
