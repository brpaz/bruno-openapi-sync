import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dump, load } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import type { HttpRequest } from "../src/collection/types.js";

let workDir: string;
let collectionDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "bruno-openapi-sync-"));
  collectionDir = path.join(workDir, "collection");
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function writeSpec(responses: Record<string, unknown>, operationId = "n"): Promise<string> {
  const specPath = path.join(workDir, "spec.yaml");
  const spec = {
    openapi: "3.0.3",
    info: { title: "T", version: "1" },
    paths: { "/n": { get: { operationId, responses } } },
  };
  await writeFile(specPath, dump(spec), "utf8");
  return specPath;
}

const json = (media: object) => ({ description: "d", content: { "application/json": media } });

async function readRequest(): Promise<HttpRequest> {
  return load(await readFile(path.join(collectionDir, "n.yml"), "utf8")) as HttpRequest;
}

async function editRequest(edit: (request: HttpRequest) => void): Promise<void> {
  const request = await readRequest();
  edit(request);
  await writeFile(path.join(collectionDir, "n.yml"), dump(request), "utf8");
}

describe("sync — response examples", () => {
  it("writes an example for each declared response example, and none for the rest", async () => {
    const spec = await writeSpec({
      "200": json({ examples: { rex: { value: { id: 1 } }, tom: { value: { id: 2 } } } }),
      "404": json({ schema: { type: "object", example: { message: "gone" } } }),
      "500": json({ schema: { type: "object" } }),
      default: { description: "d", content: { "text/plain": { example: "oops" } } },
    });

    await sync(spec, collectionDir);

    const request = { url: "{{baseUrl}}/n", method: "GET" };
    const reply = (status: number, statusText: string, data: unknown) => ({
      status,
      statusText,
      headers: [{ name: "Content-Type", value: "application/json" }],
      body: { type: "json", data: JSON.stringify(data, null, 2) },
    });
    expect((await readRequest()).examples).toEqual([
      { name: "200 OK - rex", request, response: reply(200, "OK", { id: 1 }) },
      { name: "200 OK - tom", request, response: reply(200, "OK", { id: 2 }) },
      { name: "404 Not Found", request, response: reply(404, "Not Found", { message: "gone" }) },
      {
        name: "default",
        request,
        response: {
          headers: [{ name: "Content-Type", value: "text/plain" }],
          body: { type: "text", data: "oops" },
        },
      },
    ]);
  });

  it("follows the spec for its own examples and keeps those saved under other names", async () => {
    await sync(await writeSpec({ "200": json({ example: { v: 1 } }) }), collectionDir);
    await editRequest((r) => r.examples?.push({ name: "mine" }));

    await sync(await writeSpec({ "200": json({ example: { v: 2 } }) }), collectionDir);

    const examples = (await readRequest()).examples;
    expect(examples?.map((e) => e.name)).toEqual(["200 OK", "mine"]);
    expect(examples?.[0]?.response?.body?.data).toContain('"v": 2');
  });

  it("replaces saved examples under --overwrite", async () => {
    const spec = await writeSpec({ "200": json({ example: { v: 1 } }) });
    await sync(spec, collectionDir);
    await editRequest((r) => r.examples?.push({ name: "mine" }));

    await sync(spec, collectionDir, { mode: "overwrite" });

    expect((await readRequest()).examples?.map((e) => e.name)).toEqual(["200 OK"]);
  });
});
