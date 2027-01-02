import {
  entryKey,
  type Operation,
  type OperationParam,
  type ResolvedSecurityScheme,
} from "../spec/operations.js";
import { hashRequest } from "../collection/hash.js";
import { toBrunoUrl } from "../collection/naming.js";
import {
  declaredExample,
  exampleFromSchema,
  isPlainObject,
  omitReadOnly,
  propertiesOfSchema,
  toBodyText,
} from "./example-body.js";
import { responseExamples } from "./response-examples.js";
import type {
  Auth,
  HttpRequest,
  HttpRequestBody,
  HttpRequestExample,
  HttpRequestHeader,
  HttpRequestParam,
  SyncStateOperationEntry,
} from "../collection/types.js";

export type SyncMode = "normal" | "overwrite";

type PreviousState = Pick<SyncStateOperationEntry, "entries" | "examples" | "disabled">;

/**
 * Encodes the generated/seeded/user-owned field rules from CONTEXT.md in one place so
 * creation and update never fork. `seq` is only used on creation — an update always
 * preserves the existing file's `info.seq` (CONTEXT.md "Seeded field").
 */
export function reconcileRequest(
  op: Operation,
  existing: HttpRequest | null,
  mode: SyncMode,
  seq: number,
  previous: PreviousState = {},
): HttpRequest {
  return existing === null ? createRequest(op, seq) : updateRequest(op, existing, mode, seq, previous);
}

/** Keys of the params and headers the spec declares for an operation. */
export function specEntryKeys(op: Operation): string[] {
  return [...op.params, ...op.headers].map((p) => entryKey(p.location, p.name));
}

/**
 * Of the entries in `request`, the optional ones that are disabled because sync made them
 * so: added by this sync, or recorded at the last one and not enabled since.
 */
export function syncDisabledKeys(
  op: Operation,
  request: HttpRequest,
  existing: HttpRequest | null,
  mode: SyncMode,
  previous: PreviousState,
): string[] {
  const existed = new Set(mode === "overwrite" ? [] : entryStates(existing).map(([key]) => key));
  const recorded = new Set(previous.disabled);
  const disabled = new Set(entryStates(request).flatMap(([key, off]) => (off ? [key] : [])));

  return [...op.params, ...op.headers]
    .filter((p) => !p.required)
    .map((p) => entryKey(p.location, p.name))
    .filter((key) => disabled.has(key) && (!existed.has(key) || recorded.has(key)));
}

/** Names of the required params and headers that `request` has disabled. */
export function disabledRequired(op: Operation, request: HttpRequest): string[] {
  const disabled = new Set(entryStates(request).flatMap(([key, off]) => (off ? [key] : [])));
  return [...op.params, ...op.headers]
    .filter((p) => p.required && disabled.has(entryKey(p.location, p.name)))
    .map((p) => p.name);
}

function entryStates(request: HttpRequest | null): [string, boolean][] {
  return [
    ...(request?.http?.params ?? []).map((p): [string, boolean] => [entryKey(p.type, p.name), !!p.disabled]),
    ...(request?.http?.headers ?? []).map((h): [string, boolean] => [
      entryKey("header", h.name),
      !!h.disabled,
    ]),
  ];
}

/** A deprecated operation is tagged, so Bruno can filter on it. */
function requestTags(op: Operation): string[] {
  return op.deprecated ? [...new Set([...op.tags, "deprecated"])] : op.tags;
}

function createRequest(op: Operation, seq: number): HttpRequest {
  const auth = seedAuth(op.securityScheme);
  const body = seedBody(op);
  const tags = requestTags(op);

  const request: HttpRequest = {
    info: {
      name: op.summary?.trim() || op.operationId,
      type: "http",
      seq,
      ...(tags.length > 0 ? { tags } : {}),
    },
    http: {
      method: op.method,
      url: toBrunoUrl(op.path),
      ...(op.headers.length > 0 ? { headers: op.headers.map(toHeaderEntry) } : {}),
      ...(op.params.length > 0 ? { params: op.params.map(toParamEntry) } : {}),
      ...(auth ? { auth } : {}),
      ...(body ? { body } : {}),
    },
  };

  const examples = responseExamples(op);
  if (examples.length > 0) request.examples = examples;

  if (op.description) request.docs = op.description;
  return request;
}

/**
 * Normal mode regenerates `info.name`, `info.tags`, `http.method`, `http.url`, and each
 * spec-matched `http.params`/`http.headers` entry — the fields CONTEXT.md marks
 * generated. Everything else (`info.seq`, `http.auth`, `http.body`, unmatched
 * (user-added) param/header entries, `runtime`, `settings`, `docs`, and any custom
 * keys the user added) is carried over verbatim via object spread, so it round-trips
 * byte-for-byte when nothing changed.
 *
 * Overwrite mode (CONTEXT.md "Overwrite mode") suspends all of that: `info.seq` is
 * reassigned, `http.auth`/`http.body` are reseeded from the spec, and
 * `http.params`/`http.headers` are replaced wholesale instead of per-entry diffed — the
 * spec wins everywhere, unconditionally, including wiping a user-added header.
 */
