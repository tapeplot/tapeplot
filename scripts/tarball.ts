import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

/*
 * Reads the files of a gzipped tarball as `npm pack` and `bun pm pack` write them (ustar, with optional pax headers),
 * so the pack check can look inside one without unpacking it. Anything else in the archive is refused, not skipped.
 */

const BLOCK = 512;

/** The regular files of a tarball, by path (`package/dist/index.js`). */
export function readTarball(file: string): Map<string, Buffer> {
    const archive = gunzipSync(readFileSync(file));
    const files = new Map<string, Buffer>();
    let offset = 0;
    let paxPath: string | null = null;
    while (offset + BLOCK <= archive.length) {
        const header = archive.subarray(offset, offset + BLOCK);
        if (header.every((byte) => byte === 0)) break;
        const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8);
        if (!Number.isFinite(size)) throw new Error(`${file}: an entry at byte ${offset} has no readable size`);
        const type = String.fromCharCode(header[156] ?? 0);
        const body = archive.subarray(offset + BLOCK, offset + BLOCK + size);
        offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
        if (type === 'x') {
            paxPath = paxRecord(body.toString('utf8'), 'path');
            continue;
        }
        if (type === 'g') continue;
        const prefix = field(header, 345, 155);
        const name = paxPath ?? (prefix === '' ? field(header, 0, 100) : `${prefix}/${field(header, 0, 100)}`);
        paxPath = null;
        if (type === '5') continue;
        if (type !== '0' && type !== '\0') throw new Error(`${file}: ${name} is not a regular file (tar type "${type}")`);
        files.set(name, Buffer.from(body));
    }
    if (files.size === 0) throw new Error(`${file} holds no files`);
    return files;
}

function field(header: Buffer, start: number, length: number): string {
    const raw = header.subarray(start, start + length);
    const end = raw.indexOf(0);
    return raw.subarray(0, end === -1 ? length : end).toString('utf8');
}

/** One value of a pax extended header (`<length> <key>=<value>\n` records), or null when absent. */
function paxRecord(text: string, key: string): string | null {
    for (const line of text.split('\n')) {
        const record = line.slice(line.indexOf(' ') + 1);
        if (record.startsWith(`${key}=`)) return record.slice(key.length + 1);
    }
    return null;
}
