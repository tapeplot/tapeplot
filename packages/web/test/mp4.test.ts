import { describe, expect, test } from 'bun:test';
import { MP4_MOVIE_TIMESCALE, timeToSample, writeMp4, type Mp4Sample, type Mp4Video } from '../src/export/mp4';

/*
 * The MP4 writer, read back by a box walker written here from the box layouts of ISO/IEC 14496-12: every box's size
 * adds up to its parent's, the sample tables hold the fake samples given, and the one chunk offset points at the first
 * sample's bytes in `mdat`.
 */

interface Box {
    type: string;
    start: number;
    size: number;
    /** Where its content starts: after the header. */
    body: number;
}

/** The boxes in `bytes` from `from` to `to`, read by their headers. */
function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: Box[] = [];
    let at = from;
    while (at < to) {
        const size = view.getUint32(at);
        if (size < 8 || at + size > to) throw new Error(`A box at ${at} of ${size} bytes runs past its parent's end, ${to}`);
        out.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), start: at, size, body: at + 8 });
        at += size;
    }
    if (at !== to) throw new Error(`Boxes end at ${at}, not at their parent's end ${to}`);
    return out;
}

/** The box of a path of types under `parent`, as "moov/trak/mdia". Some boxes hold a fixed header before their children. */
function find(bytes: Uint8Array, path: string, parent: Box | null = null): Box {
    const SKIP: Record<string, number> = { stsd: 8, avc1: 78, dref: 8 };
    let current = parent;
    for (const type of path.split('/')) {
        const from = current ? current.body + (SKIP[current.type] ?? 0) : 0;
        const to = current ? current.start + current.size : bytes.length;
        const next = boxes(bytes, from, to).find((entry) => entry.type === type);
        if (!next) throw new Error(`No ${type} box in ${current?.type ?? 'the file'}`);
        current = next;
    }
    if (!current) throw new Error('An empty path');
    return current;
}

const u32 = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at);
const u16 = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset).getUint16(at);

/** A full box's entries of `fields` 32-bit numbers each, after its version, flags and count (and `skip` words). */
function table(bytes: Uint8Array, box: Box, fields: number, skip = 0): number[][] {
    const count = u32(bytes, box.body + 4 + skip * 4);
    const start = box.body + 8 + skip * 4;
    return Array.from({ length: count }, (_, k) => Array.from({ length: fields }, (__, f) => u32(bytes, start + (k * fields + f) * 4)));
}

