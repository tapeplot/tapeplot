import { describeJson, JsonFields } from './jsonFields';
import type { PreparedStory } from './storyReplay';
import type { PlayMs, UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * Where a replay stands, as a small value a host saves and gives back: the market time at the replay's cursor and the
 * speed it plays at. It is in market terms, not in milliseconds of a storyboard, so it still applies when the story is
 * made again with another storyboard (other chapters, paces or pauses) over the same market. The library stores
 * nothing: the host keeps the value where it likes and checks it with `parseReplaySession` when it reads it back.
 */
export interface ReplaySession {
    readonly version: 1;
    /**
     * The market time the replay's cursor stands at (`ReplayView.cursorTime`), in whole Unix seconds, to the second at or
     * below it.
     */
    readonly time: UnixSeconds;
    /**
     * How fast it plays: milliseconds of play for each millisecond passed (1 is the storyboard's own pace), from
     * `REPLAY_SESSION_SPEED.min` to `REPLAY_SESSION_SPEED.max`.
     */
    readonly speed: number;
}

/**
 * The speeds a session holds: a thousandth of the storyboard's pace to a thousand times it, far beyond any a player
 * offers (`STORY_SPEEDS` is 0.5 to 4), so a stored value outside them is not a session but a corrupted one.
 */
export const REPLAY_SESSION_SPEED = /* @__PURE__ */ deepFreeze({ min: 0.001, max: 1000 } as const);

/** Why `speed` is not a session's, or null. */
function speedProblem(speed: number): string | null {
    const { min, max } = REPLAY_SESSION_SPEED;
    return speed >= min && speed <= max ? null : `must be from ${min} to ${max}, got ${speed}`;
}

/** A stored value that is not a replay session this library reads. `path` names the field, as `session.speed`. */
export class ReplaySessionError extends Error {
    readonly path: string;

    constructor(path: string, problem: string) {
        super(`${path} ${problem}`);
        this.name = 'ReplaySessionError';
        this.path = path;
    }
}

/**
 * What restoring a session in a story comes to: the play time to show, paused, and the speed; or that the session does
 * not apply, its time lying before the first moment this story's replay shows or after the last (`first` and `last`,
 * in the session's terms), which a host tells apart from a session it can use rather than have it moved to an end.
 */
export type SessionRestore =
    | { readonly applies: true; readonly time: PlayMs; readonly speed: number }
    | { readonly applies: false; readonly reason: 'before' | 'after'; readonly first: UnixSeconds; readonly last: UnixSeconds };

/** A cursor this close below a whole second is at it, so rounding on the way from a time to a position and back is lost. */
const SECOND_SLACK = 1e-6;

const sessionSecond = (cursorTime: UnixSeconds): UnixSeconds => Math.floor(cursorTime + SECOND_SLACK);

const failure = (path: string, problem: string): ReplaySessionError => new ReplaySessionError(path, problem);

/**
 * Checks a stored value and returns it as a replay session; throws a `ReplaySessionError` naming the first field that is
 * wrong. It refuses any version but 1, any field it does not name, and a speed outside `REPLAY_SESSION_SPEED`.
 */
export function parseReplaySession(value: unknown): ReplaySession {
    const fields = new JsonFields(value, 'session', failure, 'a replay session');
    const version = fields.raw('version');
    if (version !== 1)
        throw new ReplaySessionError('session.version', `must be 1, the only version this library reads, got ${describeJson(version)}`);
    const time = fields.number('time', (number) => (Number.isInteger(number) ? null : `must be a whole number of seconds, got ${number}`));
    const speed = fields.number('speed', speedProblem);
    fields.done();
    return { version: 1, time, speed };
}

/**
 * The session of a story shown at play time `playMs` and played at `speed`. Throws for a speed outside
 * `REPLAY_SESSION_SPEED`, which no session holds.
 */
export function replaySession(prepared: PreparedStory, playMs: PlayMs, speed: number): ReplaySession {
    const problem = speedProblem(speed);
    if (problem !== null) throw new Error(`A replay session's speed ${problem}`);
    const position = prepared.timeline.positionAt(playMs);
    return { version: 1, time: sessionSecond(prepared.source.cursor(position).view.cursorTime), speed };
}

/**
 * Where a session puts a story: the earliest play time at which the replay's cursor stands at the session's time, so
 * that, where a chapter holds still at its end, it is the moment the chapter got there. A session's time is a whole
 * second, and a second the cursor reaches only past its start (a bar opening after a gap, formed along its path, is
 * reached only after its open) restores to the earliest moment inside it, the bar's start. A time the replay never
 * stands in (between two finer bars' closes, say, or in a gap between bars) restores to the latest moment before it
 * that it does. Reading the session back at the time restored gives the same session. A time outside what the story
 * plays does not apply (see `SessionRestore`); it is never moved to the nearest end.
 */
export function restoreReplaySession(prepared: PreparedStory, session: ReplaySession): SessionRestore {
    const { timeline, source } = prepared;
    const first = sessionSecond(source.cursor(timeline.start).view.cursorTime);
    const last = sessionSecond(source.cursor(timeline.end).view.cursorTime);
    if (session.time < first) return { applies: false, reason: 'before', first, last };
    if (session.time > last) return { applies: false, reason: 'after', first, last };
    const position = Math.min(Math.max(source.positionOf(session.time), timeline.start), timeline.end);
    const time = timeline.timeOf(position);
    return { applies: true, time: secondStart(prepared, session.time, time) ?? time, speed: session.speed };
}

/** The second a story's cursor reads at play time `time`. */
const secondAt = (prepared: PreparedStory, time: number): UnixSeconds =>
    sessionSecond(prepared.source.cursor(prepared.timeline.positionAt(time)).view.cursorTime);

/**
 * The earliest play time after `from` at which the cursor reads `second`, when the cursor at `from` reads a second before
 * it and moves straight into it (into a bar opening after a gap); null otherwise. The cursor is moved by the least
 * position that survives the way to a play time and back, doubled until it does: past the bar's open by far less than a
 * second, and at most one bar.
 */
function secondStart(prepared: PreparedStory, second: UnixSeconds, from: number): number | null {
    const { timeline } = prepared;
    if (secondAt(prepared, from) >= second) return null;
    const position = timeline.positionAt(from);
    for (let step = Math.max(position, 1) * POSITION_STEP; step <= 1; step *= 2) {
        const next = position + step;
        if (next > timeline.end) return null;
        const time = timeline.timeOf(next);
        const reads = secondAt(prepared, time);
        if (reads === second) return time;
        if (reads > second) return null;
    }
    return null;
}

/** The first move tried past a position, as a share of it: well above a double's rounding, far below a second of a bar. */
const POSITION_STEP = 2 ** -40;
