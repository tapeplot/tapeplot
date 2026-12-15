import { evidenceKnownFrom } from '@tapeplot/core/internal';
import {
    parseTradeStory,
    type StoryBar,
    type StoryCompanion,
    type StoryEvidence,
    type StoryExecution,
    type StoryText,
    type TradeStory
} from '@tapeplot/core';
import { companionsRewrittenAfter } from './companionFuture';
import { seededRandom } from './syntheticBars';

/**
 * Trade stories for the playground and the pixel tests, made from seeded random walks so every run draws the same:
 *
 * - `breakout`: a range, a breakout, a long entry, a move against it, an add, a trim, the exit and bars after, with
 *   rule and context evidence, a series, and money and size shown;
 * - `losing`: a short stopped out at a loss, shared (no money, no size);
 * - `open`: a long still open at the last bar;
 * - `finer`: the breakout with its one-minute bars, so a forming bar is real;
 * - `plain`: what an application has for any trade: fills, bars, the strategy's name and exit rule, no evidence.
 * - `decided`: the breakout on one-minute bars with its signal recorded, decided three minutes into the bar before the
 *   entry, a checklist as context on the entry chapter's card, and the host's own signal and exit captions;
 * - `unsignaled`: the plain breakout with no signal recorded, so it plays no signal chapter;
 * - `daily`: the breakout with its instrument by day beside it, sixty days and the story's own, which forms from the
 *   story's five-minute bars as they close;
 * - `index`: the breakout with an index by fifteen minutes beside it, formed from the index's own minutes, and its
 *   instrument by the hour, formed from the story's bars;
 * - `unformed`: the daily story with the exchange's day, which opened at an auction price 1% under the first
 *   five-minute bar's open, so the story's bars, starting elsewhere, do not form it and the day shows only once it closes;
 * - `ema`: the breakout whose rule is a close above its 21-bar EMA: the EMA as a rule series and the reading on it, on
 *   the signal chapter's card;
 * - `rsi`: the `ema` story with a 14-bar RSI in a pane below, held at 0 to 100, its rule line at 60 and the reading on
 *   it, the reading on the signal chapter's card;
 * - `panes`: the `rsi` story with volume as bars in a second pane, the card back on the EMA's reading;
 * - `conditions`: the `rsi` story as a host that runs setup checks tells it, with the checks' own settings (a 20-bar
 *   EMA, the RSI above 55): the EMA's reading, a price level under the signal bar's close, the RSI's reading and a
 *   level near the top of its pane, all lit at the signal, whose card is the host's own item with a detail and four
 *   long lines, above the signal bar;
 * - `level`: the `rsi` story with its RSI reading near 82 on the signal bar and a rule level at 90 near the top of its
 *   pane, both lit, so the level's label and the reading's compete for the room by the newest bar;
 * - `reading`: the `decided` breakout as a host shows a trade it has just taken, from fifteen bars before the signal to
 *   five after the entry, still open and without a stop, its entry's card the checklist beside the entry,
 *   where the entry's flag reaches;
 * - `macd`: the `ema` story with a MACD (12, 26) in a pane below, whose values are amounts in price: the MACD line a
 *   rule, its histogram against a 9-bar signal line as context, and the MACD's reading on the signal chapter's card;
 * - `typed`: the `decided` breakout with every number in its text typed (`StoryText`), so it reads the same in real
 *   prices and, shared with indexed prices, in percent: a price level in the setup's detail, the stop's distance as an
 *   amount, the checklist's counts and thresholds as numbers and percents, the decision's time.
 */
export type StoryName =
    | 'breakout'
    | 'losing'
    | 'open'
    | 'finer'
    | 'plain'
    | 'decided'
    | 'unsignaled'
    | 'daily'
    | 'index'
    | 'unformed'
    | 'ema'
    | 'rsi'
    | 'panes'
    | 'conditions'
    | 'level'
    | 'reading'
    | 'macd'
    | 'typed';

export const STORY_NAMES: readonly StoryName[] = [
    'breakout',
    'losing',
    'open',
    'finer',
    'plain',
    'decided',
    'unsignaled',
    'daily',
    'index',
    'unformed',
    'ema',
    'rsi',
    'panes',
    'conditions',
    'level',
    'reading',
    'macd',
    'typed'
];

/** Tuesday 2 January 2024, 14:30 UTC: 09:30 in New York. */
const OPEN = 1_704_205_800;
const BAR = 300;
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

const round = (price: number): number => Math.round(price * 100) / 100;

