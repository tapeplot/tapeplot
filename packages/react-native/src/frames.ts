import { PROTOCOL_VERSION } from './protocolVersion';
import { ProtocolError } from './protocolError';

/*
 * The bridge carries text, one string at a time. A message is written as one or more frames: a header naming the protocol
 * and its version, the message's number and which part of how many this is, and then the part's text. A long message, as
 * years of bars or a picture, goes in parts, so that neither side holds up its thread for one great string.
 */

/** The most text one frame carries, in UTF-16 code units. */
export const FRAME_TEXT = 256 * 1024;

/** The most parts one message may come in, so a broken header cannot make the other side collect text without end. */
export const MAX_PARTS = 1024;

const HEADER = /^tapeplot\/(\d{1,6}) (\d{1,15}) (\d{1,5})\/(\d{1,5})\n/;

/** Writes a message as its frames, in the order they are to be sent. `message` is a number no other message has. */
export function writeFrames(text: string, message: number, limit = FRAME_TEXT): string[] {
    const parts: string[] = [];
    for (let from = 0; from < text.length || parts.length === 0;) {
        let to = Math.min(text.length, from + limit);
        // A pair of surrogates is never cut in two: a half on its own is not text the platforms' JSON writers accept.
        if (to < text.length && to - from > 1 && isHighSurrogate(text.charCodeAt(to - 1))) to--;
        parts.push(text.slice(from, to));
        from = to;
    }
    if (parts.length > MAX_PARTS) {
        throw new Error(`A message of ${text.length} characters is too long for the bridge, which carries ${MAX_PARTS * limit}`);
    }
    return parts.map((part, i) => `tapeplot/${PROTOCOL_VERSION} ${message} ${i + 1}/${parts.length}\n${part}`);
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

/** Puts messages back together from their frames, which must come whole and in order. */
export class FrameReader {
    private open: { message: string; count: number; parts: string[] } | null = null;

    /** Takes the next frame. Returns the message it completes, or null while more parts are to come. Throws a `ProtocolError`. */
    read(frame: unknown): string | null {
        const { message, part, count, text } = readHeader(frame);
        const open = this.open;
        if (open ? message !== open.message || count !== open.count || part !== open.parts.length + 1 : part !== 1) {
            const expected = open
                ? `part ${open.parts.length + 1} of ${open.count} of message ${open.message}`
                : 'the first part of a message';
            this.open = null;
            throw new ProtocolError('frame', `is part ${part} of ${count} of message ${message}, and should be ${expected}`);
        }
        const parts = open?.parts ?? [];
        parts.push(text);
        if (part < count) {
            this.open = { message, count, parts };
            return null;
        }
        this.open = null;
        return count === 1 ? text : parts.join('');
    }

    /** Forgets a message not yet whole: the other side is gone. */
    reset(): void {
        this.open = null;
    }
}

function readHeader(frame: unknown): { message: string; part: number; count: number; text: string } {
    if (typeof frame !== 'string') throw new ProtocolError('frame', `must be text, got ${typeof frame}`);
    const header = HEADER.exec(frame);
    if (!header) throw new ProtocolError('frame', 'has no header of the Tapeplot bridge');
    const [line, version, message, part, count] = header as unknown as [string, string, string, string, string];
    if (Number(version) !== PROTOCOL_VERSION)
        throw new ProtocolError('frame', `is of version ${version} of the protocol, and this side speaks version ${PROTOCOL_VERSION}`);
    const numbers = { part: Number(part), count: Number(count) };
    if (numbers.count < 1 || numbers.count > MAX_PARTS || numbers.part < 1 || numbers.part > numbers.count)
        throw new ProtocolError('frame', `says it is part ${part} of ${count}`);
    return { message, ...numbers, text: frame.slice(line.length) };
}
