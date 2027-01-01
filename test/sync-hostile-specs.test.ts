import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dump } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sync } from "../src/index.js";

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "bruno-openapi-sync-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function writeSpec(spec: Record<string, unknown>): Promise<string> {
  const specPath = path.join(workDir, "spec.yaml");
  await writeFile(specPath, dump({ openapi: "3.0.3", info: { title: "T", version: "1" }, ...spec }), "utf8");
  return specPath;
}

describe("sync — hostile or unusual specs", () => {
  it.each(["..", "../escaped", "..\\escaped", "."])(
    "keeps the folder of tag %j inside the collection",
    async (tag) => {
      const spec = await writeSpec({ paths: { "/t": { get: { operationId: "t", tags: [tag] } } } });
      const collectionDir = path.join(workDir, "nested", "collection");

      const { plan } = await sync(spec, collectionDir);

      const target = path.resolve(collectionDir, plan.creates[0]!.filePath);
      expect(path.dirname(path.dirname(target))).toBe(collectionDir);
      expect(await readdir(path.join(workDir, "nested"))).toEqual(["collection"]);
    },
  );
});
