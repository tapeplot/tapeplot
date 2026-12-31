/**
 * An MP4 file of one H.264 video track, no audio, written from the ISO base media file format's box definitions
 * (ISO/IEC 14496-12) and the AVC file format's sample entry (ISO/IEC 14496-15): `ftyp`, then `moov` with every sample
 * table, then `mdat` with the samples in one chunk. The movie box comes before the media data, so a player can start
 * before the whole file has arrived.
 */

/** One encoded frame, in decode order, which for a stream without reordering is presentation order. */
export interface Mp4Sample {
    /** The frame as length-prefixed NAL units (WebCodecs' `avc` format). */
    data: Uint8Array;
    /** How long it shows, in the track's timescale. */
    duration: number;
    /** Whether it is a sync sample: a frame decodable on its own. */
    keyFrame: boolean;
}

/** The color description of the frames (`colr`, `nclx`): code points of ISO/IEC 23091-2. */
export interface Mp4Color {
    primaries: number;
    transfer: number;
    matrix: number;
    fullRange: boolean;
}

export interface Mp4Video {
    /** In pixels. */
    width: number;
    height: number;
    /** Time units in a second of the track. */
    timescale: number;
    /** The AVCDecoderConfigurationRecord (WebCodecs' `decoderConfig.description` for the `avc` format). */
    avcConfig: Uint8Array;
    samples: readonly Mp4Sample[];
    /** Written as a `colr` box when given. */
    color?: Mp4Color;
}

/** The movie's own timescale (`mvhd`, `tkhd`): milliseconds. */
export const MP4_MOVIE_TIMESCALE = 1000;

/** The largest file this writer makes: 32-bit sizes and chunk offsets reach that far. */
const MAX_FILE_BYTES = 0xffffffff;

/** A box under construction: its parts, which are written one after another after its header. */
type Part = Uint8Array | Box;

class Box {
    readonly type: string;
    readonly parts: Part[];
    readonly size: number;

    constructor(type: string, parts: Part[]) {
        if (!/^[\x20-\x7e]{4}$/.test(type)) throw new Error(`A box type is four printable characters, not "${type}"`);
        this.type = type;
        this.parts = parts;
        this.size = 8 + parts.reduce((sum, part) => sum + (part instanceof Box ? part.size : part.length), 0);
    }
}

const box = (type: string, ...parts: Part[]): Box => new Box(type, parts);

/** A full box: a box whose content starts with a version and 24 bits of flags. */
const fullBox = (type: string, version: number, flags: number, ...parts: Part[]): Box =>
    box(
        type,
        bytes((out) => out.u8(version).u24(flags)),
        ...parts
    );

/** Big-endian fields written into a growing byte array. */
class Writer {
    readonly #bytes: number[] = [];

    u8(value: number): this {
        return this.#unsigned(value, 1);
    }
    u16(value: number): this {
        return this.#unsigned(value, 2);
    }
    u24(value: number): this {
        return this.#unsigned(value, 3);
    }
    u32(value: number): this {
        return this.#unsigned(value, 4);
    }
    i16(value: number): this {
        if (!(Number.isInteger(value) && value >= -0x8000 && value <= 0x7fff)) throw new Error(`${value} is not a 16-bit signed integer`);
        return this.u16(value & 0xffff);
    }
    /** Four characters. */
    type(text: string): this {
        if (!/^[\x20-\x7e]{4}$/.test(text)) throw new Error(`A four-character code is four printable characters, not "${text}"`);
        for (const character of text) this.#bytes.push(character.charCodeAt(0));
        return this;
    }
    zeros(count: number): this {
        for (let k = 0; k < count; k++) this.#bytes.push(0);
        return this;
    }
    raw(values: Uint8Array): this {
        for (const value of values) this.#bytes.push(value);
        return this;
    }
    done(): Uint8Array {
        return Uint8Array.from(this.#bytes);
    }

    #unsigned(value: number, size: number): this {
        if (!(Number.isInteger(value) && value >= 0 && value < 2 ** (8 * size)))
            throw new Error(`${value} does not fit an unsigned field of ${8 * size} bits`);
        for (let shift = (size - 1) * 8; shift >= 0; shift -= 8) this.#bytes.push(Math.floor(value / 2 ** shift) & 0xff);
        return this;
    }
}

