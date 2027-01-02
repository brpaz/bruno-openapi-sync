import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dump, load } from "js-yaml";
import { afterEach, beforeEach } from "vitest";

/** A temporary collection directory, fresh for each test, with YAML helpers. */
export function useWorkspace() {
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "bruno-openapi-sync-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const dir = () => path.join(root, "collection");
  const at = (file: string) => path.join(dir(), file);

  return {
    root: () => root,
    dir,
    at,
    async spec(paths: object, extra: object = {}): Promise<string> {
      const file = path.join(root, "spec.yaml");
      const document = { openapi: "3.0.3", info: { title: "T", version: "1" }, ...extra, paths };
      await writeFile(file, dump(document, { noRefs: true }), "utf8");
      return file;
    },
    async read<T>(file: string): Promise<T> {
      return load(await readFile(at(file), "utf8")) as T;
    },
    async write(file: string, data: unknown): Promise<void> {
      await mkdir(path.dirname(at(file)), { recursive: true });
      await writeFile(at(file), typeof data === "string" ? data : dump(data), "utf8");
    },
  };
}
