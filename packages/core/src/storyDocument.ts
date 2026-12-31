import { describeJson, wholeSeconds } from './jsonFields';
import { barCloses } from './replay';
import { upperBound } from './search';
import { STORYBOARD_CHAPTER_KINDS, type StoryboardChapterKind } from './storyboard';
import {
    notNegative,
    positive,
    readEvidence,
    readPanes,
    readSeries,
    readStoryNumber,
    readStrings,
    StoryFields,
    textField
} from './storyEvidenceParse';
import { shareProblem } from './storyShareRules';
import {
    COMPANION_MIN_SPACING,
    TradeStoryError,
    type ExecutionKind,
    type IndicatorEvidence,
    type StoryBar,
    type StoryChapter,
    type StoryChapterText,
    type StoryCompanion,
    type StoryEvidence,
    type StoryExecution,
    type StoryFinerBars,
    type StoryOutcome,
    type StoryPane,
    type StoryPrivacy,
    type StorySeries,
    type StoryShare,
    type StorySignal,
    type TradeStory
} from './storyTypes';

export { COMPANION_MIN_SPACING, EVIDENCE_CARD_LINES, STORY_PANES_MAX, TradeStoryError } from './storyTypes';
export type {
    ConfluenceEvidence,
    CustomEvidence,
    EvidenceCommon,
    EvidenceMetaValue,
    EvidenceRole,
    ExecutionKind,
    IndicatorEvidence,
    LevelEvidence,
    PatternEvidence,
    RangeEvidence,
    RegimeEvidence,
    ScoreEvidence,
    StoryBar,
    StoryChapter,
    StoryChapterPace,
    StoryChapterText,
    StoryCompanion,
    StoryCompanionRelation,
    StoryEvidence,
    StoryExecution,
    StoryFinerBars,
    StoryOutcome,
    StoryPane,
    StoryPrivacy,
    StorySeries,
    StorySeriesKind,
    StoryShare,
    StorySignal,
    StoryUnit,
    TradeStory
} from './storyTypes';

const describe = describeJson;

function readBars(value: unknown, path: string): StoryBar[] {
    if (!Array.isArray(value) || value.length === 0)
        throw new TradeStoryError(path, `must be an array of at least one bar, got ${describe(value)}`);
    const bars: StoryBar[] = [];
    for (const [i, entry] of value.entries()) {
        const at = `${path}[${i}]`;
        if (!Array.isArray(entry) || entry.length !== 6) {
            throw new TradeStoryError(at, `must be [time, open, high, low, close, volume], got ${describe(entry)}`);
        }
        const [time, open, high, low, close, volume] = entry.map((part: unknown, k) => readStoryNumber(part, `${at}[${k}]`)) as [
            number,
            number,
            number,
            number,
            number,
            number
        ];
        if (!Number.isInteger(time)) throw new TradeStoryError(`${at}[0]`, `must be a whole number of seconds, got ${time}`);
        if (!(low <= Math.min(open, close) && high >= Math.max(open, close))) {
            throw new TradeStoryError(
                at,
                `has open ${open}, high ${high}, low ${low}, close ${close}; the high and low must contain the open and close`
            );
        }
        if (volume < 0) throw new TradeStoryError(`${at}[5]`, `must be 0 or more, got ${volume}`);
        const previous = bars[i - 1];
        if (previous && time <= previous[0])
            throw new TradeStoryError(`${at}[0]`, `must be after the bar before it at ${previous[0]}, got ${time}`);
        bars.push([time, open, high, low, close, volume]);
    }
    return bars;
}

/** Where the bars put a time: the bar holding it, or null in a gap between bars or outside them. */
function barHolding(times: readonly number[], interval: number, time: number): number | null {
    let low = 0;
    let high = times.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (times[middle]! <= time) low = middle + 1;
        else high = middle;
    }
    const index = low - 1;
    return index >= 0 && time < times[index]! + interval ? index : null;
}

/**
 * The bar an execution at `time` is on: the bar holding it, or the bar that ends exactly then when none opens at that
 * moment, as a fill at the session's close is on the session's last bar. Null in a gap between bars or outside them.
 */
