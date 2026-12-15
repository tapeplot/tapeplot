/**
 * Freezes `value` and every object and array it holds, however deep, and returns it. Every table, theme and default the
 * packages export is made with it, so that no import can change what every other import of it sees.
 *
 * Call it as `/* @__PURE__ *\/ deepFreeze(…)` at a module's top level, so that a bundler may drop a table nothing uses.
 */
export function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        if (ArrayBuffer.isView(value)) throw new Error('A typed array cannot be frozen; export a plain array instead');
        Object.freeze(value);
        for (const key of Reflect.ownKeys(value)) deepFreeze(Reflect.get(value, key));
    }
    return value;
}