function updateRequest(
  op: Operation,
  existing: HttpRequest,
  mode: SyncMode,
  seq: number,
  previous: PreviousState,
): HttpRequest {
  const info = { ...existing.info, name: op.summary?.trim() || op.operationId, type: "http" as const };
  const tags = requestTags(op);
  if (tags.length > 0) {
    info.tags = tags;
  } else {
    delete info.tags;
  }
  if (mode === "overwrite") info.seq = seq;

  const headers =
    mode === "overwrite"
      ? op.headers.map(toHeaderEntry)
      : reconcileEntries(existing.http?.headers, op.headers, toHeaderEntry, () => "header", previous);
  const params =
    mode === "overwrite"
      ? op.params.map(toParamEntry)
      : reconcileEntries(existing.http?.params, op.params, toParamEntry, (p) => p.type, previous);

  const http = { ...existing.http, method: op.method, url: toBrunoUrl(op.path) };
  if (headers.length > 0) http.headers = headers;
  else delete http.headers;
  if (params.length > 0) http.params = params;
  else delete http.params;

  if (mode === "overwrite") {
    const auth = seedAuth(op.securityScheme);
    if (auth) http.auth = auth;
    else delete http.auth;

    const body = seedBody(op);
    if (body) http.body = body;
    else delete http.body;
  }

  const examples =
    mode === "overwrite"
      ? responseExamples(op)
      : reconcileExamples(existing.examples, responseExamples(op), new Set(previous.examples));

  const request: HttpRequest = { ...existing, info, http };
  if (examples.length > 0) request.examples = examples;
  else delete request.examples;
  return request;
}

/**
 * Per-entry diff for `http.params`/`http.headers` (CONTEXT.md "Param/header entry"):
 * an existing entry the spec declares is regenerated in place, keeping its value and any
 * key the spec does not drive, such as `disabled`; one the spec declared before and no
 * longer does is removed; any other (user-added) is kept verbatim; a spec param/header
 * with no existing entry is appended.
 */
function reconcileEntries<
  T extends { name: string; value: string; description?: unknown; disabled?: boolean },
>(
  existingEntries: T[] | undefined,
  specEntries: OperationParam[],
  toEntry: (p: OperationParam) => T,
  locationOf: (entry: T) => string,
  previous: PreviousState,
): T[] {
  const previousEntries = new Set(previous.entries);
  const syncDisabled = new Set(previous.disabled);
  const keyOf = (entry: T) => entryKey(locationOf(entry), entry.name);
  const specByKey = new Map(specEntries.map((p) => [entryKey(p.location, p.name), p]));
  const existingKeys = new Set((existingEntries ?? []).map(keyOf));
  const seen = new Set<string>();

  const result = (existingEntries ?? []).flatMap((entry) => {
    const key = keyOf(entry);
    const specParam = specByKey.get(key);
    if (!specParam) return previousEntries.has(key) ? [] : [entry];

    // Only an exact copy is dropped: a repeated query param with its own value is deliberate.
    const copy = hashRequest(entry);
    if (seen.has(copy)) return [];
    seen.add(copy);

    const generated = toEntry(specParam);
    delete generated.disabled;
    const merged = { ...entry, ...generated, value: entry.value };
    if (specParam.required && syncDisabled.has(key)) delete merged.disabled;
    // The spec drives the description, so one it no longer has must not linger.
    if (!specParam.description) delete merged.description;
    return [merged];
  });

  for (const [key, specParam] of specByKey) {
    if (!existingKeys.has(key)) {
      result.push(toEntry(specParam));
    }
  }

  return result;
}

/**
 * The spec owns the examples bearing its names, including those it had at the last sync and
 * no longer has. Any other was saved by the user.
 */
function reconcileExamples(
  existing: HttpRequestExample[] | undefined,
  generated: HttpRequestExample[],
  previousNames: Set<string>,
): HttpRequestExample[] {
  const byName = new Map(generated.map((example) => [example.name, example]));
  const existingNames = new Set((existing ?? []).map((example) => example.name));

  return [
    ...(existing ?? []).flatMap((example) => {
      const replacement = byName.get(example.name);
      if (replacement) return [replacement];
      return previousNames.has(example.name ?? "") ? [] : [example];
    }),
    ...generated.filter((example) => !existingNames.has(example.name)),
  ];
}

function toParamEntry(param: Operation["params"][number]): HttpRequestParam {
  return {
    name: param.name,
    value: seedParamValue(param),
    type: param.location === "path" ? "path" : "query",
    ...(param.description ? { description: param.description } : {}),
    ...disabledIfOptional(param),
  };
}

