import { describe, expect, test } from 'bun:test';
import { I420_COLOR_SPACE, I420_MP4_COLOR, i420Size, rgbaToI420 } from '../src/export/i420';
import { darkTheme, lightTheme } from '../src/index';

/** A frame of `width` by `height` filled with one color, as RGBA. */
function flat(width: number, height: number, [r, g, b]: readonly number[]): Uint8ClampedArray {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let k = 0; k < width * height; k++) rgba.set([r!, g!, b!, 255], k * 4);
    return rgba;
}

/** The planes' first sample of each: Y, Cb, Cr. */
function firstSamples(planes: Uint8Array, width: number, height: number): number[] {
    return [planes[0]!, planes[width * height]!, planes[width * height + (width / 2) * (height / 2)]!];
}

/** BT.709 limited-range Y'CbCr back to 8-bit R'G'B', as a decoder does it. */
function decode([y, cb, cr]: readonly number[]): number[] {
    const luma = (y! - 16) / 219;
    const blue = (cb! - 128) / 224;
    const red = (cr! - 128) / 224;
    const r = luma + 1.5748 * red;
    const b = luma + 1.8556 * blue;
    const g = (luma - 0.2126 * r - 0.0722 * b) / 0.7152;
    return [r, g, b].map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255));
}

const rgbOf = (hex: string): number[] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

describe('a frame as I420 planes', () => {
    test('puts black, white and gray at the ends and middle of limited range, with no color', () => {
        const planes = new Uint8Array(i420Size(4, 2));
        for (const [rgb, expected] of [
            [
                [0, 0, 0],
                [16, 128, 128]
            ],
            [
                [255, 255, 255],
                [235, 128, 128]
            ],
            [
                [128, 128, 128],
                [126, 128, 128]
            ]
        ] as const) {
            rgbaToI420(flat(4, 2, rgb), 4, 2, planes);
            expect(firstSamples(planes, 4, 2)).toEqual([...expected]);
        }
    });

    test('keeps every theme color within a level through a decoder of the color space it is tagged with', () => {
        const planes = new Uint8Array(i420Size(2, 2));
        for (const theme of [darkTheme, lightTheme])
            for (const [role, hex] of Object.entries(theme)) {
                const rgb = rgbOf(hex);
                rgbaToI420(flat(2, 2, rgb), 2, 2, planes);
                const back = decode(firstSamples(planes, 2, 2));
                const worst = Math.max(...rgb.map((value, k) => Math.abs(value - back[k]!)));
                expect(worst, `${role} ${hex} came back as ${back.join(',')}`).toBeLessThanOrEqual(1);
            }
    });

    test('takes each chroma sample from the mean of the four pixels it covers', () => {
        const rgba = flat(2, 2, [0, 0, 0]);
        rgba.set([255, 0, 0, 255], 0);
        const planes = new Uint8Array(i420Size(2, 2));
        rgbaToI420(rgba, 2, 2, planes);
        // Luma per pixel: the red one 16 + 0.2126 x 219; chroma of a quarter of full red, R' = 63.75.
        expect([...planes]).toEqual([63, 16, 16, 16, 122, 156]);
    });

    test('throws on odd or empty sides and on buffers of the wrong size', () => {
        expect(() => i420Size(3, 2)).toThrow('even, positive sides');
        expect(() => i420Size(0, 2)).toThrow('even, positive sides');
        expect(() => rgbaToI420(new Uint8ClampedArray(12), 2, 2, new Uint8Array(6))).toThrow('are not 2 by 2 RGBA pixels');
        expect(() => rgbaToI420(new Uint8ClampedArray(16), 2, 2, new Uint8Array(5))).toThrow('takes 6 bytes, not 5');
    });

    test("says the same color space to the encoder and in the file's colr box", () => {
        expect(I420_COLOR_SPACE).toEqual({ primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false });
        // ISO/IEC 23091-2: BT.709 primaries 1, IEC 61966-2-1 (sRGB) transfer 13, BT.709 matrix 1.
        expect(I420_MP4_COLOR).toEqual({ primaries: 1, transfer: 13, matrix: 1, fullRange: false });
    });
});
