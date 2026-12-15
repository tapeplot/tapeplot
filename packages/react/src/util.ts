/**
 * Whether two option values hold the same content: primitives by value, arrays item by item, and plain
 * objects key by key, where a missing key and one set to undefined are alike. Anything else, such as a
 * class instance or a function, is the same only when it is the same object.
 *
 * It is for the small values a host naturally writes inline on every render, such as a style or a
 * theme, so that a parent re-rendering does not re-apply them. Large value arrays never pass through it;
 * they are compared by identity.
 */
export function sameContent(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (isList(a) || isList(b))
        return isList(a) && isList(b) && a.length === b.length && a.every((item, index) => sameContent(item, b[index]));
    if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameContent(a[key], b[key])) return false;
    return true;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    if (typeof value !== 'object' || value === null) return false;
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

/**
 * Runs `work`; if it throws, runs `undo` and lets the error carry on. A step that adds something to a
 * viewport and then fails part way leaves nothing behind, so an error boundary that recovers finds the
 * chart as it was.
 */
export function atomically<T>(work: () => T, undo: () => void): T {
    let done = false;
    try {
        const result = work();
        done = true;
        return result;
    } finally {
        if (!done) undo();
    }
}