export function executionBar(times: ArrayLike<number>, interval: number, time: number): number | null {
    const index = upperBound(times, time) - 1;
    return index >= 0 && time <= times[index]! + interval ? index : null;
}

function readInstrument(value: unknown, path: string): TradeStory['instrument'] {
    const fields = new StoryFields(value, path);
    const decimals = fields.optional('decimals', (key) =>
        fields.number(key, (v) => (Number.isInteger(v) && v >= 0 && v <= 12 ? null : `must be a whole number from 0 to 12, got ${v}`))
    );
    const instrument = { label: fields.string('label'), ...(decimals === undefined ? {} : { decimals }) };
    fields.done();
    return instrument;
}

function readStoryHeader(story: StoryFields): {
    instrument: TradeStory['instrument'];
    interval: TradeStory['interval'];
    timeZone: string;
    side: TradeStory['side'];
    origin: TradeStory['origin'];
    privacy: StoryPrivacy;
} {
    const version = story.raw('version');
    if (version !== 1)
        throw new TradeStoryError('story.version', `must be 1, the only version this library reads, got ${describe(version)}`);

    const instrument = readInstrument(story.raw('instrument'), 'story.instrument');
    const intervalFields = new StoryFields(story.raw('interval'), 'story.interval');
    const seconds = intervalFields.number('seconds', (value) => positive(value) ?? wholeSeconds(value));
    const intervalLabel = intervalFields.optional('label', (key) => intervalFields.string(key));
    intervalFields.done();
    const interval = { seconds, ...(intervalLabel === undefined ? {} : { label: intervalLabel }) };

    const timeZone = story.string('timeZone');
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
    } catch {
        throw new TradeStoryError('story.timeZone', `must be an IANA time zone such as "America/New_York", got ${describe(timeZone)}`);
    }
    const side = story.oneOf('side', ['long', 'short'] as const);
    const origin = story.oneOf('origin', ['system', 'discretionary'] as const);
    const privacy = story.oneOf('privacy', ['private', 'shared'] as const);
    return { instrument, interval, timeZone, side, origin, privacy };
}

function validateStoryReferences(
    executions: readonly StoryExecution[],
    evidence: readonly StoryEvidence[] | undefined,
    series: readonly StorySeries[] | undefined,
    companions: readonly StoryCompanion[] | undefined,
    panes: readonly StoryPane[] | undefined,
    times: readonly number[],
    seconds: number
): Set<string> {
    const ids = new Set<string>();
    const claim = (id: string, path: string): void => {
        if (ids.has(id))
            throw new TradeStoryError(path, `is ${describe(id)}, which another execution, evidence, series, companion or pane already has`);
        ids.add(id);
    };
    for (const [i, execution] of executions.entries()) claim(executionId(execution, i), `story.executions[${i}].id`);
    for (const [i, item] of (evidence ?? []).entries()) claim(item.id, `story.evidence[${i}].id`);
    for (const [i, item] of (series ?? []).entries()) claim(item.id, `story.series[${i}].id`);
    // A chapter's spotlight names what is drawn on the story's chart, which a companion is not.
    const spotlightIds = new Set(ids);
    for (const [i, item] of (companions ?? []).entries()) claim(item.id, `story.companions[${i}].id`);
    for (const [i, item] of (panes ?? []).entries()) claim(item.id, `story.panes[${i}].id`);

    const evidenceList = evidence ?? [];
    const seriesList = series ?? [];
    for (const [i, item] of evidenceList.entries()) {
        if (item.type === 'confluence') {
            for (const [k, id] of item.items.entries()) {
                if (!evidenceList.some((other) => other.id === id))
                    throw new TradeStoryError(`story.evidence[${i}].items[${k}]`, `is ${describe(id)}, which no evidence has`);
            }
        }
        if (item.type === 'indicator' && item.seriesId !== undefined) {
            const owner = seriesList.find((entry) => entry.id === item.seriesId);
            if (!owner) throw new TradeStoryError(`story.evidence[${i}].seriesId`, `is ${describe(item.seriesId)}, which no series has`);
            assertOnSeries(item, owner, `story.evidence[${i}]`, times, seconds);
        }
    }
    return spotlightIds;
}

