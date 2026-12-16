import { CHART_COLOR_NAMES, type Study } from '@tapeplot/core';
import { describe, expect, test } from 'bun:test';
import { chartColor, drawnLevel, drawnSeries, STUDY_HUES } from '../src/editor/studyStyles';
import { contrastRatio, darkTheme, lightTheme, MIN_TEXT_CONTRAST } from '../src/theme/tokens';

const study: Study = {
    id: 'a',
    name: 'SMA 20',
    source: 'sma',
    params: {},
    hidden: false,
    series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1 }],
    levels: []
};
const dark = { theme: darkTheme, colors: {} };

describe('a layout’s colors', () => {
    test('are hex in every theme, the study hues readable as text on it', () => {
        for (const theme of [darkTheme, lightTheme]) {
            for (const name of CHART_COLOR_NAMES) expect(chartColor(name, { theme, colors: {} })).toMatch(/^#[0-9a-f]{6}$/i);
        }
        for (const name of ['green', 'orchid'] as const) {
            expect(contrastRatio(STUDY_HUES.dark[name], darkTheme.bg)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
            expect(contrastRatio(STUDY_HUES.light[name], lightTheme.bg)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
    });

    test('take the host’s shade of a name, and never change a color given as hex', () => {
        const source = { theme: darkTheme, colors: { blue: '#010203' } };
        expect(chartColor('blue', source)).toBe('#010203');
        expect(chartColor('violet', source)).toBe(chartColor('violet', dark));
        expect(chartColor('#ABCDEF', source)).toBe('#ABCDEF');
    });
});

describe('a drawn study', () => {
    test('is read out under its name when it has one series, and under each series’ own when it has more', () => {
        const [line] = study.series;
        const named = (changes: object, of = study): string | undefined => drawnSeries(of, { ...line!, ...changes }, dark).style.name;
        const two = { ...study, series: [line!, { ...line!, id: 'other' }] };
        expect(named({})).toBe('SMA 20');
        expect(named({ name: 'Average' })).toBe('Average');
        expect(named({ name: 'Average', described: false })).toBeUndefined();
        expect(named({}, two)).toBeUndefined();
        expect(named({ name: 'Upper' }, two)).toBe('Upper');
    });

    test('turns dash styles into lengths and a level’s opacity into its color', () => {
        expect(drawnSeries(study, { ...study.series[0]!, dash: 'solid' } as Study['series'][0], dark).style).not.toHaveProperty('dash');
        const dashed = drawnSeries(study, { ...study.series[0]!, dash: 'dashed' } as Study['series'][0], dark).style;
        expect(dashed).toMatchObject({ dash: expect.any(Array) });
        const level = drawnLevel({ id: 'l', value: 30, color: '#102030', opacity: 0.5, style: 'solid', title: 'LOW' }, dark);
        expect(level).toEqual({ price: 30, color: expect.stringMatching(/^rgba\(16, ?32, ?48, ?0\.5\)$/), style: 'solid', title: 'LOW' });
    });
});
