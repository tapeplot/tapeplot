import type { JsonSchema } from '../src/index';

/*
 * A validator for the keywords the library's schemas use, so that the tests need no package for it. It throws for any
 * other keyword, so a schema cannot come to rest on one that is not checked here.
 */

const ANNOTATIONS = ['$schema', '$defs', 'title', 'description'];

const typeOf = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);
const isObject = (value: unknown): value is Record<string, unknown> => typeOf(value) === 'object';

/** What is wrong with a value, by the path of the field; empty for a valid one. `root` holds the definitions. */
export function schemaProblems(root: JsonSchema, value: unknown, schema: JsonSchema = root, path = 'value'): string[] {
    const inside = (part: JsonSchema, item: unknown, at: string): string[] => schemaProblems(root, item, part, at);
    const holds = (part: JsonSchema): boolean => inside(part, value, path).length === 0;
    /** One keyword's check: whether the value keeps to it, or the problems found inside the value. */
    const check = (keyword: keyof JsonSchema): boolean | string[] => {
        switch (keyword) {
            case '$ref':
                return inside(resolve(root, schema), value, path);
            case 'type':
                return schema.type === 'integer' ? Number.isInteger(value) : typeOf(value) === schema.type;
            case 'enum':
                return schema.enum!.some((option) => option === value);
            case 'anyOf':
                return schema.anyOf!.some(holds);
            case 'not':
                return !holds(schema.not!);
            case 'if':
                if (!schema.then) throw new Error('An "if" without a "then" says nothing');
                return !holds(schema.if!) || inside(schema.then, value, path);
            case 'then':
                if (!schema.if) throw new Error('A "then" without an "if" says nothing');
                return true;
            case 'properties':
                return (
                    !isObject(value) ||
                    Object.entries(schema.properties!).flatMap(([name, part]) =>
                        Object.hasOwn(value, name) ? inside(part, value[name], `${path}.${name}`) : []
                    )
                );
            case 'required':
                return !isObject(value) || schema.required!.every((name) => Object.hasOwn(value, name));
            case 'dependentRequired':
                return (
                    !isObject(value) ||
                    Object.entries(schema.dependentRequired!).every(
                        ([name, needs]) => !Object.hasOwn(value, name) || needs.every((need) => Object.hasOwn(value, need))
                    )
                );
            case 'additionalProperties': {
                if (!isObject(value)) return true;
                const others = Object.keys(value).filter((name) => !Object.hasOwn(schema.properties ?? {}, name));
                const rule = schema.additionalProperties!;
                if (typeof rule === 'boolean') return rule || others.length === 0;
                return others.flatMap((name) => inside(rule, value[name], `${path}.${name}`));
            }
            case 'propertyNames':
                return !isObject(value) || Object.keys(value).flatMap((name) => inside(schema.propertyNames!, name, `${path}.${name}`));
            case 'items':
                return !Array.isArray(value) || value.flatMap((item, index) => inside(schema.items!, item, `${path}[${index}]`));
            case 'minItems':
                return !Array.isArray(value) || value.length >= schema.minItems!;
            case 'maxItems':
                return !Array.isArray(value) || value.length <= schema.maxItems!;
            // Lengths are in Unicode characters, as JSON Schema counts them, not in the code units of `length`.
            case 'minLength':
                return typeof value !== 'string' || Array.from(value).length >= schema.minLength!;
            case 'maxLength':
                return typeof value !== 'string' || Array.from(value).length <= schema.maxLength!;
            case 'pattern':
                return typeof value !== 'string' || new RegExp(schema.pattern!, 'u').test(value);
            case 'minimum':
                return typeof value !== 'number' || value >= schema.minimum!;
            case 'exclusiveMinimum':
                return typeof value !== 'number' || value > schema.exclusiveMinimum!;
            case 'maximum':
                return typeof value !== 'number' || value <= schema.maximum!;
            default:
                throw new Error(`The validator does not know the keyword "${keyword}"`);
        }
    };
    return Object.keys(schema)
        .filter((keyword) => !ANNOTATIONS.includes(keyword))
        .flatMap((keyword) => {
            const result = check(keyword as keyof JsonSchema);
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