function readOptionalShare(story: StoryFields, privacy: StoryPrivacy): StoryShare | undefined {
    return story.optional('share', (key) => {
        if (privacy === 'private')
            throw new TradeStoryError(story.at(key), 'must be left out of a private story; share it with shareStory');
        const fields = new StoryFields(story.raw(key), story.at(key));
        const result: StoryShare = {
            strategy: fields.oneOf('strategy', ['shown', 'hidden'] as const),
            rules: fields.oneOf('rules', ['shown', 'hidden'] as const),
            prices: fields.oneOf('prices', ['real', 'indexed'] as const)
        };
        fields.done();
        return result;
    });
}

function readOptionalStrategy(story: StoryFields): TradeStory['strategy'] | undefined {
    return story.optional('strategy', (key) => {
        const fields = new StoryFields(story.raw(key), story.at(key));
        const exitRule = fields.optional('exitRule', (name) => textField(fields, name));
        const result = { name: textField(fields, 'name'), ...(exitRule === undefined ? {} : { exitRule }) };
        fields.done();
        return result;
    });
}

function readStoryFinerBars(story: StoryFields, times: readonly number[], seconds: number): StoryFinerBars | undefined {
    return story.optional('finerBars', (key) => {
        const finer = readFinerBars(story.raw(key), story.at(key), seconds);
        // Each lies inside one of the story's bars, which it helps form; one outside every bar forms none.
        const outside = firstOutside(
            finer.bars.map((bar) => bar[0]),
            finer.intervalSeconds,
            times,
            barCloses(times, seconds)
        );
        if (outside >= 0) {
            throw new TradeStoryError(
                `${story.at(key)}.bars[${outside}][0]`,
                `is ${finer.bars[outside]![0]}, a finer bar that lies in none of the story's bars`
            );
        }
        return finer;
    });
}

/** Checks a document and returns it as a trade story; throws a `TradeStoryError` naming the first field that is wrong. */
export function parseTradeStory(document: unknown): TradeStory {
    const story = new StoryFields(document, 'story');
    const { instrument, interval, timeZone, side, origin, privacy } = readStoryHeader(story);
    const { seconds } = interval;

    const bars = readBars(story.raw('bars'), 'story.bars');
    const times = bars.map((bar) => bar[0]);
    const firstTime = times[0]!;
    const end = times[times.length - 1]! + seconds;
    const placed = (bar: number | null, time: number, path: string): void => {
        if (bar === null) {
            throw new TradeStoryError(
                path,
                `is ${time}, which is not inside any bar (the bars run from ${firstTime} to ${end}, each ${seconds} s long)`
            );
        }
    };
    const inBars = (time: number, path: string): void => placed(barHolding(times, seconds, time), time, path);
    const onBar = (time: number, path: string): void => placed(executionBar(times, seconds, time), time, path);
    const closeOf = (time: number): number => times[barHolding(times, seconds, time)!]! + seconds;

    const finerBars = readStoryFinerBars(story, times, seconds);
    const panes = story.optional('panes', (key) => readPanes(story.array(key), story.at(key)));
    const paneIds = new Set((panes ?? []).map((pane) => pane.id));
    const executions = readExecutions(story.array('executions'), privacy, onBar);
    const evidence = story.optional('evidence', (key) => readEvidence(story.array(key), origin, privacy, inBars, closeOf, paneIds));
    const series = story.optional('series', (key) => readSeries(story.array(key), origin, bars.length, paneIds));
    const companions = story.optional('companions', (key) => readCompanions(story.array(key), story.at(key), times, seconds));

    const spotlightIds = validateStoryReferences(executions, evidence, series, companions, panes, times, seconds);
    const evidenceIds = new Set((evidence ?? []).map((item) => item.id));
    const storyboard = story.optional('storyboard', (key) => {
        const board = new StoryFields(story.raw(key), story.at(key));
        const result = { chapters: readChapters(board.array('chapters'), firstTime, end, firstTime + seconds, spotlightIds, evidenceIds) };
        board.done();
        return result;
    });

    const entryTime = executions.find((execution) => execution.kind === 'entry')!.time;
    const signal = story.optional('signal', (key) => readSignal(story.raw(key), story.at(key), times, seconds, inBars, entryTime));
    const defaultChapters = story.optional('defaultChapters', (key) => {
        if (storyboard) {
            throw new TradeStoryError(
                story.at(key),
                'must be left out of a story with its own storyboard, which tells every chapter itself'
            );
        }
        return readChapterTexts(story.raw(key), story.at(key), evidenceIds);
    });

    const strategy = readOptionalStrategy(story);
    const outcome = story.optional('outcome', (key) => readOutcome(story.raw(key), privacy));
    const summary = story.optional('summary', (key) => textField(story, key));
    const share = readOptionalShare(story, privacy);
    story.done();

    const parsed: TradeStory = {
        version: 1,
        instrument,
        interval,
        timeZone,
        side,
        origin,
        bars,
        executions,
        privacy
    };
    if (finerBars) parsed.finerBars = finerBars;
    if (evidence) parsed.evidence = evidence;
    if (series) parsed.series = series;
    if (panes) parsed.panes = panes;
    if (companions) parsed.companions = companions;
    if (storyboard) parsed.storyboard = storyboard;
    if (signal !== undefined) parsed.signal = signal;
    if (defaultChapters) parsed.defaultChapters = defaultChapters;
    if (strategy) parsed.strategy = strategy;
    if (outcome) parsed.outcome = outcome;
    if (share) parsed.share = share;
    if (summary !== undefined) parsed.summary = summary;

    if (share) {
        const problem = shareProblem(parsed, share);
        if (problem) throw new TradeStoryError(problem.path, problem.problem);
    }
    return parsed;
}