const AVC_CONFIG = Uint8Array.from([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);

function sample(length: number, keyFrame: boolean, fill: number, duration = 3000): Mp4Sample {
    return { data: new Uint8Array(length).fill(fill), duration, keyFrame };
}

function video(samples: Mp4Sample[], extra: Partial<Mp4Video> = {}): Mp4Video {
    return { width: 1080, height: 1920, timescale: 90_000, avcConfig: AVC_CONFIG, samples, ...extra };
}

describe('the MP4 writer', () => {
    const samples = [sample(500, true, 1), sample(40, false, 2), sample(41, false, 3), sample(600, true, 4), sample(39, false, 5, 6000)];
    const file = writeMp4(video(samples, { color: { primaries: 1, transfer: 1, matrix: 1, fullRange: false } }));

    test('writes ftyp, moov, then mdat, their sizes adding up to the file', () => {
        expect(boxes(file, 0, file.length).map((box) => box.type)).toEqual(['ftyp', 'moov', 'mdat']);
        const ftyp = find(file, 'ftyp');
        expect(String.fromCharCode(...file.subarray(ftyp.body, ftyp.body + 4))).toBe('isom');
        const mdat = find(file, 'mdat');
        expect(mdat.size).toBe(8 + samples.reduce((sum, entry) => sum + entry.data.length, 0));
        // Walking every container box checks that each child's size adds up to its parent's.
        for (const path of ['moov/trak/mdia/minf/stbl', 'moov/trak/mdia/minf/dinf/dref', 'moov/trak/mdia/minf/stbl/stsd/avc1'])
            find(file, path);
    });

    test('writes the movie and track durations, the size and the media timescale', () => {
        const total = samples.reduce((sum, entry) => sum + entry.duration, 0);
        const mvhd = find(file, 'moov/mvhd');
        expect(u32(file, mvhd.body + 12)).toBe(MP4_MOVIE_TIMESCALE);
        expect(u32(file, mvhd.body + 16)).toBe(Math.round((total * 1000) / 90_000));
        const tkhd = find(file, 'moov/trak/tkhd');
        expect(file[tkhd.body + 3]).toBe(3);
        expect(u32(file, tkhd.body + 76)).toBe(1080 * 0x10000);
        expect(u32(file, tkhd.body + 80)).toBe(1920 * 0x10000);
        const mdhd = find(file, 'moov/trak/mdia/mdhd');
        expect(u32(file, mdhd.body + 12)).toBe(90_000);
        expect(u32(file, mdhd.body + 16)).toBe(total);
        const hdlr = find(file, 'moov/trak/mdia/hdlr');
        expect(String.fromCharCode(...file.subarray(hdlr.body + 8, hdlr.body + 12))).toBe('vide');
    });

    test('writes the sample entry with the decoder configuration and color as given', () => {
        const avc1 = find(file, 'moov/trak/mdia/minf/stbl/stsd/avc1');
        expect(u16(file, avc1.body + 24)).toBe(1080);
        expect(u16(file, avc1.body + 26)).toBe(1920);
        const avcC = find(file, 'avcC', avc1);
        expect([...file.subarray(avcC.body, avcC.start + avcC.size)]).toEqual([...AVC_CONFIG]);
        const colr = find(file, 'colr', avc1);
        expect(String.fromCharCode(...file.subarray(colr.body, colr.body + 4))).toBe('nclx');
        expect([u16(file, colr.body + 4), u16(file, colr.body + 6), u16(file, colr.body + 8), file[colr.body + 10]]).toEqual([1, 1, 1, 0]);
    });

    test('writes the sample tables of the samples given, and the chunk offset of the first sample', () => {
        const stbl = 'moov/trak/mdia/minf/stbl/';
        expect(table(file, find(file, `${stbl}stts`), 2)).toEqual([
            [4, 3000],
            [1, 6000]
        ]);
        expect(table(file, find(file, `${stbl}stss`), 1)).toEqual([[1], [4]]);
        expect(table(file, find(file, `${stbl}stsc`), 3)).toEqual([[1, 5, 1]]);
        const stsz = find(file, `${stbl}stsz`);
        expect(u32(file, stsz.body + 4)).toBe(0);
        expect(table(file, stsz, 1, 1).flat()).toEqual(samples.map((entry) => entry.data.length));
        const [[offset]] = table(file, find(file, `${stbl}stco`), 1) as [[number]];
        expect(offset).toBe(find(file, 'mdat').body);
        // Each sample is at its offset, its bytes as given.
        let at = offset;
        for (const entry of samples) {
            expect([...file.subarray(at, at + entry.data.length)]).toEqual([...entry.data]);
            at += entry.data.length;
        }
        expect(at).toBe(file.length);
    });

    test('leaves out the sync sample table when every sample is a key frame, and color when none is given', () => {
        const keys = writeMp4(video([sample(10, true, 1), sample(10, true, 2)]));
        const stbl = find(keys, 'moov/trak/mdia/minf/stbl');
        expect(boxes(keys, stbl.body, stbl.start + stbl.size).map((box) => box.type)).toEqual(['stsd', 'stts', 'stsc', 'stsz', 'stco']);
        const avc1 = find(keys, 'moov/trak/mdia/minf/stbl/stsd/avc1');
        expect(boxes(keys, avc1.body + 78, avc1.start + avc1.size).map((box) => box.type)).toEqual(['avcC']);
    });

    test('run-length codes equal durations', () => {
        expect(timeToSample([{ duration: 1 }, { duration: 1 }, { duration: 2 }, { duration: 1 }])).toEqual([
            { count: 2, delta: 1 },
            { count: 1, delta: 2 },
            { count: 1, delta: 1 }
        ]);
    });

    test('refuses what it cannot write rightly', () => {
        expect(() => writeMp4(video([]))).toThrow('at least one sample');
        expect(() => writeMp4(video([sample(10, false, 1)]))).toThrow('key frame');
        expect(() => writeMp4(video([sample(10, true, 1, 0)]))).toThrow('duration');
        expect(() => writeMp4(video([sample(0, true, 1)]))).toThrow('empty');
        expect(() => writeMp4(video([sample(10, true, 1)], { width: 0 }))).toThrow('width');
        expect(() => writeMp4(video([sample(10, true, 1)], { avcConfig: Uint8Array.from([0, 1, 2]) }))).toThrow(
            'AVCDecoderConfigurationRecord'
        );
    });
});
