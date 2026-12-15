import { describe, expect, test } from 'bun:test';
import {
    barCloses,
    parseTradeStory,
    prepareStory,
    type ReplayView,
    type StoryBar,
    type StoryCompanion,
    type TradeStory
} from '../src/index';
import { companionsRewrittenAfter } from './companionFuture';
import { mulberry32 } from './seededRandom';

// A seeded sweep of the property every companion keeps: what it shows at a market time T (whether a forming bar is
// drawn, and all of it) is the same whatever happens after T, and the same however T was reached. Stories with gaps;
// companions of awkward intervals, formed from the story's bars or from finer bars of their own that are sparse, stop
// early or are missing, whose official bars agree with their finer bars, open elsewhere, or run past them; companion
// bars of varying length, some ending early where the next opens, as calendar bars do; times at every bar's and finer
// bar's open and close and a second either side. The rewrite after a time moves the opens of the companion bars that
// open after it too, so a bar standing at the time ends early, or not, at a next open that has not come yet.

const START = 1_704_205_800;
const STORY_INTERVAL = 300;
/** Every bar, finer bar and companion bar opens on this grid from `START`, so no bar runs across a moved open. */
const GRID = STORY_INTERVAL;
const round = (price: number): number => Math.round(price * 100) / 100;
const onGrid = (time: number): number => START + Math.ceil((time - START) / GRID) * GRID;

/** A companion bar's length to the next one's open: its interval, or less down to half of it, on the grid. */
function spacing(random: () => number, interval: number): number {
    const shortest = Math.floor(interval / 2 / GRID);
    return shortest === 0 || random() < 0.6 ? interval : interval - GRID * (1 + Math.floor(random() * shortest));
}

/** Opens from `from`, each `spacing` after the one before, until one is after `through`. */
function calendarOpens(random: () => number, from: number, through: number, interval: number): number[] {
    const opens = [from];
    while (opens.at(-1)! <= through) opens.push(opens.at(-1)! + spacing(random, interval));
    return opens;
}

function aggregate(bars: readonly StoryBar[], time: number): StoryBar {
    return [
        time,
        bars[0]![1],
        Math.max(...bars.map((bar) => bar[2])),
        Math.min(...bars.map((bar) => bar[3])),
        bars.at(-1)![4],
        bars.reduce((sum, bar) => sum + bar[5], 0)
    ];
}

function randomBar(random: () => number, time: number, base: number): StoryBar {
    const open = round(base + (random() - 0.5));
    const close = round(open + (random() - 0.5));
    return [
        time,
        open,
        round(Math.max(open, close) + random() * 0.3),
        round(Math.min(open, close) - random() * 0.3),
        close,
        Math.floor(random() * 100)
    ];
}

/** The official bar of finer bars `inside`: their aggregate, or opening elsewhere, or reaching past their high. */
function official(random: () => number, inside: readonly StoryBar[], time: number): StoryBar {
    const bar = aggregate(inside, time);
    const pick = random();
    if (pick < 0.2) {
        const open = round(bar[1] * 0.98);
        return [time, open, bar[2], Math.min(bar[3], open), bar[4], bar[5]];
    }
    if (pick < 0.4) return [time, bar[1], round(bar[2] * 1.02), bar[3], round((bar[4] + bar[2] * 1.02) / 2), bar[5] * 2];
    return bar;
}