/** Finer bars of a chart whose bars are `chartSeconds` long: `{ intervalSeconds, bars }`, the interval shorter. */
function readFinerBars(value: unknown, path: string, chartSeconds: number): StoryFinerBars {
    const finer = new StoryFields(value, path);
    const intervalSeconds = finer.number(
        'intervalSeconds',
        (seconds) =>
            positive(seconds) ??
            wholeSeconds(seconds) ??
            (seconds < chartSeconds ? null : `must be shorter than a chart bar (${chartSeconds} s), got ${seconds}`)
    );
    const result = { intervalSeconds, bars: readBars(finer.raw('bars'), finer.at('bars')) };
    finer.done();
    return result;
}

/** Throws for a bar that opens before the one before it closes: bars of a fixed interval follow one another. */
function assertApart(bars: readonly StoryBar[], interval: number, path: string): void {
    for (let i = 1; i < bars.length; i++) {
        const close = bars[i - 1]![0] + interval;
        if (bars[i]![0] < close) {
            throw new TradeStoryError(
                `${path}[${i}][0]`,
                `is ${bars[i]![0]}, before the bar before it closes at ${close}; bars of ${interval} s must not overlap`
            );
        }
    }
}

/** Throws for a companion bar opening less than `COMPANION_MIN_SPACING` of the interval after the one before. */
function assertCompanionSpacing(bars: readonly StoryBar[], interval: number, path: string): void {
    const least = interval * COMPANION_MIN_SPACING;
    for (let i = 1; i < bars.length; i++) {
        const after = bars[i]![0] - bars[i - 1]![0];
        if (after < least) {
            throw new TradeStoryError(
                `${path}[${i}][0]`,
                `is ${bars[i]![0]}, ${after} s after the bar before it at ${bars[i - 1]![0]}; a companion's bars open at least half their ` +
                    `interval (${least} s of ${interval} s) apart: a bar ends where the next opens, so a shorter bar is accepted, but not ` +
                    'one under half the interval'
            );
        }
    }
}

