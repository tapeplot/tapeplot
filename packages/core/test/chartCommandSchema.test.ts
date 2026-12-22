import { describe, expect, test } from 'bun:test';
import { CHART_COMMAND_TYPES } from '../src/chartCommands';
import { DRAWING_ANCHOR_COUNTS, DRAWING_TOOLS, MAX_POLYLINE_ANCHORS } from '../src/drawingDocument';
import {
    CHART_LAYOUT_LIMITS,
    chartCommandSchema,
    chartCommandToolSchema,
    parseChartCommand,
    type ChartCommandType,
    type JsonSchema
} from '../src/index';
import { everyField, lineOf, paneOf, studyOf } from './chartFixtures';
import { chartRefusal, schemaRefusal } from './commandAgreement';
import { everyTool } from './drawingFixtures';
import { resolve, schemaProblems } from './jsonSchemaValidator';
import { SchemaValues } from './schemaValues';
import { mulberry32 } from './seededRandom';

/*
 * Holds the schema and the parsers to one verdict: whatever the schema refuses the chart refuses, and whatever the schema
 * takes the chart takes, but for the rules below, which docs/editor.md lists as the ones a schema cannot say.
 */

const CHART_ONLY_RULES: Readonly<Record<string, RegExp>> = {
    'a range runs upwards': /must be above the min|must be below the top|must be after from/,
    'padding leaves room': /leaves no room for the values/,
    'ids and ratios differ': /, which an earlier (pane|study|series|level|drawing) already has/,
    'a position has its stop and target either side of its entry, at one time': /share its right edge|is the entry price|the target must be/
};

const schema = chartCommandSchema();
const toolSchema = chartCommandToolSchema();

/** Every schema in a schema, its definitions included. */
function everyPart(part: JsonSchema): JsonSchema[] {
    const { properties = {}, $defs = {}, anyOf = [], items, additionalProperties, propertyNames, not, if: when, then } = part;
    const inside = [
        ...Object.values(properties),
        ...Object.values($defs),
        ...anyOf,
        items,
        additionalProperties,
        propertyNames,
        not,
        when,
        then
    ];
    return [part, ...inside.filter((one) => typeof one === 'object').flatMap(everyPart)];
}

/** The rule a refusal comes from, or an error for one the documentation does not list. */
function ruleOf(problem: string, command: unknown): string {
    const rule = Object.entries(CHART_ONLY_RULES).find(([, message]) => message.test(problem));
    if (!rule) throw new Error(`The schema takes a command the chart refuses: ${problem}\n${JSON.stringify(command)}`);
    return rule[0];
}

/** The one thing the chart takes that the schema refuses: null, in `changes`, for a field that is not there to take off. */
function takesNothingOff(command: unknown): boolean {
    const withoutNulls: unknown = JSON.parse(JSON.stringify(command), (name, value: unknown) =>
        ['changes', 'scale'].includes(name) && typeof value === 'object' && value !== null
            ? Object.fromEntries(Object.entries(value).filter(([, change]) => change !== null))
            : value
    );
    return schemaRefusal(withoutNulls).length === 0;
}

/** Fields the parsers look for only to say why they are not taken. */
const REFUSED_BY_NAME = /\.(changes\.(id|kind)|newPane\.studies)$/;

