/**
 * The parts JSON Schemas are made of here. Everything is a function, so that a bundle whose app asks for no schema
 * holds none of it, and every call makes new objects, so that a caller may change the schema it was given.
 */

/**
 * A JSON Schema (draft 2020-12), with the keywords this library writes. It is a type alias with fields that can be
 * changed, so it fits the looser schema types other libraries ask for.
 */
export type JsonSchema = {
    $schema?: string;
    $ref?: string;
    $defs?: { [name: string]: JsonSchema };
    title?: string;
    description?: string;
    type?: 'array' | 'boolean' | 'integer' | 'null' | 'number' | 'object' | 'string';
    enum?: (boolean | number | string)[];
    anyOf?: JsonSchema[];
    not?: JsonSchema;
    if?: JsonSchema;
    then?: JsonSchema;
    properties?: { [name: string]: JsonSchema };
    required?: string[];
    additionalProperties?: boolean | JsonSchema;
    propertyNames?: JsonSchema;
    dependentRequired?: { [name: string]: string[] };
    items?: JsonSchema;
    minItems?: number;
    maxItems?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    minimum?: number;
    exclusiveMinimum?: number;
    maximum?: number;
};

/** A field an object may leave out. */
interface OptionalField {
    readonly optional: JsonSchema;
}

/**
 * A schema for every field of `T`, marked optional exactly where the field is. Naming the type an object is parsed to
 * makes a field with no schema, or one whose need for a value changed, an error of the type check.
 */
