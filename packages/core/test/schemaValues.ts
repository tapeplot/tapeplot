import type { JsonSchema } from '../src/index';
import { HEX_COLOR } from '../src/drawingDocument';
import { resolve } from './jsonSchemaValidator';

/* Random values made from a JSON Schema: ones it takes, and small changes to them that it may not. */

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Pairs of numbers a chart needs in ascending order, which the schema only says in words. */
const ASCENDING = [
    ['min', 'max'],
    ['top', 'bottom'],
    ['from', 'to']
] as const;

export class SchemaValues {
    #names = 0;

    constructor(
        readonly root: JsonSchema,
        readonly random: () => number
    ) {}

    pick<T>(items: readonly T[]): T {
        if (items.length === 0) throw new Error('There is nothing to pick from');
        return items[Math.floor(this.random() * items.length)]!;
    }

    /** A value the schema takes but for the rules between its fields, most of which are kept too. */
    valid(schema: JsonSchema = this.root): unknown {
        if (schema.$ref !== undefined) return this.valid(resolve(this.root, schema));
        if (schema.anyOf) return this.valid(this.pick(schema.anyOf));
        if (schema.enum) return this.pick(schema.enum);
        switch (schema.type) {
            case 'null':
                return null;
            case 'boolean':
                return this.random() < 0.7;
            case 'string':
                return this.#text(schema);
            case 'number':
            case 'integer':
                return this.#number(schema);
            case 'array':
                return this.#list(schema);
            case 'object':
                return this.#object(schema);
            default:
                throw new Error(`Nothing can be made for ${JSON.stringify(schema)}`);
        }
    }

    #text({ pattern, maxLength }: JsonSchema): string {
        const name = `n${this.#names++}`;
        if (pattern === HEX_COLOR.source)
            return `#${Math.floor(this.random() * 0x1000000)
                .toString(16)
                .padStart(6, '0')}`;
        const prefix = pattern?.startsWith('^pane:') ? 'pane:' : '';
        if (!prefix && pattern !== undefined && pattern !== '\\S') throw new Error(`No text is known for the pattern ${pattern}`);
        const text = `${prefix}${this.pick(['', '', ' ', '\n', 'é '])}${name}`;
        return maxLength !== undefined && this.random() < 0.1 ? text.padEnd(maxLength, 'x') : text;
    }

    #number({ type, minimum, exclusiveMinimum, maximum }: JsonSchema): number {
        const least = minimum ?? exclusiveMinimum ?? -1000;
        const most = maximum ?? least + 2000;
        const whole = type === 'integer';
        const among = [least, most, 0, 1, 2, 60, 0.5, 1e-9, least + (most - least) * this.random()].map((value) =>
            whole ? Math.round(value) : value
        );
        return this.pick(among.filter((value) => value >= least && value <= most && value !== exclusiveMinimum));
    }

    #list({ items, minItems = 0, maxItems = Infinity }: JsonSchema): unknown[] {
        if (!items) throw new Error('A list with no schema for its items');
        const count = Math.min(maxItems, minItems + Math.floor(this.random() * 3));
        const list = Array.from({ length: count }, () => this.valid(items));
        // A position, the one list of three points with a rule: its stop and target share a time, either side of the entry.
        if (count === 3 && list.every((item) => isFields(item) && 'price' in item) && this.random() < 0.9) {
            const [entry, stop, target] = list as [Fields, Fields, Fields];
            Object.assign(entry, { price: 0 });
            Object.assign(stop, { price: -1 });
            Object.assign(target, { price: 1, time: stop['time'] });
        }
        return list;
    }

    #object({ properties = {}, required = [], additionalProperties }: JsonSchema): Fields {
        const names = Object.keys(properties).filter((name) => required.includes(name) || this.random() < 0.4);
        const fields: Fields = Object.fromEntries(names.map((name) => [name, this.valid(properties[name])]));
        if (typeof additionalProperties === 'object')
            for (const name of ['main', '', 'a b']) fields[name] = this.valid(additionalProperties);
        if (additionalProperties === true) Object.assign(fields, { length: 20, on: ['close', null, { deep: true }] });
        if (this.random() < 0.95) this.#keepRules(fields);
        return fields;
    }

    #keepRules(fields: Fields): void {
        for (const [low, high] of ASCENDING) {
            const [a, b] = [fields[low], fields[high]];
            if (typeof a !== 'number' || typeof b !== 'number') continue;
            fields[low] = a === b ? 0 : Math.min(a, b);
            fields[high] = a === b ? 1 : Math.max(a, b);
        }
        if (typeof fields['above'] === 'number' && typeof fields['below'] === 'number') Object.assign(fields, { above: 0.25, below: 0.5 });
    }

    /** A copy of a value with one thing in it changed, at any depth: a value swapped, a field left out or one added. */
    changed(value: unknown): unknown {
        const copy: unknown = structuredClone(value);
        const places = placesIn(copy);
        const { holder, key } = this.pick(places);
        const act = this.random();
        if (act < 0.25 && !Array.isArray(holder)) delete holder[key as string];
        else if (act < 0.4 && isFields(holder)) holder['extra'] = this.pick([1, null, 'x']);
        else if (act < 0.5 && Array.isArray(holder)) holder.push(structuredClone(holder[key as number]));
        else (holder as Fields)[key] = structuredClone(this.pick(WRONG));
        return copy;
    }
}

/** Values that are wrong for most fields: other types, and names and numbers just past what some field takes. */
const WRONG: readonly unknown[] = [
    null,
    true,
    0,
    -1,
    0.5,
    1.0000001,
    5,
    12,
    13,
    100,
    100.0001,
    1e6,
    1_000_001,
    1e100,
    1.01e100,
    -1.01e100,
    '',
    ' ',
    'crayon',
    'auto',
    'price',
    'pane:',
    'pane:__proto__',
    '__proto__',
    '#12345',
    '#12345G',
    'x'.repeat(128),
    'x'.repeat(129),
    'x'.repeat(201),
    'x'.repeat(2001),
    [],
    {}
];

/** Every place in a value: each field of each object and each item of each list. */
function placesIn(value: unknown): { holder: Fields | unknown[]; key: number | string }[] {
    if (typeof value !== 'object' || value === null) return [];
    const holder = value as Fields | unknown[];
    const keys = Array.isArray(holder) ? [...holder.keys()] : Object.keys(holder);
    return keys.flatMap((key) => [{ holder, key }, ...placesIn((holder as Fields)[key])]);
}