describe('the schema and the chart agree', () => {
    test('on commands made from the schema: the chart takes all but those that break a documented rule', () => {
        const rules = new Set<string>();
        for (const type of CHART_COMMAND_TYPES) {
            const values = new SchemaValues(schema, mulberry32(11));
            let taken = 0;
            for (let round = 0; round < 600; round++) {
                const command = values.valid({ $ref: `#/$defs/${type}` });
                // Rules between fields that a schema can say are not kept by the generator; the schema refuses those.
                if (schemaRefusal(command).length > 0) {
                    if (chartRefusal(command) === null) throw new Error(`Only the schema refuses ${JSON.stringify(command)}`);
                    continue;
                }
                const problem = chartRefusal(command);
                if (problem === null) taken++;
                else rules.add(ruleOf(problem, command));
            }
            expect([type, taken > 150]).toEqual([type, true]);
        }
        expect([...rules].sort()).toEqual(Object.keys(CHART_ONLY_RULES).sort());
    }, 60_000);

    test('on the drawings of each tool, made from its own schema and with one thing changed', () => {
        for (const tool of DRAWING_TOOLS) {
            const values = new SchemaValues(schema, mulberry32(17));
            const count = { taken: 0, refused: 0 };
            for (let round = 0; round < 200; round++) {
                const drawing = values.valid({ $ref: `#/$defs/${tool}Drawing` });
                const add = { type: 'drawings', command: { type: 'add', drawing } };
                expect(schemaRefusal(add)).toEqual([]);
                const problem = chartRefusal(add);
                if (problem === null) count.taken++;
                else ruleOf(problem, add);

                const wrong = { type: 'drawings', command: { type: 'add', drawing: values.changed(drawing) } };
                const problems = schemaRefusal(wrong);
                const refusal = chartRefusal(wrong);
                if (problems.length > 0) {
                    if (refusal === null) throw new Error(`Only the schema refuses ${JSON.stringify(wrong)}: ${problems.join('; ')}`);
                    count.refused++;
                } else if (refusal !== null) ruleOf(refusal, wrong);
            }
            expect([tool, count.taken > 100, count.refused > 100]).toEqual([tool, true, true]);
        }
    }, 60_000);

    test('on how many points a polyline has', () => {
        const polyline = everyTool().find(({ tool }) => tool === 'polyline')!;
        const anchorsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ time: index * 60, price: index }));
        for (const [count, taken] of [
            [1, false],
            [2, true],
            [MAX_POLYLINE_ANCHORS, true],
            [MAX_POLYLINE_ANCHORS + 1, false]
        ] as const) {
            const anchors = anchorsOf(count);
            for (const command of [
                { type: 'add', drawing: { ...polyline, anchors } },
                { type: 'update', id: polyline.id, changes: { anchors } }
            ]) {
                const message = { type: 'drawings', command };
                // An update does not say which tool it changes, and some have one anchor.
                const byTool = command.type === 'add' || count > 1;
                expect([count, command.type, schemaRefusal(message).length === 0]).toEqual([count, command.type, byTool ? taken : true]);
                expect([count, command.type, chartRefusal(message) === null]).toEqual([count, command.type, byTool ? taken : true]);
            }
        }
    });

    test('on commands with one thing changed: both refuse a wrong type, an unknown field, a name or a number out of range', () => {
        const count = { both: 0, neither: 0, chartAlone: 0 };
        for (const type of CHART_COMMAND_TYPES) {
            const values = new SchemaValues(schema, mulberry32(23));
            for (let round = 0; round < 1000; round++) {
                const command = values.changed(values.valid({ $ref: `#/$defs/${type}` }));
                const problems = schemaRefusal(command);
                const problem = chartRefusal(command);
                if (problems.length === 0) {
                    if (problem !== null) ruleOf(problem, command);
                    count[problem === null ? 'neither' : 'chartAlone']++;
                } else if (problem !== null) count.both++;
                else if (!takesNothingOff(command))
                    throw new Error(`Only the schema refuses ${JSON.stringify(command)}: ${problems.join('; ')}`);
            }
        }
        expect(count.both).toBeGreaterThan(10_000);
        expect(count.neither).toBeGreaterThan(1000);
    }, 60_000);

    test('on every field: the parsers look for none the schema does not name', () => {
        const unnamed = new Set<string>();
        for (const type of CHART_COMMAND_TYPES) {
            const values = new SchemaValues(schema, mulberry32(5));
            for (let round = 0; round < 300; round++) {
                const command = values.valid({ $ref: `#/$defs/${type}` });
                try {
                    parseChartCommand(watched(command, [schema], type, unnamed));
                } catch {
                    // A command that breaks a rule is read as far as the rule.
                }
            }
        }
        expect([...unnamed].filter((field) => !REFUSED_BY_NAME.test(field))).toEqual([]);
    });

    /** A copy of a value that notes every field asked of it that none of `schemas` names. */
    function watched(value: unknown, schemas: readonly JsonSchema[], path: string, unnamed: Set<string>): unknown {
        if (typeof value !== 'object' || value === null) return value;
        const shapes = schemas.flatMap(shapesOf);
        if (Array.isArray(value))
            return value.map((item: unknown) =>
                watched(
                    item,
                    shapes.flatMap(({ items }) => items ?? []),
                    `${path}[]`,
                    unnamed
                )
            );
        const objects = shapes.filter(({ type }) => type === 'object');
        const open = objects.flatMap(({ additionalProperties }) => (typeof additionalProperties === 'object' ? additionalProperties : []));
        if (open.length === 0 && objects.some(({ additionalProperties }) => additionalProperties === true)) return value;
        const partsOf = (name: string): JsonSchema[] => [...objects.flatMap(({ properties }) => properties?.[name] ?? []), ...open];
        const copy = Object.fromEntries(
            Object.entries(value).map(([name, item]) => [name, watched(item, partsOf(name), `${path}.${name}`, unnamed)])
        );
        return new Proxy(copy, {
            get: (target, name) => {
                if (typeof name === 'string' && name !== 'toJSON' && partsOf(name).length === 0) unnamed.add(`${path}.${name}`);
                return Reflect.get(target, name) as unknown;
            }
        });
    }

    /** The schemas a value may match, with references and choices followed. */
    function shapesOf(part: JsonSchema): JsonSchema[] {
        const found = resolve(schema, part);
        return found.anyOf ? found.anyOf.flatMap(shapesOf) : [found];
    }

    test('on how much a layout holds', () => {
        const { panes, series, levels, batch, studies } = CHART_LAYOUT_LIMITS;
        const many = <T>(count: number, make: (id: string) => T): T[] => Array.from({ length: count }, (_, index) => make(`n${index}`));
        const level = (id: string) => ({ id, value: 1, color: 'ink', style: 'solid' }) as const;
        const sized: [number, (count: number) => unknown][] = [
            [panes, (count) => ({ type: 'replaceLayout', layout: { version: 1, panes: many(count, (id) => paneOf(id)) } })],
            [studies, (count) => ({ type: 'addPane', pane: paneOf('x', ...many(count, (id) => studyOf(id))) })],
            [series, (count) => ({ type: 'addStudy', pane: 'x', study: studyOf('x', { series: many(count, (id) => lineOf(id)) }) })],
            [levels, (count) => ({ type: 'addStudy', pane: 'x', study: studyOf('x', { levels: many(count, level) }) })],
            [batch, (count) => ({ type: 'batch', commands: many(count, (id) => ({ type: 'removeStudy', id })) })]
        ];
        for (const [limit, command] of sized) {
            expect([schemaRefusal(command(limit)), chartRefusal(command(limit))]).toEqual([[], null]);
            expect(schemaRefusal(command(limit + 1))).not.toEqual([]);
            expect(chartRefusal(command(limit + 1))).toContain(`the most is ${limit}`);
        }
    });

    test('but for what the documentation says only the chart checks', () => {
        const study = (changes: Parameters<typeof studyOf>[1]) => ({ type: 'addStudy', pane: 'main', study: studyOf('x', changes) });
        let nested: unknown = 1;
        for (let depth = 0; depth < 20; depth++) nested = [nested];
        const full = (id: string, count: number) => paneOf(id, ...Array.from({ length: count }, (_, index) => studyOf(`${id}${index}`)));
        const only: [unknown, RegExp][] = [
            [study({ params: { text: 'x'.repeat(CHART_LAYOUT_LIMITS.paramsLength) } }), /characters as JSON/],
            [study({ params: { nested } as never }), /nested more than/],
            [{ type: 'replaceLayout', layout: { version: 1, panes: [full('a', 100), full('b', 29)] } }, /more than 128/],
            // 100 characters to a reader, and 200 to JavaScript.
            [{ type: 'removeStudy', id: '\u{1F4C8}'.repeat(100) }, /at most 128 characters, got 200/]
        ];
        for (const [command, problem] of only) {
            expect(schemaRefusal(command)).toEqual([]);
            expect(chartRefusal(command)).toMatch(problem);
        }
    });
});