function generate(seed: number): TradeStory {
    const random = mulberry32(seed);
    const count = 40 + Math.floor(random() * 50);
    const bars: StoryBar[] = [];
    let time = START;
    let price = 100;
    for (let i = 0; i < count; i++) {
        if (i > 0) time += STORY_INTERVAL * (random() < 0.06 ? 2 + Math.floor(random() * 12) : 1);
        const bar = randomBar(random, time, price);
        price = bar[4];
        bars.push(bar);
    }
    const last = bars.at(-1)![0];

    // Its own instrument on a longer interval, formed from the story's bars.
    const ownInterval = [600, 900, 1800, 3600, 3900, 86_400][Math.floor(random() * 6)]!;
    const own: StoryBar[] = [];
    const ownOpens = calendarOpens(random, START - 3 * ownInterval, last, ownInterval);
    for (const [j, open] of ownOpens.entries()) {
        const end = Math.min(open + ownInterval, ownOpens[j + 1] ?? Infinity);
        const inside = bars.filter((bar) => bar[0] >= open && bar[0] < end);
        if (inside.length > 0) own.push(official(random, inside, open));
        else if (open < START || random() < 0.5) own.push(randomBar(random, open, 100));
    }

    // Another instrument with finer bars of its own: sparse, stopping early, some bars without any, gaps between bars.
    const otherInterval = [300, 900, 1200, 4500][Math.floor(random() * 4)]!;
    const finerChoices = [60, 100, 150].filter((seconds) => seconds < otherInterval);
    const finerInterval = finerChoices[Math.floor(random() * finerChoices.length)]!;
    const other: StoryBar[] = [];
    const finer: StoryBar[] = [];
    let level = 4700;
    const otherOpens = calendarOpens(random, START - 2 * otherInterval, last + otherInterval, otherInterval);
    for (const [j, open] of otherOpens.entries()) {
        if (open > START && random() < 0.1) continue;
        const length = Math.min(otherInterval, (otherOpens[j + 1] ?? Infinity) - open);
        const inside: StoryBar[] = [];
        if (random() < 0.8) {
            const stop = random() < 0.3 ? Math.floor(random() * (length / finerInterval)) : Infinity;
            for (let k = 0; (k + 1) * finerInterval <= length && k <= stop; k++) {
                if (random() < 0.2) continue;
                const bar = randomBar(random, open + k * finerInterval, level);
                level = bar[4];
                inside.push(bar);
            }
        }
        if (inside.length > 0) {
            other.push(official(random, inside, open));
            finer.push(...inside);
        } else other.push(randomBar(random, open, level));
    }

    const entry = 3 + Math.floor(random() * (count - 15));
    const exit = entry + 1 + Math.floor(random() * 8);
    const companions: StoryCompanion[] = [
        { id: 'own', instrument: { label: 'X' }, interval: { seconds: ownInterval }, relation: 'own', bars: own, finerBars: 'story' },
        {
            id: 'other',
            instrument: { label: 'Y', decimals: 1 },
            interval: { seconds: otherInterval },
            relation: 'other',
            bars: other,
            finerBars: { intervalSeconds: finerInterval, bars: finer }
        }
    ];
    return parseTradeStory({
        version: 1,
        instrument: { label: 'X' },
        interval: { seconds: STORY_INTERVAL },
        timeZone: 'UTC',
        side: 'long',
        origin: 'system',
        bars,
        executions: [
            { kind: 'entry', time: bars[entry]![0] + Math.floor(random() * STORY_INTERVAL), price: bars[entry]![4] },
            { kind: 'exit', time: bars[exit]![0] + Math.floor(random() * STORY_INTERVAL), price: bars[exit]![4] }
        ],
        companions,
        privacy: 'shared'
    });
}

/**
 * `companion` with the opens of its bars that open after `time` moved: the first to anywhere after `time` that keeps the
 * bar standing at `time` whole (before its open plus the interval, or anywhere when that has passed), so that bar ends
 * early, or not, at an open still to come; those after it laid out afresh, of varying length. Its own finer bars that
 * no longer lie in its bars are left out; none of them has closed by `time`. The story's bars still lie in its bars.
 */
function retimedAfter(companion: StoryCompanion, time: number, random: () => number, storyBars: readonly StoryBar[]): StoryCompanion {
    const interval = companion.interval.seconds;
    const kept = companion.bars.filter((bar) => bar[0] <= time);
    if (kept.length === 0) return companion;
    const standing = kept.at(-1)![0];
    let low: number;
    let high: number;
    if (time < standing + interval) {
        low = onGrid(Math.max(time + 1, standing + interval / 2));
        high = standing + interval;
    } else {
        // The bar standing has closed: the next may open anywhere after the time, up to the story's next bar.
        low = onGrid(time + 1);
        high = companion.finerBars === 'story' ? (storyBars.find((bar) => bar[0] > time)?.[0] ?? low) : low + interval;
    }
    if (!(low <= high)) throw new Error(`No open after ${time} for companion ${companion.id}: ${low} to ${high}`);
    const first = low + GRID * Math.floor(random() * ((high - low) / GRID + 1));
    const through = Math.max(companion.bars.at(-1)![0], storyBars.at(-1)![0]);
    const opens = calendarOpens(random, first, through, interval);
    const bars = [...kept, ...opens.map((open) => randomBar(random, open, kept.at(-1)![4]))];
    const given = companion.finerBars;
    if (given === undefined || given === 'story') return { ...companion, bars };
    const times = bars.map((bar) => bar[0]);
    const closes = barCloses(times, interval, true);
    const finer = given.bars.filter((bar) => {
        const owner = times.findLastIndex((open) => open <= bar[0]);
        const inside = owner >= 0 && bar[0] + given.intervalSeconds <= closes[owner]!;
        if (!inside && bar[0] + given.intervalSeconds <= time) throw new Error(`Finer bar at ${bar[0]}, closed by ${time}, was moved out`);
        return inside;
    });
    return { ...companion, bars, finerBars: { intervalSeconds: given.intervalSeconds, bars: finer } };
}

