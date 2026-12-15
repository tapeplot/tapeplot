/** Seconds since the Unix epoch, UTC. */
export type UnixSeconds = number;

/**
 * Milliseconds of play time: how far into a story's replay, from the start of its storyboard (0) to its end
 * (`ReplayTimeline.duration`). A player's clock, a seek and an exported frame all measure play time in it.
 */
export type PlayMs = number;

/** One price bar. `time` is the bar's open time. */
export interface Bar {
    time: UnixSeconds;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

/** A function that removes a subscription. */
export type Unsubscribe = () => void;
