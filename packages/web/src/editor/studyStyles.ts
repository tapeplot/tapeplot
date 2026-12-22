import {
    resolveDash,
    type AreaGradient,
    type AreaStyle,
    type ChartColor,
    type ChartColorName,
    type ChartFill,
    type ChartPaint,
    type ChartStroke,
    type DrawingColorName,
    type HistogramStyle,
    type LevelLine,
    type LineSeriesStyle,
    type LineStyle,
    type RangeStyle,
    type Study,
    type StudyArea,
    type StudyHistogram,
    type StudyLevel,
    type StudyLine,
    type StudyRange,
    type StudySeries,
    type StudySeriesBase
} from '@tapeplot/core';
import { isDarkTheme } from '@tapeplot/core/internal';
import { drawingColor } from '../drawings/drawingLook';
import { withAlpha, type ChartTheme } from '../theme/tokens';

/** Colors a host draws names in, as six-digit hex, in place of the shades a theme would give them. */
export type ChartColors = Readonly<Partial<Record<ChartColorName, string>>>;

/** How a layout's colors are drawn. */
export interface ColorSource {
    readonly theme: ChartTheme;
    readonly colors: ChartColors;
}

/**
 * The two hues studies have beside those of drawings (`DRAWING_HUES`), so a chart with many lines can tell them apart. Like
 * those, each is at least 4.5:1 against its background, so a value written in its line's color reads.
 */
export const STUDY_HUES: Readonly<Record<'dark' | 'light', Readonly<Record<'green' | 'orchid', string>>>> = {
    dark: { green: '#87E273', orchid: '#F2C5FD' },
    light: { green: '#1E5223', orchid: '#701A75' }
};

/** A layout's color as a theme draws it, as six-digit hex. */
export function chartColor(color: ChartColor, { theme, colors }: ColorSource): string {
    if (color.startsWith('#')) return color;
    const name = color as ChartColorName;
    const own = colors[name];
    if (own !== undefined) return own;
    switch (name) {
        case 'up':
        case 'down':
        case 'pos':
        case 'neg':
        case 'accent':
            return theme[name];
        case 'green':
        case 'orchid':
            return STUDY_HUES[isDarkTheme(theme) ? 'dark' : 'light'][name];
        default:
            return drawingColor(name satisfies DrawingColorName, theme);
    }
}

function translucent(color: ChartColor, opacity: number, source: ColorSource): string {
    const hex = chartColor(color, source);
    return opacity === 1 ? hex : withAlpha(hex, opacity);
}

const paint = ({ color, opacity }: ChartPaint, source: ColorSource): string => translucent(color, opacity, source);

const fill = (value: ChartFill, source: ColorSource): string | AreaGradient =>
    'color' in value ? paint(value, source) : { top: paint(value.top, source), bottom: paint(value.bottom, source) };

function stroke({ color, width, dash }: ChartStroke, source: ColorSource): LineStyle {
    const lengths = resolveDash(dash, width, 'A study line');
    return { color: chartColor(color, source), width, ...(lengths && { dash: lengths }) };
}

/**
 * What the chart's description calls a series: its own name, or the study's for the only series of one; none for a series
 * that is not to be read out, or one of several without a name, which the chart does not make up.
 */
function described(study: Study, { name, described: read = true }: StudySeriesBase): { name?: string } {
    if (!read) return {};
    const called = name ?? (study.series.length === 1 ? study.name : undefined);
    return called === undefined ? {} : { name: called };
}

const placed = (study: Study, series: StudySeriesBase): Pick<LineSeriesStyle, 'name' | 'band' | 'overSceneBands'> => ({
    ...described(study, series),
    ...(series.band && { band: series.band }),
    ...(series.overSceneBands !== undefined && { overSceneBands: series.overSceneBands })
});

const lineStyle = (study: Study, series: StudyLine | StudyArea, source: ColorSource): LineSeriesStyle => ({
    ...stroke(series, source),
    ...placed(study, series),
    ...(series.gaps && { gaps: series.gaps }),
    ...(series.lastValue && { lastValue: series.lastValue }),
    ...(series.crosshairDot && { crosshairDot: series.crosshairDot }),
    ...(series.percentBase && { percentBase: series.percentBase })
});

const areaStyle = (study: Study, series: StudyArea, source: ColorSource): AreaStyle => ({
    ...lineStyle(study, series, source),
    fill: fill(series.fill, source),
    ...(series.base !== undefined && { base: series.base }),
    ...(series.belowBase && {
        belowBase: { color: chartColor(series.belowBase.color, source), fill: fill(series.belowBase.fill, source) }
    })
});

function columnColors({ colors }: StudyHistogram, source: ColorSource): HistogramStyle['colors'] {
    switch (colors.by) {
        case 'single':
            return { by: 'single', color: paint(colors.color, source) };
        case 'sign':
            return { by: 'sign', above: paint(colors.above, source), below: paint(colors.below, source) };
        case 'barDirection':
            return {
                by: 'barDirection',
                up: paint(colors.up, source),
                down: paint(colors.down, source),
                ...(colors.flat && { flat: colors.flat })
            };
    }
}

const histogramStyle = (study: Study, series: StudyHistogram, source: ColorSource): HistogramStyle => ({
    ...placed(study, series),
    colors: columnColors(series, source),
    ...(series.base !== undefined && { base: series.base }),
    ...(series.lastValue && { lastValue: series.lastValue })
});

const rangeStyle = (study: Study, series: StudyRange, source: ColorSource): RangeStyle => ({
    ...placed(study, series),
    fill: paint(series.fill, source),
    ...(series.fillBelow && { fillBelow: paint(series.fillBelow, source) }),
    ...(series.firstLine && { firstLine: stroke(series.firstLine, source) }),
    ...(series.secondLine && { secondLine: stroke(series.secondLine, source) })
});

/** A series of a study as the chart draws it: its kind, and the style of that kind. */
export type DrawnSeries =
    | { readonly kind: 'line'; readonly style: LineSeriesStyle }
    | { readonly kind: 'area'; readonly style: AreaStyle }
    | { readonly kind: 'histogram'; readonly style: HistogramStyle }
    | { readonly kind: 'range'; readonly style: RangeStyle };

/** How a series of a study is drawn in a theme. */
export function drawnSeries(study: Study, series: StudySeries, source: ColorSource): DrawnSeries {
    switch (series.kind) {
        case 'line':
            return { kind: 'line', style: lineStyle(study, series, source) };
        case 'area':
            return { kind: 'area', style: areaStyle(study, series, source) };
        case 'histogram':
            return { kind: 'histogram', style: histogramStyle(study, series, source) };
        case 'range':
            return { kind: 'range', style: rangeStyle(study, series, source) };
    }
}

/** How a level of a study is drawn in a theme. */
export function drawnLevel({ id: _, value, color, opacity = 1, ...rest }: StudyLevel, source: ColorSource): LevelLine {
    return { ...rest, price: value, color: translucent(color, opacity, source) };
}
