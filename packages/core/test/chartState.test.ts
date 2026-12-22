import { describe, expect, test } from 'bun:test';
import {
    CHART_LAYOUT_LIMITS,
    ChartStateError,
    EMPTY_CHART_LAYOUT,
    parseChartCommand,
    parseChartLayout,
    parseChartState,
    parseChartView,
    type ChartLayout
} from '../src/index';
import { everyField, lineOf, paneOf, studyOf } from './chartFixtures';
import { schemaRefusal } from './commandAgreement';

const layoutOf = (...panes: ChartLayout['panes']): ChartLayout => ({ version: 1, panes });

/** A copy of the fixture with one field set, by path, to a value or taken away. */
function changed(path: readonly (string | number)[], value: unknown): unknown {
    const copy: unknown = structuredClone(everyField);
    let at = copy as Record<string | number, unknown>;
    for (const key of path.slice(0, -1)) at = at[key] as Record<string | number, unknown>;
    at[path[path.length - 1]!] = value;
    return copy;
}

const volume = ['panes', 0, 'studies', 0] as const;
const band = ['panes', 0, 'studies', 1] as const;
const drawdown = ['panes', 1, 'studies', 0] as const;

describe('a chart layout', () => {
    test('reads every field and writes the same JSON again', () => {
        const parsed = parseChartLayout(everyField);
        expect(parsed).toEqual(everyField);
        const text = JSON.stringify(parsed);
        expect(JSON.stringify(parseChartLayout(JSON.parse(text)))).toBe(text);
    });

    test('is a frozen copy, so changing what was parsed changes nothing', () => {
        const given = structuredClone(everyField);
        const parsed = parseChartLayout(given);
        (given.panes[0]!.studies[1]!.params as Record<string, unknown>)['length'] = 99;
        expect(parsed.panes[0]!.studies[1]!.params['length']).toBe(20);
        expect(Object.isFrozen(parsed.panes[0]!.studies[1]!.params)).toBe(true);
    });

    const refused: [string, unknown, string, RegExp][] = [
        ['another version', changed(['version'], 2), 'layout.version', /newer version/],
        ['an unknown price bar style', changed(['barStyle'], 'line'), 'layout.barStyle', /hollowCandles/],
        ['an unknown field', changed(['theme'], 'dark'), 'layout.theme', /is not a field/],
        ['no panes', layoutOf(), 'layout.panes', /main pane/],
        ['a repeated pane', layoutOf(paneOf('a'), paneOf('a')), 'layout.panes[1].id', /earlier pane/],
        [
            'a repeated study',
            layoutOf(paneOf('a', studyOf('x')), paneOf('b', studyOf('x'))),
            'layout.panes[1].studies[0].id',
            /earlier study/
        ],
        [
            'a repeated series',
            layoutOf(paneOf('a', studyOf('x', { series: [lineOf('l'), lineOf('l')] }))),
            'layout.panes[0].studies[0].series[1].id',
            /earlier series/
        ],
        ['a size that is both', changed(['panes', 0, 'size'], { weight: 1, height: 2 }), 'layout.panes[0].size', /either/],
        ['a size of neither', changed(['panes', 0, 'size'], {}), 'layout.panes[0].size', /either/],
        ['a weight past any sum', changed(['panes', 0, 'size'], { weight: 1.7e308 }), 'layout.panes[0].size.weight', /at most/],
        ['a price past any price', changed(['panes', 0, 'scale', 'floor'], -1.7e308), 'layout.panes[0].scale.floor', /1e\+100/],
        ['an id no object can hold', changed(['panes', 0, 'id'], '__proto__'), 'layout.panes[0].id', /__proto__/],
        ['a weight of 0', changed(['panes', 0, 'size'], { weight: 0 }), 'layout.panes[0].size.weight', /above 0/],
        [
            'a reversed range',
            changed(['panes', 0, 'scale', 'range'], { min: 2, max: 1 }),
            'layout.panes[0].scale.range.max',
            /above the min/
        ],
        [
            'a function as a format',
            changed(['panes', 0, 'scale', 'format'], { kind: 'custom' }),
            'layout.panes[0].scale.format.kind',
            /compact/
        ],
        [
            'padding with no room',
            changed(['panes', 0, 'scale', 'padding'], { above: 0.5, below: 0.5 }),
            'layout.panes[0].scale.padding',
            /room/
        ],
        [
            'a color name nobody has',
            changed([...drawdown, 'levels', 0, 'color'], 'teal'),
            'layout.panes[1].studies[0].levels[0].color',
            /#RRGGBB/
        ],
        [
            'CSS as a color',
            changed([...drawdown, 'levels', 0, 'color'], 'rgba(0,0,0,1)'),
            'layout.panes[1].studies[0].levels[0].color',
            /#RRGGBB/
        ],
        [
            'one output of a range',
            changed([...band, 'series', 0, 'outputs'], ['upper']),
            'layout.panes[0].studies[1].series[0].outputs',
            /two outputs/
        ],
        [
            'a band upside down',
            changed([...volume, 'series', 0, 'band'], { top: 1, bottom: 0.8 }),
            'layout.panes[0].studies[0].series[0].band.bottom',
            /below the top/
        ],
        [
            'a title without its tag',
            changed([...band, 'series', 1, 'lastValue'], { title: 'MID' }),
            'layout.panes[0].studies[1].series[1].lastValue.title',
            /tag/
        ],
        [
            'colors below no base',
            changed([...drawdown, 'series', 0, 'base'], undefined),
            'layout.panes[1].studies[0].series[0].belowBase',
            /base/
        ],
        ['a missing field', changed([...volume, 'hidden'], undefined), 'layout.panes[0].studies[0].hidden', /got nothing/],
        [
            'null for an optional field',
            changed([...band, 'series', 1, 'dash'], null),
            'layout.panes[0].studies[1].series[1].dash',
            /got null/
        ],
        ['an infinite setting', changed([...volume, 'params'], { length: Infinity }), 'layout.panes[0].studies[0].params.length', /JSON/],
        [
            'a date as a setting',
            changed([...volume, 'params'], { from: new Date(0) }),
            'layout.panes[0].studies[0].params.from',
            /plain object/
        ],
        [
            'a prototype as a setting',
            changed([...volume, 'params'], JSON.parse('{"__proto__":{"a":1}}')),
            'layout.panes[0].studies[0].params',
            /__proto__/
        ]
    ];
    /** What only the chart refuses: rules between fields that a schema cannot say, and what JSON cannot hold. */
    const beyondSchema = [
        'a repeated pane',
        'a repeated study',
        'a repeated series',
        'a reversed range',
        'padding with no room',
        'a band upside down',
        'an infinite setting',
        'a date as a setting'
    ];
    test('is refused by the schema of the commands for the same faults, but for those only the chart can see', () => {
        const taken = refused.filter(([, layout]) => schemaRefusal({ type: 'replaceLayout', layout }).length === 0);
        expect(taken.map(([what]) => what)).toEqual(beyondSchema);
    });

    for (const [what, value, path, message] of refused) {
        test(`refuses ${what}, naming the field`, () => {
            let caught: unknown;
            try {
                parseChartLayout(value);
            } catch (error) {
                caught = error;
            }
            expect(caught).toBeInstanceOf(ChartStateError);
            expect((caught as ChartStateError).path).toBe(path);
            expect((caught as ChartStateError).message).toMatch(message);
        });
    }

    test('holds no more than its limits', () => {
        const many = (count: number) => Array.from({ length: count }, (_, index) => studyOf(`s-${index}`));
        const { panes, studies, paramsLength, idLength } = CHART_LAYOUT_LIMITS;
        expect(() => parseChartLayout(layoutOf(...Array.from({ length: panes + 1 }, (_, i) => paneOf(`p${i}`))))).toThrow(/the most is 16/);
        expect(() => parseChartLayout(layoutOf(paneOf('a', ...many(studies))))).not.toThrow();
        expect(() => parseChartLayout(layoutOf(paneOf('a', ...many(studies)), paneOf('b', studyOf('more'))))).toThrow(/more than 128/);
        expect(() => parseChartLayout(layoutOf(paneOf('a', studyOf('x', { params: { text: 'x'.repeat(paramsLength) } }))))).toThrow(
            /characters as JSON/
        );
        expect(() => parseChartLayout(layoutOf(paneOf('x'.repeat(idLength + 1))))).toThrow(/at most 128/);
        let nested: unknown = 1;
        for (let depth = 0; depth < 100_000; depth++) nested = [nested];
        expect(() => parseChartLayout(changed([...volume, 'params'], { nested }))).toThrow(/nested more than/);
    });
});

