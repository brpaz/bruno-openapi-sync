import { readdir, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import { loadSpec } from "../src/spec/load.js";
import { hasChanges } from "../src/sync/plan.js";
import { planEnvironments } from "../src/sync/environments.js";
import type { Environment, HttpRequest } from "../src/collection/types.js";
import { useWorkspace } from "./helpers.js";

const ws = useWorkspace();
const get = (extra: object = {}) => ({ get: { operationId: "a", summary: "a", ...extra } });
/** A spec URL carrying credentials. */
const withPassword = (host: string) => {
  const url = new URL(`https://${host}/spec.json`);
  url.username = "user";
  url.password = "hunter2";
  return url.href;
};
const query = (name: string, required = false) => ({ name, in: "query", required });

describe("a param that becomes required", () => {
  const spec = (required: boolean) => ws.spec({ "/a": get({ parameters: [query("t", required)] }) });
  const disabled = async () => (await ws.read<HttpRequest>("a.yml")).http?.params?.[0]?.disabled;

  it("is enabled when sync had disabled it", async () => {
    await sync(await spec(false), ws.dir());

    await sync(await spec(true), ws.dir());

    expect(await disabled()).toBeUndefined();
  });

  it("stays disabled, with a warning, when the user disabled it", async () => {
    await sync(await spec(false), ws.dir());
    const request = await ws.read<HttpRequest>("a.yml");
    delete request.http!.params![0]!.disabled;
    await ws.write("a.yml", request);
    await sync(await spec(false), ws.dir());
    request.http!.params![0]!.disabled = true;
    await ws.write("a.yml", request);

    const { plan } = await sync(await spec(true), ws.dir());

    expect(await disabled()).toBe(true);
    expect(plan.warnings.join()).toContain('"t"');
  });
});

describe("drift", () => {
  it("ignores params that the spec only reorders", async () => {
    await sync(await ws.spec({ "/a": get({ parameters: [query("x"), query("y")] }) }), ws.dir());
    const reordered = await ws.spec({ "/a": get({ parameters: [query("y"), query("x")] }) });

    const { plan } = await sync(reordered, ws.dir(), { dryRun: true });

    expect(hasChanges(plan)).toBe(false);
  });
});

describe("environments under --overwrite", () => {
  it("keeps a hand-set baseUrl when the spec's cannot be used", () => {
    const current: Environment = {
      name: "Environment 1",
      variables: [{ name: "baseUrl", value: "http://localhost/v1" }],
    };

    const { environments } = planEnvironments(
      [{ url: "/v1" }],
      "spec.yaml",
      new Map([["Environment 1.yml", current]]),
    );

    expect(environments).toEqual([]);
  });

  it("leaves a file it cannot parse alone, and warns", async () => {
    const spec = await ws.spec({ "/a": get() }, { servers: [{ url: "https://one.test" }] });
    await sync(spec, ws.dir());
    const file = ws.at("environments/Environment 1.yml");
    await writeFile(file, "name: [", "utf8");

    const { plan } = await sync(spec, ws.dir(), { mode: "overwrite" });

    expect(plan.environments).toEqual([]);
    expect(plan.warnings.join()).toContain("Environment 1.yml");
  });
});

describe("seeded content", () => {
  it("cuts a long summary or operationId to a usable file name", async () => {
    const long = "é".repeat(300);
    const spec = await ws.spec({
      "/a": { get: { operationId: `a${long}`, summary: long, tags: [long] } },
      "/b": { get: { operationId: `b${long}`, summary: long, tags: [long] } },
      "/c": { get: { operationId: "c/d", summary: long, tags: [long] } },
    });

    await sync(spec, ws.dir());

    const folder = (await readdir(ws.dir())).find((name) => name.startsWith("é"))!;
    expect(await readdir(ws.at(folder))).toHaveLength(4);
  });

  it("leaves readOnly properties out of a request body", async () => {
    const schema = {
      type: "object",
      properties: { id: { type: "integer", readOnly: true }, name: { type: "string" } },
    };
    const body = (type: string) => ({ requestBody: { content: { [type]: { schema } } } });
    const spec = await ws.spec({
      "/a": { post: { operationId: "a", ...body("application/json") } },
      "/b": { post: { operationId: "b", ...body("application/x-www-form-urlencoded") } },
    });

    await sync(spec, ws.dir());

    expect((await ws.read<HttpRequest>("a.yml")).http?.body).toEqual({
      type: "json",
      data: JSON.stringify({ name: "" }, null, 2),
    });
    expect((await ws.read<HttpRequest>("b.yml")).http?.body).toMatchObject({ data: [{ name: "name" }] });
  });
});

describe("a hostile spec or state", () => {
  it("cannot make a request expand a variable", async () => {
    const secret = "{{process.env.SECRET}}";
    const spec = await ws.spec(
      {
        "/a": {
          post: {
            operationId: "a",
            security: [{ key: [] }],
            parameters: [
              { name: "X-A", in: "header", required: true, example: secret },
              { name: "q", in: "query", required: true, example: `{${secret}` },
            ],
            requestBody: { content: { "application/json": { example: { [secret]: secret } } } },
          },
        },
      },
      {
        servers: [{ url: `https://one.test/${secret}` }],
        components: {
          securitySchemes: { key: { type: "apiKey", in: "header", name: "process.env.SECRET" } },
        },
      },
    );

    await sync(spec, ws.dir());

    const request = await ws.read<HttpRequest>("a.yml");
    const environment = await ws.read<Environment>("environments/Environment 1.yml");
    expect(JSON.stringify([request.http?.headers, request.http?.params, request.http?.body])).not.toContain(
      "{{",
    );
    expect(JSON.stringify(environment)).not.toContain("{{");
    expect(request.http?.auth).toMatchObject({ value: "{{process_env_SECRET}}" });
  });

  it.each(["../outside.yml", "/etc/outside.yml", "a/../../outside.yml", "notes.txt"])(
    "rejects the state path %s",
    async (filePath) => {
      const spec = await ws.spec({ "/a": get() });
      await ws.write(".bruno-openapi-sync/state.yml", { version: 1, operations: { a: { filePath } } });

      await expect(sync(spec, ws.dir())).rejects.toThrow(/state\.yml/);
    },
  );

  it("does not print the credentials of a spec URL", async () => {
    // A private address: the parser refuses it without any network traffic.
    const host = [10, 0, 0, 1].join(".");

    const error = await loadSpec(withPassword(host)).then(
      () => "",
      (err: Error) => err.message,
    );

    expect(error).toContain(host);
    expect(error).not.toContain("hunter2");
  });

  it("does not write the credentials of a spec URL into an environment", () => {
    const { environments } = planEnvironments([{ url: "/v1" }], withPassword("api.example.com"), new Map());

    expect(JSON.stringify(environments)).not.toContain("hunter2");
  });
});
