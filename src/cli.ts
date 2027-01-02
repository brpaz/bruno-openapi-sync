#!/usr/bin/env node
import { Command } from "commander";
import { sync } from "./index.js";
import { DEFAULT_CONFIG_FILE, loadConfig } from "./config.js";
import { hasChanges } from "./sync/plan.js";
import { renderPlan } from "./apply/render.js";
import packageJson from "../package.json" with { type: "json" };

interface SyncCliOptions {
  spec?: string;
  output?: string;
  config?: string;
  overwrite: boolean;
  dryRun: boolean;
  check: boolean;
  skipDeprecated?: boolean;
}

/** `--check` found drift. Errors exit with 1. */
const DRIFT_EXIT_CODE = 2;

const program = new Command();

program
  .name("bruno-openapi-sync")
  .description(
    "Sync an OpenAPI spec into a Bruno collection (OpenCollection YAML) without clobbering user-owned content.",
  )
  .version(packageJson.version, "-v, --version", "Output the current version");

program
  .command("sync")
  .description("Sync a Bruno collection from an OpenAPI spec")
  .option("--spec <pathOrUrl>", "Local file path or http(s):// URL to the OpenAPI spec")
  .option("--output <dir>", "Bruno collection directory to sync into")
  .option("--config <file>", `Config file (default: ${DEFAULT_CONFIG_FILE}, if present)`)
  .option("--overwrite", "Make the spec win everywhere, suspending all field-ownership rules", false)
  .option("--dry-run", "Preview the sync plan without writing anything", false)
  .option("--check", `Write nothing, and exit with ${DRIFT_EXIT_CODE} if a sync would change anything`, false)
  .option("--skip-deprecated", "Do not create requests for deprecated operations")
  .action(async (options: SyncCliOptions) => {
    try {
      const config = await loadConfig(options.config ?? DEFAULT_CONFIG_FILE, { optional: !options.config });
      const spec = options.spec ?? config.spec;
      const output = options.output ?? config.output;
      if (!spec || !output) {
        throw new Error("Both a spec and an output are required, as flags or in the config file.");
      }

      const result = await sync(spec, output, {
        mode: options.overwrite ? "overwrite" : "normal",
        dryRun: options.dryRun || options.check,
        skipDeprecated: options.skipDeprecated ?? config.skipDeprecated,
      });

      console.log(renderPlan(result.plan, { dryRun: !result.applied }));
      if (options.check && hasChanges(result.plan)) process.exitCode = DRIFT_EXIT_CODE;
    } catch (err) {
      console.error(`bruno-openapi-sync: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    }
  });

program.parse();
