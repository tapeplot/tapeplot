import { formatPrice, TimeTicks, ZoneClock, type Bar, type PriceTextOptions } from '@tapeplot/core';
import { priceChangeText, deepFreeze, SECONDS_PER_DAY } from '@tapeplot/core/internal';
import { MIN_TEXT_CONTRAST, type ChartTheme } from '@tapeplot/web';
import { contrastRatio } from '@tapeplot/web/internal';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { useChartLook } from './context';
import { useCrosshair } from './hooks';

/**
 * The chart's own HTML over its panes: chips that name a series and show its value, for a legend at rest and a lower
 * pane's title, and the readout tape, one line of the bar under the pointer. Their colors and font are the chart's,
 * in either theme, and every text is at least 4.5:1 against its background.
 */

/** The sizes of the chips and the tape, in CSS pixels. */
export const HTML_CHROME = /* @__PURE__ */ deepFreeze({
    chipHeight: 20,
    chipPaddingX: 6,
    chipGap: 6,
    chipRadius: 3,
    dot: 6,
    labelSize: 11,
    titleSize: 10,
    valueSize: 11,
    /** A pane title's distance from the pane's top and left edges. */
    titleInsetTop: 6,
    titleInsetLeft: 8,
    tapeHeight: 28,
    tapePaddingX: 12,
    tapeGap: 10,
    tapeSize: 12
} as const);

/** The theme of the chart a component is in, as the chart was last rendered with it. */
export function useChartTheme(): ChartTheme {
    return useChartLook('useChartTheme').theme;
}

/**
 * `color` where it reads on `ground` at 4.5:1 or better, else the theme's text color: a series' color for its value
 * where that is legible, as a pale line color on a light background may not be. A color that is not six-digit hex, whose
 * contrast cannot be worked out, gives the text color.
 */
export function readableColor(color: string, ground: string, theme: ChartTheme): string {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return theme.text;
    return contrastRatio(color, ground) >= MIN_TEXT_CONTRAST ? color : theme.text;
}

/** The props of `ValueChip`: the name, value and color it shows, and its variant, class and style. */
export interface ValueChipProps {
    /** What the chip names, such as "SMA 20" or "RSI 14". */
    label: string;
    /** The value written after the label, already formatted; none while null or absent. */
    value?: string | null;
    /** The color of the series, shown as a dot, and the value's color where it reads on the chip. */
    color?: string;
    /**
     * `legend` (the default): an outline on the chart's background, for a row of chips naming the series at rest. `title`:
     * filled with the theme's panel color and placed at a pane's top-left corner, the label in small capitals, for a
     * lower pane's title such as "RSI 14  61.2"; put it among the pane's children.
     */
    variant?: 'legend' | 'title';
    className?: string;
    style?: CSSProperties;
}

/** A chip naming a series, with its color and its value; see `ValueChipProps`. */
export function ValueChip({ label, value = null, color, variant = 'legend', className, style }: ValueChipProps): ReactNode {
    const { theme, fontFamily } = useChartLook('<ValueChip>');
    const title = variant === 'title';
    const ground = title ? theme.panel : theme.bg;
    const chip: CSSProperties = {
        display: 'inline-flex',
        alignItems: 'center',
        gap: HTML_CHROME.chipGap,
        height: HTML_CHROME.chipHeight,
        boxSizing: 'border-box',
        padding: `0 ${HTML_CHROME.chipPaddingX}px`,
        borderRadius: HTML_CHROME.chipRadius,
        background: ground,
        border: title ? 'none' : `1px solid ${theme.chipLine}`,
        fontFamily,
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        // A title stays inside its pane's width; a label too long for it is cut short with an ellipsis, the value kept whole.
        ...(title
            ? {
                  position: 'absolute',
                  top: HTML_CHROME.titleInsetTop,
                  left: HTML_CHROME.titleInsetLeft,
                  maxWidth: `calc(100% - ${2 * HTML_CHROME.titleInsetLeft}px)`
              }
            : {}),
        ...style
    };
    return (
        <span className={className} style={chip} data-tapeplot-chip={variant}>
            {color !== undefined && !title && (
                <span
                    aria-hidden
                    style={{ width: HTML_CHROME.dot, height: HTML_CHROME.dot, borderRadius: '50%', background: color, flex: 'none' }}
                />
            )}
            <span
                style={{
                    color: theme.label,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontSize: title ? HTML_CHROME.titleSize : HTML_CHROME.labelSize,
                    fontWeight: title ? 600 : 400,
                    ...(title ? { textTransform: 'uppercase', letterSpacing: '0.08em' } : {})
                }}
            >
                {label}
            </span>
            {value !== null && (
                <span
                    style={{
                        color: color === undefined ? theme.text : readableColor(color, ground, theme),
                        flex: 'none',
                        fontSize: HTML_CHROME.valueSize,
                        fontVariantNumeric: 'tabular-nums'
                    }}
                >
                    {value}
                </span>
            )}
        </span>
    );
}

/** A series the tape writes the value of at the crosshair's bar. */
export interface TapeSeries {
    label: string;
    color: string;
    /** One value per bar, in the order of the chart's bars; null where the series has none. */
    values: readonly (number | null)[];
    /** How the value is written; plain decimals of the tape's `price` options when absent. */
    format?: PriceTextOptions;
}

/**
 * The props of `ReadoutTape`: the chart's bars and the series it reads, how it writes prices, and what it shows at rest.
 */