export type FieldSchemas<T> = { readonly [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? OptionalField : JsonSchema };

/** The fields of any object, once they have been checked against its type. */
export type AnyFields = Readonly<Record<string, JsonSchema | OptionalField>>;

type NumberLimits = Pick<JsonSchema, 'exclusiveMinimum' | 'maximum' | 'minimum'>;
type ListLimits = Pick<JsonSchema, 'maxItems' | 'minItems'>;

export const optional = (schema: JsonSchema): OptionalField => ({ optional: schema });

const isOptional = (field: JsonSchema | OptionalField): field is OptionalField => 'optional' in field;

/** One fixed value. Written as an `enum`, which more readers of schemas know than `const`. */
export const literal = (value: number | string, description: string): JsonSchema => ({
    description,
    type: typeof value === 'string' ? 'string' : 'integer',
    enum: [value]
});

export const oneOf = (values: readonly string[], description: string): JsonSchema => ({ description, type: 'string', enum: [...values] });

/** Text that is not blank, as `JsonFields.string` reads it. */
export const text = (description: string, maxLength: number): JsonSchema => ({ description, type: 'string', pattern: '\\S', maxLength });

/** Refuses one name, `__proto__`, which would set an object's prototype instead of a field of it. */
export const notProto = (prefix = ''): JsonSchema => ({ not: { enum: [`${prefix}__proto__`] } });

export const number = (description: string, limits: NumberLimits = {}): JsonSchema => ({ description, type: 'number', ...limits });

export const wholeNumber = (description: string, limits: NumberLimits = {}): JsonSchema => ({ description, type: 'integer', ...limits });

export const flag = (description: string): JsonSchema => ({ description, type: 'boolean' });

export const list = (description: string, items: JsonSchema, limits: ListLimits = {}): JsonSchema => ({
    description,
    type: 'array',
    items,
    ...limits
});

export const anyOf = (description: string, options: JsonSchema[]): JsonSchema => ({ description, anyOf: options });

export const nothing = (description: string): JsonSchema => ({ description, type: 'null' });

/** A reference with no words of its own, as an item of `anyOf` or of a list. */
export const ref = (name: string): JsonSchema => ({ $ref: `#/$defs/${name}` });

/** A field that is one of the definitions. The reference is wrapped, since some readers allow nothing beside a `$ref`. */
export const refTo = (name: string, description: string): JsonSchema => anyOf(description, [ref(name)]);

function closedObject(description: string, fields: AnyFields, rules: JsonSchema): JsonSchema {
    const entries = Object.entries(fields);
    const required = entries.flatMap(([name, field]) => (isOptional(field) ? [] : [name]));
    return {
        description,
        type: 'object',
        properties: Object.fromEntries(entries.map(([name, field]) => [name, isOptional(field) ? field.optional : field])),
        ...(required.length > 0 && { required }),
        additionalProperties: false,
        ...rules
    };
}

/** A rule for an object: when it has `field` (with `value`, if one is given), its field `needs` must be there and true. */
export const needsTrue = (field: string, needs: string, value?: string): JsonSchema => ({
    if: { ...(value !== undefined && { properties: { [field]: { enum: [value] } } }), required: [field] },
    then: { properties: { [needs]: { enum: [true] } }, required: [needs] }
});

/** An object with the fields of `T` and no others. `rules` ties fields to each other, which `description` must also say in words. */
export const closed = <T>(description: string, fields: FieldSchemas<T>, rules: JsonSchema = {}): JsonSchema =>
    closedObject(description, fields as AnyFields, rules);

/** What an update may give for a field: its value, or null to take an optional one off. */
function changedValue(field: JsonSchema | OptionalField): JsonSchema {
    if (!isOptional(field)) return field;
    const { description, ...schema } = field.optional;
    return anyOf(`${description} Null takes it off.`, [...(schema.anyOf ?? [schema]), { type: 'null' }]);
}

/**
 * The fields an update may change, every one of them optional. An update does not say which of several `variants` (the
 * kinds of a series, the tools of a drawing) it changes, so a field may be whatever any of them takes.
 */
export function changesOf(description: string, variants: readonly AnyFields[], fixed: readonly string[] = []): JsonSchema {
    const byName = new Map<string, Map<string, JsonSchema>>();
    for (const variant of variants) {
        for (const [name, field] of Object.entries(variant)) {
            if (fixed.includes(name)) continue;
            const schema = changedValue(field);
            const different = byName.get(name) ?? new Map<string, JsonSchema>();
            byName.set(name, different.set(JSON.stringify(schema), schema));
        }
    }
    const fields = [...byName].map(([name, different]) => {
        const [first, ...others] = [...different.values()];
        if (!first) throw new Error(`The field ${name} has no schema`);
        const schema = others.length === 0 ? first : anyOf('What it takes depends on what is changed: one of these.', [first, ...others]);
        return [name, optional(schema)] as const;
    });
    return closedObject(description, Object.fromEntries(fields), {});
}

/** Every schema directly inside one, not counting its definitions. */
function parts(schema: JsonSchema): JsonSchema[] {
    const { properties = {}, anyOf: options = [], items, additionalProperties, propertyNames, not, if: when, then } = schema;
    const single = [items, propertyNames, not, when, then, typeof additionalProperties === 'object' ? additionalProperties : undefined];
    return [...Object.values(properties), ...options, ...single.filter((part) => part !== undefined)];
}

/** The definitions a schema refers to, directly or through another, and no others. */
export function definitionsOf(schema: JsonSchema, definitions: Readonly<Record<string, JsonSchema>>): Record<string, JsonSchema> {
    const used: Record<string, JsonSchema> = {};
    const visit = (part: JsonSchema): void => {
        const name = part.$ref?.slice('#/$defs/'.length);
        if (name !== undefined && !Object.hasOwn(used, name)) {
            const definition = definitions[name];
            if (!definition) throw new Error(`No schema is defined as ${name}`);
            used[name] = definition;
            visit(definition);
        }
        parts(part).forEach(visit);
    };
    visit(schema);
    return used;
}

/**
 * The schema without the keywords that tie fields to each other or refuse a name, which formats of tool definitions
 * often do not take. What is left allows a little more, never less.
 */
export function withoutRules(schema: JsonSchema): JsonSchema {
    const { not: _not, if: _if, then: _then, dependentRequired: _dependentRequired, propertyNames: _propertyNames, ...rest } = schema;
    const { properties, anyOf: options, items, additionalProperties } = rest;
    return {
        ...rest,
        ...(properties && {
            properties: Object.fromEntries(Object.entries(properties).map(([name, field]) => [name, withoutRules(field)]))
        }),
        ...(options && { anyOf: options.map(withoutRules) }),
        ...(items && { items: withoutRules(items) }),
        ...(typeof additionalProperties === 'object' && { additionalProperties: withoutRules(additionalProperties) })
    };
}
