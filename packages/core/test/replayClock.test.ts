import { describe, expect, test } from 'bun:test';
import { cameraRange, defaultStoryboard, ReplayClock, ReplayTimeline, STORYBOARD, type ReplayChapter } from '../src/index';

const camera = { span: 40, room: 5 };

function chapter(from: number, to: number, changes: Partial<ReplayChapter> = {}): ReplayChapter {
    return { title: `${from}-${to}`, caption: '', from, to, pace: { durationMs: (to - from) * 100 }, camera, ...changes };
}

describe('the timeline', () => {
    const timeline = new ReplayTimeline([
        chapter(10, 20, { pauseMs: 500 }),
        chapter(20, 21, { pace: { barsPerSecond: 2 }, pauseMs: 250 }),
        chapter(21, 21, { pace: { durationMs: 300 } }),
        chapter(21, 31, { camera: { span: 80, room: 2, anchor: 4 } })
    ]);

    test('lays the chapters out with their paces and pauses', () => {
        expect(timeline.starts).toEqual([0, 1500, 2250, 2550]);
        expect(timeline.duration).toBe(3550);
        expect(timeline.start).toBe(10);
        expect(timeline.end).toBe(31);
    });

    test('gives the position as a pure function of time', () => {
        expect(timeline.positionAt(0)).toBe(10);
        expect(timeline.positionAt(250)).toBe(12.5);
        expect(timeline.positionAt(1000)).toBe(20);
        expect(timeline.positionAt(1400)).toBe(20);
        expect(timeline.positionAt(1750)).toBe(20.5);
        expect(timeline.positionAt(2400)).toBe(21);
        expect(timeline.positionAt(3050)).toBe(26);
        expect(timeline.positionAt(99_999)).toBe(31);
        expect(timeline.positionAt(-5)).toBe(10);
        expect(timeline.chapterAt(1499)).toBe(0);
        expect(timeline.chapterAt(1500)).toBe(1);
        expect(timeline.chapterAt(3550)).toBe(3);
    });

    test('works back from a position to the earliest time it is reached, landing on whole bars exactly', () => {
        for (const position of [10, 12.5, 20, 20.5, 21, 26, 31]) expect(timeline.positionAt(timeline.timeOf(position))).toBe(position);
        expect(timeline.timeOf(20)).toBe(1000);
        expect(timeline.timeOf(21)).toBe(2000);
        expect(timeline.timeOf(3)).toBe(0);
        for (let bar = 11; bar <= 31; bar++) expect(Math.floor(timeline.positionAt(timeline.timeOf(bar)))).toBe(bar);
    });

    test('steps one bar on and one bar back', () => {
        expect(timeline.stepTime(250, 1)).toBe(timeline.timeOf(13));
        expect(timeline.stepTime(250, -1)).toBe(timeline.timeOf(12));
        expect(timeline.stepTime(timeline.timeOf(12), -1)).toBe(timeline.timeOf(11));
        expect(timeline.positionAt(timeline.stepTime(1400, 1))).toBe(21);
        expect(timeline.stepTime(timeline.duration, 1)).toBe(timeline.duration);
        expect(timeline.stepTime(0, -1)).toBe(0);
    });

    test('with chapter steps, stands at the end of the chapter playing', () => {
        expect(timeline.positionAt(1, true)).toBe(20);
        expect(timeline.positionAt(2600, true)).toBe(31);
    });

    test('frames the cursor with its camera and moves smoothly from one framing to the next', () => {
        expect(cameraRange({ span: 40, room: 5 }, 60)).toEqual({ from: 24.5, to: 64.5 });
        expect(cameraRange({ span: 10, room: 2, anchor: 4 }, 30)).toEqual({ from: 3.5, to: 31.5 });
        expect(cameraRange({ span: 10, room: 2, anchor: 4, maxSpan: 20 }, 30)).toEqual({ from: 11.5, to: 31.5 });
        expect(timeline.cameraAt(250)).toEqual(cameraRange(camera, 12.5));
        // Into chapter 4 the camera moves from chapter 3's framing to its own over the first 600 ms.
        const start = timeline.chapterStart(3);
        expect(timeline.cameraAt(start)).toEqual(cameraRange(camera, 21));
        expect(timeline.cameraAt(start + 600)).toEqual(cameraRange({ span: 80, room: 2, anchor: 4 }, timeline.positionAt(start + 600)));
        const middle = timeline.cameraAt(start + 300);
        const before = cameraRange(camera, timeline.positionAt(start + 300));
        const after = cameraRange({ span: 80, room: 2, anchor: 4 }, timeline.positionAt(start + 300));
        expect(middle.to).toBeCloseTo((before.to + after.to) / 2, 9);
        expect(timeline.cameraAt(start + 300, true)).toEqual(cameraRange({ span: 80, room: 2, anchor: 4 }, 31));
    });

    test('shows no empty slots before the first bar: the view narrows to the bars and keeps its room on the right', () => {
        // 20 bars and 5 slots of room are less than the span of 40: the view starts at the first bar's left edge.
        expect(cameraRange({ span: 40, room: 5 }, 20)).toEqual({ from: -0.5, to: 24.5 });
        // The anchor and the most slots in view do not move it before the first bar either.
        expect(cameraRange({ span: 40, room: 5, anchor: 0, maxSpan: 400 }, 12.25)).toEqual({ from: -0.5, to: 16.75 });
        // Once the bars fill the span, the span rules again.
        expect(cameraRange({ span: 40, room: 5 }, 35)).toEqual({ from: -0.5, to: 39.5 });
        expect(cameraRange({ span: 40, room: 5 }, 36)).toEqual({ from: 0.5, to: 40.5 });
        // Before any bar has a slot in view the view keeps one slot, so it is never empty.
        expect(cameraRange({ span: 40, room: 0 }, 0.25)).toEqual({ from: -1.25, to: -0.25 });
    });

    test('refuses a storyboard it cannot play, saying why', () => {
        expect(() => new ReplayTimeline([])).toThrow('A replay timeline needs at least one chapter');
        expect(() => new ReplayTimeline([chapter(0, 5), chapter(6, 8)])).toThrow(
            'Chapter 2 ("6-8") starts at 6, not where chapter 1 ends (5)'
        );
        expect(() => new ReplayTimeline([chapter(5, 9, { camera: { span: 10, room: 1, anchor: 7 } })])).toThrow(
            'Chapter 1 ("5-9") anchors its camera at bar 7, after its start at 5; a camera may only look back'
        );
        expect(() => new ReplayTimeline([chapter(5, 9, { badge: { index: 6, price: 1 } })])).toThrow(
            'Chapter 1 ("5-9") puts its badge on bar 6, which has not closed when the chapter starts at 5'
        );
        expect(() => new ReplayTimeline([chapter(5, 5, { pace: { barsPerSecond: 3 } })])).toThrow(
            'Chapter 1 ("5-5") plays no bars, so its pace must be a duration, not bars a second'
        );
        expect(() => new ReplayTimeline([chapter(5, 4)])).toThrow('Chapter 1 ("5-4") plays from 5 to 4');
    });
});

