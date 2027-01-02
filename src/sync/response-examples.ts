import { STATUS_CODES } from "node:http";
import type { Operation, OperationResponse } from "../spec/operations.js";
import { toBrunoUrl } from "../collection/naming.js";
import type { HttpRequestExample } from "../collection/types.js";
import { explicitExample, isPlainObject, toBodyText } from "./example-body.js";

/**
 * Bruno examples for the responses the spec declares an example for. A placeholder built
 * from a schema would read as a real reply, so a response without one gets none.
 */
export function responseExamples(op: Operation): HttpRequestExample[] {
  const usedNames = new Set<string>();

  return op.responses.flatMap((response) => {
    const code = Number(response.status);
    const statusText = STATUS_CODES[code];
    const title = statusText ? `${code} ${statusText}` : response.status;

    return declaredValues(response).map(({ key, value }) => {
      let name = key ? `${title} - ${key}` : title;
      if (usedNames.has(name)) name = `${name} (${response.contentType})`;
      usedNames.add(name);

      return {
        name,
        // Bruno expects every example to say which request it answers.
        request: { url: toBrunoUrl(op.path), method: op.method },
        response: {
          ...(Number.isInteger(code) ? { status: code } : {}),
          ...(statusText ? { statusText } : {}),
          headers: [{ name: "Content-Type", value: response.contentType }],
          body: toBody(response.contentType, value),
        },
      };
    });
  });
}

/** Each named example of the media type, or else the single one it or its schema declares. */
function declaredValues({ mediaType }: OperationResponse): { key?: string; value: unknown }[] {
  const { examples, schema } = mediaType as {
    examples?: Record<string, { value?: unknown }>;
    schema?: unknown;
  };

  const named = Object.entries(examples ?? {}).filter(
    ([, example]) => isPlainObject(example) && "value" in example,
  );
  if (named.length > 0) return named.map(([key, { value }]) => ({ key, value }));

  const value = explicitExample(mediaType) ?? explicitExample(schema);
  return value === undefined ? [] : [{ value }];
}

function toBody(contentType: string, value: unknown) {
  const type = bodyType(contentType);
  return { type, data: type !== "json" && typeof value === "string" ? value : toBodyText(value) };
}

function bodyType(contentType: string): "json" | "xml" | "html" | "text" {
  if (/json/i.test(contentType)) return "json";
  if (/xml/i.test(contentType)) return "xml";
  return /html/i.test(contentType) ? "html" : "text";
}
