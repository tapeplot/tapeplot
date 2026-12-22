import { applyChartCommand } from '../src/chartCommands';
import { SERIES_KINDS } from '../src/chartLayout';
import {
    chartCommandSchema,
    ChartEditor,
    ChartStateError,
    EMPTY_CHART_LAYOUT,
    EMPTY_DRAWING_DOCUMENT,
    parseChartCommand,
    type ChartAction,
    type ChartCommand,
    type ChartContents,
    type StudySeries
} from '../src/index';
import { paneOf, studyOf } from './chartFixtures';
import { everyTool } from './drawingFixtures';
import { schemaProblems } from './jsonSchemaValidator';

/* What the schema of the commands and the code that reads them each say of a command. */

const schema = chartCommandSchema();

/** What the schema finds wrong with a command as it is sent, which is as JSON. */
export const schemaRefusal = (command: unknown): string[] => schemaProblems(schema, JSON.parse(JSON.stringify(command)));

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

const paint = { color: 'blue', opacity: 1 } as const;
/** The least a series of each kind can be. */
const LEAST_SERIES: { readonly [K in StudySeries['kind']]: Extract<StudySeries, { kind: K }> } = {
    line: { kind: 'line', id: 'x', output: 'a', color: 'blue', width: 1 },
    area: { kind: 'area', id: 'x', output: 'a', color: 'blue', width: 1, fill: paint, base: 0 },
    histogram: { kind: 'histogram', id: 'x', output: 'a', colors: { by: 'single', color: paint } },
    range: { kind: 'range', id: 'x', outputs: ['a', 'b'], fill: paint }
};

const charts: { readonly [T in 'updatePane' | 'updateSeries' | 'updateStudy']: readonly ChartContents[] } = {
    updatePane: [{ layout: { version: 1, panes: [EMPTY_CHART_LAYOUT.panes[0]!, paneOf('x')] }, drawings: EMPTY_DRAWING_DOCUMENT }],
    updateStudy: [contentsWith(studyOf('x').series)],
    updateSeries: SERIES_KINDS.map((kind) => contentsWith([LEAST_SERIES[kind]]))
};

function contentsWith(series: readonly StudySeries[]): ChartContents {
    return { layout: { version: 1, panes: [paneOf('main', studyOf('x', { series }))] }, drawings: EMPTY_DRAWING_DOCUMENT };
}

const drawn: readonly ChartContents[] = everyTool().map((drawing) => ({
    layout: EMPTY_CHART_LAYOUT,
    drawings: { version: 1, drawings: [{ ...drawing, id: 'x' }] }
}));

function problemOf(work: () => unknown): string | null {
    try {
        work();
        return null;
    } catch (error) {
        if (!(error instanceof ChartStateError)) throw error;
        return error.message;
    }
}

/** `changes` one field at a time, and one field of a drawing's options at a time, since what is changed may not have both. */
function eachChange(changes: Fields): Fields[] {
    return Object.entries(changes).flatMap(([name, value]) =>
        name === 'options' && isFields(value) && Object.keys(value).length > 0
            ? Object.entries(value).map(([option, setting]) => ({ options: Object.fromEntries([[option, setting]]) }))
            : [Object.fromEntries([[name, value]])]
    );
}

/** Why no chart takes the changes of an update that parsed, trying each on every kind of thing it could be meant for; or null. */
function changesRefusal(changes: unknown, on: readonly ChartContents[], command: (changes: Fields) => unknown): string | null {
    if (!isFields(changes)) throw new Error('An update parsed with changes that are not an object');
    for (const change of eachChange(changes)) {
        const problems = on.map((contents) => problemOf(() => applyChartCommand(contents, command(change) as ChartCommand)));
        if (!problems.includes(null)) return problems.find((problem) => !problem?.includes('is not a field')) ?? problems[0]!;
    }
    return null;
}

/** Why the chart refuses a command, or null: its parser's reason or, for an update, that of what its changes are made to. */
export function chartRefusal(command: unknown): string | null {
    const sent: unknown = JSON.parse(JSON.stringify(command));
    const problem = problemOf(() => parseChartCommand(sent));
    if (problem !== null) return problem;
    const message = sent as Fields;
    switch (message['type']) {
        case 'updatePane':
        case 'updateStudy':
        case 'updateSeries': {
            const target = message['type'] === 'updateSeries' ? { study: 'x', id: 'x' } : { id: 'x' };
            return changesRefusal(message['changes'], charts[message['type']], (changes) => ({ ...message, ...target, changes }));
        }
        case 'drawings': {
            const inner = message['command'] as Fields;
            if (inner['type'] !== 'update') return null;
            return changesRefusal(inner['changes'], drawn, (changes) => ({
                type: 'drawings',
                command: { type: 'update', id: 'x', changes }
            }));
        }
        case 'batch':
            return (message['commands'] as unknown[]).reduce<string | null>((found, item) => found ?? chartRefusal(item), null);
        default:
            return null;
    }
}

/**
 * Makes every chart editor hold what it is sent to the schema too, until the function it returns is called: a command it
 * carries out that the schema refuses is an error. It proves the schema on every command of the tests that use it.
 */
export function checkDispatchedCommands(): () => void {
    const dispatch = Reflect.get(ChartEditor.prototype, 'dispatch') as (this: ChartEditor, message: ChartAction | ChartCommand) => void;
    ChartEditor.prototype.dispatch = function (this: ChartEditor, message) {
        dispatch.call(this, message);
        const problems = schemaRefusal(message);
        if (problems.length > 0) throw new Error(`The schema refuses ${JSON.stringify(message)}: ${problems.join('; ')}`);
    };
    return () => {
        ChartEditor.prototype.dispatch = dispatch;
    };
}
