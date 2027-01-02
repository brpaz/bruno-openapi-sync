const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;

/** Keeps a name, with a suffix of the same length, within what filesystems accept. */
const MAX_NAME_BYTES = 120;

function truncate(name: string): string {
  let result = "";
  let bytes = 0;
  for (const char of name) {
    bytes += Buffer.byteLength(char);
    if (bytes > MAX_NAME_BYTES) break;
    result += char;
  }
  return result;
}

/** `/pets/{petId}` -> `{{baseUrl}}/pets/:petId` — never an absolute URL (CONTEXT.md "Generated URL"). */
export function toBrunoUrl(path: string): string {
  return `{{baseUrl}}${path.replace(/\{([^}]+)\}/g, ":$1")}`;
}

/** Root folders that hold something other than requests. */
const RESERVED_FOLDER_NAMES = new Set(["environments", ".bruno-openapi-sync"]);

/** First tag decides folder placement; untagged operations land at the collection root. */
export function folderNameForOperation(tags: string[]): string | null {
  const name = sanitizeFileName(tags[0] ?? "");
  if (RESERVED_FOLDER_NAMES.has(name.toLowerCase())) return `${name}_`;
  return name || null;
}

/** Makes a spec-provided string safe to use as one path segment. */
export function sanitizeFileName(name: string): string {
  const safe = truncate(name.replace(INVALID_FILENAME_CHARS, "_")).trim();
  return safe === "." || safe === ".." ? safe.replaceAll(".", "_") : safe;
}

/** File names, lowercased, that no request may take in this folder ("" for the root). */
export function reservedFileNames(folder: string): string[] {
  return folder === "" ? ["folder", "opencollection"] : ["folder"];
}

/** Claims `name` unless taken. Case is ignored, as some filesystems do. */
export function claimName(name: string, usedNames: Set<string>): boolean {
  const key = name.toLowerCase();
  if (usedNames.has(key)) return false;
  usedNames.add(key);
  return true;
}

/**
 * Picks a request's on-disk file name from its summary (falling back to operationId),
 * mirroring Bruno's own generator. `usedNames` holds the names already taken within the same
 * folder, lowercased, so collisions get disambiguated instead of overwriting each other.
 */
export function requestFileName(
  op: { summary?: string; operationId: string; method: string },
  usedNames: Set<string>,
): string {
  const base = sanitizeFileName(op.summary?.trim() || op.operationId);

  let candidate = base;
  for (let attempt = 1; !claimName(candidate, usedNames); attempt++) {
    const id = sanitizeFileName(op.operationId);
    const suffix = [op.method, id][attempt - 1] ?? `${id} ${attempt - 1}`;
    candidate = `${base} (${suffix})`;
  }

  return `${candidate}.yml`;
}