describe('a chart view and state', () => {
    test('read what they write', () => {
        for (const time of [{ kind: 'all' }, { kind: 'latest', bars: 120.5 }, { kind: 'latest' }, { kind: 'range', from: 10, to: 20.5 }]) {
            const view = { version: 1, time, priceRanges: { rsi: { min: 10, max: 60 } } };
            expect(parseChartView(JSON.parse(JSON.stringify(view)))).toEqual(view as ReturnType<typeof parseChartView>);
        }
        const state = { version: 1, layout: everyField, drawings: { version: 1, drawings: [] } };
        expect(parseChartState(JSON.parse(JSON.stringify(state)))).toEqual(state as ReturnType<typeof parseChartState>);
        expect(parseChartState({ version: 1, layout: EMPTY_CHART_LAYOUT })).toEqual({ version: 1, layout: EMPTY_CHART_LAYOUT });
    });

    test('name the part that is wrong', () => {
        const view = { version: 1, time: { kind: 'range', from: 20, to: 10 }, priceRanges: {} };
        expect(() => parseChartView(view)).toThrow('view.time.to must be after from');
        expect(() => parseChartState({ version: 1, layout: EMPTY_CHART_LAYOUT, view })).toThrow('state.view.time.to');
        expect(() => parseChartState({ version: 1, layout: EMPTY_CHART_LAYOUT, drawings: { version: 1, drawings: [{}] } })).toThrow(
            'state.drawings.drawings[0].id'
        );
        expect(() => parseChartView({ version: 1, time: { kind: 'all' }, priceRanges: [] })).toThrow('view.priceRanges must be an object');
    });
});

