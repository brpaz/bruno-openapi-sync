import SwaggerParser from "@apidevtools/swagger-parser";
import { defuseVariables } from "./defuse.js";
import type { OpenAPIV3, OpenAPIV3_1 } from "openapi-types";

export type OpenApiDocument = OpenAPIV3.Document | OpenAPIV3_1.Document;

export function isUrl(specPathOrUrl: string): boolean {
  return /^https?:\/\//i.test(specPathOrUrl);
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
  let api: OpenApiDocument & { swagger?: string };
  try {
    api = (await SwaggerParser.dereference(specPathOrUrl)) as typeof api;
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