describe('the clock', () => {
    test('runs at its speed while playing, holds while paused, and stops at the end', () => {
        const clock = new ReplayClock(10_000);
        const changes: string[] = [];
        clock.subscribe((change) => changes.push(change));
        expect(clock.time(500)).toBe(0);
        clock.play(1000);
        expect(clock.time(3000)).toBe(2000);
        clock.setSpeed(2, 3000);
        expect(clock.time(4000)).toBe(4000);
        clock.pause(4000);
        expect(clock.time(9000)).toBe(4000);
        clock.seek(9500, 9000);
        clock.play(10_000);
        expect(clock.time(10_100)).toBe(9700);
        expect(clock.settle(10_200)).toBe(9900);
        expect(clock.playing).toBe(true);
        expect(clock.settle(11_000)).toBe(10_000);
        expect(clock.playing).toBe(false);
        expect(clock.time(20_000)).toBe(10_000);
        // Played again from the end, it starts over.
        clock.play(30_000);
        expect(clock.time(30_001)).toBe(2);
        expect(changes).toEqual(['play', 'speed', 'pause', 'seek', 'play', 'end', 'play']);
    });

    test('the same clock gives the same time to everything that asks at the same moment', () => {
        const clock = new ReplayClock(5000);
        clock.play(100);
        expect(clock.time(1234)).toBe(clock.time(1234));
        expect(() => clock.setSpeed(0, 0)).toThrow("A replay's speed must be a positive number, got 0");
        expect(() => clock.seek(Number.NaN, 0)).toThrow('A replay time must be a number of milliseconds, got NaN');
    });
});