function toHeaderEntry(param: Operation["params"][number]): HttpRequestHeader {
  return {
    name: param.name,
    value: seedParamValue(param),
    ...(param.description ? { description: param.description } : {}),
    ...disabledIfOptional(param),
  };
}

/** An optional entry would otherwise be sent empty. A path param is always part of the URL. */
function disabledIfOptional(param: OperationParam): { disabled?: true } {
  return param.required || param.location === "path" ? {} : { disabled: true };
}

/** Only a declared value is used: a type placeholder would be sent as a real one. */
function seedParamValue(param: OperationParam): string {
  const schema = param.schema as { items?: unknown } | undefined;
  return toFieldValue(declaredExample(param) ?? declaredExample(schema) ?? declaredExample(schema?.items));
}

/** Best-effort `http.auth` default from the operation's security scheme (seeded once). */
function seedAuth(scheme: ResolvedSecurityScheme | undefined): Auth | undefined {
  if (!scheme) return undefined;

  // OpenCollection places an API key in a header or the query only, so a cookie key stays unseeded.
  if (scheme.type === "apiKey" && scheme.paramName && scheme.location !== "cookie") {
    return {
      type: "apikey",
      key: scheme.paramName,
      // The name comes from the spec: `process.env.X` would read the user's environment.
      value: `{{${scheme.paramName.replace(/[^\w-]/g, "_")}}}`,
      placement: scheme.location === "query" ? "query" : "header",
    };
  }

  if (scheme.type === "http" && scheme.location === "bearer") {
    return { type: "bearer", token: "{{bearerToken}}" };
  }

  if (scheme.type === "http" && scheme.location === "basic") {
    return { type: "basic", username: "{{username}}", password: "{{password}}" };
  }

  // oauth2/openIdConnect/digest/etc. are too configuration-heavy to default sensibly.
  return undefined;
}

const TEXTUAL_TYPE = /^text\/|json|xml/i;
const JSON_CONTENT_TYPE = /json/i;
const URLENCODED_CONTENT_TYPE = /^application\/x-www-form-urlencoded/i;
const MULTIPART_CONTENT_TYPE = /^multipart\/form-data/i;

/** Best-effort example `http.body` from the request's examples or schema (seeded once). */
function seedBody(op: Operation): HttpRequestBody | undefined {
  const { requestBodySchema: schema, requestBodyContentType: contentType } = op;
  if (!contentType) return undefined;
  const example = declaredExample(op.requestBodyMediaType);
  if (!schema && example === undefined) return undefined;

  if (JSON_CONTENT_TYPE.test(contentType)) {
    const data = example === undefined ? exampleFromSchema(schema) : omitReadOnly(example, schema);
    return { type: "json", data: toBodyText(data) };
  }

  // A string or array example says nothing about the fields, so the schema decides.
  const declared = [example, declaredExample(schema)].find(isPlainObject) ?? {};
  const values = omitReadOnly(declared, schema) as Record<string, unknown>;
  const properties = propertiesOfSchema(schema);
  const fields = Object.keys({ ...properties, ...values }).map((name) => {
    const property = properties[name] ?? {};
    const { description } = property as { description?: string };
    const value = toFieldValue(name in values ? values[name] : exampleFromSchema(property));
    return { name, property, value, ...(description ? { description } : {}) };
  });
  if (fields.length === 0) return undefined;

  if (URLENCODED_CONTENT_TYPE.test(contentType)) {
    return {
      type: "form-urlencoded",
      data: fields.map(({ name, value, description }) => ({
        name,
        value,
        ...(description ? { description } : {}),
      })),
    };
  }

  if (MULTIPART_CONTENT_TYPE.test(contentType)) {
    return {
      type: "multipart-form",
      data: fields.map(({ property, name, value, ...rest }) =>
        isFileSchema(property)
          ? { name, type: "file" as const, value: [], ...rest }
          : { name, type: "text" as const, value, ...rest },
      ),
    };
  }

  return undefined;
}

/** A param or form field is a string, and an array one is filled with a single item. */
function toFieldValue(example: unknown): string {
  const value: unknown = Array.isArray(example) ? example[0] : example;
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** OpenAPI 3.0 marks a file with `format: binary`, 3.1 with `contentMediaType`. */
function isFileSchema(schema: unknown): boolean {
  const s = schema as {
    type?: unknown;
    format?: unknown;
    contentMediaType?: unknown;
    contentEncoding?: unknown;
    items?: unknown;
  };
  // 3.1 lists the types of a nullable schema.
  if ([s.type].flat().includes("array")) return isFileSchema(s.items ?? {});
  if (s.format === "binary") return true;
  // Encoded or textual content is typed in as a string.
  return (
    typeof s.contentMediaType === "string" && !s.contentEncoding && !TEXTUAL_TYPE.test(s.contentMediaType)
  );
}
