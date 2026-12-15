/**
 * Where the tags on one pane's price axis go when some would cover others: they are spread apart so that none
 * covers another, each as near its own price as it can be, in the same order as their prices, inside the pane.
 *
 * Near means least in the sum of squared distances from where each tag wants to be. That is an isotonic
 * regression: with tag i wanting the top `want[i]`, the tops `want[i] - i * size` must not decrease, and the pool
 * adjacent violators algorithm finds them in one pass, merging runs of tags that push on each other into a block
 * centered on the mean of their wants. Clamping the result to the pane's bounds keeps it the nearest placement
 * there, and rounding keeps every top on a whole CSS pixel. Tags already apart are left exactly where they want
 * to be.
 *
 * When more tags want the pane than fit in it, the ones of lowest priority are left out first.
 */

/** One tag to place: the top it wants and how much it matters. */
export interface TagRequest {
    /** The top it would have on its own, a whole number of CSS pixels from the pane's top. */
    want: number;
    /** Lower is kept first when not every tag fits; two tags of the same priority keep the earlier in the list. */
    priority: number;
}

/**
 * The top of each tag, or null for one left out. `requests` are given top to bottom, the order the tags keep; each
 * is `size` tall, and tops lie from `lowest` to `highest`. A pane too short for one tag (`highest` below `lowest`)
 * still shows one, at `highest`. O(n log n) for the priorities, O(n) to place.
 */
export function spreadTags(requests: readonly TagRequest[], size: number, lowest: number, highest: number): (number | null)[] {
    if (!(size > 0)) throw new Error(`Tags need a positive height, got ${size}`);
    if (!Number.isInteger(lowest) || !Number.isInteger(highest)) {
        throw new Error(`Tags are placed between whole pixels, got ${lowest} to ${highest}`);
    }
    const count = requests.length;
    const tops: (number | null)[] = new Array<number | null>(count).fill(null);
    if (count === 0) return tops;
    const room = highest < lowest ? 1 : Math.floor((highest - lowest) / size) + 1;
    const kept = keptTags(requests, room);
    const floor = Math.min(lowest, highest);
    // The last kept tag's top may be no lower than this; each one above it sits a whole tag higher.
    const ceiling = highest - (kept.length - 1) * size;

    // Pool adjacent violators over the shifted wants: blocks of tags held together, each with the sum and count of its wants.
    const sums: number[] = [];
    const counts: number[] = [];
    for (const [position, index] of kept.entries()) {
        let sum = requests[index]!.want - position * size;
        let members = 1;
        while (sums.length > 0 && sums[sums.length - 1]! / counts[counts.length - 1]! > sum / members) {
            sum += sums.pop()!;
            members += counts.pop()!;
        }
        sums.push(sum);
        counts.push(members);
    }
    let position = 0;
    for (const [block, sum] of sums.entries()) {
        const members = counts[block]!;
        const shifted = Math.round(Math.min(ceiling, Math.max(floor, sum / members)));
        for (let member = 0; member < members; member++, position++) tops[kept[position]!] = shifted + position * size;
    }
    return tops;
}

/** The indexes of the tags that are shown, top to bottom: every one when they fit, else the `room` of highest priority. */
function keptTags(requests: readonly TagRequest[], room: number): number[] {
    const all = requests.map((_, index) => index);
    if (requests.length <= room) return all;
    const byPriority = all.sort((a, b) => requests[a]!.priority - requests[b]!.priority || a - b);
    return byPriority.slice(0, room).sort((a, b) => a - b);
}
