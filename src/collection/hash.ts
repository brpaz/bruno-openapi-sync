import { createHash } from "node:crypto";
import type { HttpRequest } from "./types.js";

function sortKeys(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, (value as never)[key]]),
  );
}

function serialize(value: unknown): string {
  try {
    return JSON.stringify(value, (_, v: unknown) => sortKeys(v));
  } catch {
    // A recursive schema dereferences to a circular object: serialize each object once.
    const seen = new WeakSet<object>();
    return JSON.stringify(value, (_, v: unknown) => {
      if (!v || typeof v !== "object") return v;
      if (seen.has(v)) return "[seen]";
      seen.add(v);
      return sortKeys(v);
    });
  }
}

/** Hash of a request file's content that ignores key order. */
export function hashRequest(request: unknown): string {
  return createHash("sha1").update(serialize(request)).digest("hex");
}

/** Hash that survives what Bruno changes when a file is renamed: the name and the order. */
export function hashContent(request: HttpRequest): string {
  return hashRequest({ ...request, info: { ...request.info, name: undefined, seq: undefined } });
}

/** Hash of a request-body JSON schema, used to detect changes across syncs. */
export function hashSchema(schema: unknown): string | undefined {
  return schema === undefined ? undefined : hashRequest(schema);
}
