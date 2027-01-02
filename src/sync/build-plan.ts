import path from "node:path";
import type { Operation } from "../spec/operations.js";
import type { OpenApiDocument } from "../spec/load.js";
import type { CollectionIndex, ExistingFilesSnapshot } from "../collection/scan.js";
import {
  claimName,
  folderNameForOperation,
  requestFileName,
  reservedFileNames,
} from "../collection/naming.js";
import { hashContent, hashRequest, hashSchema } from "../collection/hash.js";
import type { HttpRequest, SyncStateOperationEntry } from "../collection/types.js";
import {
  disabledRequired,
  reconcileRequest,
  specEntryKeys,
  syncDisabledKeys,
  type SyncMode,
} from "./fields.js";
import { responseExamples } from "./response-examples.js";
import { planEnvironments } from "./environments.js";
import { isUnedited } from "./orphans.js";
import type { SyncPlan } from "./plan.js";

export interface BuildPlanInput {
  document: OpenApiDocument;
  specPathOrUrl: string;
  operations: Operation[];
  existingIndex: CollectionIndex;
  existingFiles: ExistingFilesSnapshot;
  mode: SyncMode;
  skipDeprecated: boolean;
  collectionHasOpencollectionYml: boolean;
  collectionHasEnvironments: boolean;
  collectionName: string;
}

/** Normalizes `dirname()`'s "." for a root-level file to "" — matches the folder-key
 * convention used everywhere else (folderNameForOperation returns null at root). */
function currentFolderKey(filePath: string): string {
  const dir = path.posix.dirname(filePath);
  return dir === "." ? "" : dir;
}

/** The state without its content hashes, which follow hand edits and so are not drift. */
function trackedState(state: Record<string, SyncStateOperationEntry>) {
  return Object.fromEntries(
    Object.entries(state).map(([operationId, { filePath, bodySchemaHash, entries, examples }]) => [
      operationId,
      // Order says nothing: a spec may list the same entries differently.
      {
        filePath,
        bodySchemaHash,
        entries: [...(entries ?? [])].sort(),
        examples: [...(examples ?? [])].sort(),
      },
    ]),
  );
}

/**
 * Builds the sync plan: matched operations (present in `existingIndex`) become updates
 * that keep their current file path, unless the operation's first tag no longer matches
 * the folder the file currently lives in — then it becomes a move (CONTEXT.md "Folder
 * placement"). Unmatched operations become creates. Unrecognized on-disk files (not in
 * `existingIndex`) are never read, referenced, or touched (CONTEXT.md "Adoption").
 */
