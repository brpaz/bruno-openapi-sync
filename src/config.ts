import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { parseYaml } from "./collection/yaml.js";
import { isUrl } from "./spec/load.js";

export const DEFAULT_CONFIG_FILE = "bruno-openapi-sync.yml";

const configSchema = z.strictObject({
  spec: z.string().min(1).optional(),
  output: z.string().min(1).optional(),
  skipDeprecated: z.boolean().optional(),
});

export type Config = z.infer<typeof configSchema>;

/** Reads a config file. Its relative paths are relative to the folder it is in. */
export async function loadConfig(file: string, options: { optional?: boolean } = {}): Promise<Config> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    if (options.optional && (err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }

  // The YAML parser rejects a file with no document in it.
  const blank = /^\s*(#.*)?$/;
  const content = raw.split("\n").every((line) => blank.test(line)) ? {} : parseYaml(raw, file);
  const parsed = configSchema.safeParse(content);
  if (!parsed.success) {
    throw new Error(`Invalid config file ${file}:\n${z.prettifyError(parsed.error)}`);
  }

  const { spec, output } = parsed.data;
  const resolve = (target: string) => path.resolve(path.dirname(file), target);
  return {
    ...parsed.data,
    ...(spec ? { spec: isUrl(spec) ? spec : resolve(spec) } : {}),
    ...(output ? { output: resolve(output) } : {}),
  };
}