describe('the schema', () => {
    test('takes the fixtures that use every field and every tool', () => {
        expect(schemaRefusal({ type: 'replaceLayout', layout: everyField })).toEqual([]);
        expect(schemaRefusal({ type: 'drawings', command: { type: 'replaceAll', drawings: everyTool() } })).toEqual([]);
    });

    test('describes every tool there is, with its own number of anchors', () => {
        const drawings = resolve(schema, { $ref: '#/$defs/drawing' }).anyOf!.map((part) => resolve(schema, part).properties!);
        expect(drawings.map(({ tool }) => tool!.enum![0])).toEqual([...DRAWING_TOOLS]);
        for (const { tool, anchors } of drawings) {
            const name = tool!.enum![0] as (typeof DRAWING_TOOLS)[number];
            const count = DRAWING_ANCHOR_COUNTS[name];
            expect([name, anchors!.minItems, anchors!.maxItems]).toEqual([name, count, name === 'polyline' ? MAX_POLYLINE_ANCHORS : count]);
        }
        const drawn = new Set(everyTool().map(({ tool }) => tool));
        expect(DRAWING_TOOLS.filter((tool) => !drawn.has(tool))).toEqual([]);
    });

    test('describes every command, every definition and every field, and refuses unknown fields but where names are free', () => {
        for (const whole of [schema, toolSchema]) {
            const undescribed = everyPart(whole).flatMap(({ properties = {}, $defs = {} }) =>
                Object.entries({ ...properties, ...$defs })
                    .filter(([, part]) => !part.description?.trim())
                    .map(([name]) => name)
            );
            // The conditions of a rule name fields that are described where they belong.
            expect(undescribed.filter((name) => whole === toolSchema || !['titlePlacement', 'axisLabel', 'tag'].includes(name))).toEqual(
                []
            );
            const open = everyPart(whole).filter(({ type, additionalProperties }) => type === 'object' && additionalProperties !== false);
            expect(new Set(open.map(({ description }) => description!.split(',')[0]))).toEqual(
                new Set(['The settings of the indicator', 'The price ranges to hold panes at'])
            );
        }
    });

    test('is a new object each time, sharing nothing, so that a caller may change it', () => {
        const parts = everyPart(schema);
        expect(new Set(parts).size).toBe(parts.length);
        chartCommandSchema().$defs!['study']!.properties!['source']!.enum = ['average'];
        expect(chartCommandSchema()).toEqual(schema);
        expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
    });

    test('covers just the types asked for, with the definitions they need', () => {
        const small = chartCommandSchema(['batch', 'removeStudy', 'undo']);
        expect(Object.keys(small.$defs!).sort()).toEqual(['batch', 'removeStudy', 'undo']);
        const remove = { type: 'removeStudy', id: 'a' };
        expect(schemaProblems(small, { type: 'batch', commands: [remove] })).toEqual([]);
        expect(schemaProblems(small, { type: 'batch', commands: [{ type: 'removePane', id: 'a' }] })).not.toEqual([]);
        expect(schemaProblems(small, { type: 'removePane', id: 'a' })).not.toEqual([]);
        expect(() => chartCommandSchema([])).toThrow('at least one');
        expect(() => chartCommandSchema(['batch', 'undo'])).toThrow('another type of command to hold');
        expect(() => chartCommandToolSchema(['paint' as ChartCommandType])).toThrow('no chart command "paint"');
    });
});