export function buildPlan(input: BuildPlanInput): SyncPlan {
  const {
    document,
    specPathOrUrl,
    operations,
    existingIndex,
    existingFiles,
    mode,
    skipDeprecated,
    collectionHasOpencollectionYml,
    collectionHasEnvironments,
    collectionName,
  } = input;

  const plan: SyncPlan = {
    bootstrapCollection: collectionHasOpencollectionYml ? null : { name: collectionName },
    folders: [],
    creates: [],
    updates: [],
    moves: [],
    deletes: [],
    skips: [],
    warnings: [],
    environments: [],
    state: {},
    stateChanged: false,
  };

  /** Lowercased folder name -> the spelling on disk, so tags differing in case share one. */
  const folderSpellings = new Map(
    [...existingFiles.fileNamesByFolder.keys()].map((folder) => [folder.toLowerCase(), folder]),
  );
  const queuedFolders = new Set<string>();
  const usedNamesByFolder = new Map<string, Set<string>>();
  let nextFolderSeq = existingFiles.maxFolderSeq + 1;
  // Overwrite mode renumbers every request, so it starts over.
  let nextRequestSeq = mode === "overwrite" ? 1 : existingFiles.maxRequestSeq + 1;

  function folderFor(op: Operation): string {
    const name = folderNameForOperation(op.tags) ?? "";
    const spelling = folderSpellings.get(name.toLowerCase()) ?? name;
    folderSpellings.set(name.toLowerCase(), spelling);
    return spelling;
  }

  /** Queues a folder.yml write only for a folder that doesn't already have one on disk —
   * an already-existing folder.yml is left untouched, same as an unmoved request file. */
  function ensureFolder(folderName: string): void {
    if (!folderName || existingFiles.folderPaths.has(folderName) || queuedFolders.has(folderName)) return;

    queuedFolders.add(folderName);
    const folder = { info: { name: folderName, type: "folder" as const, seq: nextFolderSeq++ } };
    plan.folders.push({ path: folderName, folder });
  }

  function usedNamesFor(folderKey: string): Set<string> {
    const existing = usedNamesByFolder.get(folderKey);
    if (existing) return existing;
    const names = [
      ...(existingFiles.fileNamesByFolder.get(folderKey) ?? []),
      ...reservedFileNames(folderKey),
    ];
    const seeded = new Set(names.map((name) => name.toLowerCase()));
    usedNamesByFolder.set(folderKey, seeded);
    return seeded;
  }

  function stateEntry(op: Operation, filePath: string, request: HttpRequest): SyncStateOperationEntry {
    const bodySchemaHash = hashSchema(op.requestBodySchema);
    return {
      filePath,
      ...(bodySchemaHash ? { bodySchemaHash } : {}),
      contentHash: hashContent(request),
      entries: specEntryKeys(op),
      examples: responseExamples(op).map((example) => example.name ?? ""),
    };
  }

  for (const op of operations) {
    const { operationId } = op;
    const existingEntry = existingIndex.requests.get(operationId);

    if (existingEntry) {
      const { renamedFrom, bodySchemaHash } = existingEntry;
      if (renamedFrom) {
        plan.warnings.push(`Followed renamed request ${renamedFrom} -> ${existingEntry.filePath}.`);
      }
      const newBodySchemaHash = hashSchema(op.requestBodySchema);
      if (mode === "normal" && bodySchemaHash && newBodySchemaHash && bodySchemaHash !== newBodySchemaHash) {
        plan.warnings.push(
          `Request body schema for "${operationId}" changed since last sync; ` +
            `http.body at ${existingEntry.filePath} was left untouched (edit by hand or use --overwrite).`,
        );
      }

      const updateSeq = mode === "overwrite" ? nextRequestSeq++ : 0;
      const request = reconcileRequest(op, existingEntry.request, mode, updateSeq, existingEntry);
      const folderKey = folderFor(op);

      let filePath = existingEntry.filePath;
      const moved = currentFolderKey(filePath).toLowerCase() !== folderKey.toLowerCase();
      if (moved) {
        ensureFolder(folderKey);

        const usedNames = usedNamesFor(folderKey);
        const baseName = path.posix.basename(filePath, ".yml");
        const fileName = claimName(baseName, usedNames) ? `${baseName}.yml` : requestFileName(op, usedNames); // destination already has that name — disambiguate
        filePath = path.posix.join(folderKey, fileName);

        plan.moves.push({ operationId, fromPath: existingEntry.filePath, toPath: filePath });
      }

      // A file stays unedited if it was before this sync, or if it now equals a fresh one.
      const generatedHash = hashRequest(request);
      const unedited =
        isUnedited(existingEntry) ||
        generatedHash === hashRequest(reconcileRequest(op, null, mode, request.info?.seq ?? 0));

      if (moved || generatedHash !== hashRequest(existingEntry.request)) {
        plan.updates.push({ operationId, filePath, request });
      }
      for (const name of disabledRequired(op, request)) {
        plan.warnings.push(`Required "${name}" is disabled in ${filePath}.`);
      }
      plan.state[operationId] = {
        ...stateEntry(op, filePath, request),
        disabled: syncDisabledKeys(op, request, existingEntry.request, mode, existingEntry),
        ...(unedited ? { generatedHash } : {}),
      };
      continue;
    }

    if (skipDeprecated && op.deprecated) continue;

    const missingPath = existingIndex.missing.get(operationId);
    if (missingPath) {
      plan.warnings.push(`Request ${missingPath} is gone; creating "${operationId}" again.`);
    }

    const folderName = folderFor(op);
    ensureFolder(folderName);

    const filePath = path.posix.join(folderName, requestFileName(op, usedNamesFor(folderName)));

    const request = reconcileRequest(op, null, mode, nextRequestSeq++);
    plan.creates.push({ operationId, filePath, request });
    plan.state[operationId] = {
      ...stateEntry(op, filePath, request),
      disabled: syncDisabledKeys(op, request, null, mode, {}),
      generatedHash: hashRequest(request),
    };
  }

  const specOperationIds = new Set(operations.map((op) => op.operationId));
  for (const [operationId, existingEntry] of existingIndex.requests) {
    if (specOperationIds.has(operationId)) continue;
    // An entry pointing at a file another operation owns is stale: drop it, keep the file.
    if (Object.values(plan.state).some((entry) => entry.filePath === existingEntry.filePath)) continue;

    const unedited = isUnedited(existingEntry);
    const reason = "edited since sync generated it, or synced by an older version";
    if (!unedited && mode === "normal") {
      plan.skips.push({ operationId, filePath: existingEntry.filePath, reason });
      plan.warnings.push(
        `Kept orphaned request at ${existingEntry.filePath} (operation "${operationId}" is no longer in the spec) — ${reason}.`,
      );
      // Track where the file is now and what it holds, so a later rename is still followed.
      const { filePath, request, bodySchemaHash, generatedHash, entries, examples, disabled } = existingEntry;
      plan.state[operationId] = {
        filePath,
        bodySchemaHash,
        generatedHash,
        entries,
        examples,
        disabled,
        contentHash: hashContent(request),
      };
    } else {
      plan.deletes.push({ operationId, filePath: existingEntry.filePath });
      if (!unedited) {
        plan.warnings.push(
          `Deleted orphaned request at ${existingEntry.filePath} because --overwrite was used, although it was ${reason}.`,
        );
      }
    }
  }

  plan.stateChanged =
    hashRequest(trackedState(plan.state)) !== hashRequest(trackedState(existingIndex.state));

  if (!collectionHasEnvironments || mode === "overwrite") {
    const { environments, warnings } = planEnvironments(
      document.servers ?? [],
      specPathOrUrl,
      existingFiles.environments,
    );
    plan.environments.push(...environments);
    plan.warnings.push(...warnings);
  }

  return plan;
}