/** The story with everything after `time` rewritten: its bars, fills and companions (their times too), no agreement kept. */
function rewrittenAfter(story: TradeStory, time: number, seed: number): TradeStory {
    const random = mulberry32(seed);
    const wild = (price: number): number => round(price * (0.6 + random() * 0.8));
    return parseTradeStory({
        ...story,
        bars: story.bars.map((bar): StoryBar => {
            if (bar[0] + STORY_INTERVAL <= time) return bar;
            const open = wild(bar[1]);
            const close = wild(bar[4]);
            return [bar[0], open, round(Math.max(open, close) * 1.05), round(Math.min(open, close) * 0.95), close, bar[5] * 3];
        }),
        executions: story.executions.map((execution) =>
            execution.time > time ? { ...execution, price: wild(execution.price) } : execution
        ),
        companions: companionsRewrittenAfter(story.companions, time, random)?.map((companion) =>
            retimedAfter(companion, time, random, story.bars)
        )
    });
}

/** Everything a companion's view answers at its cursor. */
function snapshot(view: ReplayView<unknown>): unknown {
    const extent = { min: 0, max: 0 };
    return {
        length: view.length,
        closed: view.closedBars,
        cursorTime: view.cursorTime,
        position: view.position,
        formingOpen: view.formingOpen,
        formingSource: view.formingSource,
        forming: view.forming ? { ...view.forming } : null,
        bars: Array.from({ length: view.length }, (_, i) => view.bar(i)),
        extent: view.extent(Math.max(0, view.length - 40), view.length, extent) ? { ...extent } : null,
        lastClose: view.lastClose(),
        items: [...view.items()]
    };
}

/** Times at every bar's and finer bar's open and close and a second either side, a sample of them, in order. */
function sweepTimes(story: TradeStory, random: () => number): number[] {
    const times = new Set<number>();
    const edges = (open: number, close: number): void => {
        for (const edge of [open, close]) for (const shift of [-1, 0, 1]) times.add(edge + shift);
    };
    for (const bar of story.bars) if (random() < 0.3) edges(bar[0], bar[0] + STORY_INTERVAL);
    for (const companion of story.companions ?? []) {
        const opens = companion.bars.map((bar) => bar[0]);
        const closes = barCloses(opens, companion.interval.seconds, true);
        for (const [i, open] of opens.entries()) if (random() < 0.3) edges(open, closes[i]!);
        const finer = companion.finerBars;
        if (finer && finer !== 'story') for (const bar of finer.bars) if (random() < 0.05) edges(bar[0], bar[0] + finer.intervalSeconds);
    }
    return [...times].sort((a, b) => a - b);
}

describe('companions, swept: nothing after a time reaches what they show at it', () => {
    for (let seed = 1; seed <= 24; seed++) {
        test(`seed ${seed}: the same whatever comes after, and however the time was reached`, () => {
            const story = generate(seed);
            const prepared = prepareStory(story);
            const times = sweepTimes(story, mulberry32(seed * 7919));
            for (const companion of prepared.companions) {
                // However the time is reached: forwards through every time, then backwards, against a fresh cursor.
                const moving = companion.source.cursor(0);
                const fresh = (time: number): unknown => {
                    const cursor = companion.source.cursor(0);
                    cursor.seekTime(time);
                    return snapshot(cursor.view);
                };
                for (const time of [...times, ...[...times].reverse()]) {
                    moving.seekTime(time);
                    expect(snapshot(moving.view)).toEqual(fresh(time));
                }
            }
            // Whatever comes after: every later bar, finer bar and fill rewritten, a different rewrite at each time.
            for (const [k, time] of times.entries()) {
                if (k % 3 !== 0) continue;
                const rewritten = prepareStory(rewrittenAfter(story, time, seed * 100_003 + k));
                for (const [c, companion] of prepared.companions.entries()) {
                    const original = companion.source.cursor(0);
                    original.seekTime(time);
                    const other = rewritten.companions[c]!.source.cursor(0);
                    other.seekTime(time);
                    expect(snapshot(other.view)).toEqual(snapshot(original.view));
                }
            }
        });
    }
});