function firstOutside(opens: readonly number[], interval: number, chart: readonly number[], closes: ArrayLike<number>): number {
    return opens.findIndex((open) => {
        const owner = upperBound(chart, open) - 1;
        return owner < 0 || open + interval > closes[owner]!;
    });
}

interface CompanionFinerContext {
    fields: StoryFields;
    key: string;
    relation: StoryCompanion['relation'];
    seconds: number;
    storyTimes: readonly number[];
    storySeconds: number;
    times: readonly number[];
    closes: ArrayLike<number>;
}

function readCompanionFinerBars(ctx: CompanionFinerContext): StoryFinerBars | 'story' {
    const { fields, key, relation, seconds, storyTimes, storySeconds, times, closes } = ctx;
    const raw = fields.raw(key);
    if (raw === 'story') {
        if (relation !== 'own') {
            throw new TradeStoryError(
                fields.at(key),
                'is "story", but this companion is another instrument; the story\'s bars cannot form its bars, so give its own finer bars'
            );
        }
        const outside = firstOutside(storyTimes, storySeconds, times, closes);
        if (outside >= 0) {
            throw new TradeStoryError(
                fields.at(key),
                `is "story", but story bar ${outside} at ${storyTimes[outside]} lies in none of this companion's bars`
            );
        }
        return 'story';
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        throw new TradeStoryError(fields.at(key), `must be "story" or { intervalSeconds, bars }, got ${describe(raw)}`);
    const finer = readFinerBars(raw, fields.at(key), seconds);
    assertApart(finer.bars, finer.intervalSeconds, `${fields.at(key)}.bars`);
    const outside = firstOutside(
        finer.bars.map((bar) => bar[0]),
        finer.intervalSeconds,
        times,
        closes
    );
    if (outside >= 0) {
        throw new TradeStoryError(
            `${fields.at(key)}.bars[${outside}][0]`,
            `is ${finer.bars[outside]![0]}, a finer bar that lies in none of this companion's bars`
        );
    }
    return finer;
}

function readCompanions(list: unknown[], path: string, storyTimes: readonly number[], storySeconds: number): StoryCompanion[] {
    const storyStart = storyTimes[0]!;
    return list.map((value, i) => {
        const fields = new StoryFields(value, `${path}[${i}]`);
        const id = fields.string('id');
        const instrument = readInstrument(fields.raw('instrument'), fields.at('instrument'));
        const relation = fields.oneOf('relation', ['own', 'other'] as const);
        const intervalFields = new StoryFields(fields.raw('interval'), fields.at('interval'));
        const seconds = intervalFields.number(
            'seconds',
            (number) =>
                positive(number) ??
                wholeSeconds(number) ??
                (relation === 'own' && number <= storySeconds
                    ? `is ${number}, not longer than the story's own bars (${storySeconds} s); a companion of the story's instrument shows a longer interval`
                    : number < storySeconds
                      ? `is ${number}, shorter than the story's bars (${storySeconds} s); a companion's bars are at least as long`
                      : null)
        );
        const intervalLabel = intervalFields.optional('label', (key) => intervalFields.string(key));
        intervalFields.done();
        const interval = { seconds, ...(intervalLabel === undefined ? {} : { label: intervalLabel }) };

        const bars = readBars(fields.raw('bars'), fields.at('bars'));
        assertCompanionSpacing(bars, seconds, fields.at('bars'));
        const times = bars.map((bar) => bar[0]);
        const closes = barCloses(times, seconds, true);
        if (!(times[0]! <= storyStart && storyStart < times.at(-1)! + seconds)) {
            throw new TradeStoryError(
                fields.at('bars'),
                `run from ${times[0]} to ${times.at(-1)! + seconds}, which does not hold the story's first bar's open at ${storyStart}`
            );
        }

        const finerBars = fields.optional('finerBars', (key) =>
            readCompanionFinerBars({ fields, key, relation, seconds, storyTimes, storySeconds, times, closes })
        );
        fields.done();
        return { id, instrument, interval, relation, bars, ...(finerBars === undefined ? {} : { finerBars }) };
    });
}

function readSignal(
    value: unknown,
    path: string,
    times: readonly number[],
    seconds: number,
    inBars: (time: number, path: string) => void,
    entryTime: number
): StorySignal | null {
    if (value === null) return null;
    const fields = new StoryFields(value, path);
    const time = fields.number('time', wholeSeconds);
    inBars(time, fields.at('time'));
    const bar = barHolding(times, seconds, time)!;
    const entryBar = executionBar(times, seconds, entryTime)!;
    if (bar > entryBar) {
        throw new TradeStoryError(
            fields.at('time'),
            `is ${time}, in bar ${bar}, after the entry's bar ${entryBar}; a trade is decided before it is entered`
        );
    }
    const decidedAt = fields.optional('decidedAt', (key) => fields.number(key, wholeSeconds));
    if (decidedAt !== undefined) {
        const open = times[bar]!;
        if (!(decidedAt > open && decidedAt < open + seconds)) {
            throw new TradeStoryError(
                fields.at('decidedAt'),
                `is ${decidedAt}, outside the signal's bar, which opens at ${open} and closes at ${open + seconds}; give it only for a decision made while that bar was forming`
            );
        }
        if (decidedAt > entryTime)
            throw new TradeStoryError(
                fields.at('decidedAt'),
                `is ${decidedAt}, after the entry at ${entryTime}; a trade is decided before it is entered`
            );
    }
    fields.done();
    return { time, ...(decidedAt === undefined ? {} : { decidedAt }) };
}

function assertOnSeries(item: IndicatorEvidence, owner: StorySeries, path: string, times: readonly number[], seconds: number): void {
    if (item.pane !== undefined && item.pane !== owner.pane) {
        throw new TradeStoryError(
            `${path}.pane`,
            `is ${describe(item.pane)}, but its series ${describe(owner.id)} is drawn ${owner.pane === undefined ? 'on the price pane' : `in pane ${describe(owner.pane)}`}; the mark goes on the series`
        );
    }
    const bar = barHolding(times, seconds, item.time)!;
    if ((owner.values[bar] ?? null) === null) {
        throw new TradeStoryError(
            `${path}.seriesId`,
            `is ${describe(owner.id)}, which has no value on bar ${bar}, the bar holding the reading's time; the mark stands on the series' value there`
        );
    }
    const close = times[bar]! + seconds;
    if (item.knownFrom !== undefined && item.knownFrom < close && (owner.formingValues?.[bar] ?? null) === null) {
        throw new TradeStoryError(
            `${path}.knownFrom`,
            `is ${item.knownFrom}, while bar ${bar} still forms, but series ${describe(owner.id)} has no forming value there for the mark to stand on`
        );
    }
}

function readChapterTexts(
    value: unknown,
    path: string,
    evidenceIds: ReadonlySet<string>
): Partial<Record<StoryboardChapterKind, StoryChapterText>> {
    const fields = new StoryFields(value, path);
    const result: Partial<Record<StoryboardChapterKind, StoryChapterText>> = {};
    for (const kind of STORYBOARD_CHAPTER_KINDS) {
        const text = fields.optional(kind, (key) => {
            const entry = new StoryFields(fields.raw(key), fields.at(key));
            const caption = entry.optional('caption', (name) => textField(entry, name));
            const card = entry.optional('card', (name) => entry.string(name));
            if (card !== undefined && !evidenceIds.has(card))
                throw new TradeStoryError(entry.at('card'), `is ${describe(card)}, which no evidence has`);
            entry.done();
            return { ...(caption === undefined ? {} : { caption }), ...(card === undefined ? {} : { card }) };
        });
        if (text) result[kind] = text;
    }
    fields.done();
    return result;
}

/** An execution's id: its own, or `execution-` and its place in the story's list. */
export function executionId(execution: StoryExecution, index: number): string {
    return execution.id ?? `execution-${index}`;
}

interface ExecutionTrack {
    entered: boolean;
    exited: boolean;
    withQuantity: boolean | null;
    open: number;
}

function applyFillQuantity(fields: StoryFields, kind: ExecutionKind, quantity: number, track: ExecutionTrack): void {
    if (kind === 'entry' || kind === 'scaleIn') {
        track.open += quantity;
        return;
    }
    if (kind === 'partialExit') {
        if (quantity >= track.open) {
            throw new TradeStoryError(
                fields.at('quantity'),
                `is ${quantity}, but only ${track.open} is open; a partial exit leaves some, an exit closes it all`
            );
        }
        track.open -= quantity;
        return;
    }
    if (Math.abs(quantity - track.open) > 1e-9 * track.open) {
        throw new TradeStoryError(fields.at('quantity'), `is ${quantity}, but ${track.open} is open; the exit closes all of it`);
    }
}

function validateExecutionKind(
    fields: StoryFields,
    kind: ExecutionKind,
    quantity: number | undefined,
    privacy: StoryPrivacy,
    track: ExecutionTrack
): void {
    if (kind === 'stop') {
        if (quantity !== undefined)
            throw new TradeStoryError(fields.at('quantity'), 'must be left out: a stop moves a price and fills nothing');
        return;
    }
    if (!track.entered && kind !== 'entry')
        throw new TradeStoryError(fields.at('kind'), `is ${kind}, but the first fill must be the entry`);
    if (track.entered && kind === 'entry')
        throw new TradeStoryError(fields.at('kind'), 'is entry, but the story has an entry already; add to it with scaleIn');
    if (quantity !== undefined && privacy === 'shared' && kind === 'entry' && quantity !== 1) {
        throw new TradeStoryError(
            fields.at('quantity'),
            `is ${quantity}, but a shared story, which hides position size, gives each fill as a share of the entry's, at 1`
        );
    }
    if (track.withQuantity === null) track.withQuantity = quantity !== undefined;
    else if (track.withQuantity !== (quantity !== undefined))
        throw new TradeStoryError(fields.at('quantity'), 'must be given on every fill or on none');

    if (quantity !== undefined) applyFillQuantity(fields, kind, quantity, track);
    if (kind === 'entry') track.entered = true;
    if (kind === 'exit') track.exited = true;
}

function readExecutions(list: unknown[], privacy: StoryPrivacy, onBar: (time: number, path: string) => void): StoryExecution[] {
    const executions: StoryExecution[] = [];
    const track: ExecutionTrack = { entered: false, exited: false, withQuantity: null, open: 0 };
    for (const [i, value] of list.entries()) {
        const fields = new StoryFields(value, `story.executions[${i}]`);
        const kind = fields.oneOf('kind', ['entry', 'scaleIn', 'partialExit', 'exit', 'stop'] as const);
        const time = fields.number('time', wholeSeconds);
        onBar(time, fields.at('time'));
        // Only an exit can be at 0: what was held expired worthless. The entry's price is the base of every percent.
        const price = fields.number('price', kind === 'exit' ? notNegative : positive);
        const quantity = fields.optional('quantity', (key) => fields.number(key, positive));
        const id = fields.optional('id', (key) => fields.string(key));
        fields.done();

        const previous = executions[i - 1];
        if (previous && time < previous.time) {
            throw new TradeStoryError(
                fields.at('time'),
                `is ${time}, before the execution listed before it at ${previous.time}; list them in time order`
            );
        }
        if (track.exited) throw new TradeStoryError(fields.path, `comes after the exit; nothing follows it`);
        validateExecutionKind(fields, kind, quantity, privacy, track);
        executions.push({ kind, time, price, ...(quantity === undefined ? {} : { quantity }), ...(id === undefined ? {} : { id }) });
    }
    if (!track.entered) throw new TradeStoryError('story.executions', 'must hold the entry');
    return executions;
}

function readChapters(
    list: unknown[],
    start: number,
    end: number,
    firstClose: number,
    ids: ReadonlySet<string>,
    evidenceIds: ReadonlySet<string>
): StoryChapter[] {
    if (list.length === 0) throw new TradeStoryError('story.storyboard.chapters', 'must hold at least one chapter');
    const chapters: StoryChapter[] = [];
    for (const [i, value] of list.entries()) {
        const fields = new StoryFields(value, `story.storyboard.chapters[${i}]`);
        const within = (key: string): number =>
            fields.number(
                key,
                (time) =>
                    wholeSeconds(time) ??
                    (time >= start && time <= end ? null : `must be from ${start} to ${end}, the bars' span, got ${time}`)
            );
        const from = within('from');
        const to = within('to');
        if (to < from) throw new TradeStoryError(fields.at('to'), `is ${to}, before the chapter's start ${from}`);
        const previous = chapters[i - 1];
        if (previous && from !== previous.to) {
            throw new TradeStoryError(
                fields.at('from'),
                `is ${from}, but the chapter before ends at ${previous.to}; chapters follow on without gaps`
            );
        }
        const durationMs = fields.optional('durationMs', (key) => fields.number(key, notNegative));
        const barsPerSecond = fields.optional('barsPerSecond', (key) => fields.number(key, positive));
        if ((durationMs === undefined) === (barsPerSecond === undefined))
            throw new TradeStoryError(fields.path, 'must give one of durationMs and barsPerSecond');
        const pauseMs = fields.optional('pauseMs', (key) => fields.number(key, notNegative));
        const spotlight = fields.optional('spotlight', (key) => readStrings(fields.raw(key), fields.at(key)));
        for (const [k, id] of (spotlight ?? []).entries()) {
            if (!ids.has(id)) {
                throw new TradeStoryError(
                    `${fields.at('spotlight')}[${k}]`,
                    `is ${describe(id)}, which no execution, evidence or series has`
                );
            }
        }
        const card = fields.optional('card', (key) => fields.string(key));
        const lead = fields.optional('lead', (key) => textField(fields, key));
        if (card !== undefined && !evidenceIds.has(card))
            throw new TradeStoryError(fields.at('card'), `is ${describe(card)}, which no evidence has`);
        chapters.push({
            title: textField(fields, 'title'),
            caption: textField(fields, 'caption'),
            ...(lead === undefined ? {} : { lead }),
            from,
            to,
            ...(durationMs === undefined ? {} : { durationMs }),
            ...(barsPerSecond === undefined ? {} : { barsPerSecond }),
            ...(pauseMs === undefined ? {} : { pauseMs }),
            ...(spotlight ? { spotlight } : {}),
            ...(card === undefined ? {} : { card })
        });
        fields.done();
    }
    const first = chapters[0]!;
    if (first.from < firstClose && first.to > firstClose) {
        throw new TradeStoryError(
            'story.storyboard.chapters[0].from',
            `is ${first.from}, before the first bar closes at ${firstClose}; the replay would open on an empty chart, so start the first chapter once a bar has closed`
        );
    }
    return chapters;
}

function readOutcome(value: unknown, privacy: StoryPrivacy): StoryOutcome {
    const fields = new StoryFields(value, 'story.outcome');
    const outcome: StoryOutcome = {};
    const resultPercent = fields.optional('resultPercent', (key) => fields.number(key));
    if (resultPercent !== undefined) outcome.resultPercent = resultPercent;
    const resultMoney = fields.optional('resultMoney', (key) => fields.number(key));
    if (resultMoney !== undefined) {
        if (privacy === 'shared')
            throw new TradeStoryError(fields.at('resultMoney'), 'must be left out of a shared story, which hides money');
        outcome.resultMoney = resultMoney;
    }
    const rMultiple = fields.optional('rMultiple', (key) => fields.number(key));
    if (rMultiple !== undefined) outcome.rMultiple = rMultiple;
    const mae = fields.optional('maePercent', (key) =>
        fields.number(key, (v) => (v <= 0 ? null : `must be 0 or below, the worst move against the trade, got ${v}`))
    );
    if (mae !== undefined) outcome.maePercent = mae;
    const mfe = fields.optional('mfePercent', (key) => fields.number(key, notNegative));
    if (mfe !== undefined) outcome.mfePercent = mfe;
    const holding = fields.optional('holdingSeconds', (key) => fields.number(key, notNegative));
    if (holding !== undefined) outcome.holdingSeconds = holding;
    fields.done();
    return outcome;
}