/** The drift of each five-minute bar of a story, per minute, and how much a minute wanders. */
interface Walk {
    seed: number;
    bars: number;
    start: number;
    drift: (bar: number) => number;
    wander: number;
}

/** One-minute bars along a walk, and the five-minute bars made of them. */
function walk({ seed, bars: count, start, drift, wander }: Walk): { bars: StoryBar[]; minutes: StoryBar[] } {
    const random = seededRandom(seed);
    const minutes: StoryBar[] = [];
    const bars: StoryBar[] = [];
    let close = start;
    for (let i = 0; i < count; i++) {
        const own: StoryBar[] = [];
        for (let k = 0; k < 5; k++) {
            const open = close;
            close = round(open + drift(i) + (random() - 0.5) * wander);
            own.push([
                OPEN + i * BAR + k * MINUTE,
                open,
                round(Math.max(open, close) + random() * wander * 0.4),
                round(Math.min(open, close) - random() * wander * 0.4),
                close,
                Math.round(400 + random() * 1600 * (drift(i) === 0 ? 1 : 2))
            ]);
        }
        minutes.push(...own);
        bars.push(aggregate(own, OPEN + i * BAR));
    }
    return { bars, minutes };
}

function aggregate(own: readonly StoryBar[], time: number): StoryBar {
    return [
        time,
        own[0]![1],
        Math.max(...own.map((bar) => bar[2])),
        Math.min(...own.map((bar) => bar[3])),
        own[own.length - 1]![4],
        own.reduce((sum, bar) => sum + bar[5], 0)
    ];
}

const at = (bar: number, seconds = 0): number => OPEN + bar * BAR + seconds;

/** The close of the minute ending `seconds` into a bar, where a fill at that moment would be. */
const fillPrice = (minutes: readonly StoryBar[], bar: number, seconds: number): number =>
    minutes[bar * 5 + Math.floor(seconds / MINUTE) - 1]![4];

/** The breakout's walk: quiet for 20 bars, a range for 20, a breakout, a rise with a dip, a fade after the exit. */
const BREAKOUT: Walk = {
    seed: 2024,
    bars: 90,
    start: 182.4,
    wander: 0.16,
    drift: (bar) => {
        if (bar < 20) return -0.004;
        if (bar < 40) return 0;
        if (bar === 40) return 0.09;
        if (bar < 44) return 0.03;
        if (bar < 47) return -0.05;
        if (bar < 60) return 0.035;
        return -0.012;
    }
};

function breakoutStory(finer: boolean): TradeStory {
    const { bars, minutes } = walk(BREAKOUT);
    const range = bars.slice(22, 40);
    const high = round(Math.max(...range.map((bar) => bar[2])));
    const low = round(Math.min(...range.map((bar) => bar[3])));
    const volume = bars.slice(20, 40).reduce((sum, bar) => sum + bar[5], 0) / 20;
    const executions: StoryExecution[] = [
        { kind: 'entry', time: at(41, 120), price: fillPrice(minutes, 41, 120), quantity: 200 },
        { kind: 'stop', time: at(41, 120), price: round(low + (high - low) * 0.4), id: 'initial-stop' },
        { kind: 'scaleIn', time: at(47, 180), price: fillPrice(minutes, 47, 180), quantity: 100 },
        { kind: 'stop', time: at(50), price: round(high), id: 'stop-to-range' },
        { kind: 'partialExit', time: at(55, 240), price: fillPrice(minutes, 55, 240), quantity: 150 },
        { kind: 'exit', time: at(61, 180), price: fillPrice(minutes, 61, 180), quantity: 150 }
    ];
    const evidence: StoryEvidence[] = [
        {
            id: 'range',
            type: 'range',
            role: 'rule',
            label: 'Opening range',
            detail: 'Eighteen bars held inside a band, the setup the strategy waits for.',
            from: at(22),
            to: at(39),
            high,
            low
        },
        {
            id: 'volume',
            type: 'indicator',
            role: 'rule',
            label: 'Volume',
            detail: 'The breakout bar traded well above the range’s average volume.',
            time: at(40),
            // A ratio of volumes, of no unit.
            value: round(bars[40]![5] / volume),
            unit: 'unitless'
        },
        {
            id: 'prior-high',
            type: 'level',
            role: 'context',
            label: 'Prior high',
            time: at(4),
            price: round(Math.max(...bars.slice(0, 10).map((bar) => bar[2])))
        },
        { id: 'trend', type: 'regime', role: 'context', label: 'Trend', from: at(48), state: 'up', supersededAt: at(62) }
    ];
    const closes = bars.map((bar) => bar[4]);
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: BAR, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars,
        ...(finer ? { finerBars: { intervalSeconds: MINUTE, bars: minutes } } : {}),
        executions,
        evidence,
        series: [
            {
                id: 'average',
                label: 'Average 20',
                role: 'context',
                values: closes.map((_, i) =>
                    i < 19 ? null : round(closes.slice(i - 19, i + 1).reduce((sum, close) => sum + close, 0) / 20)
                )
            }
        ],
        strategy: { name: 'Range breakout', exitRule: 'Two closes under the 20-bar average' },
        privacy: 'private',
        summary: 'Opening-range breakout, held 100 minutes'
    });
}

