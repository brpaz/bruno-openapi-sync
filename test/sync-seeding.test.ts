import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dump, load } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sync } from "../src/index.js";
import type { Environment, HttpRequest, RawBody } from "../src/collection/types.js";

let workDir: string;
let collectionDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "bruno-openapi-sync-"));
  collectionDir = path.join(workDir, "collection");
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function writeSpec(spec: Record<string, unknown>): Promise<string> {
  const specPath = path.join(workDir, "spec.yaml");
  await writeFile(specPath, dump({ openapi: "3.0.3", info: { title: "T", version: "1" }, ...spec }), "utf8");
  return specPath;
}

async function readYaml<T>(...segments: string[]): Promise<T> {
  return load(await readFile(path.join(collectionDir, ...segments), "utf8")) as T;
}

function jsonBody(schema: unknown): Record<string, unknown> {
  return {
    paths: {
      "/n": {
        post: { operationId: "n", requestBody: { content: { "application/json": { schema } } } },
      },
    },
  };
}

describe("sync — seeding from the spec", () => {
  it.each<[string, unknown, unknown]>([
    [
      "allOf",
      {
        allOf: [
          { type: "object", properties: { a: { type: "string" } } },
          { properties: { b: { type: "integer" } } },
        ],
        properties: { c: { type: "boolean" } },
      },
      { a: "", b: 0, c: false },
    ],
    ["oneOf", { oneOf: [{ type: "object", properties: { a: { type: "string" } } }] }, { a: "" }],
    ["anyOf", { anyOf: [{ type: "integer" }, { type: "string" }] }, 0],
  ])("builds an example body from a %s schema", async (_, schema, expected) => {
    await sync(await writeSpec(jsonBody(schema)), collectionDir);

    const request = await readYaml<HttpRequest>("n.yml");
    expect(JSON.parse((request.http?.body as RawBody).data)).toEqual(expected);
  });

  it("does not seed a cookie API key as a header", async () => {
    const spec = await writeSpec({
      components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "sid" } } },
      security: [{ session: [] }],
      paths: { "/n": { get: { operationId: "n" } } },
    });

    await sync(spec, collectionDir);

    expect((await readYaml<HttpRequest>("n.yml")).http?.auth).toBeUndefined();
  });

  it("fills server URL variables with their defaults", async () => {
    const spec = await writeSpec({
      servers: [
        {
          url: "https://{region}.example.com/{version}",
          description: "prod",
          variables: { region: { default: "eu" }, version: { default: "v1" } },
        },
      ],
      paths: {},
    });

    await sync(spec, collectionDir);

    const environment = await readYaml<Environment>("environments", "prod.yml");
    expect(environment.variables).toEqual([{ name: "baseUrl", value: "https://eu.example.com/v1" }]);
  });

  it("does not warn of a body schema change when the spec only reorders keys", async () => {
    await sync(
      await writeSpec(jsonBody({ type: "object", properties: { a: { type: "string" } } })),
      collectionDir,
    );

    const { plan } = await sync(
      await writeSpec(jsonBody({ properties: { a: { type: "string" } }, type: "object" })),
      collectionDir,
    );

    expect(plan.warnings).toEqual([]);
  });

  it.each<[string, string, unknown]>([
    [
      "application/x-www-form-urlencoded",
      "form-urlencoded",
      [
        { name: "name", value: "", description: "Pet name" },
        { name: "age", value: "3" },
        { name: "tags", value: "" },
        { name: "photo", value: "" },
      ],
    ],
    [
      "multipart/form-data",
      "multipart-form",
      [
        { name: "name", type: "text", value: "", description: "Pet name" },
        { name: "age", type: "text", value: "3" },
        { name: "tags", type: "text", value: "" },
        { name: "photo", type: "file", value: [] },
      ],
    ],
  ])("seeds a %s body from the schema properties", async (contentType, type, data) => {
    const schema = {
      allOf: [{ type: "object", properties: { name: { type: "string", description: "Pet name" } } }],
      properties: {
        age: { type: "integer", example: 3 },
        tags: { type: "array", items: { type: "string" } },
        photo: { type: "string", format: "binary" },
      },
    };
    const spec = await writeSpec({
      paths: {
        "/n": { post: { operationId: "n", requestBody: { content: { [contentType]: { schema } } } } },
      },
    });

    await sync(spec, collectionDir);

    expect((await readYaml<HttpRequest>("n.yml")).http?.body).toEqual({ type, data });
  });
});
