import { promises as fs } from "node:fs";
import path from "node:path";
import { dump, load } from "js-yaml";

export async function writeYamlFile(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, dump(data, { noRefs: true, lineWidth: -1 }), "utf8");
}

/** Parses the content of `file`, naming it when it cannot be. */
export function parseYaml<T>(raw: string, file: string): T {
  try {
    return load(raw) as T;
  } catch (err) {
    throw new Error(`Cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }
}
