import { describe, expect, test } from 'bun:test';
import { FrameReader, MAX_PARTS, writeFrames } from '../src/frames';
import { ProtocolError } from '../src/protocolError';

const readAll = (frames: readonly unknown[]): (string | null)[] => {
    const reader = new FrameReader();
    return frames.map((frame) => reader.read(frame));
};

describe('frames', () => {
    test('a short message is one frame, with its version and number', () => {
        expect(writeFrames('hello', 7)).toEqual(['tapeplot/1 7 1/1\nhello']);
        expect(readAll(writeFrames('hello', 7))).toEqual(['hello']);
        expect(readAll(writeFrames('', 1))).toEqual(['']);
    });

    test('a long message goes in parts and comes back whole', () => {
        const text = Array.from({ length: 1000 }, (_, i) => `line ${i}\n`).join('');
        const frames = writeFrames(text, 3, 100);
        expect(frames.length).toBeGreaterThan(50);
        const read = readAll(frames);
        expect(read.slice(0, -1).every((part) => part === null)).toBe(true);
        expect(read.at(-1)).toBe(text);
    });

    test('a pair of surrogates is never cut in two', () => {
        const text = 'a😀😀😀b';
        for (let limit = 1; limit < 8; limit++) {
            const frames = writeFrames(text, 1, limit);
            if (limit > 1) for (const frame of frames) expect(frame.isWellFormed()).toBe(true);
            expect(readAll(frames).at(-1)).toBe(text);
        }
    });

    test('a message longer than the bridge carries is refused where it is written', () => {
        expect(() => writeFrames('x'.repeat(MAX_PARTS + 1), 1, 1)).toThrow('too long for the bridge');
    });

    test.each([
        ['not text', 5, 'must be text, got number'],
        ['nothing', undefined, 'must be text, got undefined'],
        ['no header', '{"kind":"ready"}', 'has no header'],
        ['another version', 'tapeplot/2 1 1/1\n{}', 'is of version 2 of the protocol, and this side speaks version 1'],
        ['part nought', 'tapeplot/1 1 0/1\n', 'part 0 of 1'],
        ['a part past the last', 'tapeplot/1 1 3/2\n', 'part 3 of 2'],
        ['more parts than are allowed', `tapeplot/1 1 1/${MAX_PARTS + 1}\n`, `part 1 of ${MAX_PARTS + 1}`],
        ['a middle part first', 'tapeplot/1 4 2/3\nx', 'is part 2 of 3 of message 4, and should be the first part of a message']
    ])('%s is refused', (_name, frame, problem) => {
        const read = (): unknown => new FrameReader().read(frame);
        expect(read).toThrow(ProtocolError);
        expect(read).toThrow(problem);
    });

    test('a lost part is an error, and the next message is read', () => {
        const reader = new FrameReader();
        reader.read('tapeplot/1 1 1/3\na');
        expect(() => reader.read('tapeplot/1 1 3/3\nc')).toThrow('should be part 2 of 3 of message 1');
        expect(reader.read('tapeplot/1 2 1/1\nnext')).toBe('next');
        reader.read('tapeplot/1 3 1/2\na');
        expect(() => reader.read('tapeplot/1 4 1/1\nb')).toThrow('should be part 2 of 2 of message 3');
        reader.read('tapeplot/1 5 1/2\na');
        reader.reset();
        expect(reader.read('tapeplot/1 6 1/1\nb')).toBe('b');
    });
});
