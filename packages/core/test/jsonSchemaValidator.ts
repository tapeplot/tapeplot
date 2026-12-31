import type { JsonSchema } from '../src/index';

/*
 * A validator for the keywords the library's schemas use, so that the tests need no package for it. It throws for any
 * other keyword, so a schema cannot come to rest on one that is not checked here.
 */

const ANNOTATIONS = ['$schema', '$defs', 'title', 'description'];

const typeOf = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);
const isObject = (value: unknown): value is Record<string, unknown> => typeOf(value) === 'object';

interface KeywordContext {
    root: JsonSchema;
    schema: JsonSchema;
    value: unknown;
    path: string;
    inside: (part: JsonSchema, item: unknown, at: string) => string[];
    holds: (part: JsonSchema) => boolean;
}

type KeywordChecker = (ctx: KeywordContext) => boolean | string[];

const KEYWORD_CHECKS: Record<string, KeywordChecker> = {
    $ref: ({ root, schema, value, path, inside }) => inside(resolve(root, schema), value, path),
    type: ({ schema, value }) => (schema.type === 'integer' ? Number.isInteger(value) : typeOf(value) === schema.type),
    enum: ({ schema, value }) => schema.enum!.some((option) => option === value),
    anyOf: ({ schema, holds }) => schema.anyOf!.some(holds),
    not: ({ schema, holds }) => !holds(schema.not!),
    if: ({ schema, value, path, holds, inside }) => {
        if (!schema.then) throw new Error('An "if" without a "then" says nothing');
        return !holds(schema.if!) || inside(schema.then, value, path);
    },
    then: ({ schema }) => {
        if (!schema.if) throw new Error('A "then" without an "if" says nothing');
        return true;
    },
    properties: ({ schema, value, path, inside }) =>
        !isObject(value) ||
        Object.entries(schema.properties!).flatMap(([name, part]) =>
            Object.hasOwn(value, name) ? inside(part, value[name], `${path}.${name}`) : []
        ),
    required: ({ schema, value }) => !isObject(value) || schema.required!.every((name) => Object.hasOwn(value, name)),
    dependentRequired: ({ schema, value }) =>
        !isObject(value) ||
        Object.entries(schema.dependentRequired!).every(
            ([name, needs]) => !Object.hasOwn(value, name) || needs.every((need) => Object.hasOwn(value, need))
        ),
    additionalProperties: ({ schema, value, path, inside }) => {
        if (!isObject(value)) return true;
        const others = Object.keys(value).filter((name) => !Object.hasOwn(schema.properties ?? {}, name));
        const rule = schema.additionalProperties!;
        if (typeof rule === 'boolean') return rule || others.length === 0;
        return others.flatMap((name) => inside(rule, value[name], `${path}.${name}`));
    },
    propertyNames: ({ schema, value, path, inside }) =>
        !isObject(value) || Object.keys(value).flatMap((name) => inside(schema.propertyNames!, name, `${path}.${name}`)),
    items: ({ schema, value, path, inside }) =>
        !Array.isArray(value) || value.flatMap((item, index) => inside(schema.items!, item, `${path}[${index}]`)),
    minItems: ({ schema, value }) => !Array.isArray(value) || value.length >= schema.minItems!,
    maxItems: ({ schema, value }) => !Array.isArray(value) || value.length <= schema.maxItems!,
    minLength: ({ schema, value }) => typeof value !== 'string' || Array.from(value).length >= schema.minLength!,
    maxLength: ({ schema, value }) => typeof value !== 'string' || Array.from(value).length <= schema.maxLength!,
    pattern: ({ schema, value }) => typeof value !== 'string' || new RegExp(schema.pattern!, 'u').test(value),
    minimum: ({ schema, value }) => typeof value !== 'number' || value >= schema.minimum!,
    exclusiveMinimum: ({ schema, value }) => typeof value !== 'number' || value > schema.exclusiveMinimum!,
    maximum: ({ schema, value }) => typeof value !== 'number' || value <= schema.maximum!
};

/** What is wrong with a value, by the path of the field; empty for a valid one. `root` holds the definitions. */
export function schemaProblems(root: JsonSchema, value: unknown, schema: JsonSchema = root, path = 'value'): string[] {
    const inside = (part: JsonSchema, item: unknown, at: string): string[] => schemaProblems(root, item, part, at);
    const holds = (part: JsonSchema): boolean => inside(part, value, path).length === 0;
    const ctx: KeywordContext = { root, schema, value, path, inside, holds };
    return Object.keys(schema)
        .filter((keyword) => !ANNOTATIONS.includes(keyword))
        .flatMap((keyword) => {
            const checker = KEYWORD_CHECKS[keyword];
            if (!checker) throw new Error(`The validator does not know the keyword "${keyword}"`);
            const result = checker(ctx);
            if (Array.isArray(result)) return result;
            return result ? [] : [`${path} breaks "${keyword}"`];
        });
}

/** The schema a `$ref` names, or the schema itself. */
export function resolve(root: JsonSchema, schema: JsonSchema): JsonSchema {
    if (schema.$ref === undefined) return schema;
    const found = root.$defs?.[schema.$ref.replace('#/$defs/', '')];
    if (!found) throw new Error(`${schema.$ref} names nothing`);
    return found;
}