describe('the schema of a tool', () => {
    test('is an object with one field and only the keywords such definitions commonly take', () => {
        expect(Object.keys(toolSchema)).toEqual(['type', 'properties', 'required', 'additionalProperties', '$defs']);
        expect(toolSchema.required).toEqual(['command']);
        const used = new Set(everyPart(toolSchema).flatMap(Object.keys));
        const common = ['$defs', '$ref', 'additionalProperties', 'anyOf', 'description', 'enum', 'items', 'properties', 'required', 'type'];
        const limits = ['exclusiveMinimum', 'maxItems', 'maxLength', 'maximum', 'minItems', 'minLength', 'minimum', 'pattern'];
        expect([...used].filter((keyword) => ![...common, ...limits].includes(keyword))).toEqual([]);
        // Some of them take nothing beside a reference, and nothing but words beside a choice.
        for (const part of everyPart(toolSchema)) {
            if (part.$ref !== undefined) expect(Object.keys(part)).toEqual(['$ref']);
            if (part.anyOf) expect(Object.keys(part).filter((keyword) => keyword !== 'description')).toEqual(['anyOf']);
        }
    });

    test('takes every command the whole schema takes', () => {
        for (const type of CHART_COMMAND_TYPES) {
            const values = new SchemaValues(schema, mulberry32(31));
            for (let round = 0; round < 60; round++) {
                const command = values.valid({ $ref: `#/$defs/${type}` });
                if (schemaRefusal(command).length === 0) expect(schemaProblems(toolSchema, { command })).toEqual([]);
            }
        }
    });
});
