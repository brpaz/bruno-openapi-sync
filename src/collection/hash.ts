import { createHash } from "node:crypto";

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

/** Stable hash of a request-body JSON schema, used to detect changes across syncs. */
export function hashSchema(schema: unknown): string | undefined {
  if (schema === undefined) return undefined;
  try {
    return sha1(JSON.stringify(schema));
  } catch {
    // A recursive schema dereferences to a circular object: serialize each object once.
    const seen = new WeakSet<object>();
    return sha1(
      JSON.stringify(schema, (_, value: unknown) => {
        if (!value || typeof value !== "object") return value;
        if (seen.has(value)) return "[seen]";
        seen.add(value);
        return value;
      }),
    );
  }
}

/** Hash of a request file's content that ignores key order. */
export function hashRequest(request: unknown): string {
  return sha1(
    JSON.stringify(request, (_, value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
        : value,
    ),
  );
}