describe('a command read from JSON', () => {
    test('names what is wrong, inside a batch too', () => {
        const wrong = (command: unknown, message: string): void => {
            expect(() => parseChartCommand(command)).toThrow(message);
            expect(schemaRefusal(command)).not.toEqual([]);
        };
        wrong({ type: 'explode' }, 'command.type must be one of addPane');
        wrong({ type: 'addStudy', study: studyOf('a') }, 'takes either a pane or a newPane');
        wrong({ type: 'addStudy', study: studyOf('a'), pane: 'main', newPane: {} }, 'takes either a pane or a newPane');
        wrong({ type: 'addStudy', study: studyOf('a'), newPane: paneOf('b') }, 'command.newPane.studies');
        wrong({ type: 'updateStudy', id: 'a', changes: { id: 'b' } }, 'command.changes.id cannot be changed');
        wrong({ type: 'updateSeries', study: 'a', id: 'b', changes: { kind: 'area' } }, 'command.changes.kind cannot be changed');
        wrong(
            {
                type: 'batch',
                commands: [
                    { type: 'removePane', id: 'a' },
                    { type: 'batch', commands: [] }
                ]
            },
            'command.commands[1].type'
        );
        wrong({ type: 'batch', commands: [{ type: 'undo' }] }, 'command.commands[0].type');
        wrong({ type: 'drawings', command: { type: 'remove', id: '' } }, 'command.command.id must be a non-empty string');
        wrong({ type: 'removeStudy', id: 'a', extra: 1 }, 'command.extra is not a field');
        wrong({ type: 'armTool', tool: 'crayon' }, 'command.tool must be one of');
    });
});
