/**
 * Strict reading of a JSON document, shared by the parsers of the library's documents (trade stories, drawings): each
 * object's fields are read by name, a field the schema does not name is refused, and every failure is an error that
 * starts with the path of the field, as `story.executions[2].price` or `document.drawings[0].anchors[1].time`.
 */

/** Makes the error a parser throws for the field at `path`, from the problem found there. */
export type FieldFailure = (path: string, problem: string) => Error;

/** A value written short for an error message: `nothing` for a missing value, JSON cut to 40 characters otherwise. */
export function describeJson(value: unknown): string {
    if (value === undefined) return 'nothing';
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    const text = JSON.stringify(value);
    return text.length > 40 ? `${text.slice(0, 37)}...` : text;
}

/** A finite number, or the parser's error for `path`; `check` returns a problem with the number, or null for none. */
export function readJsonNumber(value: unknown, path: string, fail: FieldFailure, check?: (value: number) => string | null): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw fail(path, `must be a finite number, got ${describeJson(value)}`);
    const problem = check?.(value);
    if (problem) throw fail(path, problem);
    return value;
}

/** A check for `readJsonNumber`: the problem with a time that is not a whole number of seconds. */
export const wholeSeconds = (value: number): string | null =>
    Number.isInteger(value) ? null : `must be a whole number of seconds, got ${value}`;

/** Reads one JSON object's fields, refusing any it was not asked for. */
export class JsonFields {
    readonly #object: Record<string, unknown>;
    readonly #read = new Set<string>();
    readonly #fail: FieldFailure;
    /** What the document is called in the message for a field it does not have, as `a trade story`. */
    readonly #documentName: string;
    readonly path: string;

    constructor(value: unknown, path: string, fail: FieldFailure, documentName: string) {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            throw fail(path, `must be an object, got ${describeJson(value)}`);
        this.#object = value as Record<string, unknown>;
        this.#fail = fail;
        this.#documentName = documentName;
        this.path = path;
    }

    has(key: string): boolean {
        return this.#object[key] !== undefined;
    }

    raw(key: string): unknown {
        this.#read.add(key);
        return this.#object[key];
    }

    at(key: string): string {
        return `${this.path}.${key}`;
    }

    string(key: string): string {
        const value = this.raw(key);
        if (typeof value !== 'string' || value.trim() === '')
            throw this.#fail(this.at(key), `must be a non-empty string, got ${describeJson(value)}`);
        return value;
    }

    number(key: string, check?: (value: number) => string | null): number {
        return readJsonNumber(this.raw(key), this.at(key), this.#fail, check);
    }

    boolean(key: string): boolean {
        const value = this.raw(key);
        if (typeof value !== 'boolean') throw this.#fail(this.at(key), `must be true or false, got ${describeJson(value)}`);
        return value;
    }

    oneOf<T extends string>(key: string, options: readonly T[]): T {
        const value = this.raw(key);
        if (!options.includes(value as T))
            throw this.#fail(this.at(key), `must be one of ${options.join(', ')}, got ${describeJson(value)}`);
        return value as T;
    }

    array(key: string): unknown[] {
        const value = this.raw(key);
        if (!Array.isArray(value)) throw this.#fail(this.at(key), `must be an array, got ${describeJson(value)}`);
        return value;
    }

    optional<T>(key: string, read: (key: string) => T): T | undefined {
        if (!this.has(key)) {
            this.#read.add(key);
            return undefined;
        }
        return read(key);
    }

    /** Throws for a field that was not read: one the schema does not have. */
    done(): void {
        for (const key of Object.keys(this.#object)) {
            if (!this.#read.has(key)) throw this.#fail(this.at(key), `is not a field of ${this.#documentName} here`);
        }
    }
}
