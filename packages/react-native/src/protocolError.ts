/**
 * Thrown for a message of the bridge that is not one its version of the protocol has: a frame out of order, an unknown
 * kind, a field missing or of the wrong type. The message starts with the path of the field, as `picture.width`.
 */
export class ProtocolError extends Error {
    readonly path: string;

    constructor(path: string, problem: string) {
        super(`${path} ${problem}`);
        this.name = 'ProtocolError';
        this.path = path;
    }
}
