import { MONTHS, twoDigits, ZoneClock } from './calendar';
import { formatPrice } from './priceFormat';
import type { TradeStory } from './storyDocument';
import type { UnixSeconds } from './types';
import { deepFreeze } from './deepFreeze';

/**
 * Text a trade story shows that a host writes: captions, labels, a card's lines, the summary. A text is a string, or a
 * list of parts in which a number the library is to write is typed by what it is, so that the same story reads in the
 * instrument's prices privately and in percent from the entry when it is shared with indexed prices (`shareStory`):
 *
 * - `{ price }`: a price on the instrument's scale, such as a level or a fill: `327.05`, or `+1.27%` from the entry;
 * - `{ amount }`: a distance or reading in the instrument's prices, such as an ATR or a stop's distance: `2.40`, or as a
 *   percent of the entry price, `0.73%`;
 * - `{ volume }`: a traded volume: `1.2M`, or as a percent of the story's largest bar's volume, `43%`;
 * - `{ number }`: a number of no unit, such as an RSI's 60 or the 14 of "RSI 14": as given, to at most two decimals;
 * - `{ percent }`: a percentage already, such as a move or a threshold: `0.84%`;
 * - `{ time }`: a moment, in the story's time zone: the time of day for bars shorter than a day, else the date.
 *
 * A number may say how it is written (`StoryNumberStyle`: `{ number: 1.2, decimals: 2 }` writes `1.20`), and a time
 * what it shows (`StoryTimeStyle`). String parts are written as they are. In a story shared with indexed prices a
 * price, amount or volume is a percent to two decimals, and no string may hold a numeral (`holdsNumeral`), since
 * nothing tells whether it is a price.
 */
export type StoryTextPart =
    | string
    | ({ price: number } & StoryNumberStyle)
    | ({ amount: number } & StoryNumberStyle)
    | ({ volume: number } & StoryNumberStyle)
    | ({ number: number } & StoryNumberStyle)
    | ({ percent: number } & StoryNumberStyle)
    | ({ time: UnixSeconds } & StoryTimeStyle);

/** The most decimals a typed number may ask for. */
export const STORY_DECIMALS_MAX = 12;

/**
 * How a typed number is written. `decimals`: exactly that many (`2`: `1.20`), or from the first to the second, trailing
 * zeros past the first left off (`[0, 4]`: `327`, `0.1235`); either way written in full, never abbreviated (`1234`, not
 * `1.2K`). Each from 0 to `STORY_DECIMALS_MAX`. `grouping`: thousands set apart with commas (`184,250`), also in full;
 * without `decimals`, to the part's usual ones (the instrument's for a price or amount, none for a volume, at most two
 * for a number or percent).
 */
export interface StoryNumberStyle {
    decimals?: number | readonly [number, number];
    grouping?: boolean;
}

/**
 * What a typed time shows, in the story's time zone. `style`: `time` (`09:40`), `date` (`2 Jan 2024`) or `dateTime`
 * (`2024-01-02 09:40`, the date as ISO 8601 writes it and a 24-hour time); by default the time on bars shorter than a
 * day, else the date. `seconds`, with `time` or `dateTime` only: the seconds too (`09:40:30`).
 */
export interface StoryTimeStyle {
    style?: 'time' | 'date' | 'dateTime';
    seconds?: boolean;
}

/**
 * A story's text: plain, or a list of parts some of which are typed values (a price, an amount, a time) that each
 * reader writes in their own way (see `writeStoryText`).
 */
export type StoryText = string | StoryTextPart[];

/** The kinds of typed part, by their one field. */
export const STORY_TEXT_PART_KINDS = /* @__PURE__ */ deepFreeze(['price', 'amount', 'volume', 'number', 'percent', 'time'] as const);

/** The kinds of typed value a story's text may hold: `price`, `amount`, `volume`, `number`, `percent` and `time`. */
export type StoryTextPartKind = (typeof STORY_TEXT_PART_KINDS)[number];

/** The kind of a typed part. */
export function partKind(part: Exclude<StoryTextPart, string>): StoryTextPartKind {
    const kind = STORY_TEXT_PART_KINDS.find((name) => name in part);
    if (kind === undefined) throw new Error(`A story text part must have one of ${STORY_TEXT_PART_KINDS.join(', ')}`);
    return kind;
}

/** The number a typed part carries. */
export function partValue(part: Exclude<StoryTextPart, string>): number {
    return (part as Record<StoryTextPartKind, number>)[partKind(part)];
}

/**
 * Whether a string holds a numeral: any character Unicode counts as a number (`\p{N}`: digits of every script, `½`, `²`,
 * `Ⅳ`), which might be all or part of a price. Words for numbers are not caught.
 */
