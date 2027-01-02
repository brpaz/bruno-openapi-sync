import { readdir, rename } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import { planEnvironments } from "../src/sync/environments.js";
import type { Environment, Folder, HttpRequest, SyncState } from "../src/collection/types.js";
import { useWorkspace } from "./helpers.js";

const ws = useWorkspace();
const STATE = ".bruno-openapi-sync/state.yml";

const param = (name: string, location: string, extra: object = {}) => ({
  name,
  in: location,
  schema: { type: "string" },
  ...extra,
});
const get = (operationId: string, extra: object = {}) => ({
  get: { operationId, summary: operationId, ...extra },
});

describe("params and headers", () => {
  it("lets an operation param override the path-level one", async () => {
    const spec = await ws.spec({
      "/a/{id}": {
        parameters: [param("id", "path", { required: true })],
        ...get("getA", { parameters: [param("id", "path", { required: true, description: "own" })] }),
      },
    });

    await sync(spec, ws.dir());

    const request = await ws.read<HttpRequest>("getA.yml");
    expect(request.http?.params).toEqual([{ name: "id", value: "", type: "path", description: "own" }]);
  });

  it("removes an entry the spec dropped, and keeps a hand-added one", async () => {
    const parameters = [param("old", "query"), param("X-Old", "header")];
    await sync(await ws.spec({ "/a": get("getA", { parameters }) }), ws.dir());
    const request = await ws.read<HttpRequest>("getA.yml");
    request.http?.params?.push({ name: "mine", value: "1", type: "query" });
    await ws.write("getA.yml", request);

    await sync(await ws.spec({ "/a": get("getA") }), ws.dir());

    const updated = await ws.read<HttpRequest>("getA.yml");
    expect(updated.http?.params).toEqual([{ name: "mine", value: "1", type: "query" }]);
    expect(updated.http?.headers).toBeUndefined();
  });

  it("tells a query param from a path param of the same name", async () => {
    const parameters = [param("id", "path", { required: true }), param("id", "query", { required: true })];
    const spec = await ws.spec({ "/a/{id}": get("getA", { parameters }) });
    await sync(spec, ws.dir());

    await sync(spec, ws.dir());

    const request = await ws.read<HttpRequest>("getA.yml");
    expect(request.http?.params?.map((p) => p.type)).toEqual(["path", "query"]);
  });

  it("matches a header whatever its case", async () => {
    const parameters = [param("X-Trace", "header", { required: true })];
    const spec = await ws.spec({ "/a": get("getA", { parameters }) });
    await sync(spec, ws.dir());
    const request = await ws.read<HttpRequest>("getA.yml");
    request.http = { ...request.http, headers: [{ name: "x-trace", value: "mine" }] };
    await ws.write("getA.yml", request);

    await sync(spec, ws.dir());

    const updated = await ws.read<HttpRequest>("getA.yml");
    expect(updated.http?.headers).toEqual([{ name: "X-Trace", value: "mine" }]);
  });
});