/** A short that runs against its entry into the stop. */
function losingStory(): TradeStory {
    const { bars, minutes } = walk({
        seed: 77,
        bars: 60,
        start: 61.2,
        wander: 0.08,
        drift: (bar) => (bar < 24 ? 0.002 : bar < 28 ? -0.025 : bar < 40 ? 0.02 : 0.004)
    });
    const entryPrice = fillPrice(minutes, 28, 60);
    const stop = round(entryPrice + 0.9);
    // The first minute after the entry whose high reaches the stop is where it fills.
    let stopped = 28 * 5 + 1;
    while (minutes[stopped]![2] < stop) stopped++;
    const exitTime = minutes[stopped]![0] + 30;
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: BAR, label: '5m' },
        timeZone: 'America/New_York',
        side: 'short',
        origin: 'discretionary',
        bars,
        executions: [
            { kind: 'entry', time: at(28, 60), price: entryPrice },
            { kind: 'stop', time: at(28, 60), price: stop },
            { kind: 'exit', time: exitTime, price: stop }
        ],
        evidence: [
            {
                id: 'lower-high',
                type: 'pattern',
                role: 'context',
                label: 'Lower highs',
                points: [
                    { time: at(12), price: bars[12]![2] },
                    { time: at(20), price: bars[20]![2] },
                    { time: at(26), price: bars[26]![2] }
                ]
            }
        ],
        privacy: 'shared',
        summary: 'A short stopped out as the price turned up'
    });
}

/** A long entered late in the bars and still open at the last. */
function openStory(): TradeStory {
    const { bars, minutes } = walk({ seed: 9, bars: 70, start: 412.5, wander: 0.4, drift: (bar) => (bar < 50 ? 0.01 : 0.06) });
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: BAR, label: '5m' },
        timeZone: 'America/New_York',
        side: 'long',
        origin: 'system',
        bars,
        executions: [
            { kind: 'entry', time: at(52, 60), price: fillPrice(minutes, 52, 60) },
            { kind: 'stop', time: at(52, 60), price: round(fillPrice(minutes, 52, 60) - 2.5) }
        ],
        evidence: [
            { id: 'score', type: 'score', role: 'rule', label: 'Setup score', time: at(51), value: 8, max: 10 },
            {
                id: 'support',
                type: 'level',
                role: 'context',
                label: 'Support',
                time: at(30),
                price: round(Math.min(...bars.slice(25, 45).map((bar) => bar[3])))
            }
        ],
        strategy: { name: 'Trend pullback' },
        privacy: 'shared',
        summary: 'Trend pullback, still open'
    });
}

/** The breakout as an application has it for any trade: fills, bars, the strategy's name and exit rule. */
function plainStory(): TradeStory {
    const story = breakoutStory(false);
    return parseTradeStory({
        ...story,
        evidence: undefined,
        series: undefined,
        // Entry and exit alone, without sizes: the result is the move from the entry price.
        executions: story.executions
            .filter((execution) => execution.kind === 'entry' || execution.kind === 'exit')
            .map(({ kind, time, price }) => ({ kind, time, price }))
    });
}

/**
 * The breakout as a host that records its decisions has it: the signal bar and the moment of the decision, a
 * checklist as it stood at that moment as context on the entry's card, and the host's own signal and exit captions.
 */
function decidedStory(): TradeStory {
    const story = breakoutStory(true);
    return parseTradeStory({
        ...story,
        evidence: [
            ...(story.evidence ?? []),
            {
                id: 'checklist',
                type: 'custom',
                name: 'checklist',
                role: 'context',
                label: 'Checklist',
                detail: '3 of 4 checks passed.',
                lines: ['Passed: Trend up', 'Passed: Volume above its average', 'Failed: Gap too wide', '+1 more check'],
                time: at(40),
                knownFrom: at(40, 180)
            }
        ],
        signal: { time: at(40), decidedAt: at(40, 180) },
        defaultChapters: {
            signal: { caption: 'The strategy decided three minutes into this bar, while it was still forming.' },
            entry: { card: 'checklist' },
            exit: { caption: 'Two closes under the 20-bar average fired.' }
        }
    });
}

