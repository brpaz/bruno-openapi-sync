import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import { loadConfig } from "../src/config.js";
import { hasChanges } from "../src/sync/plan.js";
import type { HttpRequest } from "../src/collection/types.js";
import { useWorkspace } from "./helpers.js";

const ws = useWorkspace();
const get = (operationId: string, extra: object = {}) => ({
  get: { operationId, summary: operationId, ...extra },
});

describe("optional params", () => {
  it("are disabled until the user enables them", async () => {
    const spec = await ws.spec({
      "/a/{id}": get("getA", {
        parameters: [
          { name: "id", in: "path", required: true },
          { name: "must", in: "query", required: true },
          { name: "may", in: "query" },
          { name: "X-May", in: "header" },
        ],
      }),
    });
    await sync(spec, ws.dir());
    const request = await ws.read<HttpRequest>("getA.yml");
    expect(request.http?.params?.map((p) => p.disabled)).toEqual([undefined, undefined, true]);
    expect(request.http?.headers?.[0]?.disabled).toBe(true);

    delete request.http?.headers?.[0]?.disabled;
    await ws.write("getA.yml", request);
    await sync(spec, ws.dir());

    expect((await ws.read<HttpRequest>("getA.yml")).http?.headers?.[0]?.disabled).toBeUndefined();
  });
});

describe("hasChanges", () => {
  it("is true only while the collection differs from the spec", async () => {
    const spec = await ws.spec({ "/a": get("a") });
    expect(hasChanges((await sync(spec, ws.dir(), { dryRun: true })).plan)).toBe(true);
    await sync(spec, ws.dir());

    expect(hasChanges((await sync(spec, ws.dir(), { dryRun: true })).plan)).toBe(false);
  });
});

describe("deprecated operations", () => {
  it("are tagged by default", async () => {
    const spec = await ws.spec({ "/a": get("a", { deprecated: true, tags: ["pets"] }) });

    await sync(spec, ws.dir());

    expect((await ws.read<HttpRequest>("pets/a.yml")).info?.tags).toEqual(["pets", "deprecated"]);
  });

  it("are not created when skipped, and one already synced is kept", async () => {
    await sync(await ws.spec({ "/a": get("a") }), ws.dir());
    const spec = await ws.spec({
      "/a": get("a", { deprecated: true }),
      "/b": get("b", { deprecated: true }),
    });

    const { plan } = await sync(spec, ws.dir(), { skipDeprecated: true });

    expect(plan.creates).toEqual([]);
    expect(plan.deletes).toEqual([]);
    expect(plan.updates.map((u) => u.operationId)).toEqual(["a"]);
  });
});

describe("config file", () => {
  it("resolves paths against its own folder, and leaves URLs alone", async () => {
    const file = path.join(ws.root(), "sync.yml");
    await writeFile(file, "spec: https://example.test/openapi.json\noutput: ./out\n", "utf8");

    expect(await loadConfig(file)).toEqual({
      spec: "https://example.test/openapi.json",
      output: path.join(ws.root(), "out"),
    });
  });

  it("rejects an unknown key", async () => {
    const file = path.join(ws.root(), "sync.yml");
    await writeFile(file, "outptu: ./out\n", "utf8");

    await expect(loadConfig(file)).rejects.toThrow(/outptu/);
  });

  it("is optional unless it was asked for", async () => {
    const file = path.join(ws.root(), "missing.yml");

    expect(await loadConfig(file, { optional: true })).toEqual({});
    await expect(loadConfig(file)).rejects.toThrow(/missing\.yml/);
  });
});