export interface ReadoutTapeProps {
    /** The chart's bars, which the tape reads the bar under the crosshair from. */
    bars: readonly Bar[];
    /** Series whose values follow the bar's. */
    series?: readonly TapeSeries[];
    /** How prices and the change are written. Defaults to two decimals. */
    price?: PriceTextOptions;
    /** Whether the bar's volume is shown. Defaults to true. */
    volume?: boolean;
    /** Shown in the tape's place while the chart has no crosshair, such as a row of legend chips; nothing when absent. */
    atRest?: ReactNode;
    /** Shown at the start of the tape, before the bar's time, such as the instrument's symbol and the bar interval. */
    lead?: ReactNode;
    className?: string;
    style?: CSSProperties;
}

const TWO_DECIMALS: PriceTextOptions = { decimals: 2 };
const VOLUME: PriceTextOptions = { decimals: 0, format: { kind: 'compact' } };

function tapeField(name: string, text: string, muted: CSSProperties): ReactNode {
    return (
        <span key={name}>
            <span style={muted}>{name}</span> {text}
        </span>
    );
}

function tapeSeparator(key: string, muted: CSSProperties): ReactNode {
    return (
        <span key={key} style={muted} aria-hidden>
            ·
        </span>
    );
}

interface BarReadoutInput {
    readonly bar: Bar;
    readonly previous: Bar | undefined;
    readonly price: PriceTextOptions;
    readonly timeLabel: string;
    readonly volume: boolean;
    readonly lead: ReactNode;
    readonly theme: ChartTheme;
    readonly muted: CSSProperties;
}

function buildBarReadoutParts({ bar, previous, price, timeLabel, volume, lead, theme, muted }: BarReadoutInput): ReactNode[] {
    const change = previous ? priceChangeText(previous.close, bar.close, price).percent : null;
    const rising = previous ? bar.close >= previous.close : bar.close >= bar.open;
    const parts: ReactNode[] = [];
    if (lead !== null) {
        parts.push(
            <span key="lead" style={{ display: 'inline-flex', alignItems: 'center', gap: HTML_CHROME.chipGap }}>
                {lead}
            </span>
        );
    }
    parts.push(
        <span key="time">{timeLabel}</span>,
        tapeSeparator('after-time', muted),
        tapeField('O', formatPrice(price, bar.open), muted),
        tapeField('H', formatPrice(price, bar.high), muted),
        tapeField('L', formatPrice(price, bar.low), muted),
        tapeField('C', formatPrice(price, bar.close), muted)
    );
    if (change !== null) {
        parts.push(
            <span key="change" style={{ color: readableColor(rising ? theme.pos : theme.neg, theme.panel, theme) }}>
                {change}
            </span>
        );
    }
    if (volume) parts.push(tapeSeparator('before-volume', muted), tapeField('Vol', formatPrice(VOLUME, bar.volume), muted));
    return parts;
}

function buildSeriesReadoutParts(
    series: readonly TapeSeries[],
    barIndex: number,
    price: PriceTextOptions,
    theme: ChartTheme,
    muted: CSSProperties
): ReactNode[] {
    const parts: ReactNode[] = [];
    for (const [n, item] of series.entries()) {
        const value = item.values[barIndex];
        if (value === null || value === undefined) continue;
        // One separator before the first series that has a value at this bar, whichever that is.
        if (parts.length === 0) parts.push(tapeSeparator('before-series', muted));
        parts.push(
            <span key={`series-${n}`}>
                <span style={{ color: readableColor(item.color, theme.panel, theme) }}>{item.label}</span>{' '}
                {formatPrice(item.format ?? price, value)}
            </span>
        );
    }
    return parts;
}

/**
 * One line across the top of the pane it is in, shown while the pointer (or the keyboard's crosshair) is over the
 * chart: `lead` when given, the bar's time as the crosshair's time chip writes it, its open, high, low and close, its
 * change from the previous close in percent, its volume, and each series' value at that bar. Put it among the main
 * pane's children. While there is no crosshair it shows `atRest`.
 */
export function ReadoutTape({
    bars,
    series = [],
    price = TWO_DECIMALS,
    volume = true,
    atRest = null,
    lead = null,
    className,
    style
}: ReadoutTapeProps): ReactNode {
    const { theme, fontFamily, timeZone, barIntervalSeconds } = useChartLook('<ReadoutTape>');
    const crosshair = useCrosshair();
    const times = useMemo(() => new TimeTicks(new ZoneClock(timeZone)), [timeZone]);
    const bar = crosshair ? bars[crosshair.index] : undefined;
    if (!crosshair || !bar) return atRest;
    const tape: CSSProperties = {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: HTML_CHROME.tapeHeight,
        boxSizing: 'border-box',
        padding: `0 ${HTML_CHROME.tapePaddingX}px`,
        display: 'flex',
        alignItems: 'center',
        gap: HTML_CHROME.tapeGap,
        background: theme.panel,
        color: theme.text,
        fontFamily,
        fontSize: HTML_CHROME.tapeSize,
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        pointerEvents: 'none',
        ...style
    };
    const muted: CSSProperties = { color: theme.muted };
    const timeLabel = times.fullLabel(bar.time, barIntervalSeconds < SECONDS_PER_DAY);
    const barParts = buildBarReadoutParts({
        bar,
        previous: bars[crosshair.index - 1],
        price,
        timeLabel,
        volume,
        lead,
        theme,
        muted
    });
    const seriesParts = buildSeriesReadoutParts(series, crosshair.index, price, theme, muted);
    return (
        <div className={className} style={tape} data-tapeplot-tape="">
            {barParts}
            {seriesParts}
        </div>
    );
}