export const holdsNumeral = (text: string): boolean => /\p{N}/u.test(text);

/** Whether a text's own words (its string, or its string parts) hold a numeral; typed parts are the library's to write. */
export function textHoldsNumeral(text: StoryText): boolean {
    return typeof text === 'string' ? holdsNumeral(text) : text.some((part) => typeof part === 'string' && holdsNumeral(part));
}

/** How a story's typed parts are written, each given the part's value and the part, which may say how. */
export interface StoryTextWriter {
    price(value: number, style: StoryNumberStyle): string;
    amount(value: number, style: StoryNumberStyle): string;
    volume(value: number, style: StoryNumberStyle): string;
    number(value: number, style: StoryNumberStyle): string;
    percent(value: number, style: StoryNumberStyle): string;
    time(value: UnixSeconds, style: StoryTimeStyle): string;
}

/** A text written out: its string, or its parts joined, each typed part by the writer. */
export function writeStoryText(text: StoryText, writer: StoryTextWriter): string {
    if (typeof text === 'string') return text;
    return text.map((part) => (typeof part === 'string' ? part : writer[partKind(part)](partValue(part), part))).join('');
}

/** A number with the decimals a part asks for, and its thousands set apart with commas when `grouping` (`StoryNumberStyle`). */
export function decimalsText(value: number, decimals: NonNullable<StoryNumberStyle['decimals']>, grouping = false): string {
    const text = withDecimals(value, decimals);
    if (!grouping) return text;
    const sign = text.startsWith('-') ? '-' : '';
    const [whole, fraction] = text.slice(sign.length).split('.') as [string, string | undefined];
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
    return `${sign}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

function withDecimals(value: number, decimals: NonNullable<StoryNumberStyle['decimals']>): string {
    const [least, most] = typeof decimals === 'number' ? [decimals, decimals] : decimals;
    let text = value.toFixed(most);
    if (most > least) {
        const point = text.indexOf('.');
        let end = text.length;
        while (end > point + 1 + least && text[end - 1] === '0') end--;
        if (end === point + 1) end = point;
        text = text.slice(0, end);
    }
    return text === '-0' || /^-0\.0*$/.test(text) ? text.slice(1) : text;
}

/** A value of no unit, as a label writes it: to at most two decimals. */
export const storyValueText = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * A reading, on a label and on a lower pane's title chip, so the two agree: a thousand or more abbreviated as a pane's
 * axis writes it (8.6K), else to at most two decimals (82.46), with two significant digits under 1 so a small value is
 * not written 0 (0.0023).
 */
export function storyReadingText(value: number): string {
    if (Math.abs(value) >= 1000) return formatPrice({ decimals: 0, format: { kind: 'compact' } }, value);
    if (value === 0 || Math.abs(value) >= 1) return storyValueText(value);
    return String(Number(value.toPrecision(2)));
}

/**
 * A value on a story's lower pane, on its axis and in its title: a thousand or more abbreviated as volume is (8.6K, 1.2M),
 * anything less as briefly as it is exact, up to six decimals, so an RSI reads 50 and a MACD 0.002. It does not depend on
 * what the pane will show later, which a format chosen from the series' values would.
 */
export function storyPaneValueText(value: number): string {
    if (Math.abs(value) >= 1000) return formatPrice({ decimals: 0, format: { kind: 'compact' } }, value);
    return String(Number(value.toFixed(6)));
}

/** Writes a percent with its sign, as a result is written: +1.22%, −0.40%, 0.00%. */
export function signedPercent(percent: number): string {
    const rounded = Math.round(percent * 100) / 100;
    const text = Math.abs(rounded).toFixed(2);
    return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${text}%`;
}

/**
 * Writes a moment in a time zone: `14:35` for bars shorter than a day (`intraday`), else `3 Dec 2026`, or as `style`
 * says (`StoryTimeStyle`). Seconds are those of the minute, as every zone in use is offset by whole minutes.
 */
export function storyTimeText(clock: ZoneClock, time: UnixSeconds, intraday: boolean, style: StoryTimeStyle = {}): string {
    const local = clock.local(time);
    const shows = style.style ?? (intraday ? 'time' : 'date');
    const clockText = `${twoDigits(local.hour)}:${twoDigits(local.minute)}${style.seconds ? `:${twoDigits(((time % 60) + 60) % 60)}` : ''}`;
    if (shows === 'time') return clockText;
    if (shows === 'date') return `${local.day} ${MONTHS[local.month - 1]} ${local.year}`;
    return `${local.year}-${twoDigits(local.month)}-${twoDigits(local.day)} ${clockText}`;
}