const highs = Array.from({ length: 400 }, (_, i) => 100 + i);
const summary = (chapters: ReplayChapter[]) => chapters.map((c) => [c.kind, c.from, c.to]);

describe('the default storyboard', () => {
    test('plays a typical trade in six chapters, in about 22 seconds', () => {
        const chapters = defaultStoryboard({ barCount: 120, highs, entry: 50, exit: 66 });
        expect(summary(chapters)).toEqual([
            ['setup', 29, 49],
            ['signal', 49, 50],
            ['entry', 50, 51],
            ['holding', 51, 66],
            ['exit', 66, 67],
            ['after', 67, 87]
        ]);
        const timeline = new ReplayTimeline(chapters);
        expect(timeline.duration).toBe(22_350);
        expect(chapters[2]!.badge).toEqual({ index: 49, price: highs[49]! });
        expect(chapters.every((c) => c.camera.anchor === 21)).toBe(true);
    });

    test('a trade entered and exited on one bar ends with its entry chapter, and one exited on the next bar has no holding', () => {
        // At most half the 39 bars before the signal bar go to the setup: it starts on bar 20, not 19.
        expect(summary(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 40 }))).toEqual([
            ['setup', 20, 39],
            ['signal', 39, 40],
            ['entry', 40, 41],
            ['after', 41, 61]
        ]);
        expect(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 40 })[2]!.title).toBe('Entry and exit');
        expect(summary(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 41 }))).toEqual([
            ['setup', 20, 39],
            ['signal', 39, 40],
            ['entry', 40, 41],
            ['exit', 41, 42],
            ['after', 42, 62]
        ]);
    });

    test('an open trade holds through the last bar and has no exit', () => {
        const chapters = defaultStoryboard({ barCount: 60, highs, entry: 45, exit: null });
        expect(summary(chapters)).toEqual([
            ['setup', 24, 44],
            ['signal', 44, 45],
            ['entry', 45, 46],
            ['holding', 46, 60]
        ]);
    });

    test('a long trade plays its holding in at most 7 seconds, a short setup still in 4.5, and a setup the host gives is used', () => {
        const long = defaultStoryboard({ barCount: 400, highs, entry: 30, exit: 380 });
        const holding = long.find((c) => c.kind === 'holding')!;
        expect(holding.pace).toEqual({ durationMs: STORYBOARD.holdingMaxMs });
        expect(holding.camera.maxSpan).toBe(400);
        const given = defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, setup: { from: 33, to: 37 } });
        expect(summary(given).slice(0, 2)).toEqual([
            ['setup', 33, 39],
            ['signal', 39, 40]
        ]);
        expect(summary(defaultStoryboard({ barCount: 10, highs, entry: 0, exit: 2 }))).toEqual([
            ['entry', 0, 1],
            ['holding', 1, 2],
            ['exit', 2, 3],
            ['after', 3, 10]
        ]);
        expect(() => defaultStoryboard({ barCount: 10, highs, entry: 4, exit: 2 })).toThrow(
            "The exit is on bar 2; it must be a bar from the entry's (4) to the last (9)"
        );
    });

    test('plays the signal bar the host gives, stops it where the decision was made, or leaves it out', () => {
        // A signal three bars before the entry: the bars from it to the entry play as their own chapter.
        expect(summary(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 37 } })).slice(0, 4)).toEqual([
            ['setup', 19, 37],
            ['signal', 37, 38],
            ['wait', 38, 40],
            ['entry', 40, 41]
        ]);
        // The bar before the entry, decided while it formed: the rest of it plays before the entry.
        expect(
            summary(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 39, until: 39.5 } })).slice(1, 4)
        ).toEqual([
            ['signal', 39, 39.5],
            ['wait', 39.5, 40],
            ['entry', 40, 41]
        ]);
        // On the entry bar: before the fill with an end inside it, told with the entry without one.
        const cut = defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 40, signal: { bar: 40, until: 40.9 } });
        expect(summary(cut).slice(1, 3)).toEqual([
            ['signal', 40, 40.9],
            ['entry', 40.9, 41]
        ]);
        expect(cut[2]!.title).toBe('Entry and exit');
        expect(cut[2]!.badge?.index).toBe(39);
        const told = defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 40, signal: { bar: 40 } });
        expect(summary(told)).toEqual([
            ['setup', 20, 40],
            ['entry', 40, 41],
            ['after', 41, 61]
        ]);
        expect(told[1]!.title).toBe('Signal, entry and exit');
        expect(defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 40 } })[1]!.title).toBe('Signal and entry');
        // No signal: the setup runs to the entry, and the chapters still follow on.
        const none = defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: null });
        expect(summary(none).slice(0, 2)).toEqual([
            ['setup', 20, 40],
            ['entry', 40, 41]
        ]);
        expect(new ReplayTimeline(none).chapters.length).toBe(5);
        // A long wait plays in at most 3 seconds.
        const wait = defaultStoryboard({ barCount: 200, highs, entry: 150, exit: 160, signal: { bar: 60 } }).find(
            (c) => c.kind === 'wait'
        )!;
        expect(wait.pace).toEqual({ durationMs: STORYBOARD.waitMaxMs });
        expect(() => defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 41 } })).toThrow(
            "The signal is on bar 41; it must be a bar from the first to the entry's (40)"
        );
        expect(() => defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 38, until: 39.5 } })).toThrow(
            'The signal on bar 38 ends at 39.5; it must end after the bar opens and no later than its close (39)'
        );
        expect(() => defaultStoryboard({ barCount: 100, highs, entry: 40, exit: 45, signal: { bar: 38, until: 38 } })).toThrow(
            'The signal on bar 38 ends at 38'
        );
    });

    test('with few bars before the entry, at least half of those before the signal bar stay closed as context', () => {
        // Six bars before the entry: bars 0-2 are context, the setup plays 3 and 4, the signal 5.
        expect(summary(defaultStoryboard({ barCount: 20, highs, entry: 6, exit: 9 })).slice(0, 2)).toEqual([
            ['setup', 3, 5],
            ['signal', 5, 6]
        ]);
        // Two bars before the entry: bar 0 is context and the replay opens on the signal.
        expect(summary(defaultStoryboard({ barCount: 20, highs, entry: 2, exit: 9 })).slice(0, 1)).toEqual([['signal', 1, 2]]);
        // A setup the host gives from the first bar keeps the same share back.
        expect(summary(defaultStoryboard({ barCount: 20, highs, entry: 9, exit: 12, setup: { from: 0, to: 7 } }))[0]).toEqual([
            'setup',
            4,
            8
        ]);
        // So the first frame shows closed bars whenever there is a bar before the first chapter's last bar, and the
        // timeline's time 0, where the slider's zero and Home go, is the first chapter's start.
        for (let entry = 0; entry < 40; entry++) {
            const chapters = defaultStoryboard({ barCount: 60, highs, entry, exit: entry + 3 });
            const first = chapters[0]!;
            const timeline = new ReplayTimeline(chapters);
            expect(timeline.positionAt(0)).toBe(first.from);
            if (first.to - 1 > 0) expect(first.from).toBeGreaterThanOrEqual(1);
            const range = cameraRange(first.camera, first.from);
            if (first.from >= 1) expect(range.from).toBeLessThan(first.from - 0.5);
        }
    });
});
