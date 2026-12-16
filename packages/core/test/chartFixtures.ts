import type { ChartLayout, ChartPane, Study, StudySeries } from '../src/index';

export const lineOf = (id: string, output = 'value'): StudySeries => ({ id, kind: 'line', output, color: 'blue', width: 1.5 });

/** A study drawn as one line from its output `value`. */
export const studyOf = (id: string, changes: Partial<Study> = {}): Study => ({
    id,
    name: id.toUpperCase(),
    source: id.replace(/-.*/, ''),
    params: { length: 14 },
    hidden: false,
    series: [lineOf('line')],
    levels: [],
    ...changes
});

export const paneOf = (id: string, ...studies: Study[]): ChartPane => ({
    id,
    size: { height: 120 },
    scale: { mode: 'linear', range: 'auto' },
    studies
});

/** A layout that uses every field there is. */
export const everyField: ChartLayout = {
    version: 1,
    panes: [
        {
            id: 'main',
            size: { weight: 3 },
            scale: { mode: 'log', range: 'auto', decimals: 2, padding: { above: 0.2, below: 0.1 }, floor: 0, fitScene: false },
            studies: [
                {
                    id: 'volume',
                    name: 'Volume',
                    source: 'volume',
                    params: {},
                    hidden: false,
                    series: [
                        {
                            kind: 'histogram',
                            id: 'columns',
                            described: false,
                            band: { top: 0.8, bottom: 1 },
                            output: 'volume',
                            colors: {
                                by: 'barDirection',
                                up: { color: 'up', opacity: 0.5 },
                                down: { color: 'down', opacity: 0.5 },
                                flat: 'up'
                            },
                            base: 0
                        }
                    ],
                    levels: []
                },
                {
                    id: 'bollinger',
                    name: 'BB 20',
                    source: 'bollinger',
                    params: { length: 20, deviations: 2, on: ['close', null, true], nested: { deep: 1 } },
                    hidden: true,
                    series: [
                        {
                            kind: 'range',
                            id: 'band',
                            outputs: ['upper', 'lower'],
                            fill: { color: 'violet', opacity: 0.1 },
                            fillBelow: { color: '#AA00ff', opacity: 0.2 },
                            firstLine: { color: 'violet', width: 1 },
                            secondLine: { color: 'violet', width: 1, dash: 'dotted' }
                        },
                        {
                            kind: 'line',
                            id: 'middle',
                            name: 'Middle',
                            overSceneBands: true,
                            output: 'middle',
                            color: 'ink',
                            width: 2,
                            dash: 'dashed',
                            gaps: 'join',
                            lastValue: { tag: true, line: true, title: 'MID' },
                            crosshairDot: { radius: 4 },
                            percentBase: 'own'
                        }
                    ],
                    levels: []
                }
            ]
        },
        {
            id: 'drawdown',
            size: { height: 90 },
            scale: { mode: 'linear', range: { min: -40, max: 0 }, format: { kind: 'percent', decimals: 1 } },
            studies: [
                {
                    id: 'drawdown',
                    name: 'Drawdown',
                    source: 'drawdown',
                    params: {},
                    hidden: false,
                    series: [
                        {
                            kind: 'area',
                            id: 'area',
                            output: 'value',
                            color: 'pos',
                            width: 1,
                            fill: { top: { color: 'pos', opacity: 0.4 }, bottom: { color: 'pos', opacity: 0 } },
                            base: 0,
                            belowBase: { color: 'neg', fill: { color: 'neg', opacity: 0.2 } }
                        }
                    ],
                    levels: [
                        {
                            id: 'limit',
                            value: -20,
                            color: 'neutral',
                            style: 'longDashed',
                            opacity: 0.5,
                            width: 1,
                            title: 'LIMIT',
                            titlePlacement: 'tag',
                            titleSide: 'below',
                            axisLabel: true,
                            autoFit: true
                        }
                    ]
                }
            ]
        },
        {
            id: 'macd',
            size: { weight: 1 },
            scale: { mode: 'linear', range: 'auto', format: { kind: 'compact' } },
            studies: [
                {
                    id: 'macd',
                    name: 'MACD',
                    source: 'macd',
                    params: { fast: 12, slow: 26, signal: 9 },
                    hidden: false,
                    series: [
                        {
                            kind: 'histogram',
                            id: 'histogram',
                            output: 'histogram',
                            colors: { by: 'sign', above: { color: 'green', opacity: 1 }, below: { color: 'orchid', opacity: 1 } }
                        },
                        { kind: 'line', id: 'macd', output: 'macd', color: 'accent', width: 1 },
                        { kind: 'line', id: 'signal', output: 'signal', color: 'neutral', width: 1 }
                    ],
                    levels: []
                },
                {
                    id: 'zones',
                    name: 'Zones',
                    source: 'zones',
                    params: {},
                    hidden: false,
                    series: [],
                    levels: []
                }
            ]
        }
    ]
};