const bytes = (write: (out: Writer) => void): Uint8Array => {
    const out = new Writer();
    write(out);
    return out.done();
};

/** The unity transformation matrix of `mvhd` and `tkhd`, in 16.16 and 2.30 fixed point. */
const UNITY_MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

/** "und", the undetermined language, packed as three 5-bit letters (ISO 639-2/T) in `mdhd`. */
const UNDETERMINED_LANGUAGE = ((0x75 - 0x60) << 10) | ((0x6e - 0x60) << 5) | (0x64 - 0x60);

/** Run-length time-to-sample entries: equal durations in a row as one entry. */
export function timeToSample(samples: readonly Pick<Mp4Sample, 'duration'>[]): { count: number; delta: number }[] {
    const entries: { count: number; delta: number }[] = [];
    for (const { duration } of samples) {
        const last = entries.at(-1);
        if (last && last.delta === duration) last.count++;
        else entries.push({ count: 1, delta: duration });
    }
    return entries;
}

function checkSamplesAndColor(video: Mp4Video): void {
    const { samples, color } = video;
    if (samples.length === 0) throw new Error('An MP4 video needs at least one sample');
    if (!samples[0]!.keyFrame) throw new Error('The first sample of a video must be a key frame');
    for (const [k, sample] of samples.entries()) {
        if (!(Number.isInteger(sample.duration) && sample.duration > 0))
            throw new Error(`Sample ${k} lasts ${sample.duration}; a duration is a positive whole number of timescale units`);
        if (sample.data.length === 0) throw new Error(`Sample ${k} is empty`);
    }
    if (!color) return;
    for (const name of ['primaries', 'transfer', 'matrix'] as const) {
        const value = color[name];
        if (!(Number.isInteger(value) && value >= 0 && value <= 0xffff))
            throw new Error(`A color's ${name} is a 16-bit code point, not ${value}`);
    }
}

function check(video: Mp4Video): void {
    const { width, height, timescale, avcConfig } = video;
    for (const [name, value] of [
        ['width', width],
        ['height', height]
    ] as const) {
        if (!(Number.isInteger(value) && value > 0 && value <= 0xffff))
            throw new Error(`An MP4 video's ${name} is a whole number from 1 to 65535, not ${value}`);
    }
    if (!(Number.isInteger(timescale) && timescale > 0 && timescale <= 0xffffffff))
        throw new Error(`A track's timescale is a positive whole number, not ${timescale}`);
    if (avcConfig.length < 7 || avcConfig[0] !== 1)
        throw new Error('The AVC decoder configuration is not an AVCDecoderConfigurationRecord (version 1, at least 7 bytes)');
    checkSamplesAndColor(video);
}

