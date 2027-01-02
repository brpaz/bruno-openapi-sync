import type { OpenApiDocument } from "../spec/load.js";
import { isUrl, redactCredentials } from "../spec/load.js";
import { defuseText } from "../spec/defuse.js";
import { claimName, sanitizeFileName } from "../collection/naming.js";
import { hashRequest } from "../collection/hash.js";
import type { Environment } from "../collection/types.js";
import type { PlanEnvironment } from "./plan.js";

type Server = NonNullable<OpenApiDocument["servers"]>[number];

/**
 * Bruno does not read OpenAPI's `{name}` server variables, so each takes its default. A
 * relative URL is relative to where the spec was served from.
 */
function serverUrl(server: Server, specPathOrUrl: string): string {
  const url = server.url.replace(
    /\{([^}]+)\}/g,
    (placeholder, name: string) => server.variables?.[name]?.default ?? placeholder,
  );
  // A placeholder with no default leaves nothing that can be resolved.
  const resolvable = isUrl(specPathOrUrl) && !url.includes("{") && URL.canParse(url, specPathOrUrl);
  const resolved = resolvable ? new URL(url, specPathOrUrl).href : url;
  // Defused again: substituting the server variables can put two braces together.
  return defuseText(redactCredentials(resolved)).replace(/\/+$/, "");
}

/** One environment per server. Only `baseUrl` is the spec's: other variables are kept. */
export function planEnvironments(
  servers: Server[],
  specPathOrUrl: string,
  existing: Map<string, Environment | null>,
): { environments: PlanEnvironment[]; warnings: string[] } {
  const environments: PlanEnvironment[] = [];
  const warnings: string[] = [];
  const usedNames = new Set<string>();

  servers.forEach((server, index) => {
    const base = server.description?.trim() || `Environment ${index + 1}`;
    // The number goes on after truncation, which would otherwise cut it off again.
    let name = base;
    let stem = sanitizeFileName(base);
    for (let n = 2; !claimName(stem, usedNames); n++) {
      name = `${base} ${n}`;
      stem = `${sanitizeFileName(base)} ${n}`;
    }

    const fileName = `${stem}.yml`;
    const current = existing.get(fileName);
    if (current === null) {
      warnings.push(`Left environments/${fileName} alone: it could not be parsed.`);
      return;
    }

    const variables = [...(current?.variables ?? [])];
    const at = variables.findIndex((variable) => "name" in variable && variable.name === "baseUrl");
    const value = serverUrl(server, specPathOrUrl);
    if (value.includes("{") || !URL.canParse(value)) {
      // One set by hand is better than one that cannot be used.
      if (at !== -1) return;
      warnings.push(
        `Server URL "${server.url}" is relative, malformed or has an unfilled placeholder; ` +
          `set baseUrl in the "${name}" environment.`,
      );
    }
    const baseUrl = { ...variables[at], name: "baseUrl", value };
    if (at === -1) variables.unshift(baseUrl);
    else variables[at] = baseUrl;

    const environment = { ...current, name, variables };
    if (!current || hashRequest(environment) !== hashRequest(current)) {
      environments.push({ fileName, environment });
    }
  });

  return { environments, warnings };
}
