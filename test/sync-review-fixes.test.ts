import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import { loadConfig } from "../src/config.js";
import { hasChanges } from "../src/sync/plan.js";
import { planEnvironments } from "../src/sync/environments.js";
import type { HttpRequest, SyncState } from "../src/collection/types.js";
import { useWorkspace } from "./helpers.js";

const ws = useWorkspace();
const STATE = ".bruno-openapi-sync/state.yml";
const op = (operationId: string, extra: object = {}) => ({ operationId, summary: "List", ...extra });
const replying = (content: object) => ({ responses: { "200": { description: "OK", content } } });

describe("response examples", () => {
  const withExample = (key: string) =>
    ws.spec({
      "/a": { get: op("a", replying({ "application/json": { examples: { [key]: { value: 1 } } } })) },
    });
  const names = async () => (await ws.read<HttpRequest>("List.yml")).examples?.map((e) => e.name);

  it("removes one the spec renamed, and keeps a saved one", async () => {
    await sync(await withExample("old"), ws.dir());
    const request = await ws.read<HttpRequest>("List.yml");
    request.examples?.push({ name: "saved by me" });
    await ws.write("List.yml", request);

    await sync(await withExample("new"), ws.dir());

    expect(await names()).toEqual(["saved by me", "200 OK - new"]);
  });

  it("is not made up from an enum or a default", async () => {
    const schema = { type: "string", enum: ["A"], default: "A" };
    await sync(
      await ws.spec({ "/a": { get: op("a", replying({ "application/json": { schema } })) } }),
      ws.dir(),
    );

    expect(await names()).toBeUndefined();
  });

  it("ignores an entry that is not an Example Object", async () => {
    const content = { "application/json": { examples: { bad: "foo", none: null } } };

    await sync(await ws.spec({ "/a": { get: op("a", replying(content)) } }), ws.dir());

    expect(await names()).toBeUndefined();
  });
});

describe("request bodies", () => {
  it("builds a form from the schema when the example is not an object", async () => {
    const media = { schema: { type: "object", properties: { a: { type: "string" } } }, example: "a=1&b=2" };
    const requestBody = { content: { "application/x-www-form-urlencoded": media } };

    await sync(await ws.spec({ "/a": { post: op("a", { requestBody }) } }), ws.dir());

    expect((await ws.read<HttpRequest>("List.yml")).http?.body).toEqual({
      type: "form-urlencoded",
      data: [{ name: "a", value: "" }],
    });
  });
});

describe("sync state", () => {
  it("never deletes the file of a new operation for a gone one that had the same path", async () => {
    await sync(await ws.spec({ "/a": { get: op("a") } }), ws.dir());
    await rm(ws.at("List.yml"));
    const renamed = await ws.spec({ "/a": { get: op("b") } });
    await sync(renamed, ws.dir());

    const { plan } = await sync(renamed, ws.dir());

    expect(plan.deletes).toEqual([]);
    expect((await ws.read<HttpRequest>("List.yml")).info?.name).toBe("List");
  });

  it("does not delete a file another operation owns, in a state already holding both", async () => {
    const spec = await ws.spec({ "/a": { get: op("b") } });
    await sync(spec, ws.dir());
    const state = await ws.read<SyncState>(STATE);
    state.operations.a = { ...state.operations.b! };
    await ws.write(STATE, state);

    const { plan } = await sync(spec, ws.dir());

    expect(plan.deletes).toEqual([]);
    expect((await ws.read<SyncState>(STATE)).operations.a).toBeUndefined();
  });

  it("counts as drift when it must change, but not for a hand edit", async () => {
    const spec = await ws.spec({ "/a": { get: op("a") } });
    await sync(spec, ws.dir());
    const check = async () => hasChanges((await sync(spec, ws.dir(), { dryRun: true })).plan);
    const request = await ws.read<HttpRequest>("List.yml");
    request.docs = "mine";
    await ws.write("List.yml", request);
    expect(await check()).toBe(false);

    await ws.write("Renamed.yml", request);
    await rm(ws.at("List.yml"));
    await sync(spec, ws.dir());
    await ws.write(STATE, { version: 1, operations: { a: { filePath: "Renamed.yml" } } });
    expect(await check()).toBe(false);
  });

  it("is drift when a renamed file must be recorded", async () => {
    const spec = await ws.spec({ "/a": { get: op("a") } });
    await sync(spec, ws.dir());
    await ws.write("Renamed.yml", await ws.read("List.yml"));
    await rm(ws.at("List.yml"));

    const { plan } = await sync(spec, ws.dir(), { dryRun: true });

    expect(hasChanges(plan)).toBe(true);
  });

  it("names the request file it cannot read", async () => {
    const spec = await ws.spec({ "/a": { get: op("a") } });
    await sync(spec, ws.dir());
    await ws.write("List.yml", "");

    await expect(sync(spec, ws.dir())).rejects.toThrow(/List\.yml/);
  });
});

describe("config and servers", () => {
  it("reads a config file holding only comments as empty", async () => {
    const file = path.join(ws.root(), "sync.yml");
    await writeFile(file, "# spec: x\n", "utf8");

    expect(await loadConfig(file)).toEqual({});
  });

  it("names the config file it cannot parse", async () => {
    const file = path.join(ws.root(), "sync.yml");
    await writeFile(file, "spec: [", "utf8");

    await expect(loadConfig(file)).rejects.toThrow(/sync\.yml/);
  });

  it("warns about an unfilled placeholder instead of failing", () => {
    const { warnings } = planEnvironments(
      [{ url: "http://localhost:{port}" }],
      "https://api.example.com/openapi.json",
      new Map(),
    );

    expect(warnings.join()).toContain("{port}");
  });
});