/**
 * The `decided` breakout as a host shows a trade it has just taken: from fifteen bars before the signal to five after the
 * entry, still open and without a stop, so the camera's span holds every bar with room to spare after the newest,
 * where the entry's flag reaches; the entry's chapter carries the checklist as its context card, beside the entry.
 */
function readingStory(): TradeStory {
    const story = decidedStory();
    const first = 25;
    const last = 46;
    const inside = (time: number): boolean => time >= at(first) && time < at(last + 1);
    return parseTradeStory({
        ...story,
        bars: story.bars.slice(first, last + 1),
        series: (story.series ?? []).map((entry) => ({ ...entry, values: entry.values.slice(first, last + 1) })),
        ...(story.finerBars ? { finerBars: { ...story.finerBars, bars: story.finerBars.bars.filter((bar) => inside(bar[0])) } } : {}),
        executions: story.executions.filter((execution) => execution.kind === 'entry'),
        evidence: (story.evidence ?? [])
            .filter((item) => item.id === 'volume' || item.id === 'checklist')
            .map((item) => (item.id === 'checklist' ? { ...item, label: 'Checklist at entry' } : item)),
        defaultChapters: { entry: { card: 'checklist' } }
    });
}

/** The plain breakout from a host that records no signal bar for it. */
function unsignaledStory(): TradeStory {
    return parseTradeStory({ ...plainStory(), signal: null });
}

/**
 * `count` bars of `interval` ending where `end` opens, a walk from `close` (the close before the first) that ends near
 * `end`: each opens at `opens(k)`, for k from 0 (the first) up.
 */
function history(seed: number, count: number, opens: (k: number) => number, end: number, wander: number): StoryBar[] {
    const random = seededRandom(seed);
    let close = round(end * (1 - count * 0.0011));
    return Array.from({ length: count }, (_, k): StoryBar => {
        const open = close;
        // Drawn towards `end` as the last bar nears it.
        const pull = (end - open) / (count - k);
        close = round(open + pull + (random() - 0.5) * wander);
        const high = round(Math.max(open, close) + random() * wander * 0.5);
        const low = round(Math.min(open, close) - random() * wander * 0.5);
        return [opens(k), open, high, low, close, Math.round(2_000_000 + random() * 3_000_000)];
    });
}

/** The weekdays before the story's, opening at 14:30 UTC as it does, the latest last: `count` of them. */
function weekdaysBefore(count: number): number[] {
    const days: number[] = [];
    for (let day = OPEN - DAY; days.length < count; day -= DAY) {
        const weekday = new Date(day * 1000).getUTCDay();
        if (weekday !== 0 && weekday !== 6) days.push(day);
    }
    return days.reverse();
}

/** The story's bars that open inside a bar of `interval` opening at `open`. */
const inside = (bars: readonly StoryBar[], open: number, interval: number): StoryBar[] =>
    bars.filter((bar) => bar[0] >= open && bar[0] < open + interval);

/** The breakout's instrument by day: sixty weekdays before, and the story's day made of its bars. */
function dailyCompanion(bars: readonly StoryBar[], unformed: boolean): StoryCompanion {
    const days = weekdaysBefore(60);
    const prior = history(31, days.length, (k) => days[k]!, bars[0]![1], 3.2);
    const day = aggregate(bars, OPEN);
    // The exchange's day, opening at an auction price under the first five-minute bar's open: the story's bars, which
    // start elsewhere, do not form it (known at the open).
    const auction = round(day[1] * 0.99);
    const official: StoryBar = unformed ? [day[0], auction, day[2], Math.min(day[3], auction), day[4], day[5]] : day;
    return {
        id: 'daily',
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: DAY, label: '1D' },
        relation: 'own',
        bars: [...prior, official],
        finerBars: 'story'
    };
}

/** The breakout's instrument by the hour: the session the day before, and the story's hours made of its bars. */
function hourlyCompanion(bars: readonly StoryBar[]): StoryCompanion {
    const prior = history(43, 7, (k) => OPEN - DAY + k * HOUR, bars[0]![1], 0.9);
    const hours = Array.from({ length: Math.ceil((bars.length * BAR) / HOUR) }, (_, h) =>
        aggregate(inside(bars, OPEN + h * HOUR, HOUR), OPEN + h * HOUR)
    );
    return {
        id: 'hourly',
        instrument: { label: 'DEMO', decimals: 2 },
        interval: { seconds: HOUR, label: '1h' },
        relation: 'own',
        bars: [...prior, ...hours],
        finerBars: 'story'
    };
}

