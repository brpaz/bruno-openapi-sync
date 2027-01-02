import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSpec } from "../src/spec/load.js";

const document = (extra: object = {}) =>
  JSON.stringify({ openapi: "3.0.3", info: { title: "T", version: "1" }, paths: {}, ...extra });

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/ok.json") res.end(document());
    else if (req.url === "/ref.json") res.end(document({ components: { $ref: `${base}/internal.json` } }));
    else if (req.url === "/file.json") res.end(document({ components: { $ref: import.meta.url } }));
    else if (req.url === "/moved.json") res.writeHead(302, { Location: "/ok.json" }).end();
    else if (req.url === "/internal.json") res.end("{}");
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => {
  server.close();
});

describe("loading a spec from a loopback address", () => {
  it("reads the spec URL itself", async () => {
    await expect(loadSpec(`${base}/ok.json`)).resolves.toMatchObject({ openapi: "3.0.3" });
  });

  it("cannot read a local file through a $ref", async () => {
    await expect(loadSpec(`${base}/file.json`)).rejects.toThrow(/local file/);
  });

  it("does not follow a $ref or a redirect to another loopback URL", async () => {
    await expect(loadSpec(`${base}/ref.json`)).rejects.toThrow(/internal\.json/);
    await expect(loadSpec(`${base}/moved.json`)).rejects.toThrow(/moved\.json/);
  });
});
