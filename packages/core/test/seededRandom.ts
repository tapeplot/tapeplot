/*
 * Seeded random number generators, so every run of a test gets the same data. Each returns numbers from 0 up to 1. A
 * test keeps the generator it was written with: its pinned expectations depend on the exact sequence.
 */

/** Mulberry32. */
export function mulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

/** The Park-Miller minimal standard generator; `seed` is a whole number from 1 to 2147483646. */
export function parkMiller(seed: number): () => number {
    let state = seed;
    return () => (state = (state * 16807) % 2147483647) / 2147483647;
}
