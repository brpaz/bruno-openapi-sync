import SwaggerParser from "@apidevtools/swagger-parser";
import { defuseVariables } from "./defuse.js";
import type { OpenAPIV3, OpenAPIV3_1 } from "openapi-types";

export type OpenApiDocument = OpenAPIV3.Document | OpenAPIV3_1.Document;

export function isUrl(specPathOrUrl: string): boolean {
  return /^https?:\/\//i.test(specPathOrUrl);
}

/** `URL` normalizes the shorthand and numeric spellings of an address before this sees it. */
function isLoopbackUrl(specPathOrUrl: string): boolean {
  if (!isUrl(specPathOrUrl)) return false;
  const { hostname } = new URL(specPathOrUrl);
  return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname);
}

/**
 * The parser refuses internal addresses, so that a spec cannot make sync call them. A spec
 * served by a local dev server is asked for by the user, so that one URL is read here. Its
 * `$ref`s and redirects stay refused.
 */
function loopbackResolver(specUrl: string) {
  const { href } = new URL(specUrl);

  return {
    order: 1,
    canRead: ({ url }: { url: string }) => new URL(url, href).href === href,
    async read() {
      try {
        const response = await fetch(href, { redirect: "error", signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error(`HTTP ERROR ${response.status}`);
        return await response.text();
      } catch (err) {
        throw new Error(`Error downloading ${href}`, { cause: err });
      }
    },
  };
}

/** Removes the user and password of any URL in `text`, which may end up in a log. */
export function redactCredentials(text: string): string {
  return text.replace(/(https?:\/\/)[^/\s"]*@/gi, "$1");
}

const SUPPORTED_VERSION = /^3\.[01]\./;

/**
 * Loads and dereferences an OpenAPI spec from a local file path or an http(s):// URL —
 * swagger-parser resolves both transparently. Only validates the `openapi` version field;
 * full semantic spec validation is intentionally not performed here.
 */
export async function loadSpec(specPathOrUrl: string): Promise<OpenApiDocument> {
  const options = isLoopbackUrl(specPathOrUrl)
    ? { resolve: { loopback: loopbackResolver(specPathOrUrl) } }
    : {};
  let api: OpenApiDocument & { swagger?: string };
  try {
    api = (await SwaggerParser.dereference(specPathOrUrl, options)) as typeof api;
  } catch (err) {
    if (err instanceof Error) {
      // The `cause` carries the same URL, so it goes too.
      err.message = redactCredentials(err.message);
      delete err.cause;
    }
    throw err;
  }

  const version = api.openapi;
  if (!version || !SUPPORTED_VERSION.test(version)) {
    const found = version ?? (api.swagger ? `Swagger ${api.swagger}` : "unknown");
    throw new Error(
      `Unsupported spec version in "${redactCredentials(specPathOrUrl)}": ${found}. ` +
        `Only OpenAPI 3.0.x and 3.1.x are supported (Swagger 2.0 is not).`,
    );
  }

  defuseVariables(api);
  return api;
}