/** The movie box, with the samples' one chunk at `chunkOffset` from the start of the file. */
function movie(video: Mp4Video, chunkOffset: number): Box {
    const { width, height, timescale, samples } = video;
    const mediaDuration = samples.reduce((sum, sample) => sum + sample.duration, 0);
    const movieDuration = Math.round((mediaDuration * MP4_MOVIE_TIMESCALE) / timescale);
    const mvhd = fullBox(
        'mvhd',
        0,
        0,
        bytes((out) => {
            out.u32(0).u32(0).u32(MP4_MOVIE_TIMESCALE).u32(movieDuration);
            out.u32(0x00010000).u16(0x0100).zeros(10);
            for (const value of UNITY_MATRIX) out.u32(value);
            out.zeros(24).u32(2);
        })
    );
    const tkhd = fullBox(
        'tkhd',
        0,
        0x000003,
        bytes((out) => {
            out.u32(0).u32(0).u32(1).zeros(4).u32(movieDuration);
            out.zeros(8).u16(0).u16(0).u16(0).zeros(2);
            for (const value of UNITY_MATRIX) out.u32(value);
            out.u32(width * 0x10000).u32(height * 0x10000);
        })
    );
    const mdhd = fullBox(
        'mdhd',
        0,
        0,
        bytes((out) => out.u32(0).u32(0).u32(timescale).u32(mediaDuration).u16(UNDETERMINED_LANGUAGE).u16(0))
    );
    const hdlr = fullBox(
        'hdlr',
        0,
        0,
        bytes((out) => {
            out.u32(0).type('vide').zeros(12);
            for (const character of 'VideoHandler') out.u8(character.charCodeAt(0));
            out.u8(0);
        })
    );
    const vmhd = fullBox(
        'vmhd',
        0,
        1,
        bytes((out) => out.u16(0).zeros(6))
    );
    const dinf = box(
        'dinf',
        fullBox(
            'dref',
            0,
            0,
            bytes((out) => out.u32(1)),
            fullBox('url ', 0, 1)
        )
    );
    const color = video.color;
    const avc1 = box(
        'avc1',
        bytes((out) => {
            out.zeros(6).u16(1);
            out.zeros(16).u16(width).u16(height);
            out.u32(0x00480000).u32(0x00480000).zeros(4).u16(1);
            out.zeros(32).u16(0x0018).i16(-1);
        }),
        box('avcC', video.avcConfig),
        ...(color
            ? [
                  box(
                      'colr',
                      bytes((out) =>
                          out
                              .type('nclx')
                              .u16(color.primaries)
                              .u16(color.transfer)
                              .u16(color.matrix)
                              .u8(color.fullRange ? 0x80 : 0)
                      )
                  )
              ]
            : [])
    );
    const stsd = fullBox(
        'stsd',
        0,
        0,
        bytes((out) => out.u32(1)),
        avc1
    );
    const stts = fullBox(
        'stts',
        0,
        0,
        bytes((out) => {
            const entries = timeToSample(samples);
            out.u32(entries.length);
            for (const entry of entries) out.u32(entry.count).u32(entry.delta);
        })
    );
    const keys = samples.flatMap((sample, k) => (sample.keyFrame ? [k + 1] : []));
    // A track whose every sample is a key frame has no sync sample table.
    const stss =
        keys.length === samples.length
            ? []
            : [
                  fullBox(
                      'stss',
                      0,
                      0,
                      bytes((out) => {
                          out.u32(keys.length);
                          for (const key of keys) out.u32(key);
                      })
                  )
              ];
    const stsc = fullBox(
        'stsc',
        0,
        0,
        bytes((out) => out.u32(1).u32(1).u32(samples.length).u32(1))
    );
    const stsz = fullBox(
        'stsz',
        0,
        0,
        bytes((out) => {
            out.u32(0).u32(samples.length);
            for (const sample of samples) out.u32(sample.data.length);
        })
    );
    const stco = fullBox(
        'stco',
        0,
        0,
        bytes((out) => out.u32(1).u32(chunkOffset))
    );
    const stbl = box('stbl', stsd, stts, ...stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('moov', mvhd, box('trak', tkhd, mdia));
}

/** Writes a box and everything in it into `out` at `at`; returns where it ends. */
function writeBox(out: Uint8Array, at: number, item: Box): number {
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    view.setUint32(at, item.size);
    for (let k = 0; k < 4; k++) out[at + 4 + k] = item.type.charCodeAt(k);
    let next = at + 8;
    for (const part of item.parts) {
        if (part instanceof Box) next = writeBox(out, next, part);
        else {
            out.set(part, next);
            next += part.length;
        }
    }
    return next;
}

/** The MP4 file of `video`. */
export function writeMp4(video: Mp4Video): Uint8Array<ArrayBuffer> {
    check(video);
    const ftyp = box(
        'ftyp',
        bytes((out) => out.type('isom').u32(0x200).type('isom').type('iso2').type('avc1').type('mp41'))
    );
    const mediaBytes = video.samples.reduce((sum, sample) => sum + sample.data.length, 0);
    // The movie box's size does not depend on where the chunk is, so it is measured with any offset first.
    const moovSize = movie(video, 0).size;
    const chunkOffset = ftyp.size + moovSize + 8;
    const total = chunkOffset + mediaBytes;
    if (total > MAX_FILE_BYTES) throw new Error(`An MP4 of ${total} bytes is beyond this writer's 4 GiB`);
    const moov = movie(video, chunkOffset);
    const out = new Uint8Array(total);
    let at = writeBox(out, 0, ftyp);
    at = writeBox(out, at, moov);
    new DataView(out.buffer).setUint32(at, 8 + mediaBytes);
    out.set([0x6d, 0x64, 0x61, 0x74], at + 4);
    at += 8;
    for (const sample of video.samples) {
        out.set(sample.data, at);
        at += sample.data.length;
    }
    if (at !== total) throw new Error(`The MP4 writer wrote ${at} bytes of ${total}`);
    return out;
}
