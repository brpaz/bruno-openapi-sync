import type { Operation, OperationParam, ResolvedSecurityScheme } from "../spec/operations.js";
import { toBrunoUrl } from "../collection/naming.js";
import { declaredExample, exampleFromSchema, propertiesOfSchema, toBodyText } from "./example-body.js";
import { responseExamples } from "./response-examples.js";
import type {
  Auth,
  HttpRequest,
  HttpRequestBody,
  HttpRequestExample,
  HttpRequestHeader,
  HttpRequestParam,
} from "../collection/types.js";

export type SyncMode = "normal" | "overwrite";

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
): HttpRequest {
  return existing === null ? createRequest(op, seq) : updateRequest(op, existing, mode, seq);
}

function createRequest(op: Operation, seq: number): HttpRequest {
  const auth = seedAuth(op.securityScheme);
  const body = seedBody(op);

  const request: HttpRequest = {
    info: {
      name: op.summary?.trim() || op.operationId,
      type: "http",
      seq,
      ...(op.tags.length > 0 ? { tags: op.tags } : {}),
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
function updateRequest(op: Operation, existing: HttpRequest, mode: SyncMode, seq: number): HttpRequest {
  const info = { ...existing.info, name: op.summary?.trim() || op.operationId, type: "http" as const };
  if (op.tags.length > 0) {
    info.tags = op.tags;
  } else {
    delete info.tags;
  }
  if (mode === "overwrite") info.seq = seq;

  const headers =
    mode === "overwrite"
      ? op.headers.map(toHeaderEntry)
      : reconcileEntries(existing.http?.headers, op.headers, toHeaderEntry);
  const params =
    mode === "overwrite"
      ? op.params.map(toParamEntry)
      : reconcileEntries(existing.http?.params, op.params, toParamEntry);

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
    mode === "overwrite" ? responseExamples(op) : reconcileExamples(existing.examples, responseExamples(op));

  const request: HttpRequest = { ...existing, info, http };
  if (examples.length > 0) request.examples = examples;
  else delete request.examples;
  return request;
}

/**
 * Per-entry diff for `http.params`/`http.headers` (CONTEXT.md "Param/header entry"):
 * an existing entry whose name matches a spec param/header is regenerated in place,
 * keeping its value and any key the spec does not drive, such as `disabled`;
 * an existing entry with no spec match (user-added) is kept verbatim; a spec
 * param/header with no existing entry is appended.
 */
function reconcileEntries<T extends { name: string; value: string; description?: unknown }>(
  existingEntries: T[] | undefined,
  specEntries: OperationParam[],
  toEntry: (p: OperationParam) => T,
): T[] {
  const specByName = new Map(specEntries.map((p) => [p.name, p]));
  const existingNames = new Set((existingEntries ?? []).map((e) => e.name));

  const result = (existingEntries ?? []).map((entry) => {
    const specParam = specByName.get(entry.name);
    if (!specParam) return entry;

    const merged = { ...entry, ...toEntry(specParam), value: entry.value };
    // The spec drives the description, so one it no longer has must not linger.
    if (!specParam.description) delete merged.description;
    return merged;
  });

  for (const specParam of specEntries) {
    if (!existingNames.has(specParam.name)) {
      result.push(toEntry(specParam));
    }
  }

  return result;
}

/** The spec owns the examples bearing its names. Any other was saved by the user. */
function reconcileExamples(
  existing: HttpRequestExample[] | undefined,
  generated: HttpRequestExample[],
): HttpRequestExample[] {
  const byName = new Map(generated.map((example) => [example.name, example]));
  const existingNames = new Set((existing ?? []).map((example) => example.name));

  return [
    ...(existing ?? []).map((example) => byName.get(example.name) ?? example),
    ...generated.filter((example) => !existingNames.has(example.name)),
  ];
}

function toParamEntry(param: Operation["params"][number]): HttpRequestParam {
  return {
    name: param.name,
    value: seedParamValue(param),
    type: param.location === "path" ? "path" : "query",
    ...(param.description ? { description: param.description } : {}),
  };
}

function toHeaderEntry(param: Operation["params"][number]): HttpRequestHeader {
  return {
    name: param.name,
    value: seedParamValue(param),
    ...(param.description ? { description: param.description } : {}),
  };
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
      value: `{{${scheme.paramName}}}`,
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
    return { type: "json", data: toBodyText(example === undefined ? exampleFromSchema(schema) : example) };
  }

  const values = (example ?? declaredExample(schema) ?? {}) as Record<string, unknown>;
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
  const s = schema as { type?: unknown; format?: unknown; contentMediaType?: unknown; items?: unknown };
  if (s.type === "array") return isFileSchema(s.items ?? {});
  return s.format === "binary" || s.contentMediaType === "application/octet-stream";
}
