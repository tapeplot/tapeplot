import { barCloses, type StoryBar, type StoryCompanion } from '@tapeplot/core';

/**
 * Companions as they would be with everything after `time` rewritten at random, for the proofs that nothing after a
 * cursor reaches a companion (the core's tests, the web package's tests and the pixel tests use this one rewrite). It
 * keeps exactly what is known at `time`: every companion bar and finer bar that has closed by then (a companion bar
 * closes at its open plus its interval, or where the next opens when that comes first), and the open of a companion bar
 * that has opened by then.
 * Everything else is rewritten without keeping any agreement: a bar that has opened keeps its open and gets a high, low,
 * close and volume far from what its finer bars say (through any tolerance); a bar not yet open is rewritten whole; a
 * companion's own finer bars not closed by `time` are rewritten wildly or left out, so the finer bars of a bar may stop
 * early. A companion formed from the story's bars (`finerBars: "story"`) reads them through the story, which the
 * caller rewrites. `random` makes the rewrite; seed it for a repeatable proof.
 */
export function companionsRewrittenAfter(
    companions: readonly StoryCompanion[] | undefined,
    time: number,
    random: () => number
): StoryCompanion[] | undefined {
    return companions?.map((companion) => {
        const closes = barCloses(
            companion.bars.map((bar) => bar[0]),
            companion.interval.seconds,
            true
        );
        const given = companion.finerBars;
        const bars = companion.bars.map((bar, i): StoryBar => {
            if (closes[i]! <= time) return bar;
            return wildBar(bar[0], bar[0] <= time ? bar[1] : round(bar[1] * (0.7 + random() * 0.6)), random);
        });
        if (given === undefined || given === 'story') return { ...companion, bars };
        const finer = given.bars.flatMap((bar): StoryBar[] => {
            if (bar[0] + given.intervalSeconds <= time) return [bar];
            if (random() < 0.3) return [];
            return [wildBar(bar[0], round(bar[1] * (0.7 + random() * 0.6)), random)];
        });
        return { ...companion, bars, finerBars: { intervalSeconds: given.intervalSeconds, bars: finer } };
    });
}

const round = (price: number): number => Math.round(price * 100) / 100;

/** A bar opening at `open` whose high, low and close run up to a fifth of the price away from it, either way. */
function wildBar(time: number, open: number, random: () => number): StoryBar {
    const close = round(open * (0.8 + random() * 0.4));
    const high = round(Math.max(open, close) * (1 + random() * 0.2));
    const low = round(Math.min(open, close) * (1 - random() * 0.2));
    return [time, open, high, low, close, Math.round(random() * 1_000_000)];
}
