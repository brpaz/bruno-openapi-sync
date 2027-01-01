/** Best-effort placeholder generator for seeding an initial request body from a schema. */
export function exampleFromSchema(schema: unknown, depth = 0): unknown {
  if (!schema || typeof schema !== "object" || depth > 6) return null;
  const s = schema as Record<string, unknown>;

  const declared = declaredExample(s);
  if (declared !== undefined) return declared;

  if (Array.isArray(s.allOf)) {
    const { allOf, ...own } = s;
    const parts = [...allOf, own].map((part) => exampleFromSchema(part, depth + 1)).filter((v) => v !== null);
    return parts.every(isPlainObject) && parts.length > 0 ? Object.assign({}, ...parts) : (parts[0] ?? null);
  }
  const variants = s.oneOf ?? s.anyOf;
  if (Array.isArray(variants) && variants.length > 0) return exampleFromSchema(variants[0], depth + 1);

  switch (s.type) {
    case "object": {
      const result: Record<string, unknown> = {};
      const properties = (s.properties ?? {}) as Record<string, unknown>;
      for (const [key, propSchema] of Object.entries(properties)) {
        result[key] = exampleFromSchema(propSchema, depth + 1);
      }
      return result;
    }
    case "array":
      return [exampleFromSchema(s.items, depth + 1)];
    case "string":
      return "";
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    default:
      return s.properties ? exampleFromSchema({ ...s, type: "object" }, depth) : null;
  }
}

/**
 * The value a schema, parameter or media type declares for itself, if any. `examples` is a
 * list on a 3.1 schema, and a map of Example Objects on a parameter or media type.
 */
export function declaredExample(source: unknown): unknown {
  if (!isPlainObject(source)) return undefined;
  if ("example" in source) return source.example;

  const { examples } = source;
  if (Array.isArray(examples) && examples.length > 0) return examples[0];
  if (isPlainObject(examples)) {
    const named = Object.values(examples).find((e) => isPlainObject(e) && "value" in e);
    if (isPlainObject(named)) return named.value;
  }

  if ("default" in source) return source.default;
  return Array.isArray(source.enum) ? source.enum[0] : undefined;
}

/** The properties of an object schema, including those its composed schemas declare. */
export function propertiesOfSchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (!isPlainObject(schema) || depth > 6) return {};

  const variants = schema.oneOf ?? schema.anyOf;
  const parts = [
    ...(Array.isArray(schema.allOf) ? schema.allOf : []),
    ...(Array.isArray(variants) ? variants.slice(0, 1) : []),
  ];
  return Object.assign(
    {},
    ...parts.map((part) => propertiesOfSchema(part, depth + 1)),
    schema.properties ?? {},
  );
}

/** A string of JSON is already the body text. Anything else is serialized. */
export function toBodyText(example: unknown): string {
  if (typeof example === "string") {
    try {
      JSON.parse(example);
      return example;
    } catch {
      // not JSON: the string itself is the value
    }
  }
  return JSON.stringify(example, null, 2);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
