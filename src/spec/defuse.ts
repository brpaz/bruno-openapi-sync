/** Breaks `{{`, which Bruno would expand into a variable, including the user's secrets. */
export function defuseText(text: string): string {
  return text.replace(/\{(?=\{)/g, "{ ");
}

/** Defuses every key and string of a spec, in place. A dereferenced spec can be circular. */
export function defuseVariables(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return defuseText(value);
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);

  const target = value as Record<string, unknown>;
  // Every key is set again, in order, so that a renamed one keeps its place.
  for (const [key, child] of Object.entries(target)) {
    delete target[key];
    Object.defineProperty(target, Array.isArray(target) ? key : defuseText(key), {
      value: defuseVariables(child, seen),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return target;
}