/**
 * An index by fifteen minutes over the story's session, with its own minutes: it moves with the story's instrument
 * (a share of each of its minutes' moves) and wanders on its own.
 */
function indexCompanion(minutes: readonly StoryBar[]): StoryCompanion {
    const random = seededRandom(57);
    let level = 4780;
    const own = minutes.map((minute): StoryBar => {
        const open = level;
        level = round(open + (minute[4] - minute[1]) * 9 + (random() - 0.5) * 1.1);
        const high = round(Math.max(open, level) + random() * 0.5);
        const low = round(Math.min(open, level) - random() * 0.5);
        return [minute[0], open, high, low, level, 0];
    });
    const quarter = 15 * MINUTE;
    const bars = Array.from({ length: Math.ceil(own.length / 15) }, (_, q) =>
        aggregate(inside(own, OPEN + q * quarter, quarter), OPEN + q * quarter)
    );
    return {
        id: 'index',
        instrument: { label: 'INDEX', decimals: 1 },
        interval: { seconds: quarter, label: '15m' },
        relation: 'other',
        bars,
        finerBars: { intervalSeconds: MINUTE, bars: own }
    };
}

/** The breakout with its instrument by day beside it; with `unformed`, the exchange's day, which its bars do not form. */
function dailyStory(unformed: boolean): TradeStory {
    const story = breakoutStory(false);
    return parseTradeStory({ ...story, companions: [dailyCompanion(story.bars, unformed)] });
}

/** The breakout with an index by fifteen minutes and its instrument by the hour beside it. */
function indexStory(): TradeStory {
    const story = breakoutStory(false);
    const { minutes } = walk(BREAKOUT);
    return parseTradeStory({ ...story, companions: [indexCompanion(minutes), hourlyCompanion(story.bars)] });
}

/** An exponential average of `values` over `length`, from the plain average of the first `length`; null before it. */
function emaOf(values: readonly number[], length: number): (number | null)[] {
    const weight = 2 / (length + 1);
    let average = 0;
    return values.map((value, i) => {
        if (i < length - 1) return null;
        average =
            i === length - 1
                ? values.slice(0, length).reduce((sum, close) => sum + close, 0) / length
                : average + (value - average) * weight;
        return round(average);
    });
}

