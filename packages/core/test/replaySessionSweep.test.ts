import { describe, expect, test } from 'bun:test';
import { parseTradeStory, prepareStory, replaySession, restoreReplaySession, type PreparedStory, type StoryBar } from '../src/index';
import { mulberry32 } from './seededRandom';

// A seeded sweep of the session round trip: at any play time, the session saved there restores to a play time no later,
// which reads back as the same session and restores to itself again. Stories of several intervals with gaps between
// bars (a halt, a night, gaps of part of a finer bar), forming along their paths or from finer bars with some missing;
// play times every few milliseconds and just inside every bar.

const START = 1_704_205_800;
const round = (price: number): number => Math.round(price * 100) / 100;

function story(seed: number, finer: boolean): PreparedStory {
    const random = mulberry32(seed);
    const interval = [60, 300, 3600, 86_400][Math.floor(random() * 4)]!;
    const fine = interval / 5;
    const count = 30 + Math.floor(random() * 30);
    const bars: StoryBar[] = [];
    const finerBars: StoryBar[] = [];
    let time = START;
    let price = 100;
    for (let i = 0; i < count; i++) {
        if (i > 0) time += interval + (random() < 0.2 ? Math.floor(1 + random() * 5) * interval + Math.floor(random() * 3) * fine : 0);
        const inside: StoryBar[] = [];
        for (let k = 0; k < 5; k++) {
            const open = price;
            price = round(price + (random() - 0.5));
            // Some finer bars missing, never the first, so every bar still forms from its own.
            if (finer && k > 0 && random() < 0.25) continue;
            inside.push([time + k * fine, open, round(Math.max(open, price) + 0.1), round(Math.min(open, price) - 0.1), price, 10]);
        }
        finerBars.push(...inside);
        bars.push([
            time,
            inside[0]![1],
            Math.max(...inside.map((bar) => bar[2])),
            Math.min(...inside.map((bar) => bar[3])),
            inside.at(-1)![4],
            inside.length * 10
        ]);
    }
    const entry = 5 + Math.floor(random() * (count - 20));
    const exit = entry + 2 + Math.floor(random() * 8);
    return prepareStory(
        parseTradeStory({
            version: 1,
            instrument: { label: 'X' },
            interval: { seconds: interval },
            timeZone: 'UTC',
            side: 'long',
            origin: 'system',
            bars,
            ...(finer ? { finerBars: { intervalSeconds: fine, bars: finerBars } } : {}),
            executions: [
                { kind: 'entry', time: bars[entry]![0] + Math.floor(fine / 2), price: bars[entry]![4] },
                { kind: 'exit', time: bars[exit]![0] + Math.floor(fine * 1.5), price: bars[exit]![4] }
            ],
            privacy: 'shared'
        })
    );
}

/** Every 13 ms of play, and the first instants inside every bar the replay plays. */
function playTimes(prepared: PreparedStory): number[] {
    const { timeline } = prepared;
    const times: number[] = [];
    for (let time = 0; time <= timeline.duration; time += 13) times.push(time);
    for (let bar = Math.ceil(timeline.start); bar < timeline.end; bar++) {
        for (const into of [1e-7, 1e-5, 1e-3, 0.37]) times.push(timeline.timeOf(bar + into));
    }
    times.push(timeline.duration);
    return times;
}

describe('replay sessions, swept over stories with gaps', () => {
    for (const finer of [false, true]) {
        test(`a session read back where it was restored is the same, never later (${finer ? 'finer bars' : 'along paths'})`, () => {
            let compared = 0;
            for (let seed = 1; seed <= 30; seed++) {
                const prepared = story(seed, finer);
                for (const time of playTimes(prepared)) {
                    const session = replaySession(prepared, time, 1.5);
                    const restored = restoreReplaySession(prepared, session);
                    if (!restored.applies) throw new Error(`Seed ${seed}: the session at ${time} does not apply`);
                    const back = replaySession(prepared, restored.time, 1.5);
                    if (back.time !== session.time || restored.time > time + 1e-6) {
                        throw new Error(
                            `Seed ${seed}: saved at play ${time} as ${session.time}, restored to play ${restored.time}, reading ${back.time}`
                        );
                    }
                    expect(restoreReplaySession(prepared, back)).toEqual(restored);
                    compared++;
                }
            }
            expect(compared).toBeGreaterThan(10_000);
        });
    }
});