describe("ordering and names", () => {
  it("appends the seq of new requests and folders after the existing ones", async () => {
    await sync(await ws.spec({ "/a": get("a", { tags: ["one"] }) }), ws.dir());

    await sync(
      await ws.spec({ "/a": get("a", { tags: ["one"] }), "/b": get("b", { tags: ["two"] }) }),
      ws.dir(),
    );

    expect((await ws.read<HttpRequest>("two/b.yml")).info?.seq).toBe(2);
    expect((await ws.read<Folder>("two/folder.yml")).info?.seq).toBe(2);
  });

  it("does not let a request or a tag take a name Bruno or sync reserves", async () => {
    const spec = await ws.spec({
      "/a": get("a", { summary: "folder", tags: ["pets"] }),
      "/b": get("b", { summary: "opencollection" }),
      "/c": get("c", { tags: ["environments"] }),
    });

    await sync(spec, ws.dir());

    expect((await ws.read<Folder>("pets/folder.yml")).info?.type).toBe("folder");
    expect((await ws.read<{ opencollection: string }>("opencollection.yml")).opencollection).toBe("1.0.0");
    expect(await readdir(ws.at("environments_"))).toContain("c.yml");
  });

  it("keeps names apart that differ only in case", async () => {
    const spec = await ws.spec({
      "/a": get("a", { summary: "Get", tags: ["Pets"] }),
      "/b": get("b", { summary: "get", tags: ["pets"] }),
    });

    await sync(spec, ws.dir());

    expect((await readdir(ws.dir())).filter((n) => n.toLowerCase() === "pets")).toEqual(["Pets"]);
    const names = (await readdir(ws.at("Pets"))).map((n) => n.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("sync state", () => {
  it("follows a renamed request file instead of creating a second one", async () => {
    const spec = await ws.spec({ "/a": get("getA") });
    await sync(spec, ws.dir());
    const request = await ws.read<HttpRequest>("getA.yml");
    request.docs = "my notes";
    await ws.write("getA.yml", request);
    await sync(spec, ws.dir());
    await rename(ws.at("getA.yml"), ws.at("Renamed.yml"));

    const result = await sync(spec, ws.dir());

    expect(result.plan.creates).toEqual([]);
    expect(await readdir(ws.dir())).not.toContain("getA.yml");
    expect((await ws.read<SyncState>(STATE)).operations.getA?.filePath).toBe("Renamed.yml");
  });

  it("warns when it recreates a tracked file that is gone", async () => {
    const spec = await ws.spec({ "/a": get("getA") });
    await sync(spec, ws.dir());
    const request = await ws.read<HttpRequest>("getA.yml");
    request.docs = "edited and renamed before any sync saw it";
    await ws.write("Renamed.yml", request);
    await rename(ws.at("getA.yml"), ws.at("Renamed.yml"));
    request.docs = "changed again";
    await ws.write("Renamed.yml", request);

    const result = await sync(spec, ws.dir());

    expect(result.plan.creates).toHaveLength(1);
    expect(result.plan.warnings.join()).toContain("getA.yml");
  });

  it("reads paths written with Windows separators", async () => {
    const spec = await ws.spec({ "/a": get("getA", { tags: ["pets"] }) });
    await sync(spec, ws.dir());
    await ws.write(STATE, { version: 1, operations: { getA: { filePath: "pets\\getA.yml" } } });

    const result = await sync(spec, ws.dir());

    expect(result.plan.creates).toEqual([]);
    expect(result.plan.moves).toEqual([]);
  });

  it("fails on a state file it does not understand", async () => {
    const spec = await ws.spec({ "/a": get("getA") });
    await ws.write(STATE, { version: 2, operations: {} });

    await expect(sync(spec, ws.dir())).rejects.toThrow(/state\.yml/);
  });

  it("reports nothing to do when the spec did not change", async () => {
    const spec = await ws.spec({ "/a": get("getA", { tags: ["pets"] }) });
    await sync(spec, ws.dir());

    const { plan } = await sync(spec, ws.dir(), { mode: "overwrite", dryRun: true });

    expect([plan.creates, plan.updates, plan.folders, plan.environments]).toEqual([[], [], [], []]);
  });
});

describe("environments", () => {
  it("resolves a relative server URL against the spec URL", () => {
    const spec = "https://api.example.com/docs/openapi.json";

    const { environments, warnings } = planEnvironments([{ url: "/api/v3/" }], spec, new Map());

    expect(environments[0]?.environment.variables).toEqual([
      { name: "baseUrl", value: "https://api.example.com/api/v3" },
    ]);
    expect(warnings).toEqual([]);
  });

  it("warns about a relative server URL it cannot resolve", async () => {
    const spec = await ws.spec({ "/a": get("getA") }, { servers: [{ url: "/api" }] });

    const { plan } = await sync(spec, ws.dir());

    expect(plan.warnings.join()).toContain("/api");
  });

  it("keeps added variables when --overwrite rewrites an environment", async () => {
    const spec = await ws.spec({ "/a": get("getA") }, { servers: [{ url: "https://one.test" }] });
    await sync(spec, ws.dir());
    await ws.write("environments/Environment 1.yml", {
      name: "Environment 1",
      variables: [
        { name: "baseUrl", value: "http://localhost" },
        { name: "token", value: "abc" },
      ],
    });

    await sync(spec, ws.dir(), { mode: "overwrite" });

    const environment = await ws.read<Environment>("environments/Environment 1.yml");
    expect(environment.variables).toEqual([
      { name: "baseUrl", value: "https://one.test" },
      { name: "token", value: "abc" },
    ]);
  });
});