/** Wilder's relative strength index of `closes` over `length`; null until `length` changes have been seen. */
function rsiOf(closes: readonly number[], length: number): (number | null)[] {
    let gain = 0;
    let loss = 0;
    return closes.map((close, i) => {
        if (i === 0) return null;
        const change = close - closes[i - 1]!;
        const up = Math.max(change, 0);
        const down = Math.max(-change, 0);
        if (i <= length) {
            gain += up / length;
            loss += down / length;
            if (i < length) return null;
        } else {
            gain = (gain * (length - 1) + up) / length;
            loss = (loss * (length - 1) + down) / length;
        }
        return round(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    });
}

/** The signal bar of the breakout stories with readings: the breakout bar. */
const SIGNAL_BAR = 40;

/** The breakout whose rule is a close above its 21-bar EMA, the reading on the signal chapter's card. */
function emaStory(): TradeStory {
    const story = breakoutStory(false);
    const closes = story.bars.map((bar) => bar[4]);
    const ema = emaOf(closes, 21);
    if (closes[SIGNAL_BAR]! <= ema[SIGNAL_BAR]!) throw new Error('The breakout bar should close above its EMA');
    return parseTradeStory({
        ...story,
        series: [...(story.series ?? []), { id: 'ema', label: 'EMA 21', role: 'rule', values: ema }],
        evidence: [
            ...(story.evidence ?? []),
            {
                id: 'cross',
                type: 'indicator',
                role: 'rule',
                label: 'Close above EMA 21',
                detail: 'The breakout bar closed above its 21-bar EMA.',
                time: at(SIGNAL_BAR),
                value: closes[SIGNAL_BAR]!,
                seriesId: 'ema'
            }
        ],
        defaultChapters: { signal: { card: 'cross' } }
    });
}

/** The `ema` story with a 14-bar RSI in a pane below, its rule line at 60, and the RSI's reading on the signal card. */
function rsiStory(): TradeStory {
    const story = emaStory();
    const rsi = rsiOf(
        story.bars.map((bar) => bar[4]),
        14
    );
    const reading = rsi[SIGNAL_BAR]!;
    if (reading <= 60) throw new Error(`The breakout bar's RSI should be above 60, not ${reading}`);
    return parseTradeStory({
        ...story,
        panes: [{ id: 'rsi-pane', title: 'RSI 14', unit: 'unitless', range: { min: 0, max: 100 } }],
        series: [...(story.series ?? []), { id: 'rsi', label: 'RSI 14', role: 'rule', pane: 'rsi-pane', values: rsi }],
        evidence: [
            ...(story.evidence ?? []),
            { id: 'rsi-60', type: 'level', role: 'rule', label: 'RSI 60', time: at(0), price: 60, pane: 'rsi-pane' },
            {
                id: 'momentum',
                type: 'indicator',
                role: 'rule',
                label: 'RSI 14 above 60',
                detail: 'Momentum confirmed the break: the 14-bar RSI closed above 60.',
                time: at(SIGNAL_BAR),
                value: reading,
                seriesId: 'rsi'
            }
        ],
        defaultChapters: { signal: { card: 'momentum' } }
    });
}

/** The `rsi` story with volume as bars in a second pane, and the card back on the EMA's reading. */
function panesStory(): TradeStory {
    const story = rsiStory();
    return parseTradeStory({
        ...story,
        panes: [...(story.panes ?? []), { id: 'volume-pane', title: 'Volume', unit: 'volume' }],
        series: [
            ...(story.series ?? []),
            {
                id: 'volume-bars',
                label: 'Volume',
                role: 'context',
                pane: 'volume-pane',
                kind: 'histogram',
                values: story.bars.map((bar) => bar[5])
            }
        ],
        defaultChapters: { signal: { card: 'cross' } }
    });
}

/**
 * The `rsi` story as a host that runs setup checks tells it: every check lit at the signal (the reading on a 20-bar
 * EMA, a price level the close cleared, the RSI's reading against 55 and a level near the top of its pane) and the card
 * the host's own item above the signal bar, with a detail and four long lines that state the same checks.
 */
function conditionsStory(): TradeStory {
    const story = rsiStory();
    const signal = story.bars[SIGNAL_BAR]!;
    const close = signal[4];
    const ema = emaOf(
        story.bars.map((bar) => bar[4]),
        20
    );
    if (close <= ema[SIGNAL_BAR]! * 1.002) throw new Error('The breakout bar should close more than 0.2% above its 20-bar EMA');
    const reading = story.series?.find((entry) => entry.id === 'rsi')?.values[SIGNAL_BAR];
    if (reading === undefined || reading === null || reading <= 55 || reading >= 90) {
        throw new Error(`The breakout bar's RSI should be above 55 and below 90, not ${reading}`);
    }
    const level = round(close - 0.2);
    return parseTradeStory({
        ...story,
        series: (story.series ?? []).map((entry) => (entry.id === 'ema' ? { ...entry, label: 'EMA 20', values: ema } : entry)),
        evidence: [
            ...(story.evidence ?? []).flatMap((item) => {
                if (item.id === 'rsi-60') return [];
                if (item.id === 'cross')
                    return [{ ...item, label: 'Close above EMA 20', detail: 'The breakout bar closed above its 20-bar EMA.' }];
                if (item.id === 'momentum') {
                    return [{ ...item, label: 'RSI 14 above 55', detail: 'Momentum confirmed the break: the 14-bar RSI closed above 55.' }];
                }
                return [item];
            }),
            { id: 'close-level', type: 'level', role: 'rule', label: `Close > ${level}`, time: at(SIGNAL_BAR - 12), price: level },
            { id: 'rsi-90', type: 'level', role: 'rule', label: 'RSI 90', time: at(0), price: 90, pane: 'rsi-pane' },
            {
                id: 'conditions',
                type: 'custom',
                name: 'setup-checks',
                role: 'rule',
                label: 'Setup checks',
                detail: 'Every setup check held on the signal bar.',
                lines: [
                    'Close above EMA 20 by more than 0.2%',
                    `Close above ${level}, the prior high`,
                    'RSI 14 above 55 and below 90 on the close',
                    'Volume above the range average for the session'
                ],
                time: at(SIGNAL_BAR),
                price: signal[2]
            }
        ],
        defaultChapters: { signal: { card: 'conditions' } }
    });
}

/**
 * The `rsi` story with its RSI pressed towards the top of its pane (82 at the signal) and the rule level at 90 instead
 * of 60: the level's line passes just over the reading on the newest bar, where both labels would go.
 */
function levelStory(): TradeStory {
    const story = rsiStory();
    const high = (value: number | null): number | null => (value === null ? null : round(100 - (100 - value) * 0.53));
    const reading = high(
        rsiOf(
            story.bars.map((bar) => bar[4]),
            14
        )[SIGNAL_BAR]!
    )!;
    if (reading < 80 || reading > 85) throw new Error(`The signal's reading should be near 82, not ${reading}`);
    return parseTradeStory({
        ...story,
        series: (story.series ?? []).map((entry) => (entry.id === 'rsi' ? { ...entry, values: entry.values.map(high) } : entry)),
        evidence: (story.evidence ?? []).map((item) => {
            if (item.id === 'rsi-60') return { ...item, id: 'rsi-90', label: 'RSI 90', price: 90 };
            if (item.id === 'momentum' && item.type === 'indicator')
                return {
                    ...item,
                    label: 'RSI 14 above 80',
                    detail: 'Momentum confirmed the break: the 14-bar RSI closed above 80.',
                    value: reading
                };
            return item;
        })
    });
}

/** The `ema` story with a MACD (12, 26) below: amounts in price, which indexed prices scale with the bars. */
function macdStory(): TradeStory {
    const story = emaStory();
    const closes = story.bars.map((bar) => bar[4]);
    const fast = emaOf(closes, 12);
    const slow = emaOf(closes, 26);
    const four = (value: number): number => Math.round(value * 10_000) / 10_000;
    const macd = closes.map((_, i) => (fast[i] === null || slow[i] === null ? null : four(fast[i]! - slow[i]!)));
    const first = macd.findIndex((value) => value !== null);
    const signal = [...Array<null>(first).fill(null), ...emaOf(macd.slice(first) as number[], 9)];
    const histogram = macd.map((value, i) => (value === null || signal[i] === null ? null : four(value - signal[i]!)));
    const reading = macd[SIGNAL_BAR]!;
    if (reading <= 0) throw new Error(`The breakout bar's MACD should be above 0, not ${reading}`);
    return parseTradeStory({
        ...story,
        panes: [{ id: 'macd-pane', title: 'MACD', unit: 'price' }],
        series: [
            ...(story.series ?? []),
            { id: 'macd-histogram', label: 'Histogram', role: 'context', pane: 'macd-pane', kind: 'histogram', values: histogram },
            { id: 'macd', label: 'MACD', role: 'rule', pane: 'macd-pane', values: macd }
        ],
        evidence: [
            ...(story.evidence ?? []),
            { id: 'zero', type: 'level', role: 'rule', label: 'Zero line', time: at(0), price: 0, pane: 'macd-pane' },
            {
                id: 'macd-up',
                type: 'indicator',
                role: 'rule',
                label: 'MACD above zero',
                detail: 'The fast average stayed above the slow one through the break.',
                time: at(SIGNAL_BAR),
                value: reading,
                seriesId: 'macd'
            }
        ],
        defaultChapters: { signal: { card: 'macd-up' } }
    });
}

/** The `decided` breakout with every number in its text typed, so indexed prices write them in percent. */
function typedStory(): TradeStory {
    const story = decidedStory();
    const entry = story.executions.find((execution) => execution.kind === 'entry')!;
    const stop = story.executions.find((execution) => execution.kind === 'stop')!;
    const range = story.evidence!.find((item) => item.type === 'range')!;
    if (range.type !== 'range') throw new Error('The decided breakout should open on its range');
    return parseTradeStory({
        ...story,
        evidence: story.evidence!.map((item): StoryEvidence => {
            if (item.id === 'range')
                return {
                    ...item,
                    detail: [
                        'Eighteen bars held between ',
                        { price: range.low },
                        ' and ',
                        { price: range.high },
                        ', the setup the strategy waits for.'
                    ]
                };
            if (item.id === 'checklist')
                return {
                    ...item,
                    detail: [{ number: 3 }, ' of ', { number: 4 }, ' checks passed.'],
                    lines: [
                        'Passed: Trend up',
                        ['Passed: Volume ', { number: 2 }, '× its average'],
                        ['Failed: Gap wider than ', { percent: 0.5 }],
                        ['Stop ', { amount: round(entry.price - stop.price) }, ' under the entry']
                    ]
                };
            return item;
        }),
        series: story.series!.map((entry) => (entry.id === 'average' ? { ...entry, label: ['Average ', { number: 20 }] } : entry)),
        defaultChapters: {
            ...story.defaultChapters,
            signal: { caption: ['The strategy decided at ', { time: at(40, 180) }, ', while the bar was still forming.'] },
            exit: { caption: ['Two closes under the ', { number: 20 }, '-bar average fired.'] }
        },
        strategy: { name: 'Range breakout', exitRule: ['Two closes under the ', { number: 20 }, '-bar average'] },
        summary: ['Opening-range breakout from ', { price: entry.price }, ', held ', { number: 100 }, ' minutes']
    });
}

export function tradeStory(name: StoryName): TradeStory {
    switch (name) {
        case 'breakout':
            return breakoutStory(false);
        case 'finer':
            return breakoutStory(true);
        case 'losing':
            return losingStory();
        case 'open':
            return openStory();
        case 'plain':
            return plainStory();
        case 'decided':
            return decidedStory();
        case 'unsignaled':
            return unsignaledStory();
        case 'daily':
            return dailyStory(false);
        case 'index':
            return indexStory();
        case 'unformed':
            return dailyStory(true);
        case 'ema':
            return emaStory();
        case 'rsi':
            return rsiStory();
        case 'panes':
            return panesStory();
        case 'conditions':
            return conditionsStory();
        case 'level':
            return levelStory();
        case 'reading':
            return readingStory();
        case 'macd':
            return macdStory();
        case 'typed':
            return typedStory();
    }
}

/**
 * The story with everything after `time` changed, to show nothing after the cursor reaches the picture: later bars
 * (and with finer bars, every minute not closed by `time`, the chart bars made from them again), later fills, evidence
 * not yet known, series values of bars not yet closed, and the outcome until the exit; and each companion's bars and
 * finer bars not closed by `time`, rewritten with no agreement kept (`companionsRewrittenAfter`, the core's proofs'
 * own rewrite). Times stay as they are, so the storyboard is the same. Without finer bars the bar holding `time` stays
 * whole, as its forming path is drawn from it. A series' forming values change from the bar after the one forming.
 */
export function changedAfter(story: TradeStory, time: number): TradeStory {
    const scale = (price: number): number => round(price * 1.37 + 3);
    const scaled = (bar: StoryBar): StoryBar => [bar[0], scale(bar[1]), scale(bar[2]), scale(bar[3]), scale(bar[4]), bar[5] * 5 + 11];
    const interval = story.interval.seconds;
    const finer = story.finerBars;
    const minutes = finer ? finer.bars.map((bar) => (bar[0] + finer.intervalSeconds <= time ? bar : scaled(bar))) : null;
    const bars = story.bars.map((bar) => {
        if (minutes)
            return aggregate(
                minutes.filter((minute) => minute[0] >= bar[0] && minute[0] < bar[0] + interval),
                bar[0]
            );
        return bar[0] + interval <= time || bar[0] <= time ? bar : scaled(bar);
    });
    const closed = story.bars.filter((bar) => bar[0] + interval <= time).length;
    const exitKnown = story.executions.some((execution) => execution.kind === 'exit' && execution.time <= time);
    const times = story.bars.map((bar) => bar[0]);
    return parseTradeStory({
        ...story,
        bars,
        ...(finer && minutes ? { finerBars: { intervalSeconds: finer.intervalSeconds, bars: minutes } } : {}),
        executions: story.executions.map((execution) =>
            execution.time > time ? { ...execution, price: scale(execution.price) } : execution
        ),
        evidence: story.evidence?.map((item) => (evidenceKnownFrom(item, times, interval) > time ? changedEvidence(item, scale) : item)),
        series: story.series?.map((entry) => ({
            ...entry,
            values: entry.values.map((value, i) => (i < closed || value === null ? value : scale(value))),
            ...(entry.formingValues
                ? { formingValues: entry.formingValues.map((value, i) => (i <= closed || value === null ? value : scale(value))) }
                : {})
        })),
        companions: companionsRewrittenAfter(story.companions, time, seededRandom(Math.floor(time))),
        outcome: exitKnown ? story.outcome : { resultPercent: 99, rMultiple: 9, maePercent: -9, mfePercent: 99, holdingSeconds: 9 }
    });
}

function changedEvidence(item: StoryEvidence, scale: (price: number) => number): StoryEvidence {
    const changed = (text: StoryText): StoryText => (typeof text === 'string' ? `${text} (changed)` : [...text, ' (changed)']);
    const label = changed(item.label);
    const lines = item.lines?.map(changed);
    const rewritten = lines ? { ...item, label, lines } : { ...item, label };
    switch (rewritten.type) {
        case 'range':
            return { ...rewritten, high: scale(rewritten.high), low: scale(rewritten.low) };
        case 'level':
            return { ...rewritten, price: scale(rewritten.price) };
        case 'pattern':
            return { ...rewritten, points: rewritten.points.map((point) => ({ ...point, price: scale(point.price) })) };
        default:
            return rewritten;
    }
}
