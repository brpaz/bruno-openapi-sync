import { describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import { planEnvironments } from "../src/sync/environments.js";
import type { HttpRequest } from "../src/collection/types.js";
import { useWorkspace } from "./helpers.js";

const ws = useWorkspace();
const post = (requestBody: object) => ({ post: { operationId: "a", requestBody } });
const body = async () => (await ws.read<HttpRequest>("a.yml")).http?.body as { type: string; data: unknown };

describe("servers", () => {
  it("tells apart long descriptions that differ only at the end", { timeout: 2000 }, () => {
    const long = "x".repeat(150);
    const servers = [
      { url: "https://eu.test", description: `${long} EU` },
      { url: "https://us.test", description: `${long} US` },
    ];

    const { environments } = planEnvironments(servers, "spec.yaml", new Map());

    expect(new Set(environments.map((e) => e.fileName)).size).toBe(2);
  });

  it("warns about a malformed URL instead of failing", () => {
    const url = "https://api.example.com:PORT";

    const { warnings } = planEnvironments([{ url }], "https://api.example.com/spec.json", new Map());

    expect(warnings.join()).toContain(url);
  });
});

describe("incomplete specs", () => {
  it("syncs an empty response and an empty media type", async () => {
    const responses = { "204": null, "200": { description: "OK", content: { "application/json": null } } };

    await sync(await ws.spec({ "/a": { get: { operationId: "a", responses } } }), ws.dir());

    expect((await ws.read<HttpRequest>("a.yml")).examples).toBeUndefined();
  });
});

describe("file uploads", () => {
  it("seeds a file field for binary content, and a text field for textual content", async () => {
    const properties = {
      photo: { type: "string", contentMediaType: "image/png" },
      many: { type: ["array", "null"], items: { type: "string", contentMediaType: "application/pdf" } },
      page: { type: "string", contentMediaType: "text/html" },
      encoded: { type: "string", contentMediaType: "image/png", contentEncoding: "base64" },
    };
    const content = { "multipart/form-data": { schema: { type: "object", properties } } };

    await sync(await ws.spec({ "/a": post({ content }) }), ws.dir());

    const data = (await body()).data as { type: string }[];
    expect(data.map((field) => field.type)).toEqual(["file", "file", "text", "text"]);
  });
});

describe("readOnly properties in examples", () => {
  const schema = {
    type: "object",
    properties: {
      id: { type: "integer", readOnly: true },
      tags: {
        type: "array",
        items: { type: "object", properties: { id: { readOnly: true }, name: { type: "string" } } },
      },
    },
  };
  const example = { id: 1, tags: [{ id: 2, name: "x" }] };
  const expected = JSON.stringify({ tags: [{ name: "x" }] }, null, 2);

  it.each([
    ["the schema", { schema: { ...schema, example } }],
    ["the media type", { schema, example }],
  ])("are left out of an example on %s", async (_, media) => {
    await sync(await ws.spec({ "/a": post({ content: { "application/json": media } }) }), ws.dir());

    expect(await body()).toEqual({ type: "json", data: expected });
  });

  it("are left out of a form", async () => {
    const content = { "application/x-www-form-urlencoded": { schema, example: { id: 1 } } };

    await sync(await ws.spec({ "/a": post({ content }) }), ws.dir());

    expect((await body()).data).toMatchObject([{ name: "tags" }]);
  });
});