/** Where a text field is, and what stands in for it when a required one cannot be kept; null for an optional one. */
export interface StoryTextField {
    readonly path: string;
    readonly fallback: string | null;
}

/** A neutral word for an item of evidence whose label cannot be kept, by its type. */
const EVIDENCE_WORDS: Record<string, string> = {
    level: 'Level',
    range: 'Range',
    pattern: 'Pattern',
    indicator: 'Reading',
    regime: 'Regime',
    confluence: 'Confluence',
    score: 'Score',
    custom: 'Mark'
};

/**
 * Every text field of a story, mapped: `map` gives each its new text, or undefined to drop an optional one (lines left
 * empty go as a whole); for a required field it must give a text, its `fallback` when it has nothing better. This is
 * the one list of a story's text fields, which writing, sharing and checking a shared story all go through.
 */
export function mapStoryTexts<From extends StoryText, To extends StoryText>(
    story: TradeStory<From>,
    map: (text: From, field: StoryTextField) => To | undefined
): TradeStory<To> {
    const required = (text: From, path: string, fallback: string): To => {
        const result = map(text, { path, fallback });
        if (result === undefined) throw new Error(`${path} is required; give its fallback rather than dropping it`);
        return result;
    };
    const optional = (text: From | undefined, path: string): To | undefined =>
        text === undefined ? undefined : map(text, { path, fallback: null });
    const evidence = story.evidence?.map((item, i) => {
        const at = `story.evidence[${i}]`;
        const detail = optional(item.detail, `${at}.detail`);
        const lines = item.lines?.flatMap((line, k) => {
            const text = optional(line, `${at}.lines[${k}]`);
            return text === undefined ? [] : [text];
        });
        const { detail: _detail, lines: _lines, ...rest } = item;
        const common = {
            label: required(item.label, `${at}.label`, EVIDENCE_WORDS[item.type]!),
            ...(detail === undefined ? {} : { detail }),
            ...(lines === undefined || lines.length === 0 ? {} : { lines })
        };
        return item.type === 'regime' ? { ...rest, ...common, state: required(item.state, `${at}.state`, '…') } : { ...rest, ...common };
    });
    const series = story.series?.map((entry, i) => ({
        ...entry,
        label: required(entry.label, `story.series[${i}].label`, entry.kind === 'histogram' ? 'Columns' : 'Line')
    }));
    const panes = story.panes?.map((pane, i) => ({ ...pane, title: required(pane.title, `story.panes[${i}].title`, 'Pane') }));
    const storyboard = story.storyboard && {
        chapters: story.storyboard.chapters.map((chapter, i) => {
            const at = `story.storyboard.chapters[${i}]`;
            const { lead: _lead, ...rest } = chapter;
            const lead = optional(chapter.lead, `${at}.lead`);
            return {
                ...rest,
                title: required(chapter.title, `${at}.title`, 'Chapter'),
                caption: required(chapter.caption, `${at}.caption`, '…'),
                ...(lead === undefined ? {} : { lead })
            };
        })
    };
    // A chapter's text left with neither caption nor card goes, and the whole when none is left.
    let defaultChapters: TradeStory<To>['defaultChapters'];
    for (const [kind, text] of Object.entries(story.defaultChapters ?? {}) as [
        keyof NonNullable<typeof story.defaultChapters>,
        { caption?: From; card?: string }
    ][]) {
        const caption = optional(text.caption, `story.defaultChapters.${kind}.caption`);
        if (caption === undefined && text.card === undefined) continue;
        defaultChapters = {
            ...defaultChapters,
            [kind]: { ...(caption === undefined ? {} : { caption }), ...(text.card === undefined ? {} : { card: text.card }) }
        };
    }
    const strategy = story.strategy && {
        name: required(story.strategy.name, 'story.strategy.name', 'Strategy'),
        ...(() => {
            const exitRule = optional(story.strategy.exitRule, 'story.strategy.exitRule');
            return exitRule === undefined ? {} : { exitRule };
        })()
    };
    const summary = optional(story.summary, 'story.summary');
    const {
        evidence: _evidence,
        series: _series,
        panes: _panes,
        storyboard: _storyboard,
        defaultChapters: _defaultChapters,
        strategy: _strategy,
        summary: _summary,
        ...rest
    } = story;
    return {
        ...rest,
        ...(evidence ? { evidence: evidence as TradeStory<To>['evidence'] } : {}),
        ...(series ? { series } : {}),
        ...(panes ? { panes } : {}),
        ...(storyboard ? { storyboard } : {}),
        ...(defaultChapters ? { defaultChapters } : {}),
        ...(strategy ? { strategy } : {}),
        ...(summary === undefined ? {} : { summary })
    };
}
